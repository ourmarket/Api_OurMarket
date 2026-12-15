/* eslint-disable no-unreachable */
const { response } = require('express');
const { Order } = require('../../models');
const { getSuperUserFromRequest } = require('../../helpers/getSuperUserFromRequest');
const { logger } = require('../../helpers/logger');
const { convertToDate } = require('../../helpers/convertToDate');

// total pagos por rango de días
const paymentByLastXdayReport = async (req, res = response) => {
	try {
		const { days } = req.query;
		const { superUserObjectId, forbidden } = await getSuperUserFromRequest(req);
		if (forbidden) {
			return res.status(403).json({ ok: false, status: 403, msg: 'No tiene permiso para acceder a este negocio' });
		}
		if (!superUserObjectId) {
			return res.status(401).json({ ok: false, status: 401, msg: 'SuperUser no autenticado' });
		}

		const report = await Order.aggregate([
			{
				$match: {
					state: true,
					superUser: superUserObjectId,
					deliveryDate: {
						$gte: new Date(new Date().setDate(new Date().getDate() - +days)),
					},
				},
			},
			{
				$group: {
					_id: {
						day: {
							$dayOfMonth: '$deliveryDate',
						},
						month: {
							$month: '$deliveryDate',
						},
						year: {
							$year: '$deliveryDate',
						},
					},
					cashTotal: {
						$sum: '$payment.cash',
					},
					transferTotal: {
						$sum: '$payment.transfer',
					},
					debtTotal: {
						$sum: '$payment.debt',
					},
				},
			},
			{
				$project: {
					_id: 0,
					day: {
						$toString: '$_id.day',
					},
					month: {
						$toString: '$_id.month',
					},
					year: {
						$toString: '$_id.year',
					},
					cashTotal: 1,
					transferTotal: 1,
					debtTotal: 1,
				},
			},
			{
				$project: {
					total: { $sum: ['$cashTotal', '$transferTotal', '$debtTotal'] },
					cashTotal: 1,
					transferTotal: 1,
					debtTotal: 1,
					date: {
						$concat: ['$month', '-', '$day', '-', '$year'],
					},
				},
			},
		]);

		const sortReport = report
			.map((report) => ({
				...report,
				date: convertToDate(report.date),
			}))
			.sort(function (a, b) {
				return a.date - b.date;
			});

		res.status(200).json({
			ok: true,
			status: 200,
			days,
			data: {
				report: sortReport,
			},
		});
	} catch (error) {
		logger.error(error);
		res.status(500).json({
			ok: false,
			status: 500,
			msg: error.message,
		});
	}
};

module.exports = {
	paymentByLastXdayReport,
};

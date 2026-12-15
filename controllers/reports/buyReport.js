/* eslint-disable no-dupe-keys */
/* eslint-disable camelcase */
const { response } = require('express');

const { getSuperUserFromRequest } = require('../../helpers/getSuperUserFromRequest');
const { logger } = require('../../helpers/logger');
const { Buy } = require('../../models');

const reportTotalBuy = async (req, res = response) => {
	try {
		const { superUserObjectId, forbidden } = await getSuperUserFromRequest(req);
		if (forbidden) {
			return res.status(403).json({ ok: false, status: 403, msg: 'No tiene permiso para acceder a este negocio' });
		}
		if (!superUserObjectId) {
			return res.status(401).json({ ok: false, status: 401, msg: 'SuperUser no autenticado' });
		}

		const report = await Buy.aggregate([
			{
				$match: {
					state: true,
					superUser: superUserObjectId,
				},
			},
			{
				$group: {
					_id: '$paid',
					totals: {
						$sum: '$total',
					},
				},
			},
			{
				$project: {
					_id: 0,
					paid: '$_id',
					totals: 1,
				},
			},
		]);

		res.status(200).json({
			ok: true,
			status: 200,
			data: {
				report,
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
	reportTotalBuy,
};

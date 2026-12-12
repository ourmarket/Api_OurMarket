const { response } = require('express');
const { Config, Order, Client } = require('../models');
const { getTokenData } = require('../helpers');
const { logger } = require('../helpers/logger');
const { ObjectId } = require('mongodb');

const getConfig = async (req, res = response) => {
	try {
		const jwt =
			req.header('x-token') ||
			req.cookies.jwt_dashboard ||
			req.cookies.jwt_tpv ||
			req.cookies.jwt_deliveryApp;
		const tokenData = getTokenData(jwt);

		if (!tokenData || !tokenData.UserInfo || !tokenData.UserInfo.superUser) {
			return res.status(401).json({
				ok: false,
				status: 401,
				msg: 'No hay un token válido en la petición',
			});
		}

		const config = await Config.find({
			state: true,
			superUser: tokenData.UserInfo.superUser,
		});
		if (config.length === 0) {
			return res.status(400).json({
				ok: false,
				status: 400,
				msg: `No existe configuración para este usuario`,
			});
		}

		return res.status(200).json({
			ok: true,
			status: 200,
			config: config[0],
		});
	} catch (error) {
		return res.status(500).json({
			ok: false,
			status: 500,
			msg: error.message,
		});
	}
};

const postConfig = async (req, res = response) => {
	try {
		const { state, ...body } = req.body;
		const jwt =
			req.header('x-token') ||
			req.cookies.jwt_dashboard ||
			req.cookies.jwt_tpv ||
			req.cookies.jwt_deliveryApp;
		const tokenData = getTokenData(jwt);

		if (!tokenData || !tokenData.UserInfo || !tokenData.UserInfo.superUser) {
			return res.status(401).json({
				ok: false,
				status: 401,
				msg: 'No hay un token válido en la petición',
			});
		}

		const existConfig = await Config.findOne({
			superUser: tokenData.UserInfo.superUser,
			state: true,
		});

		if (existConfig) {
			logger.error({
				msg: `Ya existe una configuración para este usuario`,
			});
			return res.status(400).json({
				ok: false,
				status: 400,
				msg: `Ya existe una configuración para este usuario`,
			});
		}

		// Generar la data a guardar
		const data = {
			...body,
			superUser: tokenData.UserInfo.superUser,
		};

		const newConfig = new Config(data);

		// Guardar DB
		await newConfig.save();

		res.status(200).json({
			ok: true,
			status: 200,
			data: {
				config: newConfig,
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

const putConfig = async (req, res = response) => {
	try {
		const { state, superUser, ...data } = req.body;

		const jwt =
			req.header('x-token') ||
			req.cookies.jwt_dashboard ||
			req.cookies.jwt_tpv ||
			req.cookies.jwt_deliveryApp;
		const tokenData = getTokenData(jwt);

		if (!tokenData || !tokenData.UserInfo || !tokenData.UserInfo.superUser) {
			return res.status(401).json({
				ok: false,
				status: 401,
				msg: 'No hay un token válido en la petición',
			});
		}

		const editConfig = await Config.findOneAndUpdate(
			{ superUser: tokenData.UserInfo.superUser },
			data,
			{ new: true }
		);

		return res.status(200).json({
			ok: true,
			status: 200,
			config: editConfig,
		});
	} catch (error) {
		logger.error(error);
		return res.status(500).json({
			ok: false,
			status: 500,
			msg: error.message,
		});
	}
};

const updateDiscountLimit = async (req, res = response) => {
	try {
		const { maxDiscountPercent } = req.body;
		const numericLimit = Number(maxDiscountPercent);

		if (
			!Number.isFinite(numericLimit) ||
			numericLimit < 0 ||
			numericLimit > 100
		) {
			return res.status(400).json({
				ok: false,
				status: 400,
				msg: 'El tope máximo de descuento debe ser un número entre 0 y 100',
			});
		}

		const jwt =
			req.header('x-token') ||
			req.cookies.jwt_dashboard ||
			req.cookies.jwt_tpv ||
			req.cookies.jwt_deliveryApp;
		const tokenData = jwt ? getTokenData(jwt) : null;
		const superUser = req.superUser || tokenData?.UserInfo?.superUser;

		if (!superUser) {
			return res.status(401).json({
				ok: false,
				status: 401,
				msg: 'No hay un token válido en la petición',
			});
		}

		const editConfig = await Config.findOneAndUpdate(
			{ superUser, state: true },
			{
				$set: { maxDiscountPercent: Math.round(numericLimit * 100) / 100 },
				$setOnInsert: { superUser, state: true },
			},
			{ new: true, upsert: true, setDefaultsOnInsert: true }
		);

		return res.status(200).json({
			ok: true,
			status: 200,
			config: editConfig,
		});
	} catch (error) {
		logger.error(error);
		return res.status(500).json({
			ok: false,
			status: 500,
			msg: error.message,
		});
	}
};
const setConfigActiveClient = async (req, res = response) => {
	try {
		const jwt =
			req.header('x-token') ||
			req.cookies.jwt_dashboard ||
			req.cookies.jwt_tpv ||
			req.cookies.jwt_deliveryApp;
		const tokenData = getTokenData(jwt);

		if (!tokenData || !tokenData.UserInfo || !tokenData.UserInfo.superUser) {
			return res.status(401).json({
				ok: false,
				status: 401,
				msg: 'No hay un token válido en la petición',
			});
		}

		const config = await Config.find({
			superUser: tokenData.UserInfo.superUser,
		});

		console.log(
			new Date(
				new Date().setDate(new Date().getDate() - config[0].inactiveDays)
			)
		);

		const lastOrders = await Order.aggregate([
			{
				$match: {
					state: true,
					superUser: new ObjectId(tokenData.UserInfo.superUser),
					deliveryDate: {
						$gte: new Date(
							new Date().setDate(new Date().getDate() - config[0].inactiveDays)
						),
					},
				},
			},
			{
				$project: {
					client: 1,
					deliveryDate: 1,
				},
			},
		]);

		await Client.updateMany(
			{ superUser: tokenData.UserInfo.superUser },
			{ $set: { active: false } }
		);

		lastOrders.forEach(async (order) => {
			await Client.findByIdAndUpdate(order.client, { active: true });
		});

		return res.status(200).json({
			ok: true,
			status: 200,
		});
	} catch (error) {
		logger.error(error);
		return res.status(500).json({
			ok: false,
			status: 500,
			msg: error.message,
		});
	}
};

module.exports = {
	getConfig,
	postConfig,
	putConfig,
	updateDiscountLimit,
	setConfigActiveClient,
};

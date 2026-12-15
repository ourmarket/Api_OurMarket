const { response } = require('express');
const { Ofert, Stock, Product } = require('../models');
const { getTokenData } = require('../helpers');
const { getSuperUserFromRequest } = require('../helpers/getSuperUserFromRequest');
const { logger } = require('../helpers/logger');
const { ObjectId } = require('mongodb');
const stock = require('../models/stock');

const extractLotUnitCost = (lot) => {
	if (!lot) return 0;
	if (Number(lot.unityCost) > 0) return Number(lot.unityCost);
	if (Number(lot.cost) > 0 && Number(lot.quantity) > 0) {
		return Number(lot.cost) / Number(lot.quantity);
	}
	return 0;
};

const getLotTimestamp = (lot) => {
	const raw = lot?.createdStock || lot?.createdAt || lot?.updateStock || lot?.updatedAt;
	return raw ? new Date(raw).getTime() : 0;
};

const buildStockSummaryByProduct = (stockDocs = []) => {
	const map = new Map();
	// Ordenar del lote más reciente al más antiguo
	const sorted = [...stockDocs].sort((a, b) => getLotTimestamp(b) - getLotTimestamp(a));
	for (const lot of sorted) {
		const prodId = lot?.product ? String(lot.product) : null;
		if (!prodId) continue;
		const lotStock = Number(lot.stock || 0);
		if (lotStock <= 0) continue;

		const existing = map.get(prodId) || {
			totalStock: 0,
			lastCost: null,
			lots: [],
		};
		existing.totalStock += lotStock;
		if (existing.lastCost === null) {
			const unitCost = extractLotUnitCost(lot);
			if (unitCost > 0) existing.lastCost = unitCost;
		}
		existing.lots.push(lot);
		map.set(prodId, existing);
	}
	return map;
};

const sanitizeMaxDiscount = (val) => {
	if (val === undefined) return undefined;
	if (val === null || val === '') return null;
	const parsed = Number(val);
	if (!Number.isFinite(parsed)) return null;
	return Math.max(0, Math.min(100, Math.round(parsed * 100) / 100));
};

const getOferts = async (req, res = response) => {
	// ?stock=
	// 0= normal (incluye lastCost y totalStock para ofertas con stock)
	// 1= stock=[{data}] (usado por TPV)
	try {
		const { stock = 0, limit = 1000000, from = 0 } = req.query;
		const { superUserId, superUserObjectId } = await getSuperUserFromRequest(req);
		if (!superUserId || !superUserObjectId) {
			return res.status(401).json({
				ok: false,
				status: 401,
				msg: 'SuperUser no autenticado',
			});
		}

		if (+stock === 1) {
			const query = { state: true, superUser: superUserId };
			const notShow = { prices: 0, quantities: 0, __v: 0, superUser: 0 };
			const [total, oferts, stocks] = await Promise.all([
				Ofert.countDocuments(query),
				Ofert.find(query, notShow)
					.populate('product', ['name', 'unit', 'img', 'category', 'type'])
					.skip(Number(from))
					.limit(Number(limit))
					.sort({ description: 1 }),
				Stock.find(
					{
						state: true,
						superUser: superUserObjectId,
						stock: {
							$gt: 0,
						},
					},
					{
						_id: 1,
						product: 1,
						quantity: 1,
						cost: 1,
						unityCost: 1,
						stock: 1,
						createdStock: 1,
						createdAt: 1,
					}
				),
			]);

			const stockSummaryMap = buildStockSummaryByProduct(stocks);

			const ofertWithStock = oferts.map((ofert) => {
				const prodId = ofert?.product?._id ? String(ofert.product._id) : null;
				const summary = prodId ? stockSummaryMap.get(prodId) : null;

				if (summary && summary.lots.length > 0) {
					return {
						...ofert._doc,
						lastCost: summary.lastCost,
						totalStock: summary.totalStock,
						stock: summary.lots.map((item) => ({
							...item._doc,
						})),
					};
				} else {
					return {
						...ofert._doc,
						lastCost: null,
						totalStock: 0,
						stock: [],
					};
				}
			});

			return res.status(200).json({
				ok: true,
				status: 200,
				total,
				data: {
					oferts: ofertWithStock,
				},
			});
		}

		const [oferts, activeStocks] = await Promise.all([
			Ofert.find({
				state: true,
				superUser: superUserId,
			})
				.populate('product', [
					'name',
					'description',
					'unit',
					'img',
					'brand',
					'category',
					'type',
					'stock',
				])
				.sort({ createdAt: -1 }),
			Stock.find(
				{
					state: true,
					superUser: superUserObjectId,
					stock: { $gt: 0 },
				},
				{
					product: 1,
					quantity: 1,
					cost: 1,
					unityCost: 1,
					stock: 1,
					createdStock: 1,
					createdAt: 1,
				}
			).lean(),
		]);

		const stockSummaryMap = buildStockSummaryByProduct(activeStocks);

		const enrichedOferts = oferts.map((ofert) => {
			const obj = ofert.toJSON ? ofert.toJSON() : ofert;
			const prodId = obj?.product?._id ? String(obj.product._id) : null;
			const summary = prodId ? stockSummaryMap.get(prodId) : null;

			let lastCost = summary?.lastCost ?? null;
			let totalStock = summary?.totalStock ?? 0;

			// Fallback a stock embebido en Product si no hay lotes en colección Stock
			if (totalStock === 0 && Array.isArray(obj?.product?.stock)) {
				const embeddedPositive = obj.product.stock
					.filter((l) => Number(l.stock || 0) > 0)
					.sort((a, b) => getLotTimestamp(b) - getLotTimestamp(a));
				if (embeddedPositive.length > 0) {
					totalStock = embeddedPositive.reduce(
						(acc, l) => acc + Number(l.stock || 0),
						0
					);
					const unitCost = extractLotUnitCost(embeddedPositive[0]);
					lastCost = unitCost > 0 ? unitCost : null;
				}
			}

			return {
				...obj,
				lastCost: totalStock > 0 ? lastCost : null,
				totalStock,
			};
		});

		res.status(200).json({
			ok: true,
			status: 200,
			total: enrichedOferts.length,
			data: {
				oferts: enrichedOferts,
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

const getOfert = async (req, res = response) => {
	// ?stock=
	// 0= normal
	// 1= stock=[{data}]
	try {
		const { id } = req.params;
		const { stock = 0 } = req.query;

		if (+stock === 1) {
			const notShow = { prices: 0, quantities: 0, __v: 0, superUser: 0 };

			const ofert = await Ofert.findById(id, notShow).populate('product', [
				'name',
				'unit',
				'img',
				'category',
				'type',
			]);
			const stock = await Stock.find(
				{
					state: true,
					stock: {
						$gt: 0,
					},
					product: ofert.product._id,
				},
				{
					_id: 1,
					product: 1,
					quantity: 1,
					cost: 1,
					unityCost: 1,
					stock: 1,
					createdAt: 1,
				}
			);

			return res.status(200).json({
				ok: true,
				status: 200,
				data: {
					ofert,
					stock,
				},
			});
		}

		const ofert = await Ofert.findById(id).populate('product', [
			'name',
			'description',
			'unit',
			'img',
			'brand',
			'category',
			'type',
		]);

		res.status(200).json({
			ok: true,
			status: 200,
			data: {
				ofert,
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
const getOfertByProductId = async (req, res = response) => {
	try {
		const { id } = req.params;
		const ofert = await Ofert.find({ product: id, state: true }).populate(
			'product',
			[
				'name',
				'description',
				'unit',
				'img',
				'brand',
				'category',
				'type',
				'stock',
			]
		);

		res.status(200).json({
			ok: true,
			status: 200,
			data: {
				ofert,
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

const postOfert = async (req, res = response) => {
	try {
		const { state, ...body } = req.body;
		const { superUserId } = await getSuperUserFromRequest(req);

		if (body.maxDiscount !== undefined) {
			body.maxDiscount = sanitizeMaxDiscount(body.maxDiscount);
		}

		// Generar la data a guardar
		const data = {
			...body,
			superUser: superUserId,
		};

		const ofert = new Ofert(data);

		// Guardar DB
		await ofert.save();

		res.status(200).json({
			ok: true,
			status: 200,
			data: {
				ofert,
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

const putOfert = async (req, res = response) => {
	try {
		const { id } = req.params;
		const { state, ...data } = req.body;

		if (data.maxDiscount !== undefined) {
			data.maxDiscount = sanitizeMaxDiscount(data.maxDiscount);
		}

		const ofert = await Ofert.findByIdAndUpdate(id, data, { new: true });

		res.status(200).json({
			ok: true,
			status: 200,
			data: {
				ofert,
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

const deleteOfert = async (req, res = response) => {
	try {
		const { id } = req.params;
		await Ofert.findByIdAndUpdate(id, { state: false }, { new: true });

		res.status(200).json({
			ok: true,
			status: 200,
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

const ofertsWithCategory = async (req, res = response) => {
	try {
		const allOferts = await Ofert.aggregate([
			[
				{
					$match: {
						state: true,
					},
				},
				{
					$lookup: {
						from: 'products',
						localField: 'product',
						foreignField: '_id',
						as: 'product',
					},
				},
				{
					$unwind: {
						path: '$product',
					},
				},
				{
					$lookup: {
						from: 'categories',
						localField: 'product.category',
						foreignField: '_id',
						as: 'category',
					},
				},
				{
					$unwind: {
						path: '$category',
					},
				},
			],
		]);
		res.status(200).json({
			ok: true,
			status: 200,
			data: {
				oferts: allOferts,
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
const ofertsWithCategoryById = async (req, res = response) => {
	const { id } = req.params;
	try {
		const allOferts = await Ofert.aggregate([
			{
				$match: {
					state: true,
				},
			},
			{
				$lookup: {
					from: 'products',
					localField: 'product',
					foreignField: '_id',
					as: 'product',
				},
			},
			{
				$unwind: {
					path: '$product',
				},
			},
			{
				$project: {
					_id: '$_id',
					description: '$description',
					productId: '$product._id',
					name: '$product.name',
					img: '$product.img',
					category: '$product.category',
					basePrice: '$basePrice',
					retailPrice: '$retailPrice',
				},
			},
			{
				$match: {
					category: new ObjectId(id),
				},
			},
		]);

		const ofertsWithStock = [];

		for (let i = 0; i < allOferts.length; i++) {
			const ofert = allOferts[i];
			const stock = await Stock.find({
				product: ofert.productId,
				stock: {
					$gt: 0,
				},
			});
			const ofertStock = {
				...allOferts[i],
				stock,
			};
			ofertsWithStock.push(ofertStock);
		}
		res.status(200).json({
			ok: true,
			status: 200,
			data: {
				oferts: ofertsWithStock.filter((item) => item.stock.length > 0),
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

/**
 * POST /api/ofertas/buscar
 * Body esperado:
 * [
 *   {
 *     "product": "pechito",
 *     "quantity": 7.4,
 *     "unit": "kg",
 *     "manualPrice": 6200
 *   }
 * ]
 */
const buscarOfertas = async (req, res) => {
	try {
		const items = req.body;

		

		if (!Array.isArray(items) || items.length === 0) {
			return res.status(400).json({ ok: false, msg: 'Formato inválido' });
		}

		const resultados = [];

		for (const item of items) {
			const nombre = item.product;
			if (!nombre) continue;

			// Buscar TODAS las coincidencias aproximadas
			const coincidencias = await Ofert.find({
				description: { $regex: nombre, $options: 'i' },
				state: true,
				superUser: '654974527ae94fa111479ad5',
			}).populate('product', 'name');

			// No encontró nada
			if (coincidencias.length === 0) {
				resultados.push({
					...item,
					coincidencias: [],
					encontrado: false,
					msg: 'Sin coincidencias',
				});
				return res.json({
					ok: false,
					msg: `No se encontraron productos con este nombre: *${nombre}*. Reinicia el pedido.`,
				});
			}

			// Mapear coincidencias
			const coincidenciasMapped = coincidencias.map((p) => ({
				id: p._id,
				description: p.description,
				productId: p.product,
				basePrice: p.basePrice,
			}));

			resultados.push({
				...item,
				encontrado: coincidencias.length === 1,
				coincidencias: coincidenciasMapped,
			});
		}

		console.log(resultados)
		res.json({
			ok: true,
			resultados,
		});
	} catch (error) {
		console.error('Error búsqueda ofertas:', error);
		res.status(500).json({
			ok: false,
			msg: 'Error interno del servidor',
		});
	}
};

module.exports = {
	buscarOfertas,
	postOfert,
	getOferts,
	getOfert,
	getOfertByProductId,
	putOfert,
	deleteOfert,
	ofertsWithCategory,
	ofertsWithCategoryById,
};

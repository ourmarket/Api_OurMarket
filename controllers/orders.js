const { response } = require('express');
const {
	Order,
	Stock,
	Config,
	Client,
	Points,
	Recommendation,
	CashierSession,
} = require('../models');
const { getTokenData } = require('../helpers');
const { logger, controllerLogger } = require('../helpers/logger');
const {
	updateStockFunction,
	calculateAverageUnityCost,

	adjustStock,
	mergeArrays,
} = require('../helpers/adjustStock');

const getOrders = async (req, res = response) => {
	try {
		const { limit = 10000000, from = 0, active, delivery = '' } = req.query;
		const jwt =
			req.cookies.jwt_dashboard ||
			req.cookies.jwt_tpv ||
			req.cookies.jwt_deliveryApp;
		const tokenData = getTokenData(jwt);
		const query = { state: true, superUser: tokenData.UserInfo.superUser };

		const [total, orders] = await Promise.all([
			Order.countDocuments(query),
			Order.find(query)
				.skip(Number(from))
				.limit(Number(limit))
				.populate('deliveryTruck')
				.populate('employee')
				.populate('deliveryZone')
				.sort({ createdAt: -1 }),
		]);

		if (delivery && delivery !== '' && active === 'true') {
			const ordersActives = await Order.find({
				active: true,
				deliveryTruck: delivery,
				state: true,
				superUser: tokenData.UserInfo.superUser,
			})
				.populate('deliveryTruck')
				.populate('employee')
				.populate('deliveryZone');

			return res.status(200).json({
				ok: true,
				status: 200,
				total: ordersActives.length,
				data: {
					orders: ordersActives,
				},
			});
		}

		res.status(200).json({
			ok: true,
			status: 200,
			total,
			data: {
				orders,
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

const getOrdersPaginate = async (req, res = response) => {
	try {
		const jwt =
			req.cookies.jwt_dashboard ||
			req.cookies.jwt_tpv ||
			req.cookies.jwt_deliveryApp;
		const tokenData = getTokenData(jwt);
		const { limit = 10000, page = 1, active = 'false', paid, badDebt } = req.query;
		// active = "false"  => all

		if (badDebt === 'true') {
			const query = {
				state: true,
				badDebt: true,
				superUser: tokenData.UserInfo.superUser,
			};

			const [total, orders] = await Promise.all([
				Order.countDocuments(query),
				Order.find(query)
					.skip(Number((page - 1) * limit))
					.limit(Number(limit * 1))
					.populate('deliveryTruck')
					.populate('employee')
					.populate('deliveryZone')
					.sort({ createdAt: -1 }),
			]);

			return res.status(200).json({
				ok: true,
				status: 200,
				total,
				data: {
					orders,
				},
			});
		}

		if (active === 'true') {
			const query = {
				state: true,
				active: true,
				superUser: tokenData.UserInfo.superUser,
			};

			const [total, orders] = await Promise.all([
				Order.countDocuments(query),
				Order.find(query)
					.skip(Number((page - 1) * limit))
					.limit(Number(limit * 1))
					.populate('deliveryTruck')
					.populate('employee')
					.populate('deliveryZone')
					.sort({ createdAt: -1 }),
			]);

			return res.status(200).json({
				ok: true,
				status: 200,
				total,
				data: {
					orders,
				},
			});
		}
		if (paid === 'false') {
			const query = {
				state: true,
				paid: false,
				badDebt: { $ne: true },
				superUser: tokenData.UserInfo.superUser,
			};

			const [total, orders] = await Promise.all([
				Order.countDocuments(query),
				Order.find(query)
					.skip(Number((page - 1) * limit))
					.limit(Number(limit * 1))
					.populate('deliveryTruck')
					.populate('employee')
					.populate('deliveryZone')
					.sort({ createdAt: -1 }),
			]);

			return res.status(200).json({
				ok: true,
				status: 200,
				total,
				data: {
					orders,
				},
			});
		}

		const query = { state: true, superUser: tokenData.UserInfo.superUser };

		const [total, orders] = await Promise.all([
			Order.countDocuments(query),
			Order.find(query)
				.skip(Number((page - 1) * limit))
				.limit(Number(limit * 1))
				.populate('deliveryTruck')
				.populate('employee')
				.populate('deliveryZone')
				.sort({ createdAt: -1 }),
		]);

		res.status(200).json({
			ok: true,
			status: 200,
			total,
			data: {
				orders,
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

const getOrder = async (req, res = response) => {
	try {
		const { id } = req.params;
		const { stock } = req.query;

		if (+stock === 1) {
			const order = await Order.findById(id)
				.populate('deliveryTruck')
				.populate('employee')
				.populate('deliveryZone');

			const availableStock = [];
			const modifyStock = [];

			for (let i = 0; i < order.orderItems.length; i++) {
				const stock = await Stock.find({
					state: true,
					product: order.orderItems[i].productId,
					stock: {
						$gt: 0,
					},
				});
				availableStock.push({
					product: order.orderItems[i].productId,
					stock,
					modifyStock,
				});
			}

			return res.status(200).json({
				ok: true,
				status: 200,
				data: {
					order,
					stock: availableStock,
				},
			});
		}
		const order = await Order.findById(id)
			.populate('deliveryTruck')
			.populate('employee')
			.populate('deliveryZone');

		res.status(200).json({
			ok: true,
			status: 200,
			data: {
				order,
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
// ✔
const postOrder = async (req, res = response) => {
	try {
		const { state, paid, subTotal, client, orderItems, pointsUsed = 0, ...body } = req.body;
		const jwt =
			req.cookies.jwt_dashboard ||
			req.cookies.jwt_tpv ||
			req.cookies.jwt_deliveryApp;
		const tokenData = getTokenData(jwt);

		const safeClient = client && client !== '' ? client : null;
		const safeUserId = body.userId && body.userId !== '' ? body.userId : null;

		// 1. Configuración y Validación de Puntos
		let pointsDiscount = 0;
		const config = await Config.findOne({ superUser: tokenData.UserInfo.superUser, state: true });
		
		if (pointsUsed > 0 && safeClient) {
			const clientData = await Client.findById(safeClient);
			if (clientData && clientData.points >= pointsUsed) {
				const conversionRate = config?.pointsConversionRate || 10;
				pointsDiscount = pointsUsed / conversionRate;
			} else {
				throw new Error('Puntos insuficientes');
			}
		}

		// 2. Restar stock

		const orderItemsEdit = [];
		for (let i = 0; i < orderItems.length; i++) {
			// 1-1 Buscar stock de cada producto
			const stock = await Stock.find(
				{
					state: true,
					stock: {
						$gt: 0,
					},
					product: orderItems[i].productId,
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
			).sort({ createdAt: 1 });

			const stockAvailable = [...stock];

			// 1-2 Ajusto el stock en forma de pila descendente por fecha de creación
			const actualStock = await updateStockFunction(
				stockAvailable,
				orderItems[i].totalQuantity
			);

			// 1-3 Modifico en Bd de Stock

			for (let x = 0; x < actualStock.length; x++) {
				const stockId = actualStock[x]._id;
				const newStock = actualStock[x].stock;

				await Stock.findByIdAndUpdate(stockId, { stock: newStock });
			}

			// 1-4 Genero el stockData

			const stockData = actualStock.map((item) => ({
				stockId: item._id,
				quantityOriginal: item.quantity,
				quantityNew: item.stock,
				quantityModify: item.modify,
				unitCost: item.unityCost,
				dateStock: item.createdAt,
			}));

			// 1-5 Regenero el ordenItem y calculo el costo

			orderItemsEdit.push({
				...orderItems[i],
				stockData,
				unitCost: calculateAverageUnityCost(actualStock),
			});
		}

		// Ajustar totales
		const finalTotal =
			body.total !== undefined
				? Math.max(0, body.total - pointsDiscount)
				: undefined;

		// 3. Guardar la orden en DB
		const shippingAddress = {
			addressId: body.shippingAddress?.addressId || null,
			name: body.shippingAddress?.name || (safeClient ? '' : 'Consumidor'),
			lastName: body.shippingAddress?.lastName || (safeClient ? '' : 'Final'),
			phone: body.shippingAddress?.phone || null,
			address: body.shippingAddress?.address || (safeClient ? null : 'Venta en local'),
			flor: body.shippingAddress?.flor || null,
			department: body.shippingAddress?.department || null,
			city: body.shippingAddress?.city || null,
			province: body.shippingAddress?.province || null,
			zip: body.shippingAddress?.zip || null,
			lat: body.shippingAddress?.lat || null,
			lng: body.shippingAddress?.lng || null,
		};

		const data = {
			...body,
			deliveryZone: body.deliveryZone && body.deliveryZone !== '' && body.deliveryZone !== 'null' ? body.deliveryZone : null,
			deliveryTruck: body.deliveryTruck && body.deliveryTruck !== '' && body.deliveryTruck !== 'null' ? body.deliveryTruck : null,
			employee: body.employee && body.employee !== '' && body.employee !== 'null' ? body.employee : null,
			shippingAddress,
			orderItems: orderItemsEdit,
			paid,
			subTotal: subTotal,
			total: finalTotal,
			pointsUsed: safeClient ? pointsUsed : 0,
			pointsDiscount: safeClient ? pointsDiscount : 0,
			client: safeClient,
			userId: safeUserId,
			superUser: tokenData.UserInfo.superUser,
		};

		const order = new Order(data);
		await order.save();

		// 4. Lógica Post-Venta: Canje y Recompensa por Referido
		if (pointsUsed > 0 && safeClient) {
			const newPointsRecord = new Points({
				clientId: safeClient,
				points: -pointsUsed,
				action: 'exchange',
				orderId: order._id,
				superUser: tokenData.UserInfo.superUser,
			});
			await newPointsRecord.save();
			await Client.findByIdAndUpdate(safeClient, { $inc: { points: -pointsUsed } });
		}

		if (paid && safeClient) {
			// 1. Acumular puntos para el comprador
			const earnRate = config?.pointsPerPesoSpent !== undefined ? config.pointsPerPesoSpent : 1;
			const netSubTotal = Math.max(0, (subTotal || 0) - (body.orderDiscountAmount || 0) - pointsDiscount);
			const pointsEarned = Math.trunc(netSubTotal * earnRate);

			if (pointsEarned > 0) {
				const daysToExpire = config?.pointsExpirationDays || 90;
				const expiresAt = new Date();
				expiresAt.setDate(expiresAt.getDate() + daysToExpire);

				const buyPoints = new Points({
					clientId: safeClient,
					points: pointsEarned,
					action: 'buy',
					orderId: order._id,
					expiresAt,
					superUser: tokenData.UserInfo.superUser,
				});
				await buyPoints.save();

				await Client.findByIdAndUpdate(safeClient, { $inc: { points: pointsEarned } });
			}

			// 2. Revisar si es la primera compra (para recompensa por referido)
			const previousOrdersCount = await Order.countDocuments({ client: safeClient, paid: true, _id: { $ne: order._id } });
			if (previousOrdersCount === 0) {
				const recommendation = await Recommendation.findOne({ recommendedClient: safeClient, state: true });
				if (recommendation) {
					const pointsToGive = config?.pointsPerReferral || 500;
					const daysToExpire = config?.pointsExpirationDays || 90;
					const expiresAt = new Date();
					expiresAt.setDate(expiresAt.getDate() + daysToExpire);

					const rewardPoints = new Points({
						clientId: recommendation.clientId,
						points: pointsToGive,
						action: 'recommendation',
						recommendedClientId: safeClient,
						orderId: order._id,
						expiresAt,
						superUser: tokenData.UserInfo.superUser
					});
					await rewardPoints.save();
					await Client.findByIdAndUpdate(recommendation.clientId, { $inc: { points: pointsToGive } });
				}
			}
		}

		res.status(200).json({
			ok: true,
			status: 200,
			data: {
				order,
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
/* const postOrder = async (req, res = response) => {
	try {
		const { state, paid, subTotal, client, orderItems, ...body } = req.body;
		const jwt =
			req.cookies.jwt_dashboard ||
			req.cookies.jwt_tpv ||
			req.cookies.jwt_deliveryApp;
		const tokenData = getTokenData(jwt);

		const data = {
			...body,
			orderItems,
			paid,
			subTotal,
			client,
			superUser: tokenData.UserInfo.superUser,
		};

		const order = new Order(data);
		// 1. Restar stock

		for (let i = 0; i < orderItems.length; i++) {
			for (let x = 0; x < orderItems[i].stockData.length; x++) {
				const stockId = orderItems[i].stockData[x].stockId;
				const newStock = orderItems[i].stockData[x].quantityNew;

				const res = await Stock.findByIdAndUpdate(stockId, { stock: newStock });
				console.log(res);
			}
		}

		// 2. Puntos
		// Si esta paga se cargan los puntos
		/* 	if (paid) {
			const dataPoints = {
				clientId: client,
				points: Math.trunc(subTotal),
				action: 'buy',
				orderId: order._id,
				superUser: tokenData.UserInfo.superUser,
			};

			const points = new Points(dataPoints);
			// Guardar DB
			await points.save();

			// actualizo puntos dentro de cliente
			const pointsData = await Points.find({ state: true, clientId: client });
			const totalPoints = pointsData.reduce(
				(acc, curr) => acc + curr.points,
				0
			);

			await Client.findByIdAndUpdate(client, { points: totalPoints });
		} 

		// Guardar DB
		await order.save();

		res.status(200).json({
			ok: true,
			status: 200,
			data: {
				order,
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
}; */

const putOrder = async (req, res = response) => {
	try {
		const { id } = req.params;
		const { state, ...data } = req.body;

		controllerLogger.info(
			`>>>>>>>>>>>>>>>>>> Orden Id: ${id} <<<<<<<<<<<<<<<<<<<<<`
		);

		const oldOrder = await Order.findById(id);
		if (!oldOrder) {
			return res.status(404).json({
				ok: false,
				status: 404,
				msg: 'Orden no encontrada',
			});
		}

		// Si en el body no se envió client o userId, conservamos los de la orden existente
		if (data.client === undefined) {
			data.client = oldOrder.client;
		} else if (data.client === '') {
			data.client = null;
		}

		if (data.userId === undefined) {
			data.userId = oldOrder.userId;
		} else if (data.userId === '') {
			data.userId = null;
		}

		// Sanitizar referencias ObjectId para evitar Cast to ObjectId failed con strings vacíos
		if (data.deliveryZone === '' || data.deliveryZone === 'null') {
			data.deliveryZone = null;
		}
		if (data.deliveryTruck === '' || data.deliveryTruck === 'null') {
			data.deliveryTruck = null;
		}
		if (data.employee === '' || data.employee === 'null') {
			data.employee = null;
		}
		if (data.shippingAddress && (data.shippingAddress.addressId === '' || data.shippingAddress.addressId === 'null')) {
			data.shippingAddress.addressId = null;
		}

		// --- LÓGICA DE PUNTOS ---
		const config = await Config.findOne({ superUser: oldOrder.superUser, state: true });
		
		// 1. Canje de puntos (Redemption)
		if (data.pointsUsed > 0 && data.client && (!oldOrder.pointsUsed || oldOrder.pointsUsed === 0)) {
			const clientData = await Client.findById(data.client);
			if (clientData && clientData.points >= data.pointsUsed) {
				const conversionRate = config?.pointsConversionRate || 10;
				const pointsDiscount = data.pointsUsed / conversionRate;

				// Registrar el canje en la colección Points
				const newPointsRecord = new Points({
					clientId: data.client,
					points: -data.pointsUsed,
					action: 'exchange',
					orderId: id,
					superUser: oldOrder.superUser,
				});
				await newPointsRecord.save();

				// Descontar saldo del cliente
				await Client.findByIdAndUpdate(data.client, { $inc: { points: -data.pointsUsed } });

				// Ajustar montos en el payload a actualizar
				data.pointsUsed = data.pointsUsed;
				data.pointsDiscount = pointsDiscount;
				data.subTotal = data.subTotal !== undefined ? data.subTotal : oldOrder.subTotal;
				data.total = data.total !== undefined ? data.total : oldOrder.total;
			} else {
				throw new Error('Puntos insuficientes');
			}
		}

		// 2. Acumulación de puntos por compra pagada
		if (data.paid && data.client && !oldOrder.paid) {
			const earnRate = config?.pointsPerPesoSpent !== undefined ? config.pointsPerPesoSpent : 1;
			const currentSubTotal = Math.max(
				0,
				(data.subTotal !== undefined ? data.subTotal : oldOrder.subTotal) -
					(data.orderDiscountAmount ?? oldOrder.orderDiscountAmount ?? 0) -
					(data.pointsDiscount || oldOrder.pointsDiscount || 0)
			);
			const pointsEarned = Math.trunc((currentSubTotal || 0) * earnRate);

			if (pointsEarned > 0) {
				const daysToExpire = config?.pointsExpirationDays || 90;
				const expiresAt = new Date();
				expiresAt.setDate(expiresAt.getDate() + daysToExpire);

				const buyPoints = new Points({
					clientId: data.client,
					points: pointsEarned,
					action: 'buy',
					orderId: id,
					expiresAt,
					superUser: oldOrder.superUser,
				});
				await buyPoints.save();

				await Client.findByIdAndUpdate(data.client, { $inc: { points: pointsEarned } });
			}

			// Revisar si es la primera compra para referidos
			const previousOrdersCount = await Order.countDocuments({ client: data.client, paid: true, _id: { $ne: id } });
			if (previousOrdersCount === 0) {
				const recommendation = await Recommendation.findOne({ recommendedClient: data.client, state: true });
				if (recommendation) {
					const pointsToGive = config?.pointsPerReferral || 500;
					const daysToExpire = config?.pointsExpirationDays || 90;
					const expiresAt = new Date();
					expiresAt.setDate(expiresAt.getDate() + daysToExpire);

					const rewardPoints = new Points({
						clientId: recommendation.clientId,
						points: pointsToGive,
						action: 'recommendation',
						recommendedClientId: data.client,
						orderId: id,
						expiresAt,
						superUser: oldOrder.superUser
					});
					await rewardPoints.save();
					await Client.findByIdAndUpdate(recommendation.clientId, { $inc: { points: pointsToGive } });
				}
			}
		}
		// ------------------------

		// 1. Si hay cambios en los productos
		if (data?.orderItems) {
			const orderItemsUpdate = [];
			const modifyOrder = {
				...data,
			};

			// 1.1 Recorrer todos los orderItems modificados
			for (let i = 0; i < modifyOrder.orderItems.length; i++) {
				// 1.1.1 Buscar stock de cada producto
				const stock = await Stock.find(
					{
						state: true,
						stock: {
							$gt: 0,
						},
						product: modifyOrder.orderItems[i].productId,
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
				).sort({ createdAt: 1 });

				// 1.1.2 Obtener los datos para ver si debo re-calcular el stock
				const stockAvailable = stock.map((item) => ({
					dateStock: item.createdAt,
					quantity: item.quantity,
					stock: item.stock,
					stockId: item._id.toString(),
					unitCost: item.unityCost,
				}));

				const oldOrderItem = oldOrder.orderItems.find(
					(product) =>
						product.productId.toString() ===
						modifyOrder.orderItems[i].productId.toString()
				);

				const originalTotalQuantity = oldOrderItem.totalQuantity;
				const newTotalQuantity = modifyOrder.orderItems[i].totalQuantity;
				const originalUnitCost = oldOrderItem.unitCost;

				// 1.1.3 Si se modifico la cantidad de prod. modifico el stock
				if (originalTotalQuantity !== newTotalQuantity) {
					// 1.1.3.1 Obtengo stockData
					const stockData = oldOrderItem.stockData.map((item) => ({
						dateStock: item.dateStock,
						quantity: item.quantityOriginal,
						stock:
							stockAvailable.find(
								(stockAvailable) =>
									stockAvailable.stockId.toString() === item.stockId.toString()
							)?.stock || 0, // solo compara con stock existentes, si no lo encuentra es 0
						stockId: item.stockId.toString(), // lo convierto a string para evitar problemas en adjustStock
						unitCost: item.unitCost,
						modify: item.quantityModify || 0,
					}));

					// 1.1.3.2 Aplicamos el algoritmo de ajuste
					const adjustStockData = adjustStock(
						originalTotalQuantity,
						newTotalQuantity,
						stockAvailable,
						stockData,
						originalUnitCost
					);

					// 1.1.3.3 Obtenemos el stock modificado
					const allStockData =
						originalTotalQuantity > newTotalQuantity
							? adjustStockData.modifyStock
							: mergeArrays(
									adjustStockData.modifyStock,
									adjustStockData.availableStock
							  );

					orderItemsUpdate.push({
						...modifyOrder.orderItems[i],
						unitCost: adjustStockData.unitCost,
						stockData: allStockData
							.filter((item) => item.modify && item.modify > 0)
							.map((stock) => ({
								stockId: stock.stockId,
								unitCost: stock.unitCost,
								quantityOriginal: stock.quantity,
								quantityNew: stock.stock,
								quantityModify: stock.modify,
								dateStock: stock.dateStock,
							})),
					});

					controllerLogger.info(
						`------------------- Producto ${i + 1} -------------------`
					);
					controllerLogger.info({
						id: modifyOrder.orderItems[i].productId,
						product: modifyOrder.orderItems[i].productId,
						newQuantity: newTotalQuantity,
						oldQuantity: originalTotalQuantity,
						stockData,
						adjustStockData,
						allStockData,
					});

					// 1.1.3.4 Actualizar stock en DB
					for (let x = 0; x < allStockData.length; x++) {
						const stockData = allStockData[x];
						controllerLogger.info(
							`----------------Stock Modificado ${x + 1} ---------------`
						);
						controllerLogger.info({
							stockId: stockData.stockId,
							newValue: stockData.stock,
						});

						await Stock.findByIdAndUpdate(stockData.stockId, {
							stock: stockData.stock,
						});
					}
				}

				// 1.1.3 Si NO se modifico la cantidad de prod. NO modifico el stock
				if (originalTotalQuantity === newTotalQuantity) {
					orderItemsUpdate.push({
						...modifyOrder.orderItems[i],
					});
				}
			}
			// 2 Actualizo la orden en DB

			const dataUpdate = {
				...data,
				orderItems: orderItemsUpdate.filter((item) => item.totalQuantity > 0), // Borro los productos con cantidad comprada en 0
			};

			const order = await Order.findByIdAndUpdate(id, dataUpdate, {
				new: true,
			});

			return res.status(200).json({
				ok: true,
				status: 200,
				data: {
					order,
				},
			});
		}

		// --------------------------------------------------------------------
		// 2. Si no hay cambio en los productos
		const order = await Order.findByIdAndUpdate(id, data, { new: true });

		return res.status(200).json({
			ok: true,
			status: 200,
			data: {
				order,
			},
		});
	} catch (error) {
		console.log(error);
		logger.error(error);
		res.status(500).json({
			ok: false,
			status: 500,
			msg: error.message,
		});
	}
};

// ✔
const deleteOrder = async (req, res = response) => {
	try {
		// 1. Borramos la orden
		const { id } = req.params;
		const order = await Order.findByIdAndUpdate(
			id,
			{ state: false },
			{ new: true }
		);

		// 1.1 Quitamos la orden de las sesiones de caja asociadas
		await CashierSession.updateMany(
			{ $or: [{ localOrder: id }, { deliveryOrder: id }] },
			{ $pull: { localOrder: id, deliveryOrder: id } }
		);

		const orderItems = order?.orderItems;

		controllerLogger.info(
			`|||||||||||||||||||||||| DELETE Orden Id: ${id} |||||||||||||||||||||||||||||`
		);
		controllerLogger.info(`OrderItems`, orderItems);

		// 2. Devolvemos el stock de todos los productos
		for (let i = 0; i < orderItems.length; i++) {
			controllerLogger.info(`----------------Product ${i}------------------`);
			if (orderItems[i].stockData) {
				for (let x = 0; x < orderItems[i].stockData.length; x++) {
					if (orderItems[i].stockData[x].quantityModify) {
						const stockId = orderItems[i].stockData[x].stockId;

						const stock = await Stock.findById(stockId);

						const newStock =
							stock?.stock + orderItems[i]?.stockData[x]?.quantityModify;

						controllerLogger.info(
							`----------------Stock ${x}------------------`
						);
						controllerLogger.info({
							oldStock: stock?.stock,
							stockReturn: orderItems[i]?.stockData[x]?.quantityModify,
						});
						controllerLogger.info(`stock`, stock._doc);
						await Stock.findByIdAndUpdate(
							stockId,
							{ stock: newStock },
							{ new: true }
						);
					}
				}
			}
		}

		res.status(200).json({
			ok: true,
			status: 200,
			msg: 'Orden eliminada',
		});
	} catch (error) {
		console.log(error);
		logger.error(error);
		res.status(500).json({
			ok: false,
			status: 500,
			msg: error.message,
		});
	}
};

const getUserOrder = async (req, res = response) => {
	try {
		const { id } = req.params;
		const order = await Order.find({ userId: id, state: true })
			.populate('deliveryTruck')
			.populate('employee')
			.populate('deliveryZone');

		res.status(200).json({
			ok: true,
			status: 200,
			data: {
				order,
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
const getClientOrder = async (req, res = response) => {
	try {
		const { id } = req.params;
		const orders = await Order.find({ client: id, state: true })
			.populate('deliveryTruck')
			.populate('employee')
			.populate('deliveryZone')
			.sort({ createdAt: -1 });

		res.status(200).json({
			ok: true,
			status: 200,
			data: {
				orders,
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

const getOrdersToday = async (req, res = response) => {
	try {
		const jwt =
			req.cookies.jwt_dashboard ||
			req.cookies.jwt_tpv ||
			req.cookies.jwt_deliveryApp;
		const tokenData = getTokenData(jwt);
		const today = new Date();

		const from = new Date(
			today.getUTCFullYear(),
			today.getUTCMonth(),
			today.getUTCDate()
		);
		const to = new Date(
			today.getUTCFullYear(),
			today.getUTCMonth(),
			today.getUTCDate(),
			23,
			59,
			59,
			999
		);

		const query = {
			state: true,
			superUser: tokenData.UserInfo.superUser,
			$and: [{ deliveryDate: { $gte: from } }, { deliveryDate: { $lte: to } }],
		};

		const [total, orders] = await Promise.all([
			Order.countDocuments(query),
			Order.find(query)

				.populate('deliveryTruck')
				.populate('employee')
				.populate('deliveryZone'),
		]);

		res.status(200).json({
			ok: true,
			status: 200,
			total,
			from,
			to,
			data: {
				orders,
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
const getOrdersByDay = async (req, res = response) => {
	try {
		const { days } = req.params;
		const jwt =
			req.cookies.jwt_dashboard ||
			req.cookies.jwt_tpv ||
			req.cookies.jwt_deliveryApp;
		const tokenData = getTokenData(jwt);
		const orders = await Order.find({
			state: true,
			superUser: tokenData.UserInfo.superUser,
			deliveryDate: {
				$lt: new Date(),
				$gte: new Date(new Date().setDate(new Date().getDate() - +days)),
			},
		})
			.sort({ deliveryDate: 1 })
			.populate('deliveryTruck')
			.populate('employee')
			.populate('deliveryZone');

		res.status(200).json({
			ok: true,
			status: 200,
			total: orders.length,
			from: new Date(),
			to: new Date(new Date().setDate(new Date().getDate() - +days)),
			range: +days,
			data: {
				orders,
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

const getOrdersActives = async (req, res = response) => {
	try {
		const { limit = 1000, from = 0 } = req.query;
		const jwt =
			req.cookies.jwt_dashboard ||
			req.cookies.jwt_tpv ||
			req.cookies.jwt_deliveryApp;
		const tokenData = getTokenData(jwt);
		const query = {
			state: true,
			active: true,
			superUser: tokenData.UserInfo.superUser,
		};

		const [total, orders] = await Promise.all([
			Order.countDocuments(query),
			Order.find(query)
				.skip(Number(from))
				.limit(Number(limit))
				.populate('deliveryTruck')
				.populate('employee')
				.populate('deliveryZone'),
		]);

		res.status(200).json({
			ok: true,
			status: 200,
			total,
			data: {
				orders,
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

const getClientOrderDebt = async (req, res = response) => {
	try {
		const { id } = req.params;
		const { badDebt } = req.query;
		const jwt =
			req.cookies.jwt_dashboard ||
			req.cookies.jwt_tpv ||
			req.cookies.jwt_deliveryApp;
		const tokenData = getTokenData(jwt);

		const query = {
			state: true,
			client: id,
			paid: false,
			status: 'Entregado',
			superUser: tokenData.UserInfo.superUser,
		};

		if (badDebt === 'true') {
			query.badDebt = true;
		} else {
			query.badDebt = { $ne: true };
		}

		const orders = await Order.find(query);

		res.status(200).json({
			ok: true,
			status: 200,
			total: orders.length,
			data: {
				orders,
			},
		});
	} catch (error) {
		res.status(500).json({
			ok: false,
			status: 500,
			msg: error.message,
		});
	}
};
// ✔
const getOrdersCashier = async (req, res = response) => {
	try {
		const jwt =
			req.cookies.jwt_dashboard ||
			req.cookies.jwt_tpv ||
			req.cookies.jwt_deliveryApp;
		const tokenData = getTokenData(jwt);

		const orders = await Order.find({
			state: true,
			cashierMode: true,
			superUser: tokenData.UserInfo.superUser,
		})
			.populate('userId')
			.populate('client');

		const ordersWithStockAvailable = [];

		for (let i = 0; i < orders.length; i++) {
			const order = orders[i];

			const orderItemsWithStock = [];

			for (let x = 0; x < order.orderItems.length; x++) {
				const product = order.orderItems[x];

				const stock = await Stock.find({
					state: true,
					product: product.productId,
					stock: {
						$gt: 0,
					},
				});

				orderItemsWithStock.push({
					...product._doc,
					stockAvailable: stock,
				});
			}

			ordersWithStockAvailable.push({
				...order._doc,
				orderItems: orderItemsWithStock,
			});
		}

		res.status(200).json({
			ok: true,
			status: 200,
			data: {
				orders: ordersWithStockAvailable,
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

const putOrderSetInactiveAll = async (req, res = response) => {
	try {
		const jwt =
			req.cookies.jwt_dashboard ||
			req.cookies.jwt_tpv ||
			req.cookies.jwt_deliveryApp;
		const tokenData = getTokenData(jwt);

		await Order.updateMany(
			{ state: true, active: true, superUser: tokenData.UserInfo.superUser },
			{ $set: { active: false } }
		);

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

module.exports = {
	postOrder,
	getOrders,
	getOrder,
	putOrder,
	deleteOrder,
	getUserOrder,
	getClientOrder,
	getOrdersToday,
	getOrdersActives,
	getOrdersByDay,
	getOrdersPaginate,
	getClientOrderDebt,
	getOrdersCashier,
	putOrderSetInactiveAll,
};

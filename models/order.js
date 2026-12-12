const { Schema, model } = require('mongoose');

const OrderSchema = new Schema(
	{
		userCashier: { type: Schema.Types.ObjectId, ref: 'User', default: null }, // id del usuario cajero
		userSeller: { type: Schema.Types.ObjectId, ref: 'User', default: null }, // id del usuario vendedor
		client: { type: Schema.Types.ObjectId, ref: 'Client' },
		userId: { type: Schema.Types.ObjectId, ref: 'User' },
		receiptId: { type: String },

		cashierMode: { type: Boolean, default: false }, // true = enviado a caja

		orderItems: [
			{
				uniqueId: { type: String },
				productId: {
					type: Schema.Types.ObjectId,
					ref: 'Product',
					required: true,
				},
				name: { type: String, required: true },
				unit: { type: String },
				description: { type: String },
				img: { type: String },
				totalQuantity: { type: Number, required: true },
				totalPrice: { type: Number, required: true },
				unitPrice: { type: Number, required: true },
				originalUnitPrice: { type: Number },
				discountPercent: { type: Number, default: 0 },
				discountAmount: { type: Number, default: 0 },
				unitCost: { type: Number },
				stockId: { type: String, default: null },
				stockData: [
					{
						stockId: { type: String },
						quantityOriginal: { type: Number },
						quantityNew: { type: Number },
						quantityModify: { type: Number },
						unitCost: { type: Number },
						dateStock: { type: Date },
					},
				],
			},
		],

		shippingAddress: {
			addressId: { type: Schema.Types.ObjectId, ref: 'ClientAddress' },
			name: { type: String },
			lastName: { type: String },
			phone: { type: String },
			address: { type: String },
			flor: { type: String },
			department: { type: String },
			city: { type: String },
			province: { type: String },
			zip: { type: Number },
			lat: { type: Number },
			lng: { type: Number },
		},

		deliveryTruck: { type: Schema.Types.ObjectId, ref: 'DeliveryTruck' },
		employee: { type: Schema.Types.ObjectId, ref: 'Employee' },
		deliveryZone: { type: Schema.Types.ObjectId, ref: 'DeliveryZone' },
		numberOfItems: { type: Number, required: true },
		tax: { type: Number },
		subTotal: { type: Number, required: true },
		total: { type: Number, required: true },

		status: { type: String, default: 'Pendiente' }, // [ Pendiente, Entregado, Rechazado]
		active: { type: Boolean, default: false },

		commentary: { type: String },

		payment: {
			cash: { type: Number, default: 0 },
			transfer: { type: Number, default: 0 },
			debt: { type: Number, default: 0 },
		},

		paid: { type: Boolean, default: false },
		badDebt: { type: Boolean, default: false },
		discount: { type: Number, default: 0 },
		orderDiscountPercent: { type: Number, default: 0 },
		orderDiscountAmount: { type: Number, default: 0 },
		pointsUsed: { type: Number, default: 0 },
		pointsDiscount: { type: Number, default: 0 },

		deliveryDate: { type: Date },

		state: { type: Boolean, default: true },

		superUser: {
			type: Schema.Types.ObjectId,
			ref: 'SuperUser',
			required: true,
		},
	},
	{ timestamps: true }
);

module.exports = model('Order', OrderSchema);

/* TODO validar status */

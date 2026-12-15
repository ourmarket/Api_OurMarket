const mongoose = require('mongoose');

const ensureSystemRoles = async () => {
	try {
		const Role = require('../models/role');

		const systemRoles = [
			{
				role: 'SUPER_ADMIN_ROLE',
				es: 'Super Administrador',
				type: 'employee',
				level: 100,
				permissions: ['*'],
				state: true,
			},
			{
				role: 'CEO_ROLE',
				es: 'CEO',
				type: 'employee',
				level: 80,
				permissions: ['*'],
				state: true,
			},
		];

		for (const def of systemRoles) {
			const exists = await Role.findOne({ role: def.role });
			if (!exists) {
				await Role.create(def);
				console.log(`Rol ${def.role} inicializado`);
			} else if (exists.level !== def.level || exists.state === false) {
				exists.level = def.level;
				exists.state = true;
				await exists.save();
			}
		}

		// Sincronizar nivel jerárquico en roles base existentes
		await Role.updateMany({ role: 'ADMIN_ROLE' }, { $set: { level: 60 } });
		await Role.updateMany(
			{ $or: [{ role: 'CLIENT_ROLE' }, { type: 'client' }] },
			{ $set: { level: 0 } }
		);
	} catch (e) {
		console.error('Error al inicializar roles del sistema:', e);
	}
};

const dbConnection = async () => {
	try {
		await mongoose.connect(process.env.MONGODB_CNN);

		console.log('Base de datos online');
		await ensureSystemRoles();
	} catch (error) {
		console.log(error);
		throw new Error('Error a la hora de iniciar la base de datos');
	}
};

module.exports = {
	dbConnection,
};

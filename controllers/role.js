const { response } = require('express');
const { Role } = require('../models');
const { logger } = require('../helpers/logger');
const {
	CUSTOM_EMPLOYEE_DEFAULT_LEVEL,
	getRoleLevel,
	isSystemRole,
	isSuperAdminRoleCode,
	getForbiddenPermissionsForActor,
} = require('../helpers/roleHierarchy');

/*
Estos controladores gestionan roles y permisos con jerarquía estricta:
- SUPER_ADMIN_ROLE (100): acceso total global
- CEO_ROLE (80): acceso total a su tenant y negocios asociados
- ADMIN_ROLE (60): acceso total a su tenant local
- Roles personalizados (20) / Cliente (0)
Ningún rol puede ver/asignar/editar roles ni permisos superiores a su nivel.
*/

const getRoles = async (req, res = response) => {
	try {
		const { limit = 1000, from = 0 } = req.query;
		const actorLevel = getRoleLevel(req.role);
		const query = { state: { $ne: false } };

		const allRoles = await Role.find(query)
			.skip(Number(from))
			.limit(Number(limit));

		// Filtrar estrictamente: ningún rol puede listar roles superiores a su propio nivel
		const visibleRoles = allRoles
			.filter((r) => getRoleLevel(r) <= actorLevel)
			.map((r) => {
				const obj = r.toObject ? r.toObject() : r;
				return {
					...obj,
					level: getRoleLevel(obj),
					isSystem: isSystemRole(obj),
				};
			})
			.sort((a, b) => b.level - a.level);

		res.status(200).json({
			ok: true,
			status: 200,
			total: visibleRoles.length,
			data: {
				roles: visibleRoles,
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

const getRole = async (req, res = response) => {
	try {
		const { id } = req.params;
		const role = await Role.findById(id);

		if (!role) {
			return res.status(404).json({
				ok: false,
				status: 404,
				msg: 'Rol no encontrado',
			});
		}

		if (getRoleLevel(role) > getRoleLevel(req.role)) {
			return res.status(403).json({
				ok: false,
				status: 403,
				msg: 'No tiene permisos para consultar un rol superior a su nivel',
			});
		}

		res.status(200).json({
			ok: true,
			status: 200,
			data: {
				role: {
					...role.toObject(),
					level: getRoleLevel(role),
					isSystem: isSystemRole(role),
				},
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

const postRole = async (req, res = response) => {
	try {
		const { role: rawCode, es, type = 'employee', permissions = [] } = req.body;

		if (!es && !rawCode) {
			return res.status(400).json({
				ok: false,
				msg: 'El nombre del rol es obligatorio',
			});
		}

		let formattedRole = (rawCode || es).trim().toUpperCase().replace(/\s+/g, '_');
		if (!formattedRole.endsWith('_ROLE')) {
			formattedRole = `${formattedRole}_ROLE`;
		}

		if (isSystemRole(formattedRole)) {
			return res.status(403).json({
				ok: false,
				status: 403,
				msg: `El código "${formattedRole}" está reservado para un rol del sistema`,
			});
		}

		const forbiddenPerms = getForbiddenPermissionsForActor(req.role, permissions);
		if (forbiddenPerms.length > 0) {
			return res.status(403).json({
				ok: false,
				status: 403,
				msg: `No puede asignar permisos superiores a su nivel: ${forbiddenPerms.join(', ')}`,
			});
		}

		const roleDB = await Role.findOne({ role: formattedRole });
		if (roleDB) {
			return res.status(400).json({
				ok: false,
				msg: `El rol "${formattedRole}" ya existe`,
			});
		}

		const role = new Role({
			role: formattedRole,
			es: es ? es.trim() : formattedRole,
			type: type === 'client' ? 'client' : 'employee',
			level: type === 'client' ? 0 : CUSTOM_EMPLOYEE_DEFAULT_LEVEL,
			permissions: Array.isArray(permissions) ? permissions : [],
			state: true,
		});

		await role.save();

		res.status(200).json({
			ok: true,
			status: 200,
			data: {
				role: {
					...role.toObject(),
					level: getRoleLevel(role),
					isSystem: false,
				},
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

const putRole = async (req, res = response) => {
	try {
		const { id } = req.params;
		const { role: code, es, type, permissions, state } = req.body;

		const currentRole = await Role.findById(id);
		if (!currentRole) {
			return res.status(404).json({
				ok: false,
				status: 404,
				msg: 'Rol no encontrado',
			});
		}

		const actorLevel = getRoleLevel(req.role);
		const targetLevel = getRoleLevel(currentRole);
		const systemRole = isSystemRole(currentRole);

		// Ningún rol puede modificar un rol superior o igual (salvo Super Admin sobre nombres visibles)
		if (targetLevel > actorLevel) {
			return res.status(403).json({
				ok: false,
				status: 403,
				msg: 'No tiene permisos para modificar un rol superior a su nivel',
			});
		}

		if (systemRole) {
			if (!isSuperAdminRoleCode(req.role)) {
				return res.status(403).json({
					ok: false,
					status: 403,
					msg: 'Los roles base del sistema (Super Administrador, CEO, Administrador y Cliente) no pueden ser modificados por su nivel',
				});
			}

			// Incluso Super Admin solo puede ajustar el nombre visible de un rol del sistema, no su código/jerarquía
			const updateData = {};
			if (es !== undefined && String(es).trim()) {
				updateData.es = String(es).trim();
			}
			const role = await Role.findByIdAndUpdate(id, updateData, { new: true });
			return res.status(200).json({
				ok: true,
				status: 200,
				data: {
					role: {
						...role.toObject(),
						level: getRoleLevel(role),
						isSystem: true,
					},
				},
			});
		}

		// Validar techo de permisos al editar un rol personalizado
		if (permissions !== undefined) {
			const forbiddenPerms = getForbiddenPermissionsForActor(req.role, permissions);
			if (forbiddenPerms.length > 0) {
				return res.status(403).json({
					ok: false,
					status: 403,
					msg: `No puede asignar permisos superiores a su nivel: ${forbiddenPerms.join(', ')}`,
				});
			}
		}

		// Evitar renombrar código de un rol personalizado hacia un código de sistema reservado
		if (code !== undefined && isSystemRole(code)) {
			return res.status(403).json({
				ok: false,
				status: 403,
				msg: `El código "${code}" está reservado para un rol del sistema`,
			});
		}

		const updateData = {};
		if (es !== undefined) updateData.es = es;
		if (permissions !== undefined) updateData.permissions = permissions;
		if (state !== undefined) updateData.state = state;
		if (type !== undefined) updateData.type = type;
		if (code !== undefined) updateData.role = code;

		const role = await Role.findByIdAndUpdate(id, updateData, { new: true });

		res.status(200).json({
			ok: true,
			status: 200,
			data: {
				role: {
					...role.toObject(),
					level: getRoleLevel(role),
					isSystem: false,
				},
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

const deleteRole = async (req, res = response) => {
	try {
		const { id } = req.params;

		const currentRole = await Role.findById(id);
		if (!currentRole) {
			return res.status(404).json({
				ok: false,
				status: 404,
				msg: 'Rol no encontrado',
			});
		}

		if (isSystemRole(currentRole)) {
			return res.status(400).json({
				ok: false,
				status: 400,
				msg: 'Los roles de Super Administrador, CEO, Administrador y Cliente son del sistema y no pueden eliminarse',
			});
		}

		if (getRoleLevel(currentRole) >= getRoleLevel(req.role)) {
			return res.status(403).json({
				ok: false,
				status: 403,
				msg: 'No tiene permisos para eliminar un rol igual o superior a su nivel',
			});
		}

		await Role.findByIdAndUpdate(id, { state: false }, { new: true });

		res.status(200).json({
			ok: true,
			status: 200,
			msg: 'Rol eliminado con éxito',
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
	postRole,
	getRoles,
	getRole,
	putRole,
	deleteRole,
};

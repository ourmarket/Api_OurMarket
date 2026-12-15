const { response } = require('express');
const { ObjectId } = require('mongoose').Types;
const {
	SuperUser,
	User,
	Config,
	Role,
} = require('../models');
const bcryptjs = require('bcryptjs');
const { logger } = require('../helpers/logger');
const { getSuperUserFromRequest } = require('../helpers/getSuperUserFromRequest');
const { isSuperAdminRoleCode, isCeoOrAbove } = require('../helpers/roleHierarchy');

const LINKED_TENANT_SELECT =
	'_id clientId version superUserData.businessName superUserData.city superUserData.province state';

/**
 * Devuelve el conjunto de IDs de tenants permitidos para el actor:
 * - SUPER_ADMIN_ROLE: null (sin restricción, acceso global)
 * - CEO_ROLE: array con [ownSuperUserId, ...linkedTenants]
 * - Otros: array vacío (sin acceso al módulo de tenants)
 */
const getAllowedTenantIdsForActor = async (req) => {
	const { ownSuperUserId, role } = await getSuperUserFromRequest(req, {
		allowTenantOverride: false,
	});
	if (isSuperAdminRoleCode(role)) {
		return { isSuperAdmin: true, allowedIds: null, ownSuperUserId, role };
	}
	if (!isCeoOrAbove(role) || !ownSuperUserId) {
		return { isSuperAdmin: false, allowedIds: [], ownSuperUserId, role };
	}
	const ownTenant = await SuperUser.findById(ownSuperUserId).select('linkedTenants').lean();
	const allowedSet = new Set([String(ownSuperUserId)]);
	for (const lt of ownTenant?.linkedTenants || []) {
		allowedSet.add(String(lt));
	}
	return {
		isSuperAdmin: false,
		allowedIds: Array.from(allowedSet),
		ownSuperUserId: String(ownSuperUserId),
		role,
	};
};

const syncTenantLinksHelper = async (tenantId, newLinkedIds = [], reciprocal = true) => {
	const cleanId = String(tenantId);
	const uniqueNewIds = [
		...new Set(
			(Array.isArray(newLinkedIds) ? newLinkedIds : [])
				.map((id) => String(id))
				.filter((id) => ObjectId.isValid(id) && id !== cleanId)
		),
	];

	const targetTenant = await SuperUser.findById(cleanId);
	if (!targetTenant) return null;

	const oldIds = (targetTenant.linkedTenants || []).map((id) => String(id));
	targetTenant.linkedTenants = uniqueNewIds.map((id) => new ObjectId(id));
	await targetTenant.save();

	if (reciprocal) {
		const addedIds = uniqueNewIds.filter((id) => !oldIds.includes(id));
		const removedIds = oldIds.filter((id) => !uniqueNewIds.includes(id));

		if (addedIds.length > 0) {
			await SuperUser.updateMany(
				{ _id: { $in: addedIds.map((id) => new ObjectId(id)) } },
				{ $addToSet: { linkedTenants: new ObjectId(cleanId) } }
			);
		}

		if (removedIds.length > 0) {
			await SuperUser.updateMany(
				{ _id: { $in: removedIds.map((id) => new ObjectId(id)) } },
				{ $pull: { linkedTenants: new ObjectId(cleanId) } }
			);
		}
	}

	return SuperUser.findById(cleanId).populate('linkedTenants', LINKED_TENANT_SELECT);
};

/**
 * Obtener todos los tenants (superUsers)
 * Query params: limit, from, state ('all', 'true', 'false'), search
 */
const getSuperUsers = async (req, res = response) => {
	try {
		const { limit = 1000, from = 0, state, search } = req.query;
		const { isSuperAdmin, allowedIds } = await getAllowedTenantIdsForActor(req);
		const query = {};

		if (!isSuperAdmin) {
			query._id = { $in: allowedIds.map((id) => new ObjectId(id)) };
		}

		if (state !== undefined && state !== '' && state !== 'all') {
			query.state = state === 'true' || state === true;
		}

		if (search && search.trim() !== '') {
			const regex = new RegExp(search.trim(), 'i');
			query.$or = [
				{ clientId: regex },
				{ 'superUserData.businessName': regex },
				{ 'superUserData.name': regex },
				{ 'superUserData.lastName': regex },
				{ 'superUserData.phone': regex },
				{ 'superUserData.city': regex },
			];
		}

		const [total, superUsers] = await Promise.all([
			SuperUser.countDocuments(query),
			SuperUser.find(query)
				.populate('linkedTenants', LINKED_TENANT_SELECT)
				.sort({ createdAt: -1 })
				.skip(Number(from))
				.limit(Number(limit)),
		]);

		// Buscar usuarios administradores asociados a cada tenant (estrictamente con rol ADMIN_ROLE o tipo empleado)
		const adminRole = await Role.findOne({ role: 'ADMIN_ROLE' });
		const adminRoleId = adminRole?._id || '636a631dc2e277ca644463ff';

		const superUsersWithAdmin = await Promise.all(
			superUsers.map(async (su) => {
				const admins = await User.find({
					superUser: su._id,
					role: adminRoleId,
					state: true,
				})
					.select('name lastName email phone role')
					.populate('role', 'role es');

				const ownerName = (su.superUserData?.name || '').trim().toLowerCase();
				const ownerLastName = (su.superUserData?.lastName || '').trim().toLowerCase();
				let primaryAdmin = null;

				if (admins.length > 0) {
					primaryAdmin =
						admins.find(
							(a) =>
								(ownerName && a.name?.toLowerCase().includes(ownerName)) ||
								(ownerLastName && a.lastName?.toLowerCase().includes(ownerLastName))
						) || admins[0];
				}

				const suObj = su.toJSON();
				return {
					...suObj,
					state: su.state,
					adminUser: primaryAdmin || null,
					adminUsers: admins,
				};
			})
		);

		return res.status(200).json({
			ok: true,
			status: 200,
			total,
			superUsers: superUsersWithAdmin,
			data: {
				total,
				superUsers: superUsersWithAdmin,
			},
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

/**
 * Obtener un tenant por ID
 */
const getSuperUser = async (req, res = response) => {
	try {
		const { id } = req.params;
		const { isSuperAdmin, allowedIds } = await getAllowedTenantIdsForActor(req);
		if (!isSuperAdmin && !allowedIds.includes(String(id))) {
			return res.status(403).json({
				ok: false,
				status: 403,
				msg: 'No tiene permisos para acceder a este tenant',
			});
		}

		const superUser = await SuperUser.findById(id).populate(
			'linkedTenants',
			LINKED_TENANT_SELECT
		);

		if (!superUser) {
			return res.status(404).json({
				ok: false,
				status: 404,
				msg: 'Tenant / SuperUser no encontrado',
			});
		}

		const adminRole = await Role.findOne({ role: 'ADMIN_ROLE' });
		const adminRoleId = adminRole?._id || '636a631dc2e277ca644463ff';

		// Buscar exclusivamente los usuarios con rol de administrador (ADMIN_ROLE) de este tenant
		const [admins, config] = await Promise.all([
			User.find({
				superUser: id,
				role: adminRoleId,
				state: true,
			})
				.select('-password -refreshToken')
				.populate('role', 'role es'),
			Config.findOne({ superUser: id }),
		]);

		// Priorizar al admin cuyo nombre coincida con el titular del tenant
		const ownerName = (superUser.superUserData?.name || '').trim().toLowerCase();
		const ownerLastName = (superUser.superUserData?.lastName || '').trim().toLowerCase();
		let primaryAdmin = null;

		if (admins.length > 0) {
			primaryAdmin =
				admins.find(
					(a) =>
						(ownerName && a.name?.toLowerCase().includes(ownerName)) ||
						(ownerLastName && a.lastName?.toLowerCase().includes(ownerLastName))
				) || admins[0];
		}

		const superUserWithState = {
			...superUser.toJSON(),
			state: superUser.state,
		};

		return res.status(200).json({
			ok: true,
			status: 200,
			superUser: superUserWithState,
			adminUser: primaryAdmin || null,
			adminUsers: admins,
			config,
			data: {
				superUser: superUserWithState,
				adminUser: primaryAdmin || null,
				adminUsers: admins,
				config,
			},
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

/**
 * Crear un nuevo tenant (superUser) con su usuario administrador inicial y configuración
 */
const postSuperUser = async (req, res = response) => {
	let superUserId = null;
	let userAdminId = null;
	let configId = null;

	try {
		const { superUser, config = {}, userAdmin } = req.body;

		if (!superUser || !superUser.clientId || !superUser.superUserData?.businessName) {
			return res.status(400).json({
				ok: false,
				msg: 'El identificador (clientId) y la razón social (businessName) son obligatorios',
			});
		}

		if (!userAdmin || !userAdmin.email || !userAdmin.password) {
			return res.status(400).json({
				ok: false,
				msg: 'El email y la contraseña para el usuario administrador del tenant son obligatorios',
			});
		}

		// Sanitizar y validar clientId único
		const cleanClientId = superUser.clientId.trim().toLowerCase().replace(/\s+/g, '_');
		const superUserDB = await SuperUser.findOne({ clientId: cleanClientId });

		if (superUserDB) {
			return res.status(400).json({
				ok: false,
				msg: `El tenant con Id "${cleanClientId}" ya existe`,
			});
		}

		// 1. Crear el superUsuario
		const dataSuperUser = {
			...superUser,
			clientId: cleanClientId,
			version: superUser.version || 'full',
			state: true,
		};

		const newSuperUser = new SuperUser(dataSuperUser);
		superUserId = newSuperUser._id;

		// 2. Crear el administrador del tenant
		const email = userAdmin.email.trim().toLowerCase();
		const findEmail = await User.findOne({ email });

		if (findEmail) {
			logger.error(`El email ${email} ya está registrado`);
			return res.status(400).json({
				ok: false,
				msg: `El email "${email}" ya se encuentra registrado`,
			});
		}

		// Buscar el rol ADMIN_ROLE en la base de datos
		let adminRole = await Role.findOne({ role: 'ADMIN_ROLE' });
		if (!adminRole) {
			adminRole = await Role.findOne({ role: process.env.ADMIN_ROLE });
		}
		const adminRoleId = adminRole?._id || '636a631dc2e277ca644463ff';

		const salt = bcryptjs.genSaltSync();
		const newPassword = bcryptjs.hashSync(userAdmin.password, salt);

		const dataUserAdmin = {
			name: userAdmin.name || superUser.superUserData?.name || '',
			lastName: userAdmin.lastName || superUser.superUserData?.lastName || '',
			phone: userAdmin.phone || superUser.superUserData?.phone || '',
			email,
			password: newPassword,
			role: userAdmin.role || adminRoleId,
			verified: true,
			state: true,
			superUser: newSuperUser._id,
		};

		const newUserAdmin = new User(dataUserAdmin);
		userAdminId = newUserAdmin._id;

		// 3. Crear la configuración inicial
		const dataConfig = {
			...config,
			superUser: newSuperUser._id,
		};

		const newConfig = new Config(dataConfig);
		configId = newConfig._id;

		// 4. Guardar todo en base de datos
		await newSuperUser.save();
		await newUserAdmin.save();
		await newConfig.save();

		return res.status(201).json({
			ok: true,
			status: 201,
			msg: 'Tenant y administrador creados exitosamente',
			superUser: newSuperUser,
			userAdmin: newUserAdmin,
			config: newConfig,
			data: {
				superUser: newSuperUser,
				userAdmin: newUserAdmin,
				config: newConfig,
			},
		});
	} catch (error) {
		// Rollback si ocurre algún error
		if (superUserId) {
			await SuperUser.deleteOne({ _id: superUserId });
		}
		if (userAdminId) {
			await User.deleteOne({ _id: userAdminId });
		}
		if (configId) {
			await Config.deleteOne({ _id: configId });
		}

		logger.error(error);
		return res.status(500).json({
			ok: false,
			status: 500,
			msg: error.message,
		});
	}
};

/**
 * Actualizar tenant existente
 */
const putSuperUser = async (req, res = response) => {
	try {
		const { id } = req.params;
		const { isSuperAdmin, allowedIds } = await getAllowedTenantIdsForActor(req);
		if (!isSuperAdmin && !allowedIds.includes(String(id))) {
			return res.status(403).json({
				ok: false,
				status: 403,
				msg: 'No tiene permisos para editar este tenant',
			});
		}

		const {
			clientId,
			version,
			superUserData,
			state,
			userAdmin,
			linkedTenants,
			reciprocalLinks = true,
		} = req.body;

		const currentSuperUser = await SuperUser.findById(id);
		if (!currentSuperUser) {
			return res.status(404).json({
				ok: false,
				status: 404,
				msg: 'Tenant no encontrado',
			});
		}

		// Si cambia el clientId, verificar que no esté ocupado
		if (clientId && clientId !== currentSuperUser.clientId) {
			const cleanClientId = clientId.trim().toLowerCase().replace(/\s+/g, '_');
			const existing = await SuperUser.findOne({
				clientId: cleanClientId,
				_id: { $ne: id },
			});
			if (existing) {
				return res.status(400).json({
					ok: false,
					msg: `El Id "${cleanClientId}" ya está siendo utilizado por otro tenant`,
				});
			}
			currentSuperUser.clientId = cleanClientId;
		}

		if (version !== undefined) {
			currentSuperUser.version = version;
		}

		if (state !== undefined && isSuperAdmin) {
			currentSuperUser.state = Boolean(state);
		}

		if (superUserData) {
			currentSuperUser.superUserData = {
				...(currentSuperUser.superUserData?.toObject?.() || currentSuperUser.superUserData),
				...superUserData,
			};
		}

		await currentSuperUser.save();

		if (Array.isArray(linkedTenants)) {
			const safeLinked = isSuperAdmin
				? linkedTenants
				: linkedTenants.filter((ltId) => allowedIds.includes(String(ltId)));
			await syncTenantLinksHelper(id, safeLinked, Boolean(reciprocalLinks));
		}

		// Si se enviaron datos para actualizar el usuario administrador del tenant
		if (userAdmin) {
			const updateAdminData = {};
			if (userAdmin.name) updateAdminData.name = userAdmin.name;
			if (userAdmin.lastName) updateAdminData.lastName = userAdmin.lastName;
			if (userAdmin.phone) updateAdminData.phone = userAdmin.phone;
			if (userAdmin.email) updateAdminData.email = userAdmin.email.toLowerCase();
			if (userAdmin.password) {
				const salt = bcryptjs.genSaltSync();
				updateAdminData.password = bcryptjs.hashSync(userAdmin.password, salt);
			}

			if (userAdmin.id) {
				await User.findOneAndUpdate(
					{ _id: userAdmin.id, superUser: id },
					updateAdminData
				);
			} else {
				// Buscar admin con ADMIN_ROLE para este superUser (nunca un cliente)
				const adminRole = await Role.findOne({ role: 'ADMIN_ROLE' });
				const adminRoleId = adminRole?._id || '636a631dc2e277ca644463ff';

				await User.findOneAndUpdate(
					{ superUser: id, role: adminRoleId, state: true },
					updateAdminData
				);
			}
		}

		return res.status(200).json({
			ok: true,
			status: 200,
			msg: 'Tenant actualizado con éxito',
			superUser: currentSuperUser,
			data: {
				superUser: currentSuperUser,
			},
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

/**
 * Alternar estado (activo / inactivo) o eliminar tenant
 */
const deleteSuperUser = async (req, res = response) => {
	try {
		const { id } = req.params;
		const currentSuperUser = await SuperUser.findById(id);

		if (!currentSuperUser) {
			return res.status(404).json({
				ok: false,
				status: 404,
				msg: 'Tenant no encontrado',
			});
		}

		// Toggle state
		currentSuperUser.state = !currentSuperUser.state;
		await currentSuperUser.save();

		return res.status(200).json({
			ok: true,
			status: 200,
			msg: currentSuperUser.state ? 'Tenant activado exitosamente' : 'Tenant desactivado exitosamente',
			superUser: currentSuperUser,
			data: {
				superUser: currentSuperUser,
			},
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

/**
 * Obtener el tenant actual del usuario autenticado y todos sus negocios vinculados
 * GET /api/superUser/linked/me (disponible para cualquier usuario autenticado del dashboard)
 */
const getMyLinkedTenants = async (req, res = response) => {
	try {
		const { ownSuperUserId, role } = await getSuperUserFromRequest(req, {
			allowTenantOverride: false,
		});

		if (!ownSuperUserId) {
			return res.status(401).json({
				ok: false,
				status: 401,
				msg: 'SuperUser no autenticado',
			});
		}

		const ownTenant = await SuperUser.findById(ownSuperUserId)
			.populate('linkedTenants', LINKED_TENANT_SELECT)
			.lean();

		if (!ownTenant) {
			return res.status(404).json({
				ok: false,
				status: 404,
				msg: 'Tenant actual no encontrado',
			});
		}

		const formatTenant = (t, isOwn = false) => ({
			_id: String(t._id),
			clientId: t.clientId || '',
			version: t.version || 'dr',
			businessName: t.superUserData?.businessName || t.clientId || 'Sin nombre',
			city: t.superUserData?.city || '',
			province: t.superUserData?.province || '',
			state: t.state !== false,
			isOwn,
		});

		const currentTenant = formatTenant(ownTenant, true);
		const canSeeLinkedTenants = isCeoOrAbove(role);
		const seenIds = new Set([currentTenant._id]);
		const linkedTenants = [];

		if (canSeeLinkedTenants) {
			for (const lt of ownTenant.linkedTenants || []) {
				if (!lt || !lt._id) continue;
				const idStr = String(lt._id);
				if (seenIds.has(idStr)) continue;
				if (lt.state === false) continue;
				seenIds.add(idStr);
				linkedTenants.push(formatTenant(lt, false));
			}
		}

		const tenants = [currentTenant, ...linkedTenants];

		return res.status(200).json({
			ok: true,
			status: 200,
			data: {
				currentTenant,
				linkedTenants,
				tenants,
			},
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

/**
 * Vincular un grupo de tenants entre sí (ej. tenant 1, 3 y 5)
 * PUT /api/superUser/link-group
 * Body: { tenantIds: [id1, id2, id3] }
 */
const linkTenantsGroup = async (req, res = response) => {
	try {
		const { tenantIds = [] } = req.body;
		const { isSuperAdmin, allowedIds } = await getAllowedTenantIdsForActor(req);

		const uniqueIds = [
			...new Set(
				(Array.isArray(tenantIds) ? tenantIds : [])
					.map((id) => String(id))
					.filter((id) => ObjectId.isValid(id))
			),
		];

		if (uniqueIds.length < 2) {
			return res.status(400).json({
				ok: false,
				status: 400,
				msg: 'Debe seleccionar al menos 2 tenants para vincular',
			});
		}

		if (!isSuperAdmin) {
			const unauthorized = uniqueIds.filter((id) => !allowedIds.includes(id));
			if (unauthorized.length > 0) {
				return res.status(403).json({
					ok: false,
					status: 403,
					msg: 'Como CEO solo puede gestionar vínculos entre sus negocios asociados',
				});
			}
		}

		const existingTenants = await SuperUser.find({
			_id: { $in: uniqueIds.map((id) => new ObjectId(id)) },
		}).select('_id');

		if (existingTenants.length < 2) {
			return res.status(404).json({
				ok: false,
				status: 404,
				msg: 'Algunos tenants seleccionados no existen',
			});
		}

		const validIds = existingTenants.map((t) => String(t._id));

		await Promise.all(
			validIds.map((id) => {
				const others = validIds
					.filter((otherId) => otherId !== id)
					.map((otherId) => new ObjectId(otherId));
				return SuperUser.updateOne(
					{ _id: new ObjectId(id) },
					{ $addToSet: { linkedTenants: { $each: others } } }
				);
			})
		);

		return res.status(200).json({
			ok: true,
			status: 200,
			msg: `Se vincularon ${validIds.length} negocios correctamente entre sí`,
			data: {
				linkedCount: validIds.length,
				tenantIds: validIds,
			},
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

/**
 * Actualizar los negocios vinculados de un tenant específico
 * PUT /api/superUser/:id/links
 * Body: { linkedTenants: [id2, id3], reciprocal: true }
 */
const updateTenantLinks = async (req, res = response) => {
	try {
		const { id } = req.params;
		const { linkedTenants = [], reciprocal = true } = req.body;
		const { isSuperAdmin, allowedIds } = await getAllowedTenantIdsForActor(req);

		if (!ObjectId.isValid(id)) {
			return res.status(400).json({
				ok: false,
				status: 400,
				msg: 'ID de tenant inválido',
			});
		}

		if (!isSuperAdmin) {
			if (!allowedIds.includes(String(id))) {
				return res.status(403).json({
					ok: false,
					status: 403,
					msg: 'No tiene permisos para modificar los vínculos de este negocio',
				});
			}
			const unauthorizedTargets = (Array.isArray(linkedTenants) ? linkedTenants : []).filter(
				(ltId) => !allowedIds.includes(String(ltId))
			);
			if (unauthorizedTargets.length > 0) {
				return res.status(403).json({
					ok: false,
					status: 403,
					msg: 'Como CEO solo puede vincular negocios que pertenecen a su grupo asociado',
				});
			}
		}

		const updated = await syncTenantLinksHelper(id, linkedTenants, Boolean(reciprocal));

		if (!updated) {
			return res.status(404).json({
				ok: false,
				status: 404,
				msg: 'Tenant no encontrado',
			});
		}

		return res.status(200).json({
			ok: true,
			status: 200,
			msg: 'Vínculos actualizados correctamente',
			superUser: updated,
			data: {
				superUser: updated,
			},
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
	postSuperUser,
	getSuperUsers,
	getSuperUser,
	putSuperUser,
	deleteSuperUser,
	getMyLinkedTenants,
	linkTenantsGroup,
	updateTenantLinks,
};

const { response, request } = require('express');
const bcryptjs = require('bcryptjs');
const { getToken, getTokenData } = require('../helpers');
const { getSuperUserFromRequest } = require('../helpers/getSuperUserFromRequest');
const {
	canAssignRole,
	canManageUser,
	isAdminOrAbove,
	isCeoOrAbove,
	isSuperAdminRoleCode,
} = require('../helpers/roleHierarchy');
const { User, Role, SuperUser } = require('../models');
const { v4: uuidv4 } = require('uuid');
const { sendEmail } = require('../config/nodemailer');
const { getEmailTemplate } = require('../template/emailTemplate');
const { logger } = require('../helpers/logger');

const isTenantWithinActorScope = async (actorRole, ownSuperUserId, targetSuperUserId) => {
	if (!targetSuperUserId) return true;
	if (isSuperAdminRoleCode(actorRole)) return true;
	if (!ownSuperUserId) return false;

	const ownId = String(ownSuperUserId);
	const targetId = String(targetSuperUserId);
	if (ownId === targetId) return true;

	if (isCeoOrAbove(actorRole)) {
		const ownTenant = await SuperUser.findById(ownId).select('linkedTenants');
		const linkedIds = (ownTenant?.linkedTenants || []).map((id) => String(id));
		return linkedIds.includes(targetId);
	}

	return false;
};
/* 
superUser en la creación de un nuevo usuario debe enviarse a traves del cliente, 
dentro de los datos enviados via POST.
*/

const getUsers = async (req = request, res = response) => {
	try {
		const { superUserId, forbidden } = await getSuperUserFromRequest(req);
		if (forbidden) {
			return res.status(403).json({
				ok: false,
				status: 403,
				msg: 'No tiene permiso para consultar usuarios de este negocio',
			});
		}
		if (!superUserId) {
			return res.status(401).json({
				ok: false,
				status: 401,
				msg: 'SuperUser no autenticado',
			});
		}

		const users = await User.find({
			state: true,
			superUser: superUserId,
		}).populate('role', ['role', 'type', 'es', 'level']);

		res.status(200).json({
			ok: true,
			status: 200,
			data: {
				total: users.length,
				users,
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

const getUser = async (req, res = response) => {
	try {
		const { id } = req.params;
		const user = await User.findById(id);

		res.status(200).json({
			ok: true,
			status: 200,
			data: {
				user,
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

const postUser = async (req, res = response) => {
	try {
		const { state, password, email, ...body } = req.body;

		// Validar jerarquía de roles y alcance de tenant (evitar escalación de privilegios)
		const actor = await getSuperUserFromRequest(req, { allowTenantOverride: false });
		const targetRoleDoc = body.role ? await Role.findById(body.role) : null;
		const isBootstrapAdminRoute = req.originalUrl?.includes('/user/admin');

		if (actor.userId && actor.role) {
			if (targetRoleDoc && !canAssignRole(actor.role, targetRoleDoc)) {
				return res.status(403).json({
					ok: false,
					status: 403,
					msg: `No tiene permisos para crear un usuario con rol superior a su nivel (${targetRoleDoc.es || targetRoleDoc.role})`,
				});
			}

			if (body.superUser) {
				const allowedTenant = await isTenantWithinActorScope(
					actor.role,
					actor.ownSuperUserId,
					body.superUser
				);
				if (!allowedTenant) {
					return res.status(403).json({
						ok: false,
						status: 403,
						msg: 'No tiene permisos para crear usuarios en un negocio fuera de su alcance',
					});
				}
			}
		} else if (!isBootstrapAdminRoute && targetRoleDoc && isAdminOrAbove(targetRoleDoc)) {
			return res.status(403).json({
				ok: false,
				status: 403,
				msg: 'No está permitido registrar usuarios administrativos sin autenticación',
			});
		}

		const salt = bcryptjs.genSaltSync();
		const newPassword = bcryptjs.hashSync(password, salt);

		// Generar el código
		const code = uuidv4();

		const data = {
			...body,
			email,
			password: newPassword,
			verifiedCode: code,
		};

		// Crear un nuevo usuario
		const user = new User(data);

		// Generar token

		const token = await getToken({ email, code });

		// Obtener un template
		const url = `${process.env.BASE_URL}/user/verify/${token}`;
		const template = getEmailTemplate(body.name, url);

		// Enviar el email

		await sendEmail(email, 'Confirma email, Distribuidora Ringo', template);

		// Guardar en BD
		await user.save();

		res.status(200).json({
			ok: true,
			status: 200,
			msg: 'Usuario registrado correctamente',
			data: {
				id: user._id,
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

const putUser = async (req, res = response) => {
	try {
		const { id } = req.params;
		const { _id, password, google, superUser: bodySuperUser, ...resto } = req.body;

		const actorRole = req.role;
		const actorUserId = req.user ? String(req.user) : null;
		const actorOwnSuperUser = req.superUser ? String(req.superUser) : null;

		const targetUser = await User.findById(id).populate('role');
		if (!targetUser) {
			return res.status(404).json({
				ok: false,
				status: 404,
				msg: 'Usuario no encontrado',
			});
		}

		// Validar alcance de tenant
		const allowedTenant = await isTenantWithinActorScope(
			actorRole,
			actorOwnSuperUser,
			targetUser.superUser
		);
		if (!allowedTenant) {
			return res.status(403).json({
				ok: false,
				status: 403,
				msg: 'No tiene permisos para modificar usuarios de otro negocio',
			});
		}

		// No se puede modificar a un usuario con rol superior al propio
		const isSelf = actorUserId && String(targetUser._id) === actorUserId;
		if (!isSelf && !canManageUser(actorRole, targetUser.role)) {
			return res.status(403).json({
				ok: false,
				status: 403,
				msg: `No tiene permisos para modificar a un usuario con rol superior (${targetUser.role?.es || targetUser.role?.role})`,
			});
		}

		// Si intenta asignar o cambiar el rol, validar estrictamente la jerarquía (anti-escalación)
		if (resto.role) {
			const newRoleDoc = await Role.findById(resto.role);
			if (!newRoleDoc) {
				return res.status(400).json({
					ok: false,
					status: 400,
					msg: 'El rol seleccionado no existe',
				});
			}

			if (!canAssignRole(actorRole, newRoleDoc)) {
				return res.status(403).json({
					ok: false,
					status: 403,
					msg: `Acción denegada: no puede asignar un rol superior a su nivel (${newRoleDoc.es || newRoleDoc.role})`,
				});
			}
		}

		if (bodySuperUser && isSuperAdminRoleCode(actorRole)) {
			resto.superUser = bodySuperUser;
		}

		if (password) {
			// Encriptar la contraseña
			const salt = bcryptjs.genSaltSync();
			resto.password = bcryptjs.hashSync(password, salt);
		}

		const user = await User.findByIdAndUpdate(id, resto, { new: true });

		res.status(200).json({
			ok: true,
			status: 200,
			data: {
				user,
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
const patchUser = async (req, res = response) => {
	try {
		const { id } = req.params;
		const { _id, password, google, email, superUser: bodySuperUser, ...resto } = req.body;

		const actorRole = req.role;
		const actorUserId = req.user ? String(req.user) : null;
		const actorOwnSuperUser = req.superUser ? String(req.superUser) : null;

		const targetUser = await User.findById(id).populate('role');
		if (!targetUser) {
			return res.status(404).json({
				ok: false,
				status: 404,
				msg: 'Usuario no encontrado',
			});
		}

		const allowedTenant = await isTenantWithinActorScope(
			actorRole,
			actorOwnSuperUser,
			targetUser.superUser
		);
		if (!allowedTenant) {
			return res.status(403).json({
				ok: false,
				status: 403,
				msg: 'No tiene permisos para modificar usuarios de otro negocio',
			});
		}

		const isSelf = actorUserId && String(targetUser._id) === actorUserId;
		if (!isSelf && !canManageUser(actorRole, targetUser.role)) {
			return res.status(403).json({
				ok: false,
				status: 403,
				msg: `No tiene permisos para modificar a un usuario con rol superior (${targetUser.role?.es || targetUser.role?.role})`,
			});
		}

		if (resto.role) {
			const newRoleDoc = await Role.findById(resto.role);
			if (!newRoleDoc) {
				return res.status(400).json({
					ok: false,
					status: 400,
					msg: 'El rol seleccionado no existe',
				});
			}
			if (!canAssignRole(actorRole, newRoleDoc)) {
				return res.status(403).json({
					ok: false,
					status: 403,
					msg: `Acción denegada: no puede asignar un rol superior a su nivel (${newRoleDoc.es || newRoleDoc.role})`,
				});
			}
		}

		if (bodySuperUser && isSuperAdminRoleCode(actorRole)) {
			resto.superUser = bodySuperUser;
		}

		if (password) {
			// Encriptar la contraseña
			const salt = bcryptjs.genSaltSync();
			resto.password = bcryptjs.hashSync(password, salt);
		}

		const user = await User.findByIdAndUpdate(id, resto, { new: true });

		res.status(200).json({
			ok: true,
			status: 200,
			data: {
				user,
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

const deleteUser = async (req, res = response) => {
	try {
		const { id } = req.params;
		const actorRole = req.role;
		const actorOwnSuperUser = req.superUser ? String(req.superUser) : null;

		const targetUser = await User.findById(id).populate('role');
		if (!targetUser) {
			return res.status(404).json({
				ok: false,
				status: 404,
				msg: 'Usuario no encontrado',
			});
		}

		const allowedTenant = await isTenantWithinActorScope(
			actorRole,
			actorOwnSuperUser,
			targetUser.superUser
		);
		if (!allowedTenant) {
			return res.status(403).json({
				ok: false,
				status: 403,
				msg: 'No tiene permisos para eliminar usuarios de otro negocio',
			});
		}

		if (!canManageUser(actorRole, targetUser.role)) {
			return res.status(403).json({
				ok: false,
				status: 403,
				msg: `No tiene permisos para eliminar a un usuario con rol superior (${targetUser.role?.es || targetUser.role?.role})`,
			});
		}

		await User.findByIdAndUpdate(id, { state: false });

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
const getUserVerify = async (req, res = response) => {
	try {
		// Obtener el token
		const { token } = req.params;

		// Verificar la data
		const data = await getTokenData(token);

		if (data === null) {
			return res.json({
				success: false,
				msg: 'Error al obtener data',
			});
		}

		const { email, code } = data.data;

		// Verificar existencia del usuario
		const user = (await User.findOne({ email })) || null;

		if (user === null) {
			return res.status(401).json({
				ok: false,
				msg: 'Usuario no existe',
			});
		}

		// Verificar el código
		if (code !== user.verifiedCode) {
			return res.redirect('/error.html');
		}

		// Actualizar usuario
		user.verified = true;
		await user.save();

		return res.redirect('/confirm.html');
	} catch (error) {
		logger.error(error);
		return res.json({
			success: false,
			msg: 'Error al confirmar usuario',
		});
	}
};

const putUserChangePassword = async (req, res = response) => {
	try {
		const { id } = req.params;
		const { password, newPassword } = req.body;

		const user = await User.findById(id);

		if (!bcryptjs.compareSync(password, user.password)) {
			return res.status(400).json({
				ok: false,
				status: 400,
				msg: 'La contraseña ingresada no es correcta',
			});
		}

		const salt = bcryptjs.genSaltSync();
		user.password = bcryptjs.hashSync(newPassword, salt);

		await User.findByIdAndUpdate(id, user, {
			new: true,
		});

		res.status(200).json({
			ok: true,
			status: 200,
			msg: 'Contraseña cambiada correctamente',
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
	getUsers,
	getUser,
	postUser,
	putUser,
	deleteUser,
	patchUser,
	getUserVerify,
	putUserChangePassword,
};

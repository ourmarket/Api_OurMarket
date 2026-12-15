const { response } = require('express');
const {
	isAdminOrAbove,
	isCeoOrAbove,
	isSuperAdminRoleCode,
} = require('../helpers/roleHierarchy');

const isAdminRole = async (req, res = response, next) => {
	if (!req.user) {
		return res.status(500).json({
			msg: 'Se quiere verificar el role sin validar el token primero',
		});
	}

	const role = req.role;

	if (!isAdminOrAbove(role)) {
		return res.status(403).json({
			ok: false,
			msg: `No tiene permisos administrativos - Rol actual: ${role}`,
		});
	}

	next();
};

const isCeoOrSuperAdminRole = async (req, res = response, next) => {
	if (!req.user) {
		return res.status(500).json({
			ok: false,
			msg: 'Se quiere verificar el role sin validar el token primero',
		});
	}

	const role = req.role;

	if (!isCeoOrAbove(role)) {
		return res.status(403).json({
			ok: false,
			msg: 'Acceso denegado: Se requiere rol de CEO o Super Administrador',
		});
	}

	next();
};

const isSuperAdminRole = async (req, res = response, next) => {
	if (!req.user) {
		return res.status(500).json({
			ok: false,
			msg: 'Se quiere verificar el role sin validar el token primero',
		});
	}

	const role = req.role;

	if (!isSuperAdminRoleCode(role)) {
		return res.status(403).json({
			ok: false,
			msg: 'Acceso denegado: Se requiere rol de Super Administrador del sistema',
		});
	}

	next();
};

const haveRole = (...roles) => {
	return (req, res = response, next) => {
		if (!req.user) {
			return res.status(500).json({
				msg: 'Se quiere verificar el role sin validar el token primero',
			});
		}

		const currentRole = req.role || req.user?.rol;
		if (!roles.includes(currentRole)) {
			return res.status(403).json({
				ok: false,
				msg: `El servicio requiere uno de estos roles: ${roles.join(', ')}`,
			});
		}

		next();
	};
};

module.exports = {
	isAdminRole,
	isCeoOrSuperAdminRole,
	isSuperAdminRole,
	haveRole,
};

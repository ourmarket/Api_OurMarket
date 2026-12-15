const ROLE_CODES = {
	SUPER_ADMIN: 'SUPER_ADMIN_ROLE',
	CEO: 'CEO_ROLE',
	ADMIN: 'ADMIN_ROLE',
	CLIENT: 'CLIENT_ROLE',
};

const ROLE_LEVELS = {
	SUPER_ADMIN_ROLE: 100,
	CEO_ROLE: 80,
	ADMIN_ROLE: 60,
	CLIENT_ROLE: 0,
};

const CUSTOM_EMPLOYEE_DEFAULT_LEVEL = 20;

const SUPER_ADMIN_ONLY_PERMISSIONS = ['*', 'tenants.nuevo'];
const CEO_ONLY_PERMISSIONS = ['tenants', 'tenants.lista', 'tenants.editar'];

const normalizeRoleCode = (roleOrCode) => {
	if (!roleOrCode) return '';
	if (typeof roleOrCode === 'string') return roleOrCode.trim();
	if (typeof roleOrCode === 'object') {
		return String(roleOrCode.role || '').trim();
	}
	return '';
};

const getRoleLevel = (roleOrCode) => {
	const code = normalizeRoleCode(roleOrCode);
	const type =
		typeof roleOrCode === 'object' && roleOrCode ? roleOrCode.type : null;

	if (
		code === ROLE_CODES.SUPER_ADMIN ||
		(process.env.SUPER_ADMIN_ROLE && code === process.env.SUPER_ADMIN_ROLE)
	) {
		return ROLE_LEVELS.SUPER_ADMIN_ROLE;
	}
	if (code === ROLE_CODES.CEO) {
		return ROLE_LEVELS.CEO_ROLE;
	}
	if (
		code === ROLE_CODES.ADMIN ||
		(process.env.ADMIN_ROLE && code === process.env.ADMIN_ROLE)
	) {
		return ROLE_LEVELS.ADMIN_ROLE;
	}
	if (
		code === ROLE_CODES.CLIENT ||
		(process.env.CLIENT_ROLE && code === process.env.CLIENT_ROLE) ||
		type === 'client'
	) {
		return ROLE_LEVELS.CLIENT_ROLE;
	}

	return CUSTOM_EMPLOYEE_DEFAULT_LEVEL;
};

const isSuperAdminRoleCode = (roleOrCode) =>
	getRoleLevel(roleOrCode) >= ROLE_LEVELS.SUPER_ADMIN_ROLE;

const isCeoRoleCode = (roleOrCode) =>
	getRoleLevel(roleOrCode) === ROLE_LEVELS.CEO_ROLE;

const isCeoOrAbove = (roleOrCode) =>
	getRoleLevel(roleOrCode) >= ROLE_LEVELS.CEO_ROLE;

const isAdminOrAbove = (roleOrCode) =>
	getRoleLevel(roleOrCode) >= ROLE_LEVELS.ADMIN_ROLE;

const isSystemRole = (roleOrCode) => {
	const code = normalizeRoleCode(roleOrCode);
	const type =
		typeof roleOrCode === 'object' && roleOrCode ? roleOrCode.type : null;
	return (
		code === ROLE_CODES.SUPER_ADMIN ||
		code === ROLE_CODES.CEO ||
		code === ROLE_CODES.ADMIN ||
		code === ROLE_CODES.CLIENT ||
		(process.env.SUPER_ADMIN_ROLE && code === process.env.SUPER_ADMIN_ROLE) ||
		(process.env.ADMIN_ROLE && code === process.env.ADMIN_ROLE) ||
		(process.env.CLIENT_ROLE && code === process.env.CLIENT_ROLE) ||
		type === 'client'
	);
};

/**
 * Un actor nunca puede asignar un rol con nivel superior al propio.
 * Además, usuarios que no son al menos Administrador (< 60) no pueden asignar roles administrativos.
 */
const canAssignRole = (actorRoleCode, targetRoleOrCode) => {
	const actorLevel = getRoleLevel(actorRoleCode);
	const targetLevel = getRoleLevel(targetRoleOrCode);
	if (actorLevel < ROLE_LEVELS.ADMIN_ROLE && targetLevel >= ROLE_LEVELS.ADMIN_ROLE) {
		return false;
	}
	return targetLevel <= actorLevel;
};

/**
 * Un actor nunca puede modificar ni eliminar a un usuario cuyo rol actual es superior al propio.
 */
const canManageUser = (actorRoleCode, targetUserRoleOrCode) => {
	const actorLevel = getRoleLevel(actorRoleCode);
	const targetLevel = getRoleLevel(targetUserRoleOrCode);
	return targetLevel <= actorLevel;
};

/**
 * Devuelve los permisos solicitados que exceden el techo del actor.
 * - Solo SUPER_ADMIN_ROLE puede asignar '*' o 'tenants.nuevo'.
 * - Solo CEO_ROLE o superior puede asignar permisos de 'tenants*'.
 */
const getForbiddenPermissionsForActor = (actorRoleCode, requestedPermissions = []) => {
	const actorLevel = getRoleLevel(actorRoleCode);
	if (!Array.isArray(requestedPermissions)) return [];

	return requestedPermissions.filter((perm) => {
		const p = String(perm || '').trim();
		if (!p) return false;

		if (actorLevel < ROLE_LEVELS.SUPER_ADMIN_ROLE) {
			if (SUPER_ADMIN_ONLY_PERMISSIONS.includes(p)) return true;
		}
		if (actorLevel < ROLE_LEVELS.CEO_ROLE) {
			if (p === 'tenants' || p.startsWith('tenants.') || CEO_ONLY_PERMISSIONS.includes(p)) {
				return true;
			}
		}
		return false;
	});
};

module.exports = {
	ROLE_CODES,
	ROLE_LEVELS,
	CUSTOM_EMPLOYEE_DEFAULT_LEVEL,
	normalizeRoleCode,
	getRoleLevel,
	isSuperAdminRoleCode,
	isCeoRoleCode,
	isCeoOrAbove,
	isAdminOrAbove,
	isSystemRole,
	canAssignRole,
	canManageUser,
	getForbiddenPermissionsForActor,
};

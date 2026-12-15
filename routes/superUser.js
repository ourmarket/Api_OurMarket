const { Router } = require('express');
const {
	getSuperUsers,
	getSuperUser,
	postSuperUser,
	putSuperUser,
	deleteSuperUser,
	getMyLinkedTenants,
	linkTenantsGroup,
	updateTenantLinks,
} = require('../controllers/superUser');
const {
	validarJWT,
	isCeoOrSuperAdminRole,
	isSuperAdminRole,
} = require('../middlewares');

const router = Router();

/**
 * {{url}}/api/superUser
 */
router.use(validarJWT);

// Ruta disponible para cualquier usuario autenticado del dashboard:
// - SUPER_ADMIN_ROLE y CEO_ROLE: reciben su tenant actual y negocios vinculados
// - ADMIN_ROLE y roles inferiores: reciben únicamente su tenant local
router.get('/linked/me', getMyLinkedTenants);

/**
 * Rutas accesibles para SUPER_ADMIN_ROLE (todos los tenants)
 * y CEO_ROLE (únicamente su tenant y sus negocios asociados)
 */
router.get('/', isCeoOrSuperAdminRole, getSuperUsers);
router.put('/link-group', isCeoOrSuperAdminRole, linkTenantsGroup);
router.get('/:id', isCeoOrSuperAdminRole, getSuperUser);
router.put('/:id/links', isCeoOrSuperAdminRole, updateTenantLinks);
router.put('/:id', isCeoOrSuperAdminRole, putSuperUser);

/**
 * Rutas exclusivas de SUPER_ADMIN_ROLE (alta y baja global de tenants en plataforma)
 */
router.post('/', isSuperAdminRole, postSuperUser);
router.delete('/:id', isSuperAdminRole, deleteSuperUser);

module.exports = router;

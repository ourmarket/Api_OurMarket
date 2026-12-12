const { Router } = require('express');
const {
	getConfig,
	putConfig,
	updateDiscountLimit,
	setConfigActiveClient,
	postConfig,
} = require('../controllers/config');
const { putConfigValidation } = require('../validations/config-validator');
const { validarJWT } = require('../middlewares');
const router = Router();

/**
 * {{url}}/api/config
 */

router.get('/', getConfig);
router.post('/', postConfig);
router.put('/', putConfigValidation, putConfig);
router.put('/discount-limit', [validarJWT], updateDiscountLimit);

// aplica la config de clientes activos e inactivos
router.post(
	'/setConfigActiveClient',
	putConfigValidation,
	setConfigActiveClient
);

module.exports = router;

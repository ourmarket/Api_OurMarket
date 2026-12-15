const { getTokenData } = require('./generar-jwt');
const { ObjectId } = require('mongoose').Types;
const User = require('../models/user');
const SuperUser = require('../models/superUser');
const { isSuperAdminRoleCode, isCeoOrAbove } = require('./roleHierarchy');

/**
 * Extracts superUserId from request (header x-token, cookies, Authorization, or decoded JWT)
 * and optionally resolves a requested linked `tenantId` (from query, body, or x-tenant-id header)
 * after verifying the authenticated tenant has permission to access it.
 *
 * @param {import('express').Request} req
 * @param {{ allowTenantOverride?: boolean }} [options]
 * @returns {Promise<{
 *   superUserId: string | null,
 *   superUserObjectId: ObjectId | null,
 *   userId: string | null,
 *   ownSuperUserId: string | null,
 *   role: string | null,
 *   isSwitchedTenant: boolean,
 *   forbidden: boolean,
 * }>}
 */
const getSuperUserFromRequest = async (req, options = {}) => {
	const { allowTenantOverride = true } = options;

	const candidateTokens = [
		req.header?.('x-token'),
		req.cookies?.jwt_dashboard,
		req.cookies?.jwt_tpv,
		req.cookies?.jwt_deliveryApp,
		req.headers?.authorization?.replace(/^Bearer\s+/i, ''),
	].filter(Boolean);

	let tokenData = null;
	for (const candidate of candidateTokens) {
		const decoded = getTokenData(candidate);
		if (decoded) {
			tokenData = decoded;
			break;
		}
	}

	let ownSuperUserId =
		(req.superUser ? String(req.superUser) : null) ||
		tokenData?.UserInfo?.superUser ||
		tokenData?.data?.UserInfo?.superUser ||
		tokenData?.superUser ||
		null;

	const userId =
		tokenData?.UserInfo?.id ||
		tokenData?.data?.UserInfo?.id ||
		tokenData?.id ||
		(req.user ? String(req.user) : null) ||
		null;

	const role =
		tokenData?.UserInfo?.role ||
		tokenData?.data?.UserInfo?.role ||
		tokenData?.role ||
		null;

	// If superUser is still not in tokenData but we have userId, look up user in DB
	if (!ownSuperUserId && userId) {
		try {
			const user = await User.findById(userId).select('superUser');
			if (user?.superUser) {
				ownSuperUserId = user.superUser.toString();
			}
		} catch (e) {
			// ignore lookup error
		}
	}

	if (!ownSuperUserId) {
		return {
			superUserId: null,
			superUserObjectId: null,
			userId: userId ? String(userId) : null,
			ownSuperUserId: null,
			role,
			isSwitchedTenant: false,
			forbidden: false,
		};
	}

	ownSuperUserId = String(ownSuperUserId);

	// Check if a different linked tenantId was requested
	const requestedTenantIdRaw = allowTenantOverride
		? req.query?.tenantId || req.body?.tenantId || req.header?.('x-tenant-id')
		: null;
	const requestedTenantId = requestedTenantIdRaw
		? String(requestedTenantIdRaw).trim()
		: null;

	if (requestedTenantId && requestedTenantId !== ownSuperUserId) {
		if (!ObjectId.isValid(requestedTenantId)) {
			return {
				superUserId: null,
				superUserObjectId: null,
				userId: userId ? String(userId) : null,
				ownSuperUserId,
				role,
				isSwitchedTenant: false,
				forbidden: true,
			};
		}

		const isSuperAdmin = isSuperAdminRoleCode(role);
		const isCeo = isCeoOrAbove(role);

		let isAllowed = false;

		if (isSuperAdmin) {
			const exists = await SuperUser.exists({ _id: requestedTenantId });
			isAllowed = Boolean(exists);
		} else if (isCeo) {
			// CEO solo puede consultar su propio tenant o los negocios vinculados a este
			const ownSuperUser = await SuperUser.findById(ownSuperUserId).select(
				'linkedTenants'
			);
			const linkedIds = (ownSuperUser?.linkedTenants || []).map((id) =>
				String(id)
			);
			isAllowed = linkedIds.includes(requestedTenantId);
		} else {
			// Administrador local y roles inferiores solo pueden consultar su propio tenant
			isAllowed = false;
		}

		if (!isAllowed) {
			return {
				superUserId: null,
				superUserObjectId: null,
				userId: userId ? String(userId) : null,
				ownSuperUserId,
				role,
				isSwitchedTenant: false,
				forbidden: true,
			};
		}

		return {
			superUserId: requestedTenantId,
			superUserObjectId: new ObjectId(requestedTenantId),
			userId: userId ? String(userId) : null,
			ownSuperUserId,
			role,
			isSwitchedTenant: true,
			forbidden: false,
		};
	}

	return {
		superUserId: ownSuperUserId,
		superUserObjectId: new ObjectId(ownSuperUserId),
		userId: userId ? String(userId) : null,
		ownSuperUserId,
		role,
		isSwitchedTenant: false,
		forbidden: false,
	};
};

module.exports = {
	getSuperUserFromRequest,
};

// src/utils/tenantFilter.js
const { ACCESS_ROLES } = require('../constants/roles');

/**
 * Returns a MongoDB query filter object { organization: <ObjectId> }
 * for the current request, or {} if the user is a PLATFORM_ADMIN.
 * 
 * @param {Object} req - Express request object
 * @returns {Object} { organization: ObjectId } or {}
 */
const getTenantFilter = (req) => {
  if (!req) return {};

  if (
    req.user &&
    (req.user.role === ACCESS_ROLES.PLATFORM_SUPERADMIN ||
      req.user.role === ACCESS_ROLES.PLATFORM_ADMIN)
  ) {
    // If platform admin explicitly targets an organization
    const targetOrgId = req.headers['x-target-organization-id'];
    if (targetOrgId) {
      return { organization: targetOrgId };
    }
    return {};
  }

  const orgId =
    req.organizationId ||
    req.user?.organization?._id ||
    req.user?.organization ||
    (req.organization && req.organization._id);

  return orgId ? { organization: orgId } : {};
};

/**
 * Gets the raw organization ID from request
 * 
 * @param {Object} req - Express request object
 * @returns {String|ObjectId|null}
 */
const getTenantId = (req) => {
  if (!req) return null;

  if (
    req.user &&
    (req.user.role === ACCESS_ROLES.PLATFORM_SUPERADMIN ||
      req.user.role === ACCESS_ROLES.PLATFORM_ADMIN)
  ) {
    return req.headers['x-target-organization-id'] || null;
  }

  return (
    req.organizationId ||
    req.user?.organization?._id ||
    req.user?.organization ||
    (req.organization && req.organization._id) ||
    null
  );
};

module.exports = {
  getTenantFilter,
  getTenantId,
};

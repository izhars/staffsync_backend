// src/middleware/tenantResolver.js
const Organization = require('../models/Organization');
const AppError = require('../utils/appError');
const asyncHandler = require('../utils/asyncHandler');
const { ACCESS_ROLES } = require('../constants/roles');

/**
 * Resolves organization context for incoming requests.
 * Sources (in priority order):
 * 1. Authenticated user's bound organization (req.user.organization)
 * 2. Header 'x-organization-id' or 'x-organization-code'
 * 3. Query param 'organizationCode' or 'org'
 * 4. Subdomain from Host header (e.g. acme.staffsync.com -> 'acme')
 */
const tenantResolver = asyncHandler(async (req, res, next) => {
  // If user is already authenticated by protect middleware
  if (req.user && req.user.organization) {
    req.organizationId = req.user.organization._id || req.user.organization;
    req.organization = req.user.organization;
    return next();
  }

  // If user is platform superadmin, allow override via header
  if (req.user && req.user.role === ACCESS_ROLES.PLATFORM_ADMIN) {
    const targetOrgId = req.headers['x-target-organization-id'];
    if (targetOrgId) {
      const org = await Organization.findById(targetOrgId).populate('plan');
      if (org) {
        req.organizationId = org._id;
        req.organization = org;
      }
    }
    return next();
  }

  // Non-authenticated or pre-auth resolution
  const orgCodeHeader = req.headers['x-organization-code'] || req.headers['x-organization-id'];
  const orgParam = req.query.organizationCode || req.query.org;

  let query = null;

  if (orgCodeHeader) {
    const val = String(orgCodeHeader).trim();
    query = val.match(/^[0-9a-fA-F]{24}$/) ? { _id: val } : { companyCode: val.toUpperCase() };
  } else if (orgParam) {
    const val = String(orgParam).trim();
    query = val.match(/^[0-9a-fA-F]{24}$/) ? { _id: val } : { $or: [{ slug: val.toLowerCase() }, { companyCode: val.toUpperCase() }] };
  } else {
    // Check Host subdomain (e.g. "acme.staffsync.com")
    const host = req.headers.host || '';
    const parts = host.split('.');
    if (parts.length >= 3 && parts[0] !== 'www' && parts[0] !== 'api' && parts[0] !== 'localhost') {
      query = { slug: parts[0].toLowerCase() };
    }
  }

  if (query) {
    const org = await Organization.findOne({ ...query, isActive: true }).populate('plan');
    if (!org) {
      return next(new AppError('Organization not found or inactive', 404, { code: 'ORGANIZATION_NOT_FOUND' }));
    }

    req.organizationId = org._id;
    req.organization = org;
  }

  next();
});

module.exports = tenantResolver;

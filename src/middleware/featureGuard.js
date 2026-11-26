// src/middleware/featureGuard.js
const Organization = require('../models/Organization');
const cacheService = require('../services/cacheService');
const AppError = require('../utils/appError');
const asyncHandler = require('../utils/asyncHandler');
const { ACCESS_ROLES } = require('../constants/roles');

/**
 * Higher-order middleware to gate access to specific module features based on the organization's SaaS plan.
 * E.g.: router.use(featureGuard('faceRecognition'));
 *
 * @param {string} featureKey - Name of feature in Plan.features schema (e.g. 'faceRecognition', 'payroll', 'projects')
 */
const featureGuard = (featureKey) => {
  return asyncHandler(async (req, res, next) => {
    // Platform superadmins have universal feature access
    if (req.user && req.user.role === ACCESS_ROLES.PLATFORM_ADMIN) {
      return next();
    }

    const orgId = req.organizationId || (req.user && req.user.organization);
    if (!orgId) {
      return next(new AppError('Organization context required for feature check', 400, {
        code: 'MISSING_ORGANIZATION_CONTEXT',
      }));
    }

    let org = req.organization;
    if (!org || !org.plan || typeof org.plan.features === 'undefined') {
      const cachedPlan = await cacheService.getOrganizationPlan(orgId);
      if (cachedPlan) {
        const isFeatureEnabled = Boolean(cachedPlan.features?.[featureKey]);
        if (!isFeatureEnabled) {
          return next(new AppError(`The "${featureKey}" module is not included in your organization's ${cachedPlan.name || 'current'} subscription plan. Please upgrade to unlock this feature.`, 403, {
            code: 'PLAN_FEATURE_RESTRICTED',
            feature: featureKey,
            currentPlan: cachedPlan.name,
          }));
        }
        return next();
      }

      org = await Organization.findById(orgId).populate('plan');
      if (!org) {
        return next(new AppError('Organization not found', 404, { code: 'ORGANIZATION_NOT_FOUND' }));
      }
      req.organization = org;

      if (org.plan) {
        await cacheService.setOrganizationPlan(orgId, {
          id: org.plan._id,
          name: org.plan.name,
          features: org.plan.features || {},
          status: org.status,
        }, 600);
      }
    }

    const planFeatures = org.plan?.features || {};
    const isFeatureEnabled = Boolean(planFeatures[featureKey]);

    if (!isFeatureEnabled) {
      return next(new AppError(`The "${featureKey}" module is not included in your organization's ${org.plan?.name || 'current'} subscription plan. Please upgrade to unlock this feature.`, 403, {
        code: 'PLAN_FEATURE_RESTRICTED',
        feature: featureKey,
        currentPlan: org.plan?.name,
      }));
    }

    next();
  });
};

module.exports = featureGuard;

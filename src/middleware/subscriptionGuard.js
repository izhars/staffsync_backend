// src/middleware/subscriptionGuard.js
const Organization = require('../models/Organization');
const cacheService = require('../services/cacheService');
const AppError = require('../utils/appError');
const asyncHandler = require('../utils/asyncHandler');
const { ACCESS_ROLES } = require('../constants/roles');

/**
 * Enforces active subscription or valid trial period.
 * Exempts platform_admin.
 */
const subscriptionGuard = asyncHandler(async (req, res, next) => {
  // Platform admins are never blocked by tenant subscription status
  if (req.user && req.user.role === ACCESS_ROLES.PLATFORM_ADMIN) {
    return next();
  }

  const orgId = req.organizationId || (req.user && req.user.organization);
  if (!orgId) {
    return next(new AppError('No organization context found for this request', 400, {
      code: 'MISSING_ORGANIZATION_CONTEXT',
    }));
  }

  let org = req.organization;
  if (!org || !org.plan) {
    const cachedPlan = await cacheService.getOrganizationPlan(orgId);
    if (cachedPlan && cachedPlan.status === 'active') {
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

  const now = new Date();

  // Active paid subscription
  if (org.status === 'active') {
    return next();
  }

  // Active free trial
  if (org.status === 'trialing') {
    if (org.trialEndsAt && now <= org.trialEndsAt) {
      return next();
    }

    // Trial expired
    org.status = 'past_due';
    await org.save({ validateBeforeSave: false });

    return next(new AppError('Your 14-day free trial has expired. Please choose a subscription plan to continue.', 402, {
      code: 'TRIAL_EXPIRED',
      trialEndsAt: org.trialEndsAt,
    }));
  }

  // Past due grace period (e.g. 3 days)
  if (org.status === 'past_due') {
    if (org.gracePeriodEndsAt && now <= org.gracePeriodEndsAt) {
      return next();
    }

    return next(new AppError('Subscription payment is past due. Please update your payment method to restore full access.', 402, {
      code: 'SUBSCRIPTION_PAST_DUE',
    }));
  }

  // Suspended or Cancelled
  if (['suspended', 'cancelled'].includes(org.status)) {
    return next(new AppError(`Your organization account has been ${org.status}. Please contact support.`, 403, {
      code: 'ORGANIZATION_SUSPENDED',
      status: org.status,
    }));
  }

  next();
});

module.exports = subscriptionGuard;

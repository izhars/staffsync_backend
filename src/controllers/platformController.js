// src/controllers/platformController.js
const mongoose = require('mongoose');
const Organization = require('../models/Organization');
const Plan = require('../models/Plan');
const Subscription = require('../models/Subscription');
const Invoice = require('../models/Invoice');
const User = require('../models/User');
const Department = require('../models/Department');
const Session = require('../models/Session');
const Ticket = require('../models/Ticket');
const PlatformAuditLog = require('../models/PlatformAuditLog');
const asyncHandler = require('../utils/asyncHandler');
const AppError = require('../utils/appError');
const { ACCESS_ROLES } = require('../constants/roles');

// Helper to log platform audit events
const logAuditEvent = async ({ actorId, action, targetOrgId = null, targetEntityId = null, targetEntityModel = null, summary, details = {}, ip = null }) => {
  try {
    await PlatformAuditLog.create({
      actor: actorId,
      action,
      targetOrganization: targetOrgId,
      targetEntityId,
      targetEntityModel,
      summary,
      details,
      ip,
    });
  } catch (err) {
    console.error('Failed to record platform audit log:', err.message);
  }
};

// ─────────────────────────────────────────────────────────────
// 1. OVERVIEW DASHBOARD
// ─────────────────────────────────────────────────────────────
exports.getPlatformOverview = asyncHandler(async (req, res) => {
  const now = new Date();
  const next7Days = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  const next30Days = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  const next3Days = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000);

  // 1. Organization counts by status
  const [
    totalOrgs,
    activeOrgs,
    trialingOrgs,
    suspendedOrgs,
    expiredOrgs,
    cancelledOrgs,
  ] = await Promise.all([
    Organization.countDocuments({}),
    Organization.countDocuments({ status: 'active' }),
    Organization.countDocuments({ status: 'trialing' }),
    Organization.countDocuments({ status: 'suspended' }),
    Organization.countDocuments({ status: 'expired' }),
    Organization.countDocuments({ status: 'cancelled' }),
  ]);

  // 2. Global Employee Headcount
  const staffRoles = [
    ACCESS_ROLES.SUPER_ADMIN,
    ACCESS_ROLES.HR_ADMIN,
    ACCESS_ROLES.FINANCE,
    ACCESS_ROLES.MANAGER,
    ACCESS_ROLES.TEAM_LEAD,
    ACCESS_ROLES.EMPLOYEE,
  ];

  const [totalEmployees, activeEmployees, inactiveEmployees] = await Promise.all([
    User.countDocuments({ role: { $in: staffRoles }, organization: { $ne: null } }),
    User.countDocuments({ role: { $in: staffRoles }, isActive: true, organization: { $ne: null } }),
    User.countDocuments({ role: { $in: staffRoles }, isActive: false, organization: { $ne: null } }),
  ]);

  // 3. Financial Metrics (MRR, ARR, Total Revenue, Invoices)
  const activeSubs = await Subscription.find({ status: { $in: ['active', 'trialing'] } })
    .populate('plan')
    .lean();

  let estimatedMrr = 0;
  activeSubs.forEach((sub) => {
    if (sub.status === 'active') {
      const planPrice = sub.billingCycle === 'yearly'
        ? (sub.amount ? sub.amount / 12 : (sub.plan?.pricing?.yearly || 0) / 12)
        : (sub.amount || sub.plan?.pricing?.monthly || 0);
      estimatedMrr += Number(planPrice) || 0;
    }
  });

  const estimatedArr = estimatedMrr * 12;

  // Total paid revenue & invoice counts
  const [paidRevenueAgg, totalInvoices, paidInvoices, pendingInvoices, failedInvoices] = await Promise.all([
    Invoice.aggregate([
      { $match: { status: 'paid' } },
      { $group: { _id: null, total: { $sum: '$totalAmount' } } },
    ]),
    Invoice.countDocuments({}),
    Invoice.countDocuments({ status: 'paid' }),
    Invoice.countDocuments({ status: 'pending' }),
    Invoice.countDocuments({ status: 'failed' }),
  ]);

  const totalPaidRevenue = paidRevenueAgg.length > 0 ? paidRevenueAgg[0].total : 0;

  // 4. Renewal & Expiry Analytics
  const [renewals7d, renewals30d, trialsExpiringSoon] = await Promise.all([
    Subscription.countDocuments({
      status: 'active',
      currentPeriodEnd: { $gte: now, $lte: next7Days },
    }),
    Subscription.countDocuments({
      status: 'active',
      currentPeriodEnd: { $gte: now, $lte: next30Days },
    }),
    Organization.countDocuments({
      status: 'trialing',
      trialEndsAt: { $gte: now, $lte: next3Days },
    }),
  ]);

  // 5. Plan Distribution
  const allPlans = await Plan.find({}).lean();
  const planDistribution = await Promise.all(
    allPlans.map(async (plan) => {
      const count = await Organization.countDocuments({ plan: plan._id });
      return {
        planId: plan._id,
        name: plan.name,
        code: plan.code,
        monthlyPrice: plan.pricing.monthly,
        yearlyPrice: plan.pricing.yearly,
        organizationCount: count,
        percentage: totalOrgs > 0 ? Math.round((count / totalOrgs) * 100) : 0,
      };
    })
  );

  // 6. Recent Registered Organizations
  const recentOrganizations = await Organization.find({})
    .sort({ createdAt: -1 })
    .limit(5)
    .populate('plan', 'name code')
    .lean();

  res.status(200).json({
    success: true,
    data: {
      organizations: {
        total: totalOrgs,
        active: activeOrgs,
        trialing: trialingOrgs,
        suspended: suspendedOrgs,
        expired: expiredOrgs,
        cancelled: cancelledOrgs,
      },
      headcount: {
        totalEmployees,
        activeEmployees,
        inactiveEmployees,
      },
      financials: {
        mrr: Math.round(estimatedMrr),
        arr: Math.round(estimatedArr),
        totalRevenue: Math.round(totalPaidRevenue),
        invoices: {
          total: totalInvoices,
          paid: paidInvoices,
          pending: pendingInvoices,
          failed: failedInvoices,
        },
      },
      renewals: {
        next7Days: renewals7d,
        next30Days: renewals30d,
        trialsExpiringSoon,
      },
      planDistribution,
      recentOrganizations,
    },
  });
});

// ─────────────────────────────────────────────────────────────
// 2. ORGANIZATION MANAGEMENT
// ─────────────────────────────────────────────────────────────
exports.getOrganizations = asyncHandler(async (req, res) => {
  const { search, status, plan, page = 1, limit = 20, sortBy = 'createdAt', sortOrder = 'desc' } = req.query;

  const query = {};

  if (status && status !== 'all') {
    query.status = status;
  }

  if (plan && plan !== 'all') {
    query.plan = plan;
  }

  if (search && search.trim()) {
    const regex = new RegExp(search.trim(), 'i');
    query.$or = [
      { name: regex },
      { slug: regex },
      { companyCode: regex },
      { contactEmail: regex },
    ];
  }

  const pageNum = Math.max(1, parseInt(page, 10));
  const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10)));
  const skip = (pageNum - 1) * limitNum;
  const sort = { [sortBy]: sortOrder === 'asc' ? 1 : -1 };

  const [total, orgs] = await Promise.all([
    Organization.countDocuments(query),
    Organization.find(query)
      .populate('plan', 'name code limits pricing')
      .sort(sort)
      .skip(skip)
      .limit(limitNum)
      .lean(),
  ]);

  // Enrich organizations with live employee stats & super admin details
  const enrichedOrgs = await Promise.all(
    orgs.map(async (org) => {
      const [employeeCount, activeEmployees, inactiveEmployees, adminUser] = await Promise.all([
        User.countDocuments({ organization: org._id }),
        User.countDocuments({ organization: org._id, isActive: true }),
        User.countDocuments({ organization: org._id, isActive: false }),
        User.findOne({ organization: org._id, role: ACCESS_ROLES.SUPER_ADMIN })
          .select('firstName lastName email lastLogin lastActive')
          .lean(),
      ]);

      const maxEmployees = org.limits?.maxEmployees || org.plan?.limits?.maxEmployees || 25;
      const capacityPercent = Math.min(100, Math.round((employeeCount / maxEmployees) * 100));

      return {
        ...org,
        stats: {
          employeeCount,
          activeEmployees,
          inactiveEmployees,
          maxEmployees,
          capacityPercent,
        },
        admin: adminUser || null,
      };
    })
  );

  res.status(200).json({
    success: true,
    data: {
      organizations: enrichedOrgs,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        pages: Math.ceil(total / limitNum),
      },
    },
  });
});

exports.getOrganizationById = asyncHandler(async (req, res) => {
  const { id } = req.params;

  const org = await Organization.findById(id)
    .populate('plan')
    .populate('currentSubscription')
    .lean();

  if (!org) {
    throw new AppError('Organization not found', 404);
  }

  const [employeeCount, activeEmployees, departmentsCount, adminUser, invoices, recentAuditLogs] =
    await Promise.all([
      User.countDocuments({ organization: org._id }),
      User.countDocuments({ organization: org._id, isActive: true }),
      Department.countDocuments({ organization: org._id }),
      User.findOne({ organization: org._id, role: ACCESS_ROLES.SUPER_ADMIN })
        .select('firstName lastName email lastLogin lastActive phone designation')
        .lean(),
      Invoice.find({ organization: org._id })
        .sort({ createdAt: -1 })
        .limit(10)
        .lean(),
      PlatformAuditLog.find({ targetOrganization: org._id })
        .populate('actor', 'firstName lastName email')
        .sort({ createdAt: -1 })
        .limit(10)
        .lean(),
    ]);

  res.status(200).json({
    success: true,
    data: {
      organization: org,
      stats: {
        employeeCount,
        activeEmployees,
        departmentsCount,
        maxEmployees: org.limits?.maxEmployees || org.plan?.limits?.maxEmployees || 25,
        maxStorageMb: org.limits?.maxStorageMb || org.plan?.limits?.maxStorageMb || 2048,
      },
      admin: adminUser,
      invoices,
      auditLogs: recentAuditLogs,
    },
  });
});

exports.updateOrganizationStatus = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { status, reason } = req.body;

  if (!['active', 'suspended', 'trialing', 'cancelled'].includes(status)) {
    throw new AppError('Invalid organization status', 400);
  }

  const org = await Organization.findById(id);
  if (!org) {
    throw new AppError('Organization not found', 404);
  }

  const previousStatus = org.status;
  org.status = status;
  org.isActive = status === 'active' || status === 'trialing';
  await org.save();

  // If suspended, revoke active user sessions for this tenant
  if (status === 'suspended') {
    const tenantUserIds = await User.find({ organization: org._id }).distinct('_id');
    await Session.updateMany(
      { user: { $in: tenantUserIds }, revokedAt: null },
      { $set: { revokedAt: new Date(), revokedReason: 'Organization suspended by SaaS administrator' } }
    );
  }

  await logAuditEvent({
    actorId: req.user._id,
    action: status === 'suspended' ? 'SUSPEND_ORGANIZATION' : 'ACTIVATE_ORGANIZATION',
    targetOrgId: org._id,
    summary: `Changed organization status from "${previousStatus}" to "${status}"`,
    details: { previousStatus, newStatus: status, reason: reason || 'Admin action' },
    ip: req.ip,
  });

  res.status(200).json({
    success: true,
    message: `Organization status updated to ${status}`,
    data: org,
  });
});

exports.extendTrial = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { days = 14 } = req.body;

  const org = await Organization.findById(id);
  if (!org) {
    throw new AppError('Organization not found', 404);
  }

  const currentTrialEnd = org.trialEndsAt ? new Date(org.trialEndsAt) : new Date();
  const baseDate = currentTrialEnd > new Date() ? currentTrialEnd : new Date();
  const newTrialEnd = new Date(baseDate.getTime() + parseInt(days, 10) * 24 * 60 * 60 * 1000);

  org.trialEndsAt = newTrialEnd;
  org.status = 'trialing';
  org.isActive = true;
  await org.save();

  await Subscription.updateMany(
    { organization: org._id, status: 'trialing' },
    { $set: { trialEnd: newTrialEnd, currentPeriodEnd: newTrialEnd } }
  );

  await logAuditEvent({
    actorId: req.user._id,
    action: 'EXTEND_TRIAL',
    targetOrgId: org._id,
    summary: `Extended free trial by ${days} days until ${newTrialEnd.toISOString().split('T')[0]}`,
    details: { days, newTrialEnd },
    ip: req.ip,
  });

  res.status(200).json({
    success: true,
    message: `Free trial extended by ${days} days`,
    data: { trialEndsAt: org.trialEndsAt },
  });
});

exports.overrideLimits = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { maxEmployees, maxStorageMb } = req.body;

  const org = await Organization.findById(id);
  if (!org) {
    throw new AppError('Organization not found', 404);
  }

  if (maxEmployees !== undefined) org.limits.maxEmployees = Math.max(1, parseInt(maxEmployees, 10));
  if (maxStorageMb !== undefined) org.limits.maxStorageMb = Math.max(100, parseInt(maxStorageMb, 10));
  await org.save();

  await logAuditEvent({
    actorId: req.user._id,
    action: 'OVERRIDE_LIMITS',
    targetOrgId: org._id,
    summary: `Custom quota limits updated for ${org.name}: Max Employees ${org.limits.maxEmployees}, Storage ${org.limits.maxStorageMb}MB`,
    details: { limits: org.limits },
    ip: req.ip,
  });

  res.status(200).json({
    success: true,
    message: 'Organization limits updated successfully',
    data: org.limits,
  });
});

// ─────────────────────────────────────────────────────────────
// 3. SUBSCRIPTION MANAGEMENT
// ─────────────────────────────────────────────────────────────
exports.getSubscriptions = asyncHandler(async (req, res) => {
  const { status, billingCycle, search, page = 1, limit = 20 } = req.query;

  const query = {};
  if (status && status !== 'all') query.status = status;
  if (billingCycle && billingCycle !== 'all') query.billingCycle = billingCycle;

  const pageNum = Math.max(1, parseInt(page, 10));
  const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10)));
  const skip = (pageNum - 1) * limitNum;

  const [total, subscriptions] = await Promise.all([
    Subscription.countDocuments(query),
    Subscription.find(query)
      .populate('organization', 'name slug companyCode status contactEmail')
      .populate('plan', 'name code pricing limits')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limitNum)
      .lean(),
  ]);

  res.status(200).json({
    success: true,
    data: {
      subscriptions,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        pages: Math.ceil(total / limitNum),
      },
    },
  });
});

exports.changeSubscriptionPlan = asyncHandler(async (req, res) => {
  const { organizationId, planId, billingCycle = 'monthly' } = req.body;

  const [org, plan] = await Promise.all([
    Organization.findById(organizationId),
    Plan.findById(planId),
  ]);

  if (!org || !plan) {
    throw new AppError('Organization or Plan not found', 404);
  }

  const previousPlan = org.plan;
  org.plan = plan._id;
  org.limits = {
    maxEmployees: plan.limits.maxEmployees,
    maxStorageMb: plan.limits.maxStorageMb,
  };
  await org.save();

  const now = new Date();
  const periodEnd = billingCycle === 'yearly'
    ? new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000)
    : new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

  const amount = billingCycle === 'yearly' ? plan.pricing.yearly : plan.pricing.monthly;

  let sub = await Subscription.findOne({ organization: org._id });
  if (sub) {
    sub.plan = plan._id;
    sub.billingCycle = billingCycle;
    sub.amount = amount;
    sub.status = 'active';
    sub.currentPeriodStart = now;
    sub.currentPeriodEnd = periodEnd;
    await sub.save();
  } else {
    sub = await Subscription.create({
      organization: org._id,
      plan: plan._id,
      billingCycle,
      amount,
      status: 'active',
      currentPeriodStart: now,
      currentPeriodEnd: periodEnd,
    });
  }

  org.currentSubscription = sub._id;
  org.status = 'active';
  await org.save();

  await logAuditEvent({
    actorId: req.user._id,
    action: 'CHANGE_PLAN',
    targetOrgId: org._id,
    summary: `Changed subscription plan for ${org.name} to ${plan.name} (${billingCycle})`,
    details: { previousPlan, newPlan: plan._id, billingCycle, amount },
    ip: req.ip,
  });

  res.status(200).json({
    success: true,
    message: `Plan changed to ${plan.name} successfully`,
    data: { organization: org, subscription: sub },
  });
});

exports.cancelSubscription = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { immediate = false, reason } = req.body;

  const sub = await Subscription.findById(id).populate('organization');
  if (!sub) {
    throw new AppError('Subscription not found', 404);
  }

  if (immediate) {
    sub.status = 'cancelled';
    sub.cancelledAt = new Date();
    await sub.save();

    if (sub.organization) {
      await Organization.findByIdAndUpdate(sub.organization._id, { status: 'cancelled' });
    }
  } else {
    sub.cancelAtPeriodEnd = true;
    await sub.save();
  }

  await logAuditEvent({
    actorId: req.user._id,
    action: 'CANCEL_SUBSCRIPTION',
    targetOrgId: sub.organization?._id,
    summary: `Cancelled subscription for ${sub.organization?.name || 'organization'} (${immediate ? 'immediate' : 'at period end'})`,
    details: { immediate, reason },
    ip: req.ip,
  });

  res.status(200).json({
    success: true,
    message: immediate
      ? 'Subscription cancelled immediately'
      : 'Subscription set to cancel at end of current billing cycle',
    data: sub,
  });
});

// ─────────────────────────────────────────────────────────────
// 4. PRICING & PLAN MANAGEMENT
// ─────────────────────────────────────────────────────────────
exports.getPlans = asyncHandler(async (req, res) => {
  const plans = await Plan.find({}).sort({ 'pricing.monthly': 1 }).lean();

  const enrichedPlans = await Promise.all(
    plans.map(async (plan) => {
      const activeOrgsCount = await Organization.countDocuments({ plan: plan._id, status: 'active' });
      const totalOrgsCount = await Organization.countDocuments({ plan: plan._id });
      return {
        ...plan,
        activeOrgsCount,
        totalOrgsCount,
      };
    })
  );

  res.status(200).json({
    success: true,
    data: { plans: enrichedPlans },
  });
});

exports.createPlan = asyncHandler(async (req, res) => {
  const { name, code, description, pricing, limits, features, trialDays = 14, isPopular = false } = req.body;

  if (!name || !code || !pricing?.monthly || !pricing?.yearly) {
    throw new AppError('Name, Code, Monthly price, and Yearly price are required', 400);
  }

  const existing = await Plan.findOne({ code: code.toUpperCase().trim() });
  if (existing) {
    throw new AppError('Plan code already exists', 400);
  }

  const plan = await Plan.create({
    name: name.trim(),
    code: code.toUpperCase().trim(),
    description: description?.trim() || '',
    pricing: {
      monthly: Number(pricing.monthly),
      yearly: Number(pricing.yearly),
      currency: pricing.currency || 'INR',
    },
    limits: {
      maxEmployees: Number(limits?.maxEmployees) || 25,
      maxStorageMb: Number(limits?.maxStorageMb) || 2048,
    },
    features: {
      faceRecognition: Boolean(features?.faceRecognition),
      geoFencing: features?.geoFencing !== false,
      payroll: Boolean(features?.payroll),
      reimbursements: features?.reimbursements !== false,
      projects: Boolean(features?.projects),
      projectChat: Boolean(features?.projectChat),
    },
    trialDays: Number(trialDays) || 14,
    isPopular: Boolean(isPopular),
    isActive: true,
  });

  await logAuditEvent({
    actorId: req.user._id,
    action: 'CREATE_PLAN',
    targetEntityId: plan._id,
    targetEntityModel: 'Plan',
    summary: `Created new subscription plan "${plan.name}" (${plan.code})`,
    details: { plan },
    ip: req.ip,
  });

  res.status(201).json({
    success: true,
    message: 'Plan created successfully',
    data: plan,
  });
});

exports.updatePlan = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const updateData = { ...req.body };

  if (updateData.code) {
    updateData.code = updateData.code.toUpperCase().trim();
  }

  const plan = await Plan.findByIdAndUpdate(id, updateData, { new: true, runValidators: true });
  if (!plan) {
    throw new AppError('Plan not found', 404);
  }

  await logAuditEvent({
    actorId: req.user._id,
    action: 'UPDATE_PLAN',
    targetEntityId: plan._id,
    targetEntityModel: 'Plan',
    summary: `Updated subscription plan "${plan.name}" (${plan.code})`,
    details: updateData,
    ip: req.ip,
  });

  res.status(200).json({
    success: true,
    message: 'Plan updated successfully',
    data: plan,
  });
});

exports.deletePlan = asyncHandler(async (req, res) => {
  const { id } = req.params;

  const count = await Organization.countDocuments({ plan: id });
  if (count > 0) {
    throw new AppError(`Cannot delete plan: ${count} organizations are currently on this plan. Deactivate it instead.`, 400);
  }

  const plan = await Plan.findByIdAndDelete(id);
  if (!plan) {
    throw new AppError('Plan not found', 404);
  }

  await logAuditEvent({
    actorId: req.user._id,
    action: 'DELETE_PLAN',
    targetEntityId: plan._id,
    targetEntityModel: 'Plan',
    summary: `Deleted subscription plan "${plan.name}" (${plan.code})`,
    details: { planCode: plan.code },
    ip: req.ip,
  });

  res.status(200).json({
    success: true,
    message: 'Plan deleted successfully',
  });
});

// ─────────────────────────────────────────────────────────────
// 5. REVENUE & INVOICE MANAGEMENT
// ─────────────────────────────────────────────────────────────
exports.getRevenueAnalytics = asyncHandler(async (req, res) => {
  const now = new Date();
  const twelveMonthsAgo = new Date(now.getFullYear(), now.getMonth() - 11, 1);

  // Monthly revenue aggregation
  const monthlyRevenue = await Invoice.aggregate([
    {
      $match: {
        status: 'paid',
        createdAt: { $gte: twelveMonthsAgo },
      },
    },
    {
      $group: {
        _id: {
          year: { $year: '$createdAt' },
          month: { $month: '$createdAt' },
        },
        revenue: { $sum: '$totalAmount' },
        count: { $sum: 1 },
      },
    },
    { $sort: { '_id.year': 1, '_id.month': 1 } },
  ]);

  // Payment gateway distribution
  const gatewayBreakdown = await Invoice.aggregate([
    { $match: { status: 'paid' } },
    {
      $group: {
        _id: '$paymentGateway',
        total: { $sum: '$totalAmount' },
        count: { $sum: 1 },
      },
    },
  ]);

  res.status(200).json({
    success: true,
    data: {
      monthlyRevenue,
      gatewayBreakdown,
    },
  });
});

exports.getInvoices = asyncHandler(async (req, res) => {
  const { status, search, page = 1, limit = 20 } = req.query;

  const query = {};
  if (status && status !== 'all') query.status = status;

  if (search && search.trim()) {
    const regex = new RegExp(search.trim(), 'i');
    query.invoiceNumber = regex;
  }

  const pageNum = Math.max(1, parseInt(page, 10));
  const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10)));
  const skip = (pageNum - 1) * limitNum;

  const [total, invoices] = await Promise.all([
    Invoice.countDocuments(query),
    Invoice.find(query)
      .populate('organization', 'name slug companyCode contactEmail')
      .populate('subscription')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limitNum)
      .lean(),
  ]);

  res.status(200).json({
    success: true,
    data: {
      invoices,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        pages: Math.ceil(total / limitNum),
      },
    },
  });
});

exports.recordOfflinePayment = asyncHandler(async (req, res) => {
  const { organizationId, amount, billingCycle = 'monthly', transactionReference, notes } = req.body;

  const org = await Organization.findById(organizationId).populate('plan');
  if (!org) {
    throw new AppError('Organization not found', 404);
  }

  const invoiceNumber = `INV-${Date.now().toString().slice(-6)}-${Math.floor(100 + Math.random() * 900)}`;
  const totalAmount = Number(amount) || (billingCycle === 'yearly' ? org.plan.pricing.yearly : org.plan.pricing.monthly);

  const invoice = await Invoice.create({
    organization: org._id,
    invoiceNumber,
    amount: totalAmount,
    tax: 0,
    totalAmount,
    currency: org.settings?.currency || 'INR',
    status: 'paid',
    billingCycle,
    paymentGateway: 'manual',
    gatewayPaymentId: transactionReference || `MANUAL-${Date.now()}`,
    paidAt: new Date(),
  });

  // Activate / renew organization subscription
  const now = new Date();
  const periodEnd = billingCycle === 'yearly'
    ? new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000)
    : new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

  let sub = await Subscription.findOne({ organization: org._id });
  if (sub) {
    sub.status = 'active';
    sub.billingCycle = billingCycle;
    sub.amount = totalAmount;
    sub.currentPeriodStart = now;
    sub.currentPeriodEnd = periodEnd;
    await sub.save();
  } else {
    sub = await Subscription.create({
      organization: org._id,
      plan: org.plan._id,
      billingCycle,
      amount: totalAmount,
      status: 'active',
      currentPeriodStart: now,
      currentPeriodEnd: periodEnd,
      paymentGateway: 'manual',
    });
  }

  org.status = 'active';
  org.isActive = true;
  org.currentSubscription = sub._id;
  await org.save();

  await logAuditEvent({
    actorId: req.user._id,
    action: 'RECORD_PAYMENT',
    targetOrgId: org._id,
    targetEntityId: invoice._id,
    targetEntityModel: 'Invoice',
    summary: `Recorded offline payment of ₹${totalAmount} for ${org.name} (Invoice: ${invoiceNumber})`,
    details: { amount: totalAmount, billingCycle, transactionReference, notes },
    ip: req.ip,
  });

  res.status(201).json({
    success: true,
    message: 'Offline payment recorded and subscription activated',
    data: { invoice, subscription: sub },
  });
});

// ─────────────────────────────────────────────────────────────
// 6. EMPLOYEE ANALYTICS (CROSS-TENANT AGGREGATE - PRIVACY SAFE)
// ─────────────────────────────────────────────────────────────
exports.getEmployeeAnalytics = asyncHandler(async (req, res) => {
  const staffRoles = [
    ACCESS_ROLES.SUPER_ADMIN,
    ACCESS_ROLES.HR_ADMIN,
    ACCESS_ROLES.FINANCE,
    ACCESS_ROLES.MANAGER,
    ACCESS_ROLES.TEAM_LEAD,
    ACCESS_ROLES.EMPLOYEE,
  ];

  const orgs = await Organization.find({ status: { $in: ['active', 'trialing'] } })
    .populate('plan', 'name code limits')
    .lean();

  const orgStats = await Promise.all(
    orgs.map(async (org) => {
      const [total, active, inactive] = await Promise.all([
        User.countDocuments({ organization: org._id, role: { $in: staffRoles } }),
        User.countDocuments({ organization: org._id, role: { $in: staffRoles }, isActive: true }),
        User.countDocuments({ organization: org._id, role: { $in: staffRoles }, isActive: false }),
      ]);

      const limit = org.limits?.maxEmployees || org.plan?.limits?.maxEmployees || 25;
      const utilization = Math.min(100, Math.round((total / limit) * 100));

      return {
        organizationId: org._id,
        name: org.name,
        companyCode: org.companyCode,
        planName: org.plan?.name || 'Starter',
        totalEmployees: total,
        activeEmployees: active,
        inactiveEmployees: inactive,
        limit,
        utilization,
        nearCapacity: utilization >= 90,
      };
    })
  );

  // Sort by highest employee count
  orgStats.sort((a, b) => b.totalEmployees - a.totalEmployees);

  res.status(200).json({
    success: true,
    data: {
      organizations: orgStats,
      nearCapacityCount: orgStats.filter((o) => o.nearCapacity).length,
    },
  });
});

// ─────────────────────────────────────────────────────────────
// 7. USAGE ANALYTICS
// ─────────────────────────────────────────────────────────────
exports.getUsageAnalytics = asyncHandler(async (req, res) => {
  const now = new Date();
  const past24h = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const past7d = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

  const [activeSessions, dailyActiveUsers, weeklyActiveUsers, totalTenants] = await Promise.all([
    Session.countDocuments({ revokedAt: null, expiresAt: { $gt: now } }),
    User.countDocuments({ lastActive: { $gte: past24h } }),
    User.countDocuments({ lastActive: { $gte: past7d } }),
    Organization.countDocuments({ status: 'active' }),
  ]);

  // Feature adoption across all plans
  const [geoActive, faceActive, payrollActive, projectsActive] = await Promise.all([
    Organization.countDocuments({ status: 'active' }), // default enabled
    Plan.countDocuments({ 'features.faceRecognition': true }),
    Plan.countDocuments({ 'features.payroll': true }),
    Plan.countDocuments({ 'features.projects': true }),
  ]);

  res.status(200).json({
    success: true,
    data: {
      activeSessions,
      dailyActiveUsers,
      weeklyActiveUsers,
      activeTenantsCount: totalTenants,
      featureAdoption: {
        geoFencing: 100,
        faceRecognition: Math.round((faceActive / Math.max(1, totalTenants)) * 100),
        payroll: Math.round((payrollActive / Math.max(1, totalTenants)) * 100),
        projects: Math.round((projectsActive / Math.max(1, totalTenants)) * 100),
      },
    },
  });
});

// ─────────────────────────────────────────────────────────────
// 8. SUPPORT & AUDIT LOGS
// ─────────────────────────────────────────────────────────────
exports.getSupportTickets = asyncHandler(async (req, res) => {
  const { status, priority, search, page = 1, limit = 20 } = req.query;

  const query = {};
  if (status && status !== 'all') query.status = status;
  if (priority && priority !== 'all') query.priority = priority;

  if (search && search.trim()) {
    const regex = new RegExp(search.trim(), 'i');
    query.$or = [{ ticketId: regex }, { subject: regex }];
  }

  const pageNum = Math.max(1, parseInt(page, 10));
  const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10)));
  const skip = (pageNum - 1) * limitNum;

  const [total, tickets] = await Promise.all([
    Ticket.countDocuments(query),
    Ticket.find(query)
      .populate('organization', 'name companyCode slug')
      .populate('user', 'firstName lastName email profilePicture')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limitNum)
      .lean(),
  ]);

  res.status(200).json({
    success: true,
    data: {
      tickets,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        pages: Math.ceil(total / limitNum),
      },
    },
  });
});

exports.getAuditLogs = asyncHandler(async (req, res) => {
  const { action, page = 1, limit = 50 } = req.query;

  const query = {};
  if (action && action !== 'all') query.action = action;

  const pageNum = Math.max(1, parseInt(page, 10));
  const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10)));
  const skip = (pageNum - 1) * limitNum;

  const [total, logs] = await Promise.all([
    PlatformAuditLog.countDocuments(query),
    PlatformAuditLog.find(query)
      .populate('actor', 'firstName lastName email')
      .populate('targetOrganization', 'name companyCode slug')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limitNum)
      .lean(),
  ]);

  res.status(200).json({
    success: true,
    data: {
      logs,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        pages: Math.ceil(total / limitNum),
      },
    },
  });
});

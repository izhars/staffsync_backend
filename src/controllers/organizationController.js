// src/controllers/organizationController.js
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const Organization = require('../models/Organization');
const Plan = require('../models/Plan');
const Subscription = require('../models/Subscription');
const User = require('../models/User');
const Department = require('../models/Department');
const asyncHandler = require('../utils/asyncHandler');
const AppError = require('../utils/appError');
const { ACCESS_ROLES } = require('../constants/roles');

// Helper to sanitize any candidate slug to strictly match /^[a-z0-9-]+$/
const sanitizeSlug = (candidate, fallbackName) => {
  let s = String(candidate || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .replace(/\.[a-z]{2,8}(\/.*)?$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');

  if (!s && fallbackName) {
    s = String(fallbackName)
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  s = s.substring(0, 30);
  return s || `org-${Math.floor(1000 + Math.random() * 9000)}`;
};

// Helper to sanitize any candidate company code to strictly match /^[A-Z0-9_-]+$/
const sanitizeCompanyCode = (candidate, fallbackName) => {
  let c = String(candidate || '')
    .toUpperCase()
    .trim()
    .replace(/[^A-Z0-9_-]/g, '')
    .replace(/^[-_]+|[-_]+$/g, '');

  if (!c && fallbackName) {
    const clean = String(fallbackName)
      .toUpperCase()
      .trim()
      .replace(/[^A-Z0-9]/g, '')
      .substring(0, 6);
    c = `${clean || 'ORG'}${Math.floor(1000 + Math.random() * 9000)}`;
  }

  return c.substring(0, 15) || `ORG${Math.floor(1000 + Math.random() * 9000)}`;
};

// Backwards-compatible aliases
const generateSlug = (name) => sanitizeSlug('', name);
const generateCompanyCode = (name) => sanitizeCompanyCode('', name);

// @desc    Self-service Company Registration & Onboarding
// @route   POST /api/organizations/register
// @access  Public

exports.registerOrganization = asyncHandler(async (req, res) => {
  const {
    companyName,
    name,
    companySlug,
    slug: rawSlug,
    companyCode: rawCode,
    contactEmail,
    adminEmail,
    email,
    contactPhone,
    adminPhone,
    phone,
    adminFirstName,
    adminLastName,
    adminName,
    fullName,
    adminPassword,
    password,
    planCode = 'STARTER',
    billingCycle = 'monthly',
    companySize,
    address,
  } = req.body;

  const logPrefix = '[Organization Registration]';

  // Normalize inputs across both payload styles
  const resolvedCompanyName = (companyName || name || '').trim();
  const normalizedEmail = (contactEmail || adminEmail || email || '').toLowerCase().trim();
  const resolvedPassword = (adminPassword || password || '').trim();
  const resolvedPhone = (contactPhone || adminPhone || phone || '').trim();

  // Normalize admin first & last name
  let fName = (adminFirstName || '').trim();
  let lName = (adminLastName || '').trim();
  if (!fName && (adminName || fullName)) {
    const rawName = (adminName || fullName).trim();
    const parts = rawName.split(/\s+/);
    fName = parts[0] || 'Admin';
    lName = parts.slice(1).join(' ') || fName;
  }
  if (!lName) lName = fName;

  console.log(`${logPrefix} Started`, {
    companyName: resolvedCompanyName,
    contactEmail: normalizedEmail,
    planCode,
    billingCycle,
  });

  try {
    // 1. Validation
    if (!resolvedCompanyName || !normalizedEmail || !resolvedPassword || !fName) {
      console.warn(`${logPrefix} Missing required registration fields`, {
        resolvedCompanyName,
        normalizedEmail,
        hasPassword: !!resolvedPassword,
        fName
      });

      throw new AppError(
        'Please fill in company name, contact email, admin name, and password',
        400,
        { code: 'MISSING_REGISTRATION_FIELDS' }
      );
    }

    // 2. Resolve & normalize slug and code
    let slug = sanitizeSlug(companySlug || rawSlug, resolvedCompanyName);
    let code = sanitizeCompanyCode(rawCode, resolvedCompanyName);

    console.log(`${logPrefix} Generated identifiers`, { slug, code });

    // 3. Check uniqueness
    const existingOrg = await Organization.findOne({
      $or: [
        { slug },
        { companyCode: code },
        { contactEmail: normalizedEmail },
      ],
    });

    if (existingOrg) {
      if (existingOrg.slug === slug) {
        slug = `${slug}-${Math.floor(100 + Math.random() * 900)}`;
        console.log(`${logPrefix} Slug collision resolved`, { slug });
      }

      if (existingOrg.companyCode === code) {
        code = `${code.substring(0, 5)}${Math.floor(1000 + Math.random() * 9000)}`;
        console.log(`${logPrefix} Company code collision resolved`, { code });
      }

      if (existingOrg.contactEmail === normalizedEmail) {
        console.warn(`${logPrefix} Duplicate company email`, { email: normalizedEmail });

        throw new AppError(
          'An organization is already registered with this official email',
          400,
          { code: 'DUPLICATE_COMPANY_EMAIL' }
        );
      }
    }

    // 4. Resolve Plan
    const targetPlan = await Plan.findOne({
      code: planCode.toUpperCase(),
      isActive: true,
    }) || await Plan.findOne({ code: 'STARTER' });

    if (!targetPlan) {
      console.error(`${logPrefix} Selected plan unavailable`, { planCode });

      throw new AppError(
        'Selected plan is unavailable. Please choose another plan.',
        400,
        { code: 'INVALID_PLAN' }
      );
    }

    console.log(`${logPrefix} Plan selected`, {
      plan: targetPlan.name,
      planCode: targetPlan.code,
    });

    // 5. Trial dates
    const now = new Date();
    const trialEndsAt = new Date(now);
    trialEndsAt.setDate(now.getDate() + (targetPlan.trialDays || 14));

    console.log(`${logPrefix} Trial configured`, {
      trialStart: now,
      trialEnd: trialEndsAt,
    });

    // 6. Create Organization
    const organization = await Organization.create({
      name: resolvedCompanyName,
      slug,
      companyCode: code,
      contactEmail: normalizedEmail,
      contactPhone: resolvedPhone || null,
      address: address || {},
      status: 'trialing',
      plan: targetPlan._id,
      trialEndsAt,
      limits: {
        maxEmployees: targetPlan.limits.maxEmployees,
        maxStorageMb: targetPlan.limits.maxStorageMb,
      },
      settings: {
        currency: targetPlan.pricing.currency || 'INR',
        timezone: 'Asia/Kolkata',
        dateFormat: 'DD/MM/YYYY',
      },
      isActive: true,
    });

    console.log(`${logPrefix} Organization created`, {
      organizationId: organization._id,
      name: organization.name,
      slug,
    });

    // 7. Create Administration Department
    const adminDept = await Department.create({
      name: 'Administration',
      code: 'ADM',
      description: 'Executive and system administration department',
      organization: organization._id,
    });

    console.log(`${logPrefix} Administration department created`, {
      departmentId: adminDept._id,
    });

    // 8. Create Tenant Super Admin
    const adminUser = await User.create({
      employeeId: 'ADM001',
      email: normalizedEmail,
      password: resolvedPassword,
      firstName: fName,
      lastName: lName,
      role: ACCESS_ROLES.SUPER_ADMIN,
      organization: organization._id,
      department: adminDept._id,
      designation: 'Company Owner / Admin',
      dateOfJoining: now,
      isActive: true,
      isVerified: true,
    });

    console.log(`${logPrefix} Super admin created`, {
      userId: adminUser._id,
      organizationId: organization._id,
      email: normalizedEmail,
    });

    // 9. Initialize Subscription
    const normalizedBillingCycle = ['monthly', 'yearly'].includes(billingCycle)
      ? billingCycle
      : 'monthly';

    const subscription = await Subscription.create({
      organization: organization._id,
      plan: targetPlan._id,
      billingCycle: normalizedBillingCycle,
      status: 'trialing',
      currentPeriodStart: now,
      currentPeriodEnd: trialEndsAt,
      trialStart: now,
      trialEnd: trialEndsAt,
      amount: normalizedBillingCycle === 'yearly'
        ? targetPlan.pricing.yearly
        : targetPlan.pricing.monthly,
      currency: targetPlan.pricing.currency || 'INR',
      paymentGateway: 'manual',
    });

    console.log(`${logPrefix} Subscription initialized`, {
      subscriptionId: subscription._id,
      billingCycle: normalizedBillingCycle,
      status: subscription.status,
    });

    // 10. Link Subscription & Owner
    organization.currentSubscription = subscription._id;
    organization.createdBy = adminUser._id;
    await organization.save();

    console.log(`${logPrefix} Organization linked with subscription and owner`);

    // 11. Generate JWT
    const token = jwt.sign(
      {
        id: adminUser._id,
        role: adminUser.role,
        employeeId: adminUser.employeeId,
        organizationId: organization._id,
      },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRE || '30d' }
    );

    console.log(`${logPrefix} Registration completed successfully`, {
      organizationId: organization._id,
      userId: adminUser._id,
      email: normalizedEmail,
    });

    const responsePayload = {
      id: adminUser._id,
      employeeId: adminUser.employeeId,
      email: adminUser.email,
      fullName: adminUser.fullName,
      role: adminUser.role,
      organization: {
        id: organization._id,
        name: organization.name,
        slug: organization.slug,
        companyCode: organization.companyCode,
        status: organization.status,
        plan: targetPlan.name,
        trialEndsAt: organization.trialEndsAt,
      },
    };

    return res.status(201).json({
      success: true,
      message: 'Organization registered successfully with free trial!',
      token,
      user: responsePayload,
      data: {
        token,
        admin: responsePayload,
        organization: responsePayload.organization,
      },
    });

  } catch (error) {
    console.error(`${logPrefix} Registration failed`, {
      message: error.message,
      code: error.code,
      email: normalizedEmail,
    });

    throw error;
  }
});


// @desc    Public Organization Resolution (for Mobile & Login lookup)
// @route   GET /api/organizations/resolve/:codeOrSlug
// @access  Public
exports.resolveOrganization = asyncHandler(async (req, res) => {
  const param = String(req.params.codeOrSlug || '').trim();
  if (!param) {
    throw new AppError('Please provide a company code or slug', 400);
  }

  const query = param.match(/^[0-9a-fA-F]{24}$/)
    ? { _id: param }
    : {
        $or: [
          { companyCode: param.toUpperCase() },
          { slug: param.toLowerCase() },
        ],
      };

  const org = await Organization.findOne({ ...query, isActive: true })
    .select('name slug companyCode logo status settings.primaryColor trialEndsAt');

  if (!org) {
    throw new AppError('No active company found with this code or URL', 404, {
      code: 'COMPANY_NOT_FOUND',
    });
  }

  res.status(200).json({
    success: true,
    data: {
      id: org._id,
      name: org.name,
      slug: org.slug,
      companyCode: org.companyCode,
      logo: org.logo,
      status: org.status,
      primaryColor: org.settings?.primaryColor || '#185FA5',
    },
  });
});

// @desc    Get Current Tenant Organization Details & Usage
// @route   GET /api/organizations/current
// @access  Private (Tenant Members)
exports.getCurrentOrganization = asyncHandler(async (req, res) => {
  const orgId = req.organizationId || req.user?.organization;
  if (!orgId) {
    throw new AppError('No organization context available', 400);
  }

  const org = await Organization.findById(orgId)
    .populate('plan')
    .populate('currentSubscription');

  if (!org) {
    throw new AppError('Organization not found', 404);
  }

  // Count active employees in this organization
  const activeEmployeeCount = await User.countDocuments({
    organization: org._id,
    isActive: true,
  });

  res.status(200).json({
    success: true,
    data: {
      ...org.toObject(),
      usage: {
        activeEmployees: activeEmployeeCount,
        maxEmployees: org.limits?.maxEmployees || org.plan?.limits?.maxEmployees || 25,
        employeeUsagePercent: Math.min(
          100,
          Math.round((activeEmployeeCount / (org.limits?.maxEmployees || 25)) * 100)
        ),
      },
    },
  });
});

// @desc    Update Current Tenant Organization Profile & Settings
// @route   PUT /api/organizations/current
// @access  Private (Super Admin / HR Admin)
exports.updateCurrentOrganization = asyncHandler(async (req, res) => {
  const orgId = req.organizationId || req.user?.organization;
  const allowedUpdates = [
    'name',
    'logo',
    'website',
    'contactPhone',
    'address',
    'settings',
  ];

  const updates = {};
  for (const key of allowedUpdates) {
    if (req.body[key] !== undefined) {
      updates[key] = req.body[key];
    }
  }

  const updatedOrg = await Organization.findByIdAndUpdate(orgId, updates, {
    new: true,
    runValidators: true,
  }).populate('plan');

  res.status(200).json({
    success: true,
    message: 'Company settings updated successfully',
    data: updatedOrg,
  });
});

// @desc    Platform Admin: Get All Organizations
// @route   GET /api/organizations
// @access  Private (Platform Admin)
exports.getAllOrganizations = asyncHandler(async (req, res) => {
  const { status, search, page = 1, limit = 20 } = req.query;

  const query = {};
  if (status) query.status = status;
  if (search) {
    query.$or = [
      { name: { $regex: search, $options: 'i' } },
      { slug: { $regex: search, $options: 'i' } },
      { companyCode: { $regex: search, $options: 'i' } },
      { contactEmail: { $regex: search, $options: 'i' } },
    ];
  }

  const skip = (Number(page) - 1) * Number(limit);
  const total = await Organization.countDocuments(query);
  const orgs = await Organization.find(query)
    .populate('plan', 'name code pricing limits')
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(Number(limit));

  res.status(200).json({
    success: true,
    total,
    page: Number(page),
    pages: Math.ceil(total / Number(limit)),
    count: orgs.length,
    data: orgs,
  });
});

// @desc    Platform Admin: Update Organization Status / Plan
// @route   PUT /api/organizations/:id/status
// @access  Private (Platform Admin)
exports.updateOrganizationStatus = asyncHandler(async (req, res) => {
  const { status, planCode, maxEmployees, extendTrialDays } = req.body;

  const org = await Organization.findById(req.params.id);
  if (!org) {
    throw new AppError('Organization not found', 404);
  }

  if (status) org.status = status;

  if (planCode) {
    const plan = await Plan.findOne({ code: planCode.toUpperCase() });
    if (plan) {
      org.plan = plan._id;
      org.limits.maxEmployees = plan.limits.maxEmployees;
    }
  }

  if (maxEmployees) {
    org.limits.maxEmployees = Number(maxEmployees);
  }

  if (extendTrialDays && Number(extendTrialDays) > 0) {
    const currentExpiry = org.trialEndsAt ? new Date(org.trialEndsAt) : new Date();
    currentExpiry.setDate(currentExpiry.getDate() + Number(extendTrialDays));
    org.trialEndsAt = currentExpiry;
    if (org.status === 'past_due') org.status = 'trialing';
  }

  await org.save();

  res.status(200).json({
    success: true,
    message: 'Organization updated successfully',
    data: org,
  });
});

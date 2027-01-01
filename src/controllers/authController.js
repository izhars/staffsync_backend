// controllers/authController.js
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const crypto = require('crypto');
const User = require('../models/User');
const Department = require('../models/Department');
const Shift = require('../models/Shift');
const ProfileLog = require('../models/ProfileLog');
const Session = require('../models/Session');
const ProfileUpdateRequest = require('../models/ProfileUpdateRequest');
const cloudinary = require('../config/cloudinary');
const fs = require('fs');
const emailService = require('../services/emailService');
const { generateForgotPasswordEmail } = require('../email/forgotPasswordEmail');
const { uploadToCloudinary, deleteFromCloudinary } = require('../middleware/upload');
const { ACCESS_ROLES, ROLE_CREATION_MATRIX, ADMIN_ROLES } = require('../constants/roles');
const AppError = require('../utils/appError');
const asyncHandler = require('../utils/asyncHandler');
const { getTenantFilter, getTenantId } = require('../utils/tenantFilter');
const { wouldCreateReportingCycle } = require('../utils/reportingHierarchy');
const { parseCookies, setAuthCookies, clearAuthCookies } = require('../utils/authCookies');
const { notifySecurityEvent } = require('../utils/securityNotifications');
const {
  notifyPasswordChanged,
  notifyDeviceReset,
  notifyVerificationChanged,
  recordSecurityEvent,
} = require('../utils/securityNotifications');

const frontendUrl = process.env.FRONTEND_URL;

// ────────────────────────────────────────────────────────────────
// Session policy constants
// ────────────────────────────────────────────────────────────────
const SESSION_MODE = (process.env.SESSION_MODE || 'single').toLowerCase();
const IS_SINGLE_DEVICE = SESSION_MODE === 'single';

const JWT_EXPIRE_MS = (() => {
  const raw = (process.env.JWT_EXPIRE || '30d').trim();
  const m = /^(\d+)([smhd])$/.exec(raw);
  if (!m) return 30 * 24 * 60 * 60 * 1000;
  const n = parseInt(m[1], 10);
  const unit = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 }[m[2]];
  return n * unit;
})();


const rememberFcmToken = (user, token, { replaceOthers = false } = {}) => {
  if (!token) return;
  const existing = Array.isArray(user.fcmToken) ? user.fcmToken : [];
  const next = replaceOthers ? [token] : [...existing, token];
  user.fcmToken = [...new Set(next)].slice(-10);
};

const forgetFcmToken = (user, token) => {
  if (!token) return;
  const existing = Array.isArray(user.fcmToken) ? user.fcmToken : [];
  user.fcmToken = existing.filter((t) => t !== token);
};

const detectPlatform = (reqBody, ua = '') => {
  // 1. explicit top-level field
  const explicit = String(reqBody?.platform || '').toLowerCase();
  if (['android', 'ios', 'web'].includes(explicit)) return explicit;

  // 2. nested deviceInfo.platform (your Flutter client sends this)
  const nested = String(reqBody?.deviceInfo?.platform || '').toLowerCase();
  if (['android', 'ios', 'web'].includes(nested)) return nested;

  // 3. UA sniffing
  const u = String(ua).toLowerCase();
  if (u.includes('android')) return 'android';
  if (u.includes('iphone') || u.includes('ipad') || u.includes('ios')) return 'ios';
  if (u.includes('dart/') || u.includes('flutter')) return 'unknown';
  return 'web';
};

const maskIp = (ip) => {
  if (!ip) return null;
  if (ip.includes(':')) return ip.split(':').slice(0, 4).join(':') + ':…';
  const p = ip.split('.');
  return p.length === 4 ? `${p[0]}.${p[1]}.${p[2]}.x` : ip;
};

const generateToken = (id, role, employeeId, sessionId = null, organizationId = null) => {
  if (!process.env.JWT_SECRET) {
    throw new AppError('JWT_SECRET is not configured', 500, {
      code: 'JWT_MISCONFIGURED',
    });
  }
  return jwt.sign(
    { id, role, employeeId, sessionId, organizationId, type: 'access' },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRE || '15m' }
  );
};

const generateRefreshToken = (id, sessionId = null) => {
  const secret = process.env.JWT_REFRESH_SECRET || process.env.JWT_SECRET;
  if (!secret) {
    throw new AppError('JWT_SECRET is not configured', 500, {
      code: 'JWT_MISCONFIGURED',
    });
  }
  return jwt.sign(
    { id, sessionId, type: 'refresh' },
    secret,
    { expiresIn: process.env.JWT_REFRESH_EXPIRE || '7d' }
  );
};

// ────────────────────────────────────────────────────────────────
// @desc    Register new user
// @route   POST /api/auth/register
// @access  Private (Superadmin, HR Admin, Manager)
// ────────────────────────────────────────────────────────────────
exports.register = asyncHandler(async (req, res) => {
  const {
    employeeId, email, password, firstName, lastName,
    role: requestedRole,
    department,
    designation,
    shift,
    dateOfJoining, employmentType,
    reportingManager, salary, bankDetails, phone, gender,
    dateOfBirth, maritalStatus, marriageAnniversary,
    spouseDetails, bloodGroup, address, emergencyContact,
    panNumber, pfNumber, uanNumber, documents, profilePicture,
    weekendType,
    aadhaarNumber, esicNumber, workMode, workLocation, client,
    noticePeriodDays, probationPeriodMonths,
    highestQualification, totalExperienceYears, workExperience,
  } = req.body;

  if (!employeeId || !password || !firstName || !lastName
    || !department || !designation) {
    throw new AppError(
      'Employee ID, password, names, department, and designation are required',
      400,
      { code: 'MISSING_FIELDS' }
    );
  }

  const cleanEmail = email ? String(email).toLowerCase().trim() : '';
  const cleanEmployeeId = employeeId.trim().toUpperCase();

  const creatorRole = req.user?.role;
  const assignedRole = requestedRole || ACCESS_ROLES.EMPLOYEE;
  const allowed = ROLE_CREATION_MATRIX[creatorRole] || [];
  const tenantFilter = getTenantFilter(req);
  const orgId = getTenantId(req) || req.body?.organization || null;

  if (!orgId) {
    throw new AppError('Organization is required to create an employee.', 400, {
      code: 'ORGANIZATION_REQUIRED',
    });
  }

  if (!allowed.includes(assignedRole)) {
    throw new AppError(
      `${creatorRole} can only create: ${allowed.join(', ') || 'none'}`,
      403,
      { code: 'ROLE_NOT_ALLOWED' }
    );
  }

  const dupConditions = [{ employeeId: cleanEmployeeId }];
  if (cleanEmail) dupConditions.push({ email: cleanEmail });
  const existingUser = await User.findOne({ $or: dupConditions });
  if (existingUser) {
    throw new AppError(
      cleanEmail && existingUser.email === cleanEmail ? 'Email already registered' : 'Employee ID already exists',
      400,
      { code: 'DUPLICATE_USER' }
    );
  }

  let deptDoc;
  if (mongoose.Types.ObjectId.isValid(department)) {
    deptDoc = await Department.findOne({ _id: department, ...tenantFilter });
  } else {
    deptDoc = await Department.findOne({
      ...tenantFilter,
      name: { $regex: new RegExp(`^${department.trim()}$`, 'i') },
    });
  }

  if (!deptDoc) {
    const code = department
      .trim()
      .split(/\s+/)
      .map((w) => w[0])
      .join('')
      .toUpperCase()
      .substring(0, 4);

    deptDoc = await Department.create({
      organization: orgId,
      name: department.trim().toUpperCase(),
      code,
      head: req.user._id,
    });
  }

  if (creatorRole === ACCESS_ROLES.MANAGER
    && String(deptDoc._id) !== String(req.user.department)) {
    throw new AppError(
      'Managers can only create users within their own department',
      403,
      { code: 'DEPARTMENT_MISMATCH' }
    );
  }

  let reportingManagerId = null;
  if (reportingManager && !['NA', ''].includes(String(reportingManager).trim())) {
    const trimmed = String(reportingManager).trim();
    const managerQuery = mongoose.Types.ObjectId.isValid(trimmed)
      ? { _id: trimmed }
      : { employeeId: trimmed.toUpperCase() };

    const manager = await User.findOne({
      ...managerQuery,
      ...tenantFilter,
      isActive: true,
      role: {
        $in: [
          ACCESS_ROLES.SUPER_ADMIN,
          ACCESS_ROLES.HR_ADMIN,
          ACCESS_ROLES.MANAGER,
          ACCESS_ROLES.TEAM_LEAD,
        ],
      },
    });
    if (manager) reportingManagerId = manager._id;
  }

  let shiftId = null;
  if (shift && mongoose.Types.ObjectId.isValid(shift)) {
    const shiftDoc = await Shift.findOne({ _id: shift, ...tenantFilter, isActive: true });
    if (!shiftDoc) {
      throw new AppError('Invalid or inactive shift', 400, {
        code: 'INVALID_SHIFT',
      });
    }
    shiftId = shiftDoc._id;
  }

  const probationMonths = typeof probationPeriodMonths === 'number'
    ? probationPeriodMonths
    : (probationPeriodMonths !== undefined && probationPeriodMonths !== '' ? Number(probationPeriodMonths) : 6);

  const probationStart = dateOfJoining ? new Date(dateOfJoining) : new Date();
  const probationEnd = new Date(probationStart);
  if (probationMonths > 0) {
    probationEnd.setMonth(probationEnd.getMonth() + probationMonths);
  }
  const isProbationCompleted = probationMonths === 0;

  const userData = {
    organization: orgId,
    employeeId: cleanEmployeeId,
    ...(cleanEmail ? { email: cleanEmail } : {}),
    password,
    firstName: firstName.trim(),
    lastName: lastName.trim(),
    role: assignedRole,
    department: deptDoc._id,
    designation: designation.trim(),
    dateOfJoining: dateOfJoining ? new Date(dateOfJoining) : new Date(),
    employmentType: employmentType || 'full-time',
    client: client ? String(client).trim() : '',
    reportingManager: reportingManagerId,
    salary: (() => {
      if (!salary) {
        return {
          basic: 0, hra: 0, medicalConveyance: 0,
          conveyanceAllowance: 0, specialAllowance: 0,
          employerEPF: 0, employeeEPF: 0,
          gratuity: 0, benevolentFund: 0,
        };
      }
      const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
      const basic = Number(salary.basic) || 0;
      const hra = Number(salary.hra) || 0;
      const medicalConveyance = Number(salary.medicalConveyance) || 0;
      const conveyanceAllowance = Number(salary.conveyanceAllowance) || 0;
      const specialAllowance = Number(salary.specialAllowance) || 0;
      const gross = basic + hra + medicalConveyance + conveyanceAllowance + specialAllowance;
      const defaultEpf = round2(Math.min(basic, 15000) * 0.12);
      const defaultBenevolent = round2(gross * 0.01);

      return {
        ...salary,
        basic,
        hra,
        medicalConveyance,
        conveyanceAllowance,
        specialAllowance,
        employerEPF: salary.employerEPF !== undefined && salary.employerEPF !== null ? Number(salary.employerEPF) : defaultEpf,
        employeeEPF: salary.employeeEPF !== undefined && salary.employeeEPF !== null ? Number(salary.employeeEPF) : defaultEpf,
        gratuity: salary.gratuity !== undefined && salary.gratuity !== null ? Number(salary.gratuity) : 0,
        benevolentFund: salary.benevolentFund !== undefined && salary.benevolentFund !== null ? Number(salary.benevolentFund) : defaultBenevolent,
      };
    })(),
    bankDetails: bankDetails || {},
    phone: phone ? phone.trim() : '',
    gender,
    dateOfBirth: dateOfBirth ? new Date(dateOfBirth) : undefined,
    maritalStatus: maritalStatus ? String(maritalStatus).trim() : '',
    marriageAnniversary: maritalStatus === 'married' ? marriageAnniversary : undefined,
    spouseDetails: maritalStatus === 'married' ? (spouseDetails || {}) : {},
    bloodGroup: bloodGroup || null,
    address: {
      street: address?.street || '',
      city: address?.city || '',
      state: address?.state || '',
      country: address?.country || 'India',
      postalCode: address?.postalCode || '',
    },
    emergencyContact: emergencyContact || {},
    panNumber: panNumber ? panNumber.toUpperCase().trim() : '',
    aadhaarNumber: aadhaarNumber ? aadhaarNumber.trim() : undefined,
    pfNumber: pfNumber ? pfNumber.trim() : '',
    uanNumber: uanNumber ? uanNumber.trim() : '',
    esicNumber: esicNumber ? esicNumber.trim() : '',
    workMode: workMode || 'on-site',
    workLocation: workLocation ? workLocation.trim() : '',
    noticePeriodDays: noticePeriodDays !== undefined && noticePeriodDays !== '' ? Number(noticePeriodDays) : 30,
    probationPeriodMonths: probationMonths,
    highestQualification: highestQualification ? highestQualification.trim() : '',
    totalExperienceYears: totalExperienceYears !== undefined && totalExperienceYears !== '' ? Number(totalExperienceYears) : 0,
    workExperience: Array.isArray(workExperience)
      ? workExperience
          .filter((w) => w && (String(w.companyName || '').trim() || String(w.designation || '').trim()))
          .map((w) => ({
            companyName: String(w.companyName || '').trim(),
            designation: String(w.designation || '').trim(),
            fromDate: w.fromDate ? new Date(w.fromDate) : undefined,
            toDate: w.toDate ? new Date(w.toDate) : undefined,
            location: String(w.location || '').trim(),
            description: String(w.description || '').trim(),
          }))
      : [],
    documents: documents || [],
    profilePicture: profilePicture || '',
    createdBy: req.user._id,
    isVerified: creatorRole === ACCESS_ROLES.SUPER_ADMIN,
    weekendType: weekendType || 'sunday',
    probationStartDate: probationStart,
    probationEndDate: probationEnd,
    isProbationCompleted,
    leaveBalance: { casual: 0, combo: 0 },
    shift: shiftId,
    shiftAssignedAt: shiftId ? new Date() : null,
    shiftAssignedBy: shiftId ? req.user._id : null,
  };

  const user = new User(userData);
  await user.save();

  try {
    const { assignEmployeesToGroupHelper } = require('./geoFenceController');
    const requestedGroup = String(req.body?.geoFenceGroup || '').toUpperCase().trim();
    if (['IHMCL', 'NON_IHMCL', 'OFFICE'].includes(requestedGroup)) {
      await assignEmployeesToGroupHelper(orgId, [user._id], requestedGroup, 'add');
    } else if (!requestedGroup && user.employeeType === 'office') {
      await assignEmployeesToGroupHelper(orgId, [user._id], 'OFFICE', 'add');
    }
  } catch (geoErr) {
    console.warn('Geo-fence group auto-assign failed:', geoErr.message);
  }

  try {
    if ([ACCESS_ROLES.HR_ADMIN, ACCESS_ROLES.SUPER_ADMIN].includes(creatorRole) && user.email) {
      await emailService.sendWelcomeEmail(user, password);
    }
  } catch (emailError) {
    // swallow
  }

  try {
    if (typeof user.calculateNetSalary === 'function') {
      user.calculateNetSalary();
      await user.save();
    }
  } catch (salaryError) {
    // swallow
  }

  const token = generateToken(user._id, user.role, user.employeeId);

  const populatedUser = await User.findById(user._id)
    .populate('department', 'name')
    .populate('reportingManager', 'firstName lastName employeeId')
    .populate('shift', 'name code startTime endTime')
    .lean();

  res.status(201).json({
    success: true,
    message: `${assignedRole} account created successfully`,
    token,
    user: {
      id: user._id,
      employeeId: user.employeeId,
      fullName: user.fullName,
      email: user.email,
      role: user.role,
      department: populatedUser.department?.name,
      designation: user.designation,
      shift: populatedUser.shift
        ? {
          id: populatedUser.shift._id,
          name: populatedUser.shift.name,
          code: populatedUser.shift.code,
          startTime: populatedUser.shift.startTime,
          endTime: populatedUser.shift.endTime,
        }
        : null,
      shiftAssignedAt: user.shiftAssignedAt,
      shiftAssignedBy: user.shiftAssignedBy,
      employmentType: user.employmentType,
      reportingManager: populatedUser.reportingManager
        ? `${populatedUser.reportingManager.firstName} ${populatedUser.reportingManager.lastName} (${populatedUser.reportingManager.employeeId})`
        : null,
      phone: user.phone,
      profilePicture: user.profilePicture,
      dateOfJoining: user.dateOfJoining,
      salary: user.salary?.netSalary || 0,
      isActive: user.isActive,
      weekendType: user.weekendType,
    },
  });
});

// ────────────────────────────────────────────────────────────────
// @desc    Login user
// @route   POST /api/auth/login
// @access  Public
// ────────────────────────────────────────────────────────────────
// ────────────────────────────────────────────────────────────────
// @desc    Login user
// @route   POST /api/auth/login
// @access  Public
// ────────────────────────────────────────────────────────────────
exports.login = asyncHandler(async (req, res) => {
  const { identifier, email, employeeId, password, deviceId, fcmToken, organizationCode, organizationId } = req.body;

  const loginId = identifier || email || employeeId;

  if (!loginId || !password) {
    console.warn('[LOGIN] ❌ Missing credentials', { loginId, hasPassword: !!password });
    throw new AppError('Please provide your email/employee ID and password', 400, {
      code: 'MISSING_CREDENTIALS',
    });
  }

  let activeDeviceId = deviceId;
  // Single-device mode REQUIRES a deviceId so we can bind the account.
  if (IS_SINGLE_DEVICE && !activeDeviceId) {
    if (req.body?.platform === 'web') {
      activeDeviceId = 'web_' + (crypto.randomUUID ? crypto.randomUUID() : Date.now());
    } else {
      console.warn('[LOGIN] ❌ Missing deviceId (single-device mode)', { loginId });
      throw new AppError(
        'deviceId is required to log in. Please update your app and try again.',
        400,
        { code: 'MISSING_DEVICE_ID' }
      );
    }
  }

  // Resolve target organization if provided via code/slug or id
  const Organization = require('../models/Organization');
  let targetOrgId = organizationId || null;
  if (!targetOrgId && organizationCode) {
    const org = await Organization.findOne({
      $or: [
        { companyCode: String(organizationCode).trim().toUpperCase() },
        { slug: String(organizationCode).trim().toLowerCase() },
      ],
      isActive: true,
    });
    if (org) targetOrgId = org._id;
  }

  const { user, error } = await User.findForLogin(loginId, targetOrgId);

  if (error === 'ORGANIZATION_REQUIRED') {
    console.warn('[LOGIN] ❌ Multiple organizations share this employee ID', { loginId });
    throw new AppError(
      'Multiple companies found for this Employee ID. Please enter your Company Code to log in.',
      400,
      { code: 'ORGANIZATION_REQUIRED' }
    );
  }

  if (error === 'ADMIN_MUST_USE_EMAIL') {
    console.warn('[LOGIN] ❌ Admin must use email', { loginId });
    throw new AppError('Admins must log in using their email address.', 401, {
      code: 'ADMIN_MUST_USE_EMAIL',
    });
  }

  if (error === 'EMPLOYEE_MUST_USE_EMPLOYEE_ID') {
    console.warn('[LOGIN] ❌ Employee must use employee ID', { loginId });
    throw new AppError('Employees must log in using their Employee ID.', 401, {
      code: 'EMPLOYEE_MUST_USE_EMPLOYEE_ID',
    });
  }

  if (!user) {
    console.warn('[LOGIN] ❌ User not found', { loginId });
    throw new AppError('Invalid credentials', 401, {
      code: 'INVALID_CREDENTIALS',
    });
  }

  // ── LOG: password check ───────────────────────────────────────
  const passwordMatch = await user.matchPassword(password);
  if (!passwordMatch) {
    console.warn('[LOGIN] ❌ Invalid password', { userId: String(user._id) });
    throw new AppError('Invalid credentials', 401, {
      code: 'INVALID_CREDENTIALS',
    });
  }

  if (!user.isActive) {
    console.warn('[LOGIN] ❌ Account deactivated', { userId: String(user._id) });
    throw new AppError('Account is deactivated. Please contact HR.', 403, {
      code: 'ACCOUNT_DEACTIVATED',
    });
  }

  if (!user.isVerified) {
    console.warn('[LOGIN] ❌ Account not verified', { userId: String(user._id) });
    throw new AppError(
      'Account is not verified. Please verify your account before logging in.',
      403,
      { code: 'ACCOUNT_UNVERIFIED' }
    );
  }

  // ── 2FA CHECK (per-user) ────────────────────────────────────────
  const NotificationPreference = require('../models/NotificationPreference');
  const { issueOtp, consumeOtp, OTP_TTL_MS } = require('../services/otpService');

  const twoFactorEnabled = await NotificationPreference.isTwoFactorEnabled(user._id);

  if (twoFactorEnabled) {
    // 5-min intermediate ticket — full session token NAHI
    const ticket = jwt.sign(
      { sub: String(user._id), scope: '2fa', deviceId: deviceId || null },
      process.env.JWT_SECRET,
      { expiresIn: '5m' }
    );

    const { maskedEmail } = await issueOtp({
      user,
      purpose: 'login',
      ticketId: ticket.slice(-16),
    });

    return res.status(200).json({
      success: true,
      twoFactorRequired: true,       // ← frontend isse check kare
      ticket,                        // ← verify ke waqt bhejna
      method: 'email',
      maskedEmail,
      expiresInSeconds: OTP_TTL_MS / 1000,
      message: 'Enter the 6-digit code sent to your email.',
    });
  }

  // ── DEVICE BINDING (single-device mode) ───────────────────────
  // If the account already has a bound device, ONLY that device
  // may log in. HR must call resetDevice to clear the binding.
  const isPlatformUser = user.role === 'platform_superadmin' || user.role === 'platform_admin';
  const isSuperAdmin = user.role === 'superadmin';
  const isWebLogin = String(activeDeviceId || '').startsWith('web');
  if (isWebLogin && user.role === 'employee' && !user.allowWebLogin) {
    throw new AppError(
      'Web / iPhone PWA login is not enabled for your account. Please contact HR to enable access.',
      403,
      { code: 'WEB_LOGIN_NOT_ALLOWED' }
    );
  }
  if (!isWebLogin && user.role === 'employee' && user.allowWebLogin) {
    throw new AppError(
      'Your account is enabled for iPhone / Web PWA login. Ask HR to disable PWA access or reset your device to log in on Android.',
      403,
      { code: 'ANDROID_BLOCKED_PWA_ENABLED' }
    );
  }
  const bypassDeviceLock =
    isPlatformUser || isSuperAdmin || (isWebLogin && user.role !== 'employee');
  const hasBoundDevice = !!user.deviceId;

  if (!bypassDeviceLock && IS_SINGLE_DEVICE && hasBoundDevice && user.deviceId !== activeDeviceId) {
    console.warn('[LOGIN] ❌ Device mismatch', {
      userId: String(user._id),
      boundDeviceId: user.deviceId,
      attemptedDeviceId: activeDeviceId,
    });
    throw new AppError(
      'This account is bound to another device. Please contact HR to reset your device.',
      403,
      { code: 'DEVICE_MISMATCH' }
    );
  }
  if (!user.deviceId && activeDeviceId && (user.role === 'employee' || !isWebLogin)) {
    user.deviceId = activeDeviceId;
  }
  if (bypassDeviceLock && activeDeviceId && !isWebLogin) {
    user.deviceId = activeDeviceId;
  }

  // ── Session management ────────────────────────────────────────
  const sessionId = crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).substring(2, 15)}`;
  const now = new Date();
  const platform = detectPlatform(req.body, req.headers['user-agent'] || '');
  const deviceLabel = (req.body.deviceLabel || '').toString().slice(0, 120) || null;

  // HR Admin & Superadmin can hold 1 bound mobile session + 1 web dashboard session simultaneously.
  const canCoexistWebMobile = [
    ACCESS_ROLES.HR_ADMIN,
    ACCESS_ROLES.SUPER_ADMIN,
    ACCESS_ROLES.PLATFORM_SUPERADMIN,
    ACCESS_ROLES.PLATFORM_ADMIN,
  ].includes(user.role);

  const MAX_SESSIONS = IS_SINGLE_DEVICE
    ? 1
    : Math.max(1, Number(process.env.MAX_SESSIONS || 5));

  const activeSessions = await Session.find({
    user: user._id,
    revokedAt: null,
    expiresAt: { $gt: now },
  }).sort({ lastActiveAt: -1 });

  const scopedSessions = canCoexistWebMobile
    ? activeSessions.filter((s) =>
        isWebLogin ? s.platform === 'web' : s.platform !== 'web'
      )
    : activeSessions;

  // Revoke any surplus sessions within the applicable scope.
  if (scopedSessions.length >= MAX_SESSIONS) {
    const toRevoke = scopedSessions.slice(MAX_SESSIONS - 1);

    for (const s of toRevoke) {
      s.revokedAt = now;
      s.revokedReason = 'replaced';
      await s.save();

      if (req.io) {
        req.io.to(`session:${s.sessionId}`).emit('force-logout', {
          reason: IS_SINGLE_DEVICE
            ? 'Logged in from another device.'
            : 'Too many active devices. Oldest session was signed out.',
          code: IS_SINGLE_DEVICE ? 'SESSION_REPLACED' : 'SESSION_LIMIT_REACHED',
        });
      }
    }
  }

  const previousSessionId = user.currentSessionId;
  const isReplacingSession =
    IS_SINGLE_DEVICE &&
    !canCoexistWebMobile &&
    !!previousSessionId &&
    previousSessionId !== sessionId;

  const effectiveDeviceId = activeDeviceId || deviceId || null;
  if (!canCoexistWebMobile || !isWebLogin) {
    user.currentSessionId = sessionId;
    user.currentSessionDeviceId = effectiveDeviceId;
  }
  user.sessionStartedAt = now;

  const isNewDevice = !isWebLogin && !!effectiveDeviceId && !!user.deviceId && user.deviceId !== effectiveDeviceId;

  if (!isWebLogin && effectiveDeviceId) user.deviceId = effectiveDeviceId;
  rememberFcmToken(user, fcmToken);

  user.lastLogin = now;
  user.lastLoginDevice = effectiveDeviceId;
  user.lastLoginIp = req.ip;
  user.lastLoginUserAgent = req.headers['user-agent'] || null;
  user.lastActive = now;

  await user.save({ validateBeforeSave: false });

  await Session.create({
    user: user._id,
    sessionId,
    deviceId: effectiveDeviceId || 'unknown',
    fcmToken: fcmToken || null,
    userAgent: (req.headers['user-agent'] || '').slice(0, 500),
    ip: req.ip,
    platform,
    deviceLabel,
    expiresAt: new Date(now.getTime() + JWT_EXPIRE_MS),
  });

  const token = generateToken(
    user._id,
    user.role,
    user.employeeId,
    sessionId,
    user.organization?._id || user.organization
  );
  const refreshToken = generateRefreshToken(user._id, sessionId);

  if (isNewDevice) {
    notifySecurityEvent({
      userId: user._id,
      title: '🔐 New Device Login',
      body: `Your account was signed in from a new device. If this wasn't you, contact HR immediately.`,
      action: 'new_device_login',
      extra: {
        deviceId: deviceId || '',
        ip: req.ip || '',
        userAgent: (req.headers['user-agent'] || '').slice(0, 200),
      },
    });
  }

  if (req.io && isReplacingSession) {

    req.io.to(`session:${previousSessionId}`).emit('force-logout', {
      reason: 'Logged in from another device',
      code: 'SESSION_REPLACED',
    });
    req.io.to(`user:${user._id}`).emit('force-logout', {
      reason: 'Logged in from another device',
      code: 'SESSION_REPLACED',
      keepSessionId: sessionId,
    });
  }

  if (platform === 'web') {
    setAuthCookies(res, req, { accessToken: token, refreshToken });
  }

  res.status(200).json({
    success: true,
    message: 'Login successful',
    token,
    refreshToken,
    sessionId,
    user: {
      id: user._id,
      employeeId: user.employeeId,
      fullName: user.fullName,
      email: user.email,
      role: user.role,
      organization: user.organization
        ? {
            id: user.organization._id || user.organization,
            name: user.organization.name,
            slug: user.organization.slug,
            companyCode: user.organization.companyCode,
            logo: user.organization.logo,
            status: user.organization.status,
          }
        : null,
      weekendType: user.weekendType,
      department: user.department?.name,
      designation: user.designation,
      phone: user.phone,
      profilePicture: user.profilePicture,
      isActive: user.isActive,
      isVerified: user.isVerified,
      deviceId: user.deviceId,
      shift: user.shift
        ? {
          id: user.shift._id,
          name: user.shift.name,
          code: user.shift.code,
          startTime: user.shift.startTime,
          endTime: user.shift.endTime,
          timing: `${user.shift.startTime} - ${user.shift.endTime}`,
          workingDays: user.shift.workingDays,
          weekendDays: user.shift.weekendDays,
          type: user.shift.type,
          isNightShift: user.shift.isNightShift,
        }
        : null,
    },
  });
});


exports.verifyTwoFactorLogin = asyncHandler(async (req, res) => {
  const { ticket, code } = req.body || {};
  if (!ticket || !code) {
    throw new AppError('ticket and code are required', 400, { code: 'MISSING_FIELDS' });
  }

  let payload;
  try {
    payload = jwt.verify(ticket, process.env.JWT_SECRET);
  } catch {
    throw new AppError('Login ticket expired. Sign in again.', 401, { code: 'TICKET_EXPIRED' });
  }
  if (payload.scope !== '2fa') {
    throw new AppError('Invalid ticket.', 401, { code: 'INVALID_TICKET' });
  }

  const user = await User.findById(payload.sub);
  if (!user || !user.isActive) {
    throw new AppError('User not found or deactivated.', 401, { code: 'USER_INVALID' });
  }

  // user ne beech mein 2FA off kar diya ho?
  const NotificationPreference = require('../models/NotificationPreference');
  const stillEnabled = await NotificationPreference.isTwoFactorEnabled(user._id);
  if (!stillEnabled) {
    throw new AppError('2FA is no longer enabled. Login again.', 401, { code: 'TFA_DISABLED' });
  }

  const { consumeOtp } = require('../services/otpService');
  const result = await consumeOtp({
    userId: user._id,
    code,
    purpose: 'login',
    ticketId: ticket.slice(-16),
  });

  if (result.error === 'invalid_code') {
    throw new AppError(
      `Incorrect code. ${result.attemptsLeft} attempt(s) left.`,
      401,
      { code: 'INVALID_OTP', details: { attemptsLeft: result.attemptsLeft } }
    );
  }
  if (result.error === 'too_many_attempts') {
    throw new AppError('Too many attempts. Request a new code.', 429, { code: 'OTP_LOCKED' });
  }
  if (result.error) {
    throw new AppError('Code expired. Request a new one.', 401, { code: 'OTP_EXPIRED' });
  }

  // ✅ Ab asli session/token banao — aapke existing login flow ke hisaab se
  await NotificationPreference.updateOne(
    { user: user._id },
    { $set: { 'security.twoFactorLastVerifiedAt': new Date() } }
  );

  // ── session create karo (aapke login jaisa) ──
  const crypto = require('crypto');
  const sessionId = crypto.randomUUID();
  const now = new Date();
  const deviceId = payload.deviceId || req.body.deviceId || null;
  const fcmToken = req.body.fcmToken || null;
  const platform = detectPlatform(req.body, req.headers['user-agent'] || '');

  user.currentSessionId = sessionId;
  user.currentSessionDeviceId = deviceId;
  user.sessionStartedAt = now;
  user.lastLogin = now;
  user.lastLoginIp = req.ip;
  user.lastActive = now;
  rememberFcmToken(user, fcmToken);
  await user.save({ validateBeforeSave: false });

  await Session.create({
    user: user._id,
    sessionId,
    deviceId: deviceId || 'unknown',
    fcmToken: fcmToken || null,
    userAgent: (req.headers['user-agent'] || '').slice(0, 500),
    ip: req.ip,
    platform,
    expiresAt: new Date(now.getTime() + JWT_EXPIRE_MS),
  });

  const token = generateToken(
    user._id,
    user.role,
    user.employeeId,
    sessionId,
    user.organization?._id || user.organization
  );
  const refreshToken = generateRefreshToken(user._id, sessionId);

  if (detectPlatform(req.body, req.headers['user-agent']) === 'web') {
    setAuthCookies(res, req, { accessToken: token, refreshToken });
  }

  res.status(200).json({
    success: true,
    message: 'Login successful',
    token,
    refreshToken,
    sessionId,
    user: {
      id: user._id,
      employeeId: user.employeeId,
      fullName: user.fullName,
      email: user.email,
      role: user.role,
      profilePicture: user.profilePicture,
      // ... jo aap login response mein bhejte ho
    },
  });
});

// ────────────────────────────────────────────────────────────────
// @desc    Resend 2FA OTP during login
// @route   POST /api/auth/2fa/resend
// @access  Public
// ────────────────────────────────────────────────────────────────
exports.resendTwoFactorCode = asyncHandler(async (req, res) => {
  const { ticket } = req.body || {};
  if (!ticket) {
    throw new AppError('ticket required', 400, { code: 'MISSING_TICKET' });
  }

  let payload;
  try {
    payload = jwt.verify(ticket, process.env.JWT_SECRET);
  } catch {
    throw new AppError('Ticket expired. Login again.', 401, { code: 'TICKET_EXPIRED' });
  }
  if (payload.scope !== '2fa') {
    throw new AppError('Invalid ticket.', 401, { code: 'INVALID_TICKET' });
  }

  const user = await User.findById(payload.sub).select('email');
  if (!user) throw new AppError('User not found.', 401, { code: 'USER_INVALID' });

  const { issueOtp } = require('../services/otpService');
  try {
    const { maskedEmail } = await issueOtp({
      user,
      purpose: 'login',
      ticketId: ticket.slice(-16),
    });
    res.status(200).json({ success: true, message: `New code sent to ${maskedEmail}.` });
  } catch (err) {
    if (err.status) throw new AppError(err.message, err.status, { code: 'OTP_RESEND_FAILED' });
    throw err;
  }
});


// ────────────────────────────────────────────────────────────────
// @desc    Get current user
// @route   GET /api/auth/me
// @access  Private
// ────────────────────────────────────────────────────────────────
exports.getMe = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user.id)
    .populate('organization', 'name slug companyCode logo status plan settings limits')
    .populate('department', 'name code description')
    .populate('shift', 'name code startTime endTime workingDays weekendDays type isNightShift breakDuration gracePeriod')
    .populate(
      'reportingManager',
      'employeeId firstName lastName email profilePicture role designation department'
    )
    .populate('createdBy', 'firstName lastName');

  if (!user) {
    throw new AppError('User not found', 404, { code: 'USER_NOT_FOUND' });
  }

  res.status(200).json({ success: true, user });
});

// ────────────────────────────────────────────────────────────────
// @desc    Update profile
// @route   PUT /api/auth/profile
// @access  Private
// ────────────────────────────────────────────────────────────────
const PROFILE_EDITABLE = new Set([
  'firstName', 'lastName', 'email', 'phone', 'gender', 'dateOfBirth',
  'maritalStatus', 'marriageAnniversary', 'spouseDetails',
  'bloodGroup', 'address', 'emergencyContact', 'profilePicture',
]);

const HR_EDITABLE = new Set([
  'salary', 'bankDetails', 'panNumber', 'pfNumber', 'uanNumber',
  'designation', 'department', 'weekendType', 'shift',
]);

const NESTED_KEYS = ['address', 'spouseDetails', 'emergencyContact'];

const ALLOWED_BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
const ALLOWED_GENDERS = ['male', 'female', 'other'];
const ALLOWED_MARITAL = ['single', 'married', 'divorced', 'widowed'];

const pickAllowed = (body, allowed) => {
  const out = {};
  for (const key of Object.keys(body || {})) {
    if (allowed.has(key)) out[key] = body[key];
  }
  return out;
};

const validateProfileUpdates = (updates) => {
  if (updates.email !== undefined) {
    const e = String(updates.email).trim().toLowerCase();
    if (!e || !/^\S+@\S+\.\S+$/.test(e)) {
      throw new AppError('Invalid email address', 400, { code: 'INVALID_EMAIL' });
    }
    updates.email = e;
  }
  if (updates.phone !== undefined) {
    const p = String(updates.phone).trim();
    if (p && !/^\+?[0-9\s\-()]{7,15}$/.test(p)) {
      throw new AppError('Invalid phone number', 400, { code: 'INVALID_PHONE' });
    }
    updates.phone = p;
  }
  if (updates.gender !== undefined && !ALLOWED_GENDERS.includes(updates.gender)) {
    throw new AppError('Invalid gender', 400, { code: 'INVALID_GENDER' });
  }
  if (updates.maritalStatus !== undefined && !ALLOWED_MARITAL.includes(updates.maritalStatus)) {
    throw new AppError('Invalid marital status', 400, { code: 'INVALID_MARITAL_STATUS' });
  }
  if (updates.bloodGroup !== undefined && updates.bloodGroup !== null
    && !ALLOWED_BLOOD_GROUPS.includes(updates.bloodGroup)) {
    throw new AppError('Invalid blood group', 400, { code: 'INVALID_BLOOD_GROUP' });
  }
  if (updates.dateOfBirth !== undefined && updates.dateOfBirth !== null) {
    const dob = new Date(updates.dateOfBirth);
    if (Number.isNaN(dob.getTime()) || dob > new Date()) {
      throw new AppError('Invalid date of birth', 400, { code: 'INVALID_DOB' });
    }
  }
  if (updates.marriageAnniversary !== undefined && updates.marriageAnniversary !== null) {
    const d = new Date(updates.marriageAnniversary);
    if (Number.isNaN(d.getTime()) || d > new Date()) {
      throw new AppError('Invalid marriage anniversary', 400, { code: 'INVALID_ANNIVERSARY' });
    }
  }
};

const deepMergeInto = (target, source) => {
  for (const key of NESTED_KEYS) {
    if (source[key] === undefined) continue;
    if (source[key] === null) { target[key] = undefined; continue; }
    if (typeof source[key] !== 'object') {
      throw new AppError(`${key} must be an object`, 400, { code: 'INVALID_NESTED' });
    }
    target[key] = { ...(target[key] || {}), ...source[key] };
    delete source[key];
  }
  Object.assign(target, source);
};

exports.updateProfile = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user.id);
  if (!user) throw new AppError('User not found', 404, { code: 'USER_NOT_FOUND' });

  const isAdmin = ADMIN_ROLES.includes(req.user.role);

  const allowed = new Set(PROFILE_EDITABLE);
  if (isAdmin) HR_EDITABLE.forEach((k) => allowed.add(k));

  const updates = pickAllowed(req.body, allowed);

  if (Object.keys(updates).length === 0) {
    throw new AppError('No updatable fields provided', 400, { code: 'NO_UPDATABLE_FIELDS' });
  }

  validateProfileUpdates(updates);

  if ('maritalStatus' in updates) {
    if (updates.maritalStatus === 'married') {
      if (!updates.marriageAnniversary && !user.marriageAnniversary) {
        throw new AppError(
          'Marriage anniversary date is required for married status',
          400, { code: 'MISSING_ANNIVERSARY' }
        );
      }
      updates.spouseDetails = updates.spouseDetails || user.spouseDetails || {};
    } else {
      updates.marriageAnniversary = undefined;
      updates.spouseDetails = {};
    }
  }

  if (updates.email) {
    const existingEmailUser = await User.findOne({
      _id: { $ne: user._id },
      email: updates.email,
    });
    if (existingEmailUser) {
      throw new AppError('Email address is already in use by another employee', 409, {
        code: 'EMAIL_EXISTS',
      });
    }
  }

  const oldData = user.toObject();

  if (!isAdmin) {
    const existingPending = await ProfileUpdateRequest.findOne({
      employee: user._id,
      requestType: 'profile_update_request',
      status: 'pending',
    });
    if (existingPending) {
      throw new AppError(
        'You already have a pending profile update request awaiting HR approval.',
        409,
        { code: 'PENDING_PROFILE_REQUEST' }
      );
    }

    const normalizeScalar = (v) => (v === null || v === undefined ? '' : String(v).trim());
    const normalizeDate = (v) => {
      if (!v) return '';
      const d = new Date(v);
      return Number.isNaN(d.getTime()) ? String(v).trim() : d.toISOString().slice(0, 10);
    };

    const changedUpdates = {};
    const previousValues = {};

    for (const [key, nextVal] of Object.entries(updates)) {
      const prevVal = oldData[key];
      if (key === 'dateOfBirth' || key === 'marriageAnniversary') {
        if (normalizeDate(prevVal) !== normalizeDate(nextVal)) {
          changedUpdates[key] = nextVal;
          previousValues[key] = prevVal ? normalizeDate(prevVal) : null;
        }
      } else if (nextVal && typeof nextVal === 'object' && !Array.isArray(nextVal)) {
        const prevObj = prevVal && typeof prevVal === 'object' ? prevVal : {};
        const subChanged = {};
        const subPrev = {};
        for (const [subKey, subVal] of Object.entries(nextVal)) {
          const a = typeof subVal === 'boolean' ? subVal : normalizeScalar(subVal);
          const b = typeof prevObj[subKey] === 'boolean' ? prevObj[subKey] : normalizeScalar(prevObj[subKey]);
          if (a !== b) {
            subChanged[subKey] = subVal;
            subPrev[subKey] = prevObj[subKey] ?? null;
          }
        }
        if (Object.keys(subChanged).length > 0) {
          changedUpdates[key] = subChanged;
          previousValues[key] = subPrev;
        }
      } else if (normalizeScalar(prevVal) !== normalizeScalar(nextVal)) {
        changedUpdates[key] = nextVal;
        previousValues[key] = prevVal ?? null;
      }
    }

    if (Object.keys(changedUpdates).length === 0) {
      throw new AppError('No changes detected to submit', 400, { code: 'NO_CHANGES' });
    }

    const orgId = getTenantId(req) || user.organization || null;
    const request = await ProfileUpdateRequest.create({
      organization: orgId,
      employee: user._id,
      requestedChanges: changedUpdates,
      previousValues,
      status: 'pending',
    });

    try {
      const { sendRoleBasedNotification } = require('../firebase/notificationService');
      const hrUsers = await User.find({
        ...(orgId ? { organization: orgId } : {}),
        role: { $in: ['hr_admin', 'admin', 'superadmin'] },
        isActive: true,
      }).select('_id');
      const hrIds = hrUsers.map((u) => u._id);
      if (hrIds.length > 0) {
        const empName = [user.firstName, user.lastName].filter(Boolean).join(' ') || user.employeeId || 'An employee';
        await sendRoleBasedNotification({
          title: 'Profile Update Request',
          message: `${empName} submitted basic profile changes for HR confirmation.`,
          type: 'profile',
          targetUsers: hrIds,
          meta: { requestId: request._id, employeeId: user._id },
          createdBy: user._id,
        }).catch(() => {});
      }
    } catch (_) {}

    return res.status(200).json({
      success: true,
      pendingApproval: true,
      message: 'Profile update submitted for HR confirmation',
      request,
    });
  }

  deepMergeInto(user, updates);

  if (isAdmin && req.body.salary && typeof user.calculateNetSalary === 'function') {
    user.calculateNetSalary();
  }

  await user.save();

  const changedFields = {};
  for (const key of Object.keys(updates)) {
    const before = oldData[key];
    const after = typeof user[key]?.toObject === 'function' ? user[key].toObject() : user[key];
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      changedFields[key] = { before, after };
    }
  }

  if (Object.keys(changedFields).length > 0) {
    await ProfileLog.create({
      user: user._id,
      changedBy: req.user.id,
      changes: changedFields,
      updatedAt: new Date(),
    });
  }

  res.status(200).json({
    success: true,
    message: 'Profile updated successfully',
    user: {
      id: user._id,
      employeeId: user.employeeId,
      firstName: user.firstName,
      lastName: user.lastName,
      fullName: user.fullName,
      email: user.email,
      phone: user.phone,
      gender: user.gender,
      dateOfBirth: user.dateOfBirth,
      maritalStatus: user.maritalStatus,
      marriageAnniversary: user.marriageAnniversary,
      spouseDetails: user.spouseDetails,
      bloodGroup: user.bloodGroup,
      address: user.address,
      emergencyContact: user.emergencyContact,
      profilePicture: user.profilePicture,
      department: user.department,
      designation: user.designation,
      role: user.role,
      daysToAnniversary: user.daysToAnniversary,
    },
  });
});

// ────────────────────────────────────────────────────────────────
// @desc    Update profile picture
// @route   PUT /api/auth/profile-picture
// @access  Private
// ────────────────────────────────────────────────────────────────
exports.updateProfilePicture = asyncHandler(async (req, res) => {
  if (!req.file) {
    throw new AppError('No file uploaded', 400, { code: 'NO_FILE' });
  }
  if (!req.file.mimetype.startsWith('image/')) {
    throw new AppError('Only image files are allowed', 400, {
      code: 'INVALID_FILE_TYPE',
    });
  }

  const result = await uploadToCloudinary(req.file.buffer, 'profile');
  const user = await User.findById(req.user.id);
  if (!user) {
    throw new AppError('User not found', 404, { code: 'USER_NOT_FOUND' });
  }

  if (user.profilePicturePublicId) {
    await deleteFromCloudinary(user.profilePicturePublicId);
  }

  user.profilePicture = result.url;
  user.profilePicturePublicId = result.publicId;
  await user.save({ validateBeforeSave: false });

  res.status(200).json({
    success: true,
    message: 'Profile picture updated successfully',
    profilePicture: user.profilePicture,
  });
});

// ────────────────────────────────────────────────────────────────
// @desc    Change password
// @route   PUT /api/auth/change-password
// @access  Private
// ────────────────────────────────────────────────────────────────
exports.changePassword = asyncHandler(async (req, res) => {
  const { currentPassword, newPassword } = req.body;

  if (typeof currentPassword !== 'string' || typeof newPassword !== 'string')
    throw new AppError('Current and new password required', 400, { code: 'MISSING_PASSWORDS' });

  if (newPassword.length < 8)
    throw new AppError('New password must be at least 8 characters', 400, { code: 'WEAK_PASSWORD' });

  if (currentPassword === newPassword)
    throw new AppError('New password must differ from the current one', 400, { code: 'SAME_PASSWORD' });

  const user = await User.findById(req.user.id).select('+password');
  if (!user) throw new AppError('User not found', 404, { code: 'USER_NOT_FOUND' });

  if (!(await user.matchPassword(currentPassword)))
    throw new AppError('Current password is incorrect', 401, { code: 'INVALID_CURRENT_PASSWORD' });

  const newSessionId = crypto.randomUUID();
  const now = new Date();

  const revokedOther = await Session.revokeAllForUser(user._id, {
    reason: 'password_change',
    exceptSessionId: req.sessionId || '__none__',
    revokedBy: user._id,
  });

  if (req.sessionId) {
    const current = await Session.findOne({
      user: user._id,
      sessionId: req.sessionId,
      revokedAt: null,
    });
    if (current) {
      current.sessionId = newSessionId;
      current.lastActiveAt = now;
      current.expiresAt = new Date(now.getTime() + JWT_EXPIRE_MS);
      await current.save();
    } else {
      await Session.create({
        user: user._id,
        sessionId: newSessionId,
        deviceId: user.deviceId || 'unknown',
        userAgent: (req.headers['user-agent'] || '').slice(0, 500),
        ip: req.ip,
        platform: detectPlatform(req.body, req.headers['user-agent']),
        expiresAt: new Date(now.getTime() + JWT_EXPIRE_MS),
      });
    }
  } else {
    await Session.create({
      user: user._id,
      sessionId: newSessionId,
      deviceId: user.deviceId || 'unknown',
      userAgent: (req.headers['user-agent'] || '').slice(0, 500),
      ip: req.ip,
      platform: detectPlatform(req.body, req.headers['user-agent']),
      expiresAt: new Date(now.getTime() + JWT_EXPIRE_MS),
    });
  }

  user.password = newPassword;
  user.currentSessionId = newSessionId;
  user.sessionStartedAt = now;
  await user.save();

  notifyPasswordChanged(user._id, { via: 'change-password' })
    .catch(() => { });

  if (req.io && revokedOther > 0) {
    req.io.to(`user:${user._id}`).emit('force-logout', {
      reason: 'Password changed on another device. Please log in again.',
      code: 'PASSWORD_CHANGED',
      keepSessionId: newSessionId,
    });
  }

  const token = generateToken(user._id, user.role, user.employeeId, newSessionId);

  res.status(200).json({
    success: true,
    message: `Password changed successfully. ${revokedOther} other device(s) signed out.`,
    token,
    sessionId: newSessionId,
    revokedOtherSessions: revokedOther,
  });
});

// ────────────────────────────────────────────────────────────────
// @desc    Forgot password
// @route   POST /api/auth/forgot-password
// @access  Public
// ────────────────────────────────────────────────────────────────
exports.forgotPassword = asyncHandler(async (req, res) => {
  const { email } = req.body;
  if (!email) {
    throw new AppError('Email required', 400, { code: 'MISSING_EMAIL' });
  }

  const user = await User.findOne({ email: email.toLowerCase().trim() })
    .select('+resetPasswordToken +resetPasswordExpire');

  if (!user) {
    return res.status(200).json({
      success: true,
      message: 'If that email exists, a reset link has been sent.',
    });
  }

  const resetToken = user.getResetPasswordToken();
  await user.save({ validateBeforeSave: false });

  const resetUrl = `${frontendUrl}/reset-password/${resetToken}`;
  const html = generateForgotPasswordEmail(resetUrl);

  try {
    await emailService.sendEmail({
      to: user.email,
      subject: 'HRMS Password Reset',
      html,
    });
  } catch (err) {
    user.resetPasswordToken = undefined;
    user.resetPasswordExpire = undefined;
    await user.save({ validateBeforeSave: false });
    throw new AppError('Email could not be sent', 500, {
      code: 'EMAIL_SEND_FAILED',
    });
  }

  res.status(200).json({ success: true, message: 'Password reset email sent' });
});

// ────────────────────────────────────────────────────────────────
// @desc    Reset password
// @route   PUT /api/auth/reset-password/:token
// @access  Public
// ────────────────────────────────────────────────────────────────
exports.resetPassword = asyncHandler(async (req, res) => {
  const { token } = req.params;
  const { password } = req.body;

  if (!password || password.length < 6) {
    throw new AppError('Password must be at least 6 characters', 400, {
      code: 'WEAK_PASSWORD',
    });
  }

  const hashedToken = crypto
    .createHash('sha256')
    .update(token)
    .digest('hex');

  const user = await User.findOne({
    resetPasswordToken: hashedToken,
    resetPasswordExpire: { $gt: Date.now() },
  }).select('+password');

  if (!user) {
    throw new AppError('Invalid or expired reset token', 400, {
      code: 'INVALID_RESET_TOKEN',
    });
  }

  user.password = password;
  user.resetPasswordToken = undefined;
  user.resetPasswordExpire = undefined;
  await user.save();

  await Session.revokeAllForUser(user._id, {
    reason: 'password_reset',
    revokedBy: user._id,
  });
  await User.findByIdAndUpdate(user._id, {
    $set: {
      currentSessionId: null,
      currentSessionDeviceId: null,
      sessionStartedAt: null,
    },
  });

  res.status(200).json({
    success: true,
    message: 'Password reset successful',
  });
});

// ────────────────────────────────────────────────────────────────
// @desc    Reset device ID (HR Admin / Superadmin only)
// @route   PATCH /api/users/:userId/reset-device
// @access  Private
// ────────────────────────────────────────────────────────────────
exports.resetDevice = asyncHandler(async (req, res) => {
  if (!ADMIN_ROLES.includes(req.user.role)) {
    throw new AppError('Not authorized', 403, { code: 'NOT_AUTHORIZED' });
  }

  const user = await User.findOne({ _id: req.params.userId, ...getTenantFilter(req) });
  if (!user) {
    throw new AppError('User not found', 404, { code: 'USER_NOT_FOUND' });
  }

  // 1. Revoke every session so any live JWT is rejected on next request.
  const revoked = await Session.revokeAllForUser(user._id, {
    reason: 'admin_reset',
    revokedBy: req.user._id,
  });

  // 2. Clear the device binding so the *next* login (from ANY device)
  //    is treated as a first-time bind.
  user.deviceId = null;
  user.allowWebLogin = false;
  user.lastLoginDevice = null;
  user.fcmToken = [];
  user.currentSessionId = null;
  user.currentSessionDeviceId = null;
  user.sessionStartedAt = null;

  await user.save({ validateBeforeSave: false });

  // 3. Kick the old device out of the app in real time.
  if (req.io) {
    req.io.to(`user:${user._id}`).emit('force-logout', {
      reason: 'Your device access was reset by HR. Please log in again.',
      code: 'DEVICE_RESET',
    });
  }

  await notifyDeviceReset(user._id);

  res.status(200).json({
    success: true,
    message: `Device & ${revoked} session(s) reset for ${user.firstName} ${user.lastName} (${user.employeeId}).`,
    revokedSessions: revoked,
    deviceId: null,
    allowWebLogin: false,
  });
});

// ────────────────────────────────────────────────────────────────
// @desc    Logout
// @route   POST /api/auth/logout
// @access  Private
// ────────────────────────────────────────────────────────────────
exports.logout = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user.id).select('currentSessionId fcmToken');
  const bodyToken = req.body?.fcmToken;

  if (req.sessionId) {
    const session = await Session.findOne({
      user: req.user.id,
      sessionId: req.sessionId,
    });
    if (session && !session.revokedAt) {
      session.revokedAt = new Date();
      session.revokedReason = 'logout';
      await session.save();
    }
    const tokenToDrop = session?.fcmToken || bodyToken;
    if (tokenToDrop) {
      await User.findByIdAndUpdate(req.user.id, { $pull: { fcmToken: tokenToDrop } });
    }
  } else if (bodyToken) {
    await User.findByIdAndUpdate(req.user.id, { $pull: { fcmToken: bodyToken } });
  }

  if (user && user.currentSessionId === req.sessionId) {
    await User.findByIdAndUpdate(req.user.id, {
      $set: {
        currentSessionId: null,
        currentSessionDeviceId: null,
        sessionStartedAt: null,
        // NOTE: deviceId is intentionally NOT cleared here.
        // The device stays bound until HR resets it.
      },
    });
  }

  clearAuthCookies(res, req);
  res.status(200).json({ success: true, message: 'Logged out successfully' });
});

// ────────────────────────────────────────────────────────────────
// @desc    Register / refresh this device's FCM push token
// @route   PUT /api/auth/fcm-token
// @access  Private
// ────────────────────────────────────────────────────────────────
exports.updateFcmToken = asyncHandler(async (req, res) => {
  const { fcmToken, replaceOthers = false } = req.body;

  if (!fcmToken || typeof fcmToken !== 'string') {
    throw new AppError('fcmToken (string) is required', 400, {
      code: 'MISSING_FCM_TOKEN',
    });
  }

  const user = await User.findById(req.user.id);
  if (!user) {
    throw new AppError('User not found', 404, { code: 'USER_NOT_FOUND' });
  }

  rememberFcmToken(user, fcmToken, { replaceOthers: replaceOthers === true });
  await user.save({ validateBeforeSave: false });

  if (req.sessionId) {
    await Session.updateOne(
      { user: user._id, sessionId: req.sessionId, revokedAt: null },
      { $set: { fcmToken, lastActiveAt: new Date() } }
    );
  }

  res.status(200).json({
    success: true,
    message: 'Push token registered',
    deviceCount: user.fcmToken.length,
  });
});

// ────────────────────────────────────────────────────────────────
// @desc    Get managers list (for reporting-manager dropdown)
// @route   GET /api/auth/managers
// @access  Private
// ────────────────────────────────────────────────────────────────
exports.getManagers = asyncHandler(async (req, res) => {
  const managers = await User.find({
    role: { $ne: ACCESS_ROLES.PLATFORM_SUPERADMIN },
    isActive: true,
    ...getTenantFilter(req),
  })
    .select('employeeId firstName lastName email department designation role managerAccess')
    .populate('department', 'name code')
    .sort({ firstName: 1 });

  res.status(200).json({ success: true, count: managers.length, data: managers });
});

// ────────────────────────────────────────────────────────────────
// @desc    Set user verification status (HR Admin / Superadmin only)
// @route   PATCH /api/auth/verify/:userId
// @access  Private
// ────────────────────────────────────────────────────────────────
exports.setVerification = asyncHandler(async (req, res) => {
  if (!ADMIN_ROLES.includes(req.user.role)) {
    throw new AppError('Not authorized', 403, { code: 'NOT_AUTHORIZED' });
  }

  const { isVerified } = req.body;
  if (typeof isVerified !== 'boolean') {
    throw new AppError('isVerified (boolean) required', 400, {
      code: 'INVALID_INPUT',
    });
  }

  const user = await User.findOne({ _id: req.params.userId, ...getTenantFilter(req) });
  if (!user) {
    throw new AppError('User not found', 404, { code: 'USER_NOT_FOUND' });
  }

  user.isVerified = isVerified;
  await user.save({ validateBeforeSave: false });

  if (isVerified) {
    await notifyVerificationChanged(user._id, true);
  } else {
    await recordSecurityEvent({
      userId: user._id,
      title: '⚠️ Account Unverified',
      body: 'Your account verification was removed by HR. Please contact HR.',
      action: 'verification_changed',
      extra: { isVerified: 'false' },
    });
  }

  res.status(200).json({
    success: true,
    message: `User ${user.fullName} is now ${isVerified ? 'verified' : 'unverified'}`,
    isVerified,
  });
});

// ────────────────────────────────────────────────────────────────
// @desc    Assign or update reporting manager for a user
// @route   PATCH /api/auth/assign-manager/:userId
// @access  Private (HR Admin / Superadmin only)
// ────────────────────────────────────────────────────────────────
exports.assignManager = asyncHandler(async (req, res) => {
  if (!ADMIN_ROLES.includes(req.user.role)) {
    throw new AppError(
      'Not authorized. Only HR Admin or Superadmin can assign managers.',
      403,
      { code: 'NOT_AUTHORIZED' }
    );
  }

  const { userId } = req.params;
  const { reportingManager } = req.body;
  const tenantFilter = getTenantFilter(req);

  const user = await User.findOne({ _id: userId, ...tenantFilter });
  if (!user) {
    throw new AppError('User not found', 404, { code: 'USER_NOT_FOUND' });
  }

  if (user._id.toString() === req.user.id.toString()) {
    throw new AppError(
      'You cannot assign yourself as your own reporting manager',
      400,
      { code: 'SELF_ASSIGNMENT' }
    );
  }

  if (
    reportingManager === null ||
    reportingManager === undefined ||
    reportingManager === '' ||
    reportingManager === 'NA'
  ) {
    user.reportingManager = null;
    await user.save({ validateBeforeSave: false });
    return res.status(200).json({
      success: true,
      message: `Reporting manager removed for ${user.firstName} ${user.lastName}`,
      reportingManager: null,
    });
  }

  const trimmed = String(reportingManager).trim();
  const managerQuery = mongoose.Types.ObjectId.isValid(trimmed)
    ? { _id: trimmed }
    : { employeeId: trimmed.toUpperCase() };

  const manager = await User.findOne({
    ...managerQuery,
    ...tenantFilter,
    isActive: true,
    role: { $ne: ACCESS_ROLES.PLATFORM_SUPERADMIN },
  });

  if (!manager) {
    throw new AppError(
      'Reporting manager not found or inactive',
      404,
      { code: 'MANAGER_NOT_FOUND' }
    );
  }

  if (manager._id.toString() === user._id.toString()) {
    throw new AppError('A user cannot be their own reporting manager', 400, {
      code: 'SELF_ASSIGNMENT',
    });
  }

  if (await wouldCreateReportingCycle(user._id, manager._id, tenantFilter)) {
    throw new AppError('Circular reporting hierarchy detected', 400, {
      code: 'CIRCULAR_HIERARCHY',
    });
  }

  user.reportingManager = manager._id;
  await user.save({ validateBeforeSave: false });

  res.status(200).json({
    success: true,
    message: 'Reporting manager assigned successfully',
    reportingManager: {
      id: manager._id,
      employeeId: manager.employeeId,
      fullName: `${manager.firstName} ${manager.lastName}`,
      role: manager.role,
      designation: manager.designation,
    },
  });
});

// ────────────────────────────────────────────────────────────────
// @desc    Check if current user is verified
// @route   GET /api/auth/check-verification
// @access  Private
// ────────────────────────────────────────────────────────────────
exports.checkVerification = asyncHandler(async (req, res) => {
  const incomingDeviceId = req.headers['device-id'] || req.body.deviceId;
  const userId = req.user.id;

  if (!incomingDeviceId) {
    throw new AppError('Device ID is required for verification', 400, {
      code: 'MISSING_DEVICE_ID',
    });
  }

  const user = await User.findById(userId)
    .select('+isVerified +deviceId +lastLoginDevice +lastLogin +isActive +loginAttempts +accountStatus')
    .populate('shift', 'name code startTime endTime workingDays weekendDays')
    .lean();

  if (!user) {
    throw new AppError('User not found', 404, { code: 'USER_NOT_FOUND' });
  }

  if (!user.isActive) {
    throw new AppError('Account is deactivated. Please contact HR.', 403, {
      code: 'ACCOUNT_DEACTIVATED',
      details: { isVerified: false, reason: 'ACCOUNT_DEACTIVATED' },
    });
  }

  if (!user.isVerified) {
    await User.findByIdAndUpdate(userId, {
      $inc: { loginAttempts: 1 },
      $set: { lastVerificationCheck: new Date() },
    });
    throw new AppError(
      'Your account has been unverified by HR. Please contact HR.',
      403,
      {
        code: 'UNVERIFIED_ACCOUNT',
        details: { isVerified: false, reason: 'UNVERIFIED_ACCOUNT' },
      }
    );
  }

  // ── Device binding check (NO auto-bind anymore) ───────────────
  // Device binding is established ONLY during login. This endpoint
  // must not bind a device, otherwise a reset device would
  // immediately re-bind itself on the next check.
  if (user.deviceId && user.deviceId !== incomingDeviceId) {
    await User.findByIdAndUpdate(userId, {
      $inc: { loginAttempts: 1 },
      $push: {
        securityLogs: {
          type: 'DEVICE_MISMATCH',
          deviceId: incomingDeviceId,
          timestamp: new Date(),
          ip: req.ip,
        },
      },
    });

    if (user.loginAttempts >= 5) {
      await User.findByIdAndUpdate(userId, {
        $set: { isActive: false, accountStatus: 'LOCKED' },
      });
      throw new AppError(
        'Account locked due to suspicious activity. Contact HR.',
        403,
        {
          code: 'ACCOUNT_LOCKED',
          details: { isVerified: false, reason: 'ACCOUNT_LOCKED' },
        }
      );
    }

    throw new AppError(
      'Login detected from new device. Please login again.',
      401,
      {
        code: 'DEVICE_MISMATCH',
        details: { isVerified: true, reason: 'DEVICE_MISMATCH' },
      }
    );
  }

  await User.findByIdAndUpdate(userId, {
    $set: { lastActivity: new Date() },
  });

  res.status(200).json({
    success: true,
    message: 'User verified successfully',
    isVerified: true,
    user: {
      id: user._id,
      fullName: user.fullName,
      email: user.email,
      role: user.role,
      department: user.department,
      designation: user.designation,
      profilePicture: user.profilePicture,
      shift: user.shift,
    },
    deviceMatched: true,
    lastLogin: user.lastLogin,
  });
});

// ────────────────────────────────────────────────────────────────
// @desc    Get users (paginated)
// @route   GET /api/auth/total-users
// @access  Private (HR Admin / Superadmin)
// ────────────────────────────────────────────────────────────────
exports.getUsers = asyncHandler(async (req, res) => {
  const {
    isActive,
    limit = 50,
    page = 1,
    search,
    department,
    role,
  } = req.query;

  const filter = {
    role: { $nin: ['superadmin', 'admin'] },
    ...getTenantFilter(req),
  };

  if (isActive !== undefined) {
    filter.isActive = isActive === 'true';
  }
  if (department) {
    filter.department = department;
  }
  if (role) {
    filter.role = role;
  }
  if (search) {
    const { buildPhoneConditions, escapeRegex } = require('../utils/phoneSearch');
    const regex = new RegExp(escapeRegex(search.trim()), 'i');
    filter.$or = [
      { firstName: regex },
      { lastName: regex },
      { employeeId: regex },
      { email: regex },
      { designation: regex },
      { phone: regex },
      ...buildPhoneConditions(search),
    ];
  }

  const pageNumber = Math.max(parseInt(page, 10) || 1, 1);
  const limitNumber = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 500);
  const skip = (pageNumber - 1) * limitNumber;

  const [users, total] = await Promise.all([
    User.find(filter)
      .select(
        '_id employeeId firstName lastName email role designation department isActive profilePicture'
      )
      .populate('department', 'name')
      .sort({ firstName: 1, lastName: 1 })
      .skip(skip)
      .limit(limitNumber)
      .lean(),

    User.countDocuments(filter),
  ]);

  res.status(200).json({
    success: true,
    count: users.length,
    total,
    page: pageNumber,
    limit: limitNumber,
    totalPages: Math.ceil(total / limitNumber),
    data: users,
  });
});

// ────────────────────────────────────────────────────────────────
// @desc    List my active sessions (devices)
// @route   GET /api/auth/sessions
// @access  Private
// ────────────────────────────────────────────────────────────────
exports.getSessions = asyncHandler(async (req, res) => {
  const now = new Date();
  const sessions = await Session.find({
    user: req.user.id,
    revokedAt: null,
    expiresAt: { $gt: now },
  })
    .sort({ lastActiveAt: -1 })
    .lean();

  res.status(200).json({
    success: true,
    count: sessions.length,
    currentSessionId: req.sessionId,
    data: sessions.map((s) => ({
      sessionId: s.sessionId,
      deviceId: s.deviceId,
      deviceLabel: s.deviceLabel,
      platform: s.platform,
      userAgent: s.userAgent,
      ip: maskIp(s.ip),
      createdAt: s.createdAt,
      lastActiveAt: s.lastActiveAt,
      expiresAt: s.expiresAt,
      isCurrent: s.sessionId === req.sessionId,
    })),
  });
});

// ────────────────────────────────────────────────────────────────
// @desc    Revoke a specific session (device) of mine
// @route   DELETE /api/auth/sessions/:sessionId
// @access  Private
// ────────────────────────────────────────────────────────────────
exports.revokeSession = asyncHandler(async (req, res) => {
  const { sessionId } = req.params;

  if (!sessionId) {
    throw new AppError('sessionId is required', 400, { code: 'MISSING_SESSION_ID' });
  }
  if (sessionId === req.sessionId) {
    throw new AppError('Use /logout to end your current session', 400, {
      code: 'CANNOT_REVOKE_CURRENT',
    });
  }

  const session = await Session.findOne({
    user: req.user.id,
    sessionId,
    revokedAt: null,
  });
  if (!session) {
    throw new AppError('Session not found or already revoked', 404, {
      code: 'SESSION_NOT_FOUND',
    });
  }

  session.revokedAt = new Date();
  session.revokedReason = 'user_revoked';
  session.revokedBy = req.user.id;
  await session.save();

  if (session.fcmToken) {
    await User.findByIdAndUpdate(req.user.id, { $pull: { fcmToken: session.fcmToken } });
  }

  if (req.io) {
    req.io.to(`session:${sessionId}`).emit('force-logout', {
      reason: 'This device was logged out from another device.',
      code: 'SESSION_REVOKED',
    });
  }

  res.status(200).json({ success: true, message: 'Session revoked' });
});

// ────────────────────────────────────────────────────────────────
// @desc    Revoke all my other sessions (keep current device)
// @route   DELETE /api/auth/sessions
// @access  Private
// ────────────────────────────────────────────────────────────────
exports.revokeAllOtherSessions = asyncHandler(async (req, res) => {
  const revoked = await Session.revokeAllForUser(req.user.id, {
    reason: 'user_revoked_all',
    exceptSessionId: req.sessionId || '__none__',
    revokedBy: req.user.id,
  });

  let keepToken = null;
  if (req.sessionId) {
    const cur = await Session.findOne({ user: req.user.id, sessionId: req.sessionId }).lean();
    keepToken = cur?.fcmToken || null;
  }
  await User.updateOne(
    { _id: req.user.id },
    keepToken ? { $set: { fcmToken: [keepToken] } } : { $set: { fcmToken: [] } }
  );

  if (req.io) {
    req.io.to(`user:${req.user.id}`).emit('force-logout', {
      reason: 'All other devices were signed out.',
      code: 'ALL_SESSIONS_REVOKED',
      keepSessionId: req.sessionId || null,
    });
  }

  res.status(200).json({
    success: true,
    message: `${revoked} other session(s) revoked`,
    revokedCount: revoked,
  });
});

// ────────────────────────────────────────────────────────────────
// @desc    Admin: list a user's active sessions
// @route   GET /api/auth/users/:userId/sessions
// @access  Private (HR Admin / Superadmin)
// ────────────────────────────────────────────────────────────────
exports.getUserSessions = asyncHandler(async (req, res) => {
  if (!ADMIN_ROLES.includes(req.user.role)) {
    throw new AppError('Not authorized', 403, { code: 'NOT_AUTHORIZED' });
  }

  const target = await User.findOne({ _id: req.params.userId, ...getTenantFilter(req) }).select(
    'employeeId firstName lastName email role'
  );
  if (!target) throw new AppError('User not found', 404, { code: 'USER_NOT_FOUND' });

  const sessions = await Session.find({
    user: target._id,
    revokedAt: null,
    expiresAt: { $gt: new Date() },
  })
    .sort({ lastActiveAt: -1 })
    .lean();

  res.status(200).json({
    success: true,
    user: {
      id: target._id,
      employeeId: target.employeeId,
      fullName: `${target.firstName} ${target.lastName}`,
      email: target.email,
    },
    count: sessions.length,
    data: sessions.map((s) => ({
      sessionId: s.sessionId,
      deviceId: s.deviceId,
      deviceLabel: s.deviceLabel,
      platform: s.platform,
      userAgent: s.userAgent,
      ip: maskIp(s.ip),
      createdAt: s.createdAt,
      lastActiveAt: s.lastActiveAt,
      expiresAt: s.expiresAt,
    })),
  });
});

// ────────────────────────────────────────────────────────────────
// @desc    Admin: revoke one session of a user
// @route   DELETE /api/auth/users/:userId/sessions/:sessionId
// @access  Private (HR Admin / Superadmin)
// ────────────────────────────────────────────────────────────────
exports.adminRevokeSession = asyncHandler(async (req, res) => {
  if (!ADMIN_ROLES.includes(req.user.role)) {
    throw new AppError('Not authorized', 403, { code: 'NOT_AUTHORIZED' });
  }

  const { userId, sessionId } = req.params;
  const session = await Session.findOne({ user: userId, sessionId, revokedAt: null });
  if (!session) {
    throw new AppError('Session not found or already revoked', 404, {
      code: 'SESSION_NOT_FOUND',
    });
  }

  session.revokedAt = new Date();
  session.revokedReason = 'admin_reset';
  session.revokedBy = req.user.id;
  await session.save();

  if (session.fcmToken) {
    await User.findByIdAndUpdate(userId, { $pull: { fcmToken: session.fcmToken } });
  }

  if (req.io) {
    req.io.to(`session:${sessionId}`).emit('force-logout', {
      reason: 'Your session was terminated by HR.',
      code: 'SESSION_REVOKED_BY_ADMIN',
    });
  }

  res.status(200).json({ success: true, message: 'Session revoked' });
});

// ────────────────────────────────────────────────────────────────
// @desc    Refresh access token
// @route   POST /api/auth/refresh-token
// @access  Public (requires valid refresh token)
// ────────────────────────────────────────────────────────────────
exports.refreshToken = asyncHandler(async (req, res) => {
  const cookies = parseCookies(req);
  const incomingRefreshToken =
    req.body?.refreshToken || req.headers['x-refresh-token'] || cookies.staffsync_refresh;

  if (!incomingRefreshToken) {
    throw new AppError('Refresh token is required', 400, {
      code: 'MISSING_REFRESH_TOKEN',
    });
  }

  const secret = process.env.JWT_REFRESH_SECRET || process.env.JWT_SECRET;
  let decoded;
  try {
    decoded = jwt.verify(incomingRefreshToken, secret);
  } catch (err) {
    throw new AppError('Invalid or expired refresh token. Please log in again.', 401, {
      code: 'REFRESH_TOKEN_EXPIRED',
    });
  }

  if (decoded.type !== 'refresh') {
    throw new AppError('Invalid token type', 401, {
      code: 'INVALID_TOKEN_TYPE',
    });
  }

  const user = await User.findById(decoded.id)
    .populate('organization', 'name companyCode status isActive');

  if (!user || !user.isActive) {
    throw new AppError('User not found or account deactivated', 401, {
      code: 'USER_INACTIVE',
    });
  }

  // Validate session if sessionId is present
  if (decoded.sessionId) {
    const session = await Session.findOne({
      user: user._id,
      sessionId: decoded.sessionId,
      revokedAt: null,
    });

    if (!session || session.expiresAt <= new Date()) {
      throw new AppError('Session expired or revoked. Please log in again.', 401, {
        code: 'SESSION_REVOKED',
      });
    }

    if (IS_SINGLE_DEVICE && user.currentSessionId && user.currentSessionId !== decoded.sessionId) {
      throw new AppError('Session replaced by another device.', 401, {
        code: 'SESSION_REPLACED',
      });
    }
  }

  const newToken = generateToken(
    user._id,
    user.role,
    user.employeeId,
    decoded.sessionId,
    user.organization?._id || user.organization
  );
  const newRefreshToken = generateRefreshToken(user._id, decoded.sessionId);

  if (cookies.staffsync_refresh || req.body?.platform === 'web') {
    setAuthCookies(res, req, { accessToken: newToken, refreshToken: newRefreshToken });
  }

  res.status(200).json({
    success: true,
    message: 'Token refreshed successfully',
    token: newToken,
    refreshToken: newRefreshToken,
  });
});

// ────────────────────────────────────────────────────────────────
// @desc    Get current user's profile update requests
// @route   GET /api/auth/profile-requests/my
// @access  Private
// ────────────────────────────────────────────────────────────────
exports.getMyProfileRequests = asyncHandler(async (req, res) => {
  const requests = await ProfileUpdateRequest.find({
    employee: req.user.id,
    requestType: 'profile_update_request',
  })
    .sort({ createdAt: -1 })
    .limit(20)
    .populate('reviewedBy', 'firstName lastName employeeId');

  res.status(200).json({
    success: true,
    requests,
  });
});

// ────────────────────────────────────────────────────────────────
// @desc    Get profile update requests for HR/Admin review
// @route   GET /api/auth/profile-requests
// @access  Private (HR/Admin)
// ────────────────────────────────────────────────────────────────
exports.getProfileUpdateRequests = asyncHandler(async (req, res) => {
  const { status } = req.query;
  const filter = { ...getTenantFilter(req), requestType: 'profile_update_request' };
  if (status && ['pending', 'approved', 'rejected'].includes(status)) {
    filter.status = status;
  }

  const requests = await ProfileUpdateRequest.find(filter)
    .sort({ createdAt: -1 })
    .populate('employee', 'firstName lastName employeeId email phone designation department profilePicture')
    .populate('reviewedBy', 'firstName lastName employeeId');

  const pendingCount = await ProfileUpdateRequest.countDocuments({
    ...getTenantFilter(req),
    requestType: 'profile_update_request',
    status: 'pending',
  });

  res.status(200).json({
    success: true,
    requests,
    pendingCount,
  });
});

// ────────────────────────────────────────────────────────────────
// @desc    Approve or reject a profile update request
// @route   PUT /api/auth/profile-requests/:id/review
// @access  Private (HR/Admin)
// ────────────────────────────────────────────────────────────────
exports.reviewProfileUpdateRequest = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { action, remarks } = req.body || {};

  if (!['approve', 'reject'].includes(action)) {
    throw new AppError('Action must be approve or reject', 400, { code: 'INVALID_ACTION' });
  }

  const request = await ProfileUpdateRequest.findOne({
    _id: id,
    requestType: 'profile_update_request',
    ...getTenantFilter(req),
  });
  if (!request) {
    throw new AppError('Profile update request not found', 404, { code: 'REQUEST_NOT_FOUND' });
  }

  if (request.status !== 'pending') {
    throw new AppError(`Request has already been ${request.status}`, 400, {
      code: 'ALREADY_REVIEWED',
    });
  }

  const employeeId = request.employee?._id || request.employee;
  const user = await User.findById(employeeId);
  if (!user) {
    throw new AppError('Employee not found', 404, { code: 'USER_NOT_FOUND' });
  }

  if (action === 'approve') {
    const changes = request.requestedChanges || {};
    if (changes.email) {
      const existingEmailUser = await User.findOne({
        _id: { $ne: user._id },
        email: String(changes.email).trim().toLowerCase(),
      });
      if (existingEmailUser) {
        throw new AppError('Email address is already in use by another employee', 409, {
          code: 'EMAIL_EXISTS',
        });
      }
    }

    const oldData = user.toObject();
    deepMergeInto(user, changes);
    await user.save({ validateBeforeSave: false });

    const changedFields = [];
    for (const key of Object.keys(changes)) {
      if (JSON.stringify(oldData[key]) !== JSON.stringify(user[key])) {
        changedFields.push(key);
      }
    }

    if (changedFields.length > 0) {
      await ProfileLog.create({
        organization: user.organization || getTenantId(req) || null,
        user: user._id,
        changedBy: req.user.id,
        source: 'admin',
        changes: changedFields.reduce((acc, f) => {
          acc[f] = { before: oldData[f], after: user[f] };
          return acc;
        }, {}),
        reason: 'Employee profile update approved by HR',
      }).catch(() => {});
    }
  }

  request.status = action === 'approve' ? 'approved' : 'rejected';
  request.reviewedBy = req.user.id;
  request.reviewedAt = new Date();
  request.reviewRemarks = remarks ? String(remarks).trim() : null;
  await request.save();

  try {
    const { sendRoleBasedNotification } = require('../firebase/notificationService');
    await sendRoleBasedNotification({
      title: action === 'approve' ? 'Profile Update Approved' : 'Profile Update Rejected',
      message:
        action === 'approve'
          ? 'Your submitted profile changes have been confirmed by HR.'
          : `Your submitted profile changes were rejected by HR.${request.reviewRemarks ? ` Reason: ${request.reviewRemarks}` : ''}`,
      type: 'profile',
      targetUsers: [user._id],
      meta: { requestId: request._id, status: request.status },
      createdBy: req.user.id,
    }).catch(() => {});
  } catch (_) {}

  res.status(200).json({
    success: true,
    message:
      action === 'approve'
        ? 'Profile update approved and applied'
        : 'Profile update request rejected',
    request,
  });
});

// ────────────────────────────────────────────────────────────────
// @desc    Enable or disable Web / iPhone PWA login for an employee
// @route   PUT /api/auth/users/:userId/web-access
// @access  Private (HR/Admin)
// ────────────────────────────────────────────────────────────────
exports.toggleWebLoginAccess = asyncHandler(async (req, res) => {
  const { userId } = req.params;
  const allowWebLogin = Boolean(req.body?.allowWebLogin);

  const user = await User.findOne({ _id: userId, ...getTenantFilter(req) });
  if (!user) {
    throw new AppError('Employee not found', 404, { code: 'USER_NOT_FOUND' });
  }

  user.allowWebLogin = allowWebLogin;
  if (allowWebLogin && user.deviceId && !String(user.deviceId).startsWith('web')) {
    user.deviceId = null;
  } else if (!allowWebLogin && user.deviceId && String(user.deviceId).startsWith('web')) {
    user.deviceId = null;
  }
  await user.save({ validateBeforeSave: false });

  const activeSessions = await Session.find({
    user: user._id,
    revokedAt: null,
  });
  const now = new Date();
  for (const s of activeSessions) {
    const shouldRevoke = allowWebLogin ? s.platform !== 'web' : s.platform === 'web';
    if (shouldRevoke) {
      s.revokedAt = now;
      s.revokedReason = 'admin_reset';
      await s.save();
    }
  }

  res.status(200).json({
    success: true,
    allowWebLogin: user.allowWebLogin,
    message: allowWebLogin
      ? 'Web / iPhone PWA access enabled for employee'
      : 'Web / iPhone PWA access disabled for employee',
  });
});

// ────────────────────────────────────────────────────────────────
// DPDP Act Privacy Notice, Consent & Biometric Data Purge
// ────────────────────────────────────────────────────────────────
exports.getPrivacyNotice = asyncHandler(async (req, res) => {
  res.status(200).json({
    success: true,
    version: '2027-01',
    act: 'Digital Personal Data Protection Act (India)',
    dataCollected: [
      'Employee identity & employment profile (name, employee ID, email, phone, department, designation)',
      'Attendance timestamps and GPS coordinates captured only during punch-in and punch-out',
      'Mathematical face embedding vector (for site employees only, used solely for attendance verification)',
      'Payroll, leave, and reimbursement documents stored on company-controlled infrastructure',
    ],
    storageLocation: 'Company-controlled MongoDB (scail_hrms) and local network storage (\\\\192.168.1.2\\appmedia\\hrms)',
    thirdPartySharing: 'No biometric, location, or HR data is sold or shared with advertising/analytics third parties.',
    retentionPolicy: 'Biometric face embeddings and active sessions are purged upon employee exit or consent withdrawal; statutory payroll/attendance records are retained per applicable Indian labour laws.',
    rights: [
      'Right to access and correct personal data',
      'Right to withdraw biometric consent and purge face templates via DELETE /api/auth/biometric-data',
      'Right to grievance redressal via HR',
    ],
  });
});

exports.recordDpdpConsent = asyncHandler(async (req, res) => {
  const {
    biometricConsent = false,
    locationConsent = true,
    version = '2027-01',
  } = req.body || {};

  const now = new Date();
  const user = await User.findByIdAndUpdate(
    req.user.id,
    {
      $set: {
        'dpdpConsent.accepted': true,
        'dpdpConsent.version': String(version).slice(0, 32),
        'dpdpConsent.acceptedAt': now,
        'dpdpConsent.withdrawnAt': null,
        'dpdpConsent.ip': req.ip || null,
        'dpdpConsent.biometricConsent': Boolean(biometricConsent),
        'dpdpConsent.locationConsent': Boolean(locationConsent),
      },
    },
    { new: true }
  ).select('dpdpConsent');

  res.status(200).json({
    success: true,
    message: 'DPDP consent recorded',
    dpdpConsent: user?.dpdpConsent || null,
  });
});

exports.withdrawBiometricConsent = asyncHandler(async (req, res) => {
  const FaceEmbedding = require('../models/FaceEmbedding');
  const deleted = await FaceEmbedding.deleteMany({ employee: req.user.id });

  await User.findByIdAndUpdate(req.user.id, {
    $set: {
      'dpdpConsent.biometricConsent': false,
      'dpdpConsent.withdrawnAt': new Date(),
    },
  });

  res.status(200).json({
    success: true,
    message: 'Biometric consent withdrawn and face template(s) purged.',
    purgedCount: deleted?.deletedCount || 0,
  });
});

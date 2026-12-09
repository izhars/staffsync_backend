// controllers/resignationController.js
const crypto = require('crypto');
const path = require('path');
const Resignation = require('../models/Resignation');
const { CLEARANCE_DEPARTMENTS } = require('../models/Resignation');
const User = require('../models/User');
const Department = require('../models/Department');
const Organization = require('../models/Organization');
const Expense = require('../models/Expense');
const Session = require('../models/Session');
const { getSupabaseClient } = require('../config/supabase');
const { buildMonthMap, summarize } = require('../services/attendanceResolver');
const { sendRoleBasedNotification } = require('../firebase/notificationService');
const { generateExitDocumentHtml } = require('../utils/exitDocumentGenerator');
const { ACCESS_ROLES } = require('../constants/roles');
const AppError = require('../utils/appError');
const asyncHandler = require('../utils/asyncHandler');
const { getTenantFilter, getTenantId } = require('../utils/tenantFilter');

const EXIT_BUCKET = process.env.SUPABASE_EXIT_DOCS_BUCKET || 'staffsync-exit-docs';
const SIGNED_URL_TTL_SEC = 3600;
const DAY_MS = 24 * 60 * 60 * 1000;

const actorName = (u) =>
  `${u?.firstName || ''} ${u?.lastName || ''}`.trim() || u?.email || 'System';

const addDays = (date, days) => {
  const dt = new Date(date);
  dt.setUTCDate(dt.getUTCDate() + Number(days || 0));
  return dt;
};

const diffDays = (from, to) => {
  if (!from || !to) return 0;
  const a = Date.UTC(new Date(from).getUTCFullYear(), new Date(from).getUTCMonth(), new Date(from).getUTCDate());
  const b = Date.UTC(new Date(to).getUTCFullYear(), new Date(to).getUTCMonth(), new Date(to).getUTCDate());
  return Math.round((b - a) / DAY_MS);
};

const round2 = (n) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;

async function ensureExitBucket() {
  const supabase = getSupabaseClient();
  if (!supabase) throw new AppError('Supabase storage is not configured', 500);
  const { data: buckets, error } = await supabase.storage.listBuckets();
  if (error) throw new AppError(`Storage error: ${error.message}`, 500);
  if (!(buckets || []).some((b) => b.name === EXIT_BUCKET)) {
    const { error: createErr } = await supabase.storage.createBucket(EXIT_BUCKET, {
      public: false,
      fileSizeLimit: 10 * 1024 * 1024,
    });
    if (createErr && !String(createErr.message).toLowerCase().includes('already exists')) {
      throw new AppError(`Failed to initialize exit storage bucket: ${createErr.message}`, 500);
    }
  }
  return supabase;
}

async function signSupportingDocs(docs = []) {
  const supabase = getSupabaseClient();
  if (!supabase || !docs.length) return docs;
  return Promise.all(
    docs.map(async (d) => {
      const obj = typeof d.toObject === 'function' ? d.toObject() : { ...d };
      if (!obj.storagePath) return obj;
      const { data, error } = await supabase.storage
        .from(obj.storageBucket || EXIT_BUCKET)
        .createSignedUrl(obj.storagePath, SIGNED_URL_TTL_SEC);
      return { ...obj, signedUrl: error ? null : data?.signedUrl || null };
    })
  );
}

async function serializeResignation(doc) {
  const obj = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
  obj.supportingDocuments = await signSupportingDocs(obj.supportingDocuments || []);
  const targetLwd = obj.effectiveLastWorkingDate || obj.approvedLastWorkingDate || obj.proposedLastWorkingDate;
  const remaining = targetLwd ? Math.max(0, diffDays(new Date(), targetLwd)) : 0;
  obj.remainingNoticeDays = ['Completed', 'Rejected', 'Withdrawn'].includes(obj.status) ? 0 : remaining;
  obj.allClearancesComplete = (obj.clearances || []).every(
    (c) => c.status === 'Cleared' || c.status === 'Not Applicable'
  );
  return obj;
}

function pushAudit(resignation, { action, category = 'resignation', details = '', previousValue = null, newValue = null, user }) {
  resignation.auditTrail.push({
    action,
    category,
    details,
    previousValue,
    newValue,
    performedBy: user?._id || null,
    performedByName: actorName(user),
    performedByRole: user?.role || '',
    performedAt: new Date(),
  });
}

function isHrOrSuperAdmin(user) {
  return [ACCESS_ROLES.PLATFORM_SUPERADMIN, ACCESS_ROLES.SUPER_ADMIN, ACCESS_ROLES.HR_ADMIN].includes(user?.role);
}

function canUpdateDepartmentClearance(user, resignation, dept) {
  if (isHrOrSuperAdmin(user)) return true;
  if (dept === 'Finance' && user?.role === ACCESS_ROLES.FINANCE) return true;
  if (dept === 'Reporting Manager') {
    const isDirectMgr = resignation.reportingManager && String(resignation.reportingManager) === String(user?._id);
    if (isDirectMgr || user?.role === ACCESS_ROLES.MANAGER) return true;
  }
  if (dept === 'IT') {
    const deptName = String(user?.department?.name || '').toLowerCase();
    const desig = String(user?.designation || '').toLowerCase();
    if (deptName.includes('it') || desig.includes('it') || user?.role === ACCESS_ROLES.MANAGER) return true;
  }
  return false;
}

// ============================================================================
// 1. EMPLOYEE PORTAL ENDPOINTS
// ============================================================================

/**
 * POST /api/resignations
 * Employee submits resignation request with optional supporting documents.
 */
exports.submitResignation = asyncHandler(async (req, res, next) => {
  const organization = getTenantId(req);
  if (!organization) return next(new AppError('Organization context is required', 400));

  const employee = await User.findById(req.user._id).populate('department', 'name');
  if (!employee) return next(new AppError('Employee not found', 404));

  const activeExisting = await Resignation.findOne({
    organization,
    employee: employee._id,
    status: { $in: ['Pending Approval', 'Approved', 'Notice Period'] },
  });
  if (activeExisting) {
    return next(new AppError('You already have an active resignation request in progress', 400));
  }

  const { resignationDate, proposedLastWorkingDate, reason, remarks } = req.body;
  if (!proposedLastWorkingDate || !reason) {
    return next(new AppError('Proposed last working date and reason are required', 400));
  }

  const resDate = resignationDate ? new Date(resignationDate) : new Date();
  const propLwd = new Date(proposedLastWorkingDate);
  if (Number.isNaN(resDate.getTime()) || Number.isNaN(propLwd.getTime())) {
    return next(new AppError('Invalid resignation or last working date', 400));
  }
  if (diffDays(resDate, propLwd) < 0) {
    return next(new AppError('Proposed last working date cannot be earlier than resignation date', 400));
  }

  const policyDays = Number(employee.noticePeriodDays ?? 30);
  const expectedEndDate = addDays(resDate, policyDays);
  const requestedDays = Math.max(0, diffDays(resDate, propLwd));
  const earlyRequested = requestedDays < policyDays;

  const uploadedDocs = [];
  const files = Array.isArray(req.files) ? req.files : req.file ? [req.file] : [];
  if (files.length > 0) {
    const supabase = await ensureExitBucket();
    for (const file of files) {
      const ext = path.extname(file.originalname || '') || '.pdf';
      const storagePath = `${organization}/${employee._id}/${Date.now()}_${crypto.randomBytes(4).toString('hex')}${ext}`;
      const { error: uploadErr } = await supabase.storage
        .from(EXIT_BUCKET)
        .upload(storagePath, file.buffer, { contentType: file.mimetype || 'application/octet-stream', upsert: false });
      if (uploadErr) return next(new AppError(`Failed to upload supporting document: ${uploadErr.message}`, 500));
      uploadedDocs.push({
        fileName: file.originalname || `document${ext}`,
        storageBucket: EXIT_BUCKET,
        storagePath,
        mimeType: file.mimetype || 'application/octet-stream',
        fileSize: file.size || 0,
      });
    }
  }

  const resignation = await Resignation.create({
    organization,
    employee: employee._id,
    employeeCode: employee.employeeId,
    employeeName: `${employee.firstName} ${employee.lastName}`.trim(),
    employeeEmail: employee.email,
    department: employee.department?._id || employee.department || null,
    departmentName: employee.department?.name || '',
    designation: employee.designation || '',
    reportingManager: employee.reportingManager || null,
    resignationDate: resDate,
    proposedLastWorkingDate: propLwd,
    effectiveLastWorkingDate: propLwd,
    reason: String(reason).trim(),
    remarks: String(remarks || '').trim(),
    supportingDocuments: uploadedDocs,
    status: 'Pending Approval',
    noticePeriod: {
      policyDays,
      expectedEndDate,
      mode: earlyRequested ? 'early_release' : 'standard',
      adjustedDays: requestedDays,
      earlyReleaseRequested: earlyRequested,
      earlyReleaseDate: earlyRequested ? propLwd : null,
      history: [
        {
          action: 'Resignation Submitted',
          mode: earlyRequested ? 'early_release' : 'standard',
          newLwd: propLwd,
          remarks: earlyRequested
            ? `Employee requested ${requestedDays} days notice (policy: ${policyDays} days)`
            : `Standard ${policyDays}-day notice period`,
          performedBy: employee._id,
          performedByName: actorName(employee),
        },
      ],
    },
    exitDocuments: {
      referenceNumber: `EXIT-${employee.employeeId}-${new Date().getFullYear()}`,
    },
    auditTrail: [
      {
        action: 'Resignation Submitted',
        category: 'resignation',
        details: `Reason: ${String(reason).trim()}. Proposed LWD: ${propLwd.toISOString().slice(0, 10)}.`,
        performedBy: employee._id,
        performedByName: actorName(employee),
        performedByRole: employee.role,
      },
    ],
  });

  const targetUsers = employee.reportingManager ? [employee.reportingManager] : [];
  await sendRoleBasedNotification({
    title: 'New Resignation Request',
    message: `${resignation.employeeName} (${resignation.employeeCode}) submitted a resignation request. Proposed LWD: ${propLwd.toISOString().slice(0, 10)}.`,
    type: 'resignation',
    targetRoles: [ACCESS_ROLES.HR_ADMIN, ACCESS_ROLES.SUPER_ADMIN],
    targetUsers,
    meta: { resignationId: resignation._id, employeeId: employee._id },
    createdBy: employee._id,
  });

  res.status(201).json({
    success: true,
    message: 'Resignation request submitted successfully',
    data: await serializeResignation(resignation),
  });
});

/**
 * GET /api/resignations/me
 * Employee views own resignation history & current exit status.
 */
exports.getMyResignation = asyncHandler(async (req, res) => {
  const tenantFilter = getTenantFilter(req);
  const list = await Resignation.find({ ...tenantFilter, employee: req.user._id })
    .sort({ createdAt: -1 });
  const serialized = await Promise.all(list.map(serializeResignation));
  res.json({
    success: true,
    data: serialized[0] || null,
    history: serialized,
    noticePolicyDays: Number(req.user?.noticePeriodDays ?? 30),
  });
});

/**
 * PUT /api/resignations/:id/withdraw
 * Employee withdraws a Pending Approval resignation.
 */
exports.withdrawResignation = asyncHandler(async (req, res, next) => {
  const tenantFilter = getTenantFilter(req);
  const resignation = await Resignation.findOne({
    _id: req.params.id,
    employee: req.user._id,
    ...tenantFilter,
  });
  if (!resignation) return next(new AppError('Resignation request not found', 404));
  if (resignation.status !== 'Pending Approval') {
    return next(new AppError('Only pending resignation requests can be withdrawn by the employee', 400));
  }

  resignation.status = 'Withdrawn';
  pushAudit(resignation, {
    action: 'Resignation Withdrawn',
    category: 'resignation',
    details: req.body?.remarks || 'Withdrawn by employee before HR approval',
    previousValue: 'Pending Approval',
    newValue: 'Withdrawn',
    user: req.user,
  });
  await resignation.save();

  await sendRoleBasedNotification({
    title: 'Resignation Withdrawn',
    message: `${resignation.employeeName} withdrew their resignation request.`,
    type: 'resignation',
    targetRoles: [ACCESS_ROLES.HR_ADMIN],
    meta: { resignationId: resignation._id },
    createdBy: req.user._id,
  });

  res.json({
    success: true,
    message: 'Resignation request withdrawn',
    data: await serializeResignation(resignation),
  });
});

// ============================================================================
// 2. HR / MANAGER / FINANCE / IT DASHBOARD ENDPOINTS
// ============================================================================

/**
 * GET /api/resignations
 * Role-scoped list + KPI statistics.
 */
exports.listResignations = asyncHandler(async (req, res) => {
  const tenantFilter = getTenantFilter(req);
  const baseQuery = { ...tenantFilter };

  const isPrivileged = [
    ACCESS_ROLES.PLATFORM_SUPERADMIN,
    ACCESS_ROLES.SUPER_ADMIN,
    ACCESS_ROLES.HR_ADMIN,
    ACCESS_ROLES.FINANCE,
  ].includes(req.user.role);

  if (!isPrivileged) {
    if ([ACCESS_ROLES.MANAGER, ACCESS_ROLES.TEAM_LEAD].includes(req.user.role)) {
      baseQuery.$or = [
        { reportingManager: req.user._id },
        { department: req.user.department },
        { employee: req.user._id },
      ];
    } else {
      baseQuery.employee = req.user._id;
    }
  }

  const allRecords = await Resignation.find(baseQuery).sort({ createdAt: -1 });

  const stats = {
    total: allRecords.length,
    pendingApproval: allRecords.filter((r) => r.status === 'Pending Approval').length,
    noticePeriod: allRecords.filter((r) => ['Approved', 'Notice Period'].includes(r.status)).length,
    completedExits: allRecords.filter((r) => r.status === 'Completed').length,
  };

  let filtered = allRecords;
  if (req.query.status && req.query.status !== 'All') {
    if (req.query.status === 'Notice Period') {
      filtered = filtered.filter((r) => ['Approved', 'Notice Period'].includes(r.status));
    } else {
      filtered = filtered.filter((r) => r.status === req.query.status);
    }
  }
  if (req.query.search) {
    const q = String(req.query.search).toLowerCase().trim();
    filtered = filtered.filter(
      (r) =>
        String(r.employeeName || '').toLowerCase().includes(q) ||
        String(r.employeeCode || '').toLowerCase().includes(q) ||
        String(r.departmentName || '').toLowerCase().includes(q) ||
        String(r.reason || '').toLowerCase().includes(q)
    );
  }

  const data = await Promise.all(filtered.map(serializeResignation));
  res.json({ success: true, stats, data });
});

/**
 * GET /api/resignations/:id
 */
exports.getResignationById = asyncHandler(async (req, res, next) => {
  const tenantFilter = getTenantFilter(req);
  const resignation = await Resignation.findOne({ _id: req.params.id, ...tenantFilter });
  if (!resignation) return next(new AppError('Resignation record not found', 404));

  const isPrivileged = [
    ACCESS_ROLES.PLATFORM_SUPERADMIN,
    ACCESS_ROLES.SUPER_ADMIN,
    ACCESS_ROLES.HR_ADMIN,
    ACCESS_ROLES.FINANCE,
    ACCESS_ROLES.MANAGER,
  ].includes(req.user.role);

  if (!isPrivileged && String(resignation.employee) !== String(req.user._id)) {
    return next(new AppError('Not authorized to view this resignation record', 403));
  }

  res.json({ success: true, data: await serializeResignation(resignation) });
});

/**
 * PATCH /api/resignations/:id/decision
 * HR approves, rejects, or negotiates Last Working Date.
 */
exports.reviewResignationDecision = asyncHandler(async (req, res, next) => {
  const tenantFilter = getTenantFilter(req);
  const resignation = await Resignation.findOne({ _id: req.params.id, ...tenantFilter });
  if (!resignation) return next(new AppError('Resignation record not found', 404));

  const { action, approvedLastWorkingDate, hrRemarks, rejectionReason } = req.body;
  if (!['approve', 'reject', 'negotiate'].includes(action)) {
    return next(new AppError('Action must be approve, reject, or negotiate', 400));
  }

  if (action === 'reject') {
    resignation.status = 'Rejected';
    resignation.rejectionReason = String(rejectionReason || hrRemarks || 'Rejected by HR').trim();
    resignation.hrRemarks = String(hrRemarks || resignation.rejectionReason).trim();
    resignation.reviewedBy = req.user._id;
    resignation.reviewedByName = actorName(req.user);
    resignation.reviewedAt = new Date();

    pushAudit(resignation, {
      action: 'Resignation Rejected',
      category: 'resignation',
      details: resignation.rejectionReason,
      newValue: 'Rejected',
      user: req.user,
    });
    await resignation.save();

    await sendRoleBasedNotification({
      title: 'Resignation Request Rejected',
      message: `Your resignation request was rejected by HR. Remarks: ${resignation.hrRemarks}`,
      type: 'resignation',
      targetUsers: [resignation.employee],
      meta: { resignationId: resignation._id },
      createdBy: req.user._id,
    });

    return res.json({ success: true, message: 'Resignation rejected', data: await serializeResignation(resignation) });
  }

  const nextLwd = approvedLastWorkingDate
    ? new Date(approvedLastWorkingDate)
    : resignation.approvedLastWorkingDate || resignation.proposedLastWorkingDate;

  if (Number.isNaN(nextLwd.getTime()) || diffDays(resignation.resignationDate, nextLwd) < 0) {
    return next(new AppError('Invalid approved last working date', 400));
  }

  const prevLwd = resignation.effectiveLastWorkingDate;
  resignation.approvedLastWorkingDate = nextLwd;
  resignation.effectiveLastWorkingDate = nextLwd;
  resignation.hrRemarks = String(hrRemarks || '').trim();
  resignation.reviewedBy = req.user._id;
  resignation.reviewedByName = actorName(req.user);
  resignation.reviewedAt = new Date();
  resignation.status = 'Notice Period';
  resignation.noticePeriod.adjustedDays = Math.max(0, diffDays(resignation.resignationDate, nextLwd));
  resignation.noticePeriod.hrApproved = true;
  resignation.noticePeriod.approvedBy = req.user._id;
  resignation.noticePeriod.approvedAt = new Date();

  if (action === 'negotiate') {
    resignation.noticePeriod.history.push({
      action: 'Last Working Date Negotiated',
      mode: resignation.noticePeriod.mode,
      previousLwd: prevLwd,
      newLwd: nextLwd,
      remarks: resignation.hrRemarks || 'Last working date revised by HR',
      performedBy: req.user._id,
      performedByName: actorName(req.user),
    });
  }

  await User.findByIdAndUpdate(resignation.employee, {
    $set: { status: 'resigned', dateOfLeaving: nextLwd },
  });

  pushAudit(resignation, {
    action: action === 'negotiate' ? 'LWD Negotiated & Approved' : 'Resignation Approved',
    category: 'resignation',
    details: `Approved LWD: ${nextLwd.toISOString().slice(0, 10)}. ${resignation.hrRemarks}`,
    previousValue: prevLwd,
    newValue: nextLwd,
    user: req.user,
  });
  await resignation.save();

  await sendRoleBasedNotification({
    title: action === 'negotiate' ? 'Last Working Date Updated' : 'Resignation Approved',
    message: `Your resignation is approved. Approved Last Working Date: ${nextLwd.toISOString().slice(0, 10)}.`,
    type: 'resignation',
    targetUsers: [resignation.employee],
    meta: { resignationId: resignation._id, approvedLastWorkingDate: nextLwd },
    createdBy: req.user._id,
  });

  // Notify clearance departments
  await sendRoleBasedNotification({
    title: 'Exit Clearance Initiated',
    message: `Exit clearance started for ${resignation.employeeName} (${resignation.employeeCode}). LWD: ${nextLwd.toISOString().slice(0, 10)}.`,
    type: 'exit_clearance',
    targetRoles: [ACCESS_ROLES.HR_ADMIN, ACCESS_ROLES.FINANCE],
    targetUsers: resignation.reportingManager ? [resignation.reportingManager] : [],
    meta: { resignationId: resignation._id },
    createdBy: req.user._id,
  });

  res.json({
    success: true,
    message: action === 'negotiate' ? 'Last working date updated' : 'Resignation approved and moved to Notice Period',
    data: await serializeResignation(resignation),
  });
});

// ============================================================================
// 3. NOTICE PERIOD MANAGEMENT
// ============================================================================

/**
 * PATCH /api/resignations/:id/notice-period
 * HR manages early release, notice period waiver, or buyout.
 */
exports.updateNoticePeriod = asyncHandler(async (req, res, next) => {
  const tenantFilter = getTenantFilter(req);
  const resignation = await Resignation.findOne({ _id: req.params.id, ...tenantFilter });
  if (!resignation) return next(new AppError('Resignation record not found', 404));

  const { mode, newLastWorkingDate, waivedDays = 0, buyoutDays = 0, buyoutAmount = 0, remarks = '' } = req.body;
  if (!['standard', 'early_release', 'waiver', 'buyout'].includes(mode)) {
    return next(new AppError('Invalid notice period mode', 400));
  }

  const prevLwd = resignation.effectiveLastWorkingDate || resignation.proposedLastWorkingDate;
  const nextLwd = newLastWorkingDate ? new Date(newLastWorkingDate) : prevLwd;
  if (Number.isNaN(nextLwd.getTime()) || diffDays(resignation.resignationDate, nextLwd) < 0) {
    return next(new AppError('Invalid last working date', 400));
  }

  resignation.noticePeriod.mode = mode;
  resignation.noticePeriod.waivedDays = Number(waivedDays || 0);
  resignation.noticePeriod.buyoutDays = Number(buyoutDays || 0);
  resignation.noticePeriod.buyoutAmount = Number(buyoutAmount || 0);
  resignation.noticePeriod.adjustedDays = Math.max(0, diffDays(resignation.resignationDate, nextLwd));
  resignation.noticePeriod.hrApproved = true;
  resignation.noticePeriod.approvedBy = req.user._id;
  resignation.noticePeriod.approvedAt = new Date();
  resignation.noticePeriod.remarks = String(remarks || '').trim();

  resignation.approvedLastWorkingDate = nextLwd;
  resignation.effectiveLastWorkingDate = nextLwd;

  resignation.noticePeriod.history.push({
    action: `Notice Period Updated (${mode.replace('_', ' ')})`,
    mode,
    previousLwd: prevLwd,
    newLwd: nextLwd,
    waivedDays: Number(waivedDays || 0),
    buyoutDays: Number(buyoutDays || 0),
    buyoutAmount: Number(buyoutAmount || 0),
    remarks: String(remarks || '').trim(),
    performedBy: req.user._id,
    performedByName: actorName(req.user),
  });

  await User.findByIdAndUpdate(resignation.employee, { $set: { dateOfLeaving: nextLwd } });

  pushAudit(resignation, {
    action: 'Notice Period Updated',
    category: 'notice_period',
    details: `Mode: ${mode}, LWD: ${nextLwd.toISOString().slice(0, 10)}, Waived: ${waivedDays}d, Buyout: ${buyoutDays}d (₹${buyoutAmount}). ${remarks}`,
    previousValue: prevLwd,
    newValue: nextLwd,
    user: req.user,
  });

  await resignation.save();

  await sendRoleBasedNotification({
    title: 'Notice Period Updated',
    message: `Your notice period policy was updated (${mode.replace('_', ' ')}). Effective LWD: ${nextLwd.toISOString().slice(0, 10)}.`,
    type: 'resignation',
    targetUsers: [resignation.employee],
    meta: { resignationId: resignation._id, mode },
    createdBy: req.user._id,
  });

  res.json({ success: true, message: 'Notice period updated', data: await serializeResignation(resignation) });
});

// ============================================================================
// 4. DEPARTMENT-WISE EXIT CLEARANCE
// ============================================================================

/**
 * PATCH /api/resignations/:id/clearance/:dept
 */
exports.updateDepartmentClearance = asyncHandler(async (req, res, next) => {
  const tenantFilter = getTenantFilter(req);
  const resignation = await Resignation.findOne({ _id: req.params.id, ...tenantFilter });
  if (!resignation) return next(new AppError('Resignation record not found', 404));

  const dept = decodeURIComponent(req.params.dept);
  if (!CLEARANCE_DEPARTMENTS.includes(dept)) {
    return next(new AppError(`Invalid clearance department: ${dept}`, 400));
  }

  if (!canUpdateDepartmentClearance(req.user, resignation, dept)) {
    return next(new AppError(`You are not authorized to update ${dept} clearance`, 403));
  }

  const { status, remarks = '' } = req.body;
  if (!['Pending', 'Cleared', 'Not Applicable'].includes(status)) {
    return next(new AppError('Clearance status must be Pending, Cleared, or Not Applicable', 400));
  }

  let item = resignation.clearances.find((c) => c.department === dept);
  if (!item) {
    resignation.clearances.push({ department: dept, status, remarks });
    item = resignation.clearances[resignation.clearances.length - 1];
  }

  const prevStatus = item.status;
  item.status = status;
  item.remarks = String(remarks || '').trim();
  item.updatedBy = req.user._id;
  item.updatedByName = actorName(req.user);
  item.updatedAt = new Date();

  pushAudit(resignation, {
    action: `${dept} Clearance: ${status}`,
    category: 'clearance',
    details: remarks || `${dept} clearance marked ${status}`,
    previousValue: prevStatus,
    newValue: status,
    user: req.user,
  });

  await resignation.save();

  await sendRoleBasedNotification({
    title: `${dept} Exit Clearance ${status}`,
    message: `${dept} exit clearance for ${resignation.employeeName} is now ${status}.`,
    type: 'exit_clearance',
    targetRoles: [ACCESS_ROLES.HR_ADMIN],
    targetUsers: [resignation.employee],
    meta: { resignationId: resignation._id, department: dept, status },
    createdBy: req.user._id,
  });

  res.json({ success: true, message: `${dept} clearance updated`, data: await serializeResignation(resignation) });
});

// ============================================================================
// 5. FULL & FINAL SETTLEMENT
// ============================================================================

/**
 * POST /api/resignations/:id/settlement/calculate
 */
exports.calculateSettlement = asyncHandler(async (req, res, next) => {
  const tenantFilter = getTenantFilter(req);
  const resignation = await Resignation.findOne({ _id: req.params.id, ...tenantFilter });
  if (!resignation) return next(new AppError('Resignation record not found', 404));

  const employee = await User.findById(resignation.employee);
  if (!employee) return next(new AppError('Employee not found', 404));

  const lwd = resignation.effectiveLastWorkingDate || resignation.approvedLastWorkingDate || resignation.proposedLastWorkingDate;
  const lwdDate = new Date(lwd);
  const year = lwdDate.getUTCFullYear();
  const month = lwdDate.getUTCMonth() + 1;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();

  let payableDays = 0;
  let workingDays = 0;
  try {
    const dayMap = await buildMonthMap({
      employeeId: employee._id,
      year,
      month,
      dateOfJoining: employee.dateOfJoining,
      dateOfLeaving: lwdDate,
    });
    const summary = summarize(dayMap);
    payableDays = Number(summary.payableDays || 0);
    workingDays = Number(summary.workDays || 0);
  } catch {
    payableDays = Math.min(daysInMonth, lwdDate.getUTCDate());
    workingDays = payableDays;
  }

  const salary = employee.salary || {};
  const monthlyGross =
    Number(salary.grossSalary || 0) ||
    Number(salary.basic || 0) +
      Number(salary.hra || 0) +
      Number(salary.medicalConveyance || 0) +
      Number(salary.conveyanceAllowance || 0) +
      Number(salary.specialAllowance || 0);

  const perDayGross = daysInMonth > 0 ? monthlyGross / daysInMonth : 0;
  const perDayBasic = daysInMonth > 0 ? Number(salary.basic || monthlyGross) / daysInMonth : 0;

  const autoPendingSalary = round2(perDayGross * payableDays);
  const eligibleLeaveDays = Number(employee.leaveBalance?.casual || 0) + Number(employee.leaveBalance?.combo || 0);
  const autoLeaveEncashment = round2(perDayBasic * eligibleLeaveDays);

  // Unpaid approved expenses
  const approvedExpenses = await Expense.find({
    employee: employee._id,
    status: 'approved',
  }).lean();
  const autoReimbursements = round2(approvedExpenses.reduce((sum, e) => sum + Number(e.amount || 0), 0));
  const autoNoticeRecovery = round2(Number(resignation.noticePeriod?.buyoutAmount || 0));

  const body = req.body || {};
  const pendingSalary = body.pendingSalary !== undefined ? Number(body.pendingSalary) : autoPendingSalary;
  const leaveEncashmentDays = body.leaveEncashmentDays !== undefined ? Number(body.leaveEncashmentDays) : eligibleLeaveDays;
  const leaveEncashmentAmount = body.leaveEncashmentAmount !== undefined ? Number(body.leaveEncashmentAmount) : round2(perDayBasic * leaveEncashmentDays);
  const reimbursements = body.reimbursements !== undefined ? Number(body.reimbursements) : autoReimbursements;
  const bonusOrIncentives = Number(body.bonusOrIncentives || 0);
  const advances = Number(body.advances || 0);
  const deductions = Number(body.deductions || 0);
  const noticePeriodRecovery = body.noticePeriodRecovery !== undefined ? Number(body.noticePeriodRecovery) : autoNoticeRecovery;
  const taxDeduction = Number(body.taxDeduction || 0);

  const grossEarnings = round2(pendingSalary + leaveEncashmentAmount + reimbursements + bonusOrIncentives);
  const totalDeductions = round2(advances + deductions + noticePeriodRecovery + taxDeduction);
  const netPayable = round2(grossEarnings - totalDeductions);

  resignation.settlement = {
    ...resignation.settlement,
    status: 'Pending Approval',
    workingDaysInExitMonth: workingDays,
    payableDaysInExitMonth: payableDays,
    pendingSalary,
    leaveEncashmentDays,
    leaveEncashmentAmount,
    reimbursements,
    bonusOrIncentives,
    advances,
    deductions,
    noticePeriodRecovery,
    taxDeduction,
    grossEarnings,
    totalDeductions,
    netPayable,
    notes: String(body.notes || resignation.settlement?.notes || '').trim(),
    calculatedAt: new Date(),
    calculatedBy: req.user._id,
  };

  pushAudit(resignation, {
    action: 'F&F Settlement Calculated',
    category: 'settlement',
    details: `Gross: ₹${grossEarnings}, Deductions: ₹${totalDeductions}, Net Payable: ₹${netPayable}`,
    newValue: { grossEarnings, totalDeductions, netPayable },
    user: req.user,
  });

  await resignation.save();

  await sendRoleBasedNotification({
    title: 'F&F Settlement Pending Approval',
    message: `Full & Final settlement calculated for ${resignation.employeeName} (Net Payable: ₹${netPayable}).`,
    type: 'settlement',
    targetRoles: [ACCESS_ROLES.FINANCE, ACCESS_ROLES.HR_ADMIN],
    meta: { resignationId: resignation._id, netPayable },
    createdBy: req.user._id,
  });

  res.json({ success: true, message: 'F&F Settlement calculated', data: await serializeResignation(resignation) });
});

/**
 * PATCH /api/resignations/:id/settlement/approve
 */
exports.approveSettlement = asyncHandler(async (req, res, next) => {
  const tenantFilter = getTenantFilter(req);
  const resignation = await Resignation.findOne({ _id: req.params.id, ...tenantFilter });
  if (!resignation) return next(new AppError('Resignation record not found', 404));

  const { status = 'Approved', paymentReference = '', notes } = req.body;
  if (!['Approved', 'Paid'].includes(status)) {
    return next(new AppError('Settlement approval status must be Approved or Paid', 400));
  }

  resignation.settlement.status = status;
  if (notes !== undefined) resignation.settlement.notes = String(notes).trim();
  if (status === 'Approved') {
    resignation.settlement.approvedAt = new Date();
    resignation.settlement.approvedBy = req.user._id;
    resignation.settlement.approvedByName = actorName(req.user);
  }
  if (status === 'Paid') {
    if (!resignation.settlement.approvedAt) {
      resignation.settlement.approvedAt = new Date();
      resignation.settlement.approvedBy = req.user._id;
      resignation.settlement.approvedByName = actorName(req.user);
    }
    resignation.settlement.paidAt = new Date();
    resignation.settlement.paymentReference = String(paymentReference || '').trim();
  }

  pushAudit(resignation, {
    action: `F&F Settlement ${status}`,
    category: 'settlement',
    details: `Net Payable: ₹${resignation.settlement.netPayable}${paymentReference ? ` (Ref: ${paymentReference})` : ''}`,
    newValue: status,
    user: req.user,
  });

  await resignation.save();

  await sendRoleBasedNotification({
    title: `F&F Settlement ${status}`,
    message: `Your Full & Final settlement (₹${resignation.settlement.netPayable}) has been marked ${status}.`,
    type: 'settlement',
    targetUsers: [resignation.employee],
    targetRoles: [ACCESS_ROLES.HR_ADMIN],
    meta: { resignationId: resignation._id, status },
    createdBy: req.user._id,
  });

  res.json({ success: true, message: `Settlement ${status}`, data: await serializeResignation(resignation) });
});

// ============================================================================
// 6. EXIT DOCUMENTS GENERATION
// ============================================================================

/**
 * GET /api/resignations/:id/documents/:docType
 * docType: relieving | experience | fnf | clearance
 */
exports.downloadExitDocument = asyncHandler(async (req, res, next) => {
  const tenantFilter = getTenantFilter(req);
  const resignation = await Resignation.findOne({ _id: req.params.id, ...tenantFilter });
  if (!resignation) return next(new AppError('Resignation record not found', 404));

  const isPrivileged = [
    ACCESS_ROLES.PLATFORM_SUPERADMIN,
    ACCESS_ROLES.SUPER_ADMIN,
    ACCESS_ROLES.HR_ADMIN,
    ACCESS_ROLES.FINANCE,
  ].includes(req.user.role);

  if (!isPrivileged && String(resignation.employee) !== String(req.user._id)) {
    return next(new AppError('Not authorized to access this exit document', 403));
  }

  const docType = String(req.params.docType || '').toLowerCase();
  if (!['relieving', 'experience', 'fnf', 'clearance'].includes(docType)) {
    return next(new AppError('Invalid document type. Use relieving, experience, fnf, or clearance', 400));
  }

  const [employee, organization] = await Promise.all([
    User.findById(resignation.employee).lean(),
    Organization.findById(resignation.organization).lean(),
  ]);

  const now = new Date();
  if (docType === 'relieving') resignation.exitDocuments.relievingLetterGeneratedAt = now;
  if (docType === 'experience') resignation.exitDocuments.experienceLetterGeneratedAt = now;
  if (docType === 'fnf') resignation.exitDocuments.fnfStatementGeneratedAt = now;
  if (docType === 'clearance') resignation.exitDocuments.clearanceReportGeneratedAt = now;

  pushAudit(resignation, {
    action: `Generated ${docType.toUpperCase()} Document`,
    category: 'document',
    details: `Downloaded ${docType} exit document`,
    user: req.user,
  });
  await resignation.save();

  const html = generateExitDocumentHtml(docType, { resignation, employee, organization });
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Content-Disposition', `inline; filename="${docType}-${resignation.employeeCode || 'exit'}.html"`);
  res.send(html);
});

// ============================================================================
// 7. EMPLOYEE ACCOUNT DEACTIVATION (PRESERVE ALL HISTORICAL DATA)
// ============================================================================

/**
 * POST /api/resignations/:id/deactivate
 */
exports.deactivateEmployeeAccount = asyncHandler(async (req, res, next) => {
  const tenantFilter = getTenantFilter(req);
  const resignation = await Resignation.findOne({ _id: req.params.id, ...tenantFilter });
  if (!resignation) return next(new AppError('Resignation record not found', 404));

  const lwd = resignation.effectiveLastWorkingDate || resignation.approvedLastWorkingDate || resignation.proposedLastWorkingDate;
  const forceAfterApproval = Boolean(req.body?.force);
  if (lwd && diffDays(new Date(), lwd) > 0 && !forceAfterApproval) {
    return next(
      new AppError(
        `Approved last working date (${new Date(lwd).toISOString().slice(0, 10)}) has not passed yet. Pass force=true to deactivate early.`,
        400
      )
    );
  }

  const sessionsRevoked = await Session.revokeAllForUser(resignation.employee, {
    reason: 'deactivated',
    revokedBy: req.user._id,
  });

  await User.findByIdAndUpdate(resignation.employee, {
    $set: {
      isActive: false,
      status: 'resigned',
      dateOfLeaving: lwd || new Date(),
      currentSessionId: null,
      currentSessionDeviceId: null,
      fcmToken: [],
    },
  });

  resignation.status = 'Completed';
  resignation.deactivation = {
    isDeactivated: true,
    deactivatedAt: new Date(),
    deactivatedBy: req.user._id,
    deactivatedByName: actorName(req.user),
    sessionsRevoked: Number(sessionsRevoked || 0),
    reason: String(req.body?.reason || 'Completed exit workflow & deactivated after LWD').trim(),
  };

  pushAudit(resignation, {
    action: 'Employee Account Deactivated & Exit Completed',
    category: 'deactivation',
    details: `Account deactivated (isActive=false). Revoked ${sessionsRevoked} active session(s). Historical payroll, attendance, and leave records preserved.`,
    newValue: { isActive: false, status: 'Completed', sessionsRevoked },
    user: req.user,
  });

  await resignation.save();

  await sendRoleBasedNotification({
    title: 'Exit Completed & Account Deactivated',
    message: `${resignation.employeeName} (${resignation.employeeCode}) exit process is complete and login access has been deactivated.`,
    type: 'resignation',
    targetRoles: [ACCESS_ROLES.HR_ADMIN, ACCESS_ROLES.SUPER_ADMIN],
    meta: { resignationId: resignation._id, employeeId: resignation.employee },
    createdBy: req.user._id,
  });

  res.json({
    success: true,
    message: 'Employee account deactivated and all active sessions revoked. Historical data preserved.',
    data: await serializeResignation(resignation),
  });
});

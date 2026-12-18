// controllers/preOnboardingController.js
const crypto = require('crypto');
const path = require('path');
const PreOnboarding = require('../models/PreOnboarding');
const User = require('../models/User');
const Organization = require('../models/Organization');
const Notification = require('../models/Notification');
const emailService = require('../services/emailService');
const { generateOfferLetterHtml } = require('../utils/offerLetterGenerator');
const { getSupabaseClient } = require('../config/supabase');
const AppError = require('../utils/appError');
const asyncHandler = require('../utils/asyncHandler');
const { getTenantFilter, getTenantId } = require('../utils/tenantFilter');
const { resolveEmployeeType, EMPLOYEE_TYPE_PREFIXES } = require('../utils/employeeType');

const PRIVATE_BUCKET = process.env.SUPABASE_PRE_ONBOARDING_BUCKET || 'SCAIL HRMS-pre-onboarding';
const TOKEN_TTL_DAYS = parseInt(process.env.PRE_ONBOARDING_TOKEN_DAYS || '14', 10);
const SIGNED_URL_TTL_SEC = 3600; // 1 hour

const DOC_LABELS = {
  aadhar: 'Aadhaar Card',
  'aadhar-front': 'Aadhaar Front',
  'aadhar-back': 'Aadhaar Back',
  pan: 'PAN Card',
  passport: 'Passport',
  resume: 'Resume / CV',
  experience: 'Experience Letter',
  'photo-id': 'Passport Size Photo',
  'bank-proof': 'Bank Passbook / Cancelled Cheque',
  education: 'Education Certificate',
  'offer-letter': 'Signed Offer Letter',
  other: 'Other Document',
};

// ── Token Crypto Helpers ────────────────────────────────────────
const getEncKey = () =>
  crypto
    .createHash('sha256')
    .update(String(process.env.JWT_SECRET || 'SCAIL HRMS-preonboarding-secret'))
    .digest();

const hashToken = (token) =>
  crypto.createHash('sha256').update(String(token)).digest('hex');

const encryptToken = (token) => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getEncKey(), iv);
  const enc = Buffer.concat([cipher.update(String(token), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
};

const decryptToken = (payload) => {
  try {
    if (!payload || !payload.includes(':')) return '';
    const [ivHex, tagHex, dataHex] = payload.split(':');
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      getEncKey(),
      Buffer.from(ivHex, 'hex')
    );
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const out = Buffer.concat([
      decipher.update(Buffer.from(dataHex, 'hex')),
      decipher.final(),
    ]);
    return out.toString('utf8');
  } catch (_) {
    return '';
  }
};

// ── Private Supabase Storage Helpers ────────────────────────────
const ensurePrivateBucket = async () => {
  const client = getSupabaseClient();
  const { data: existing } = await client.storage.getBucket(PRIVATE_BUCKET);
  if (existing) return client;
  const { error } = await client.storage.createBucket(PRIVATE_BUCKET, {
    public: false,
    fileSizeLimit: 15728640, // 15 MB
  });
  if (error && !String(error.message).toLowerCase().includes('already exists')) {
    throw new AppError(`Storage setup failed: ${error.message}`, 500);
  }
  return client;
};

const uploadPrivateDocument = async (file, orgId, candidateId, docType) => {
  const client = await ensurePrivateBucket();
  const ext = path.extname(file.originalname || '') || '.pdf';
  const safeBase = path
    .basename(file.originalname || docType, ext)
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 40);
  const storagePath = `org_${orgId || 'default'}/${candidateId}/${docType}_${Date.now()}_${safeBase}${ext}`;

  const { error } = await client.storage
    .from(PRIVATE_BUCKET)
    .upload(storagePath, file.buffer, {
      contentType: file.mimetype || 'application/octet-stream',
      upsert: true,
    });

  if (error) {
    throw new AppError(`Document upload failed: ${error.message}`, 500);
  }
  return { storageBucket: PRIVATE_BUCKET, storagePath };
};

const signDocuments = async (docs = []) => {
  if (!Array.isArray(docs) || docs.length === 0) return [];
  let client = null;
  try {
    client = getSupabaseClient();
  } catch (_) {
    client = null;
  }

  return Promise.all(
    docs.map(async (d) => {
      const obj = d.toObject ? d.toObject() : { ...d };
      let signedUrl = '';
      if (client && obj.storageBucket && obj.storagePath) {
        try {
          const { data } = await client.storage
            .from(obj.storageBucket)
            .createSignedUrl(obj.storagePath, SIGNED_URL_TTL_SEC);
          signedUrl = data?.signedUrl || '';
        } catch (_) {}
      }
      return {
        ...obj,
        signedUrl,
      };
    })
  );
};

// Recompute candidate status from requiredDocuments + documents
const recomputeCandidateStatus = (candidate) => {
  const docs = candidate.documents || [];
  const required = candidate.requiredDocuments || [];

  const anyRejected = docs.some((d) => d.status === 'rejected');
  if (anyRejected) {
    candidate.status = 'Rejected';
    return;
  }

  const allRequiredApproved =
    required.length > 0 &&
    required.every((reqType) =>
      docs.some((d) => d.type === reqType && d.status === 'approved')
    );

  if (allRequiredApproved) {
    candidate.status = 'Approved';
    return;
  }

  const anyApproved = docs.some((d) => d.status === 'approved');
  if (anyApproved) {
    candidate.status = 'Under Review';
    return;
  }

  if (candidate.submittedAt) {
    candidate.status = 'Submitted';
    return;
  }

  if (docs.length > 0 || (candidate.personalDetails && candidate.personalDetails.address)) {
    candidate.status = 'In Progress';
    return;
  }

  candidate.status = 'Invited';
};

const generateOfficialEmployeeId = async (category, orgId) => {
  const prefix =
    category === 'site'
      ? EMPLOYEE_TYPE_PREFIXES.site
      : EMPLOYEE_TYPE_PREFIXES.office;

  const existing = await User.find({
    ...(orgId ? { organization: orgId } : {}),
    employeeId: { $regex: `^${prefix}\\d+$`, $options: 'i' },
  })
    .select('employeeId')
    .lean();

  let maxNum = 100;
  for (const u of existing) {
    const m = String(u.employeeId || '').toUpperCase().match(new RegExp(`^${prefix}(\\d+)$`));
    if (m) {
      const n = parseInt(m[1], 10);
      if (n > maxNum) maxNum = n;
    }
  }
  return `${prefix}${maxNum + 1}`;
};

const serializeForHr = async (candidate) => {
  const obj = candidate.toObject ? candidate.toObject() : { ...candidate };
  const rawToken = decryptToken(obj.inviteTokenEncrypted);
  const documents = await signDocuments(obj.documents);
  delete obj.inviteTokenHash;
  delete obj.inviteTokenEncrypted;
  return {
    ...obj,
    documents,
    inviteToken: rawToken,
    portalPath: rawToken ? `/pre-onboarding/${rawToken}` : '',
    allRequiredApproved:
      (obj.requiredDocuments || []).length > 0 &&
      (obj.requiredDocuments || []).every((reqType) =>
        documents.some((d) => d.type === reqType && d.status === 'approved')
      ),
  };
};

// ============================================================================
// HR ADMIN ENDPOINTS
// ============================================================================

// POST /api/pre-onboarding
exports.createCandidate = asyncHandler(async (req, res) => {
  const tenantFilter = getTenantFilter(req);
  const orgId = getTenantId(req);
  const {
    firstName,
    lastName,
    email,
    phone = '',
    candidateCategory = 'office',
    designation = '',
    department = null,
    expectedJoiningDate = null,
    requiredDocuments,
    hrNotes = '',
  } = req.body || {};

  if (!firstName || !lastName || !email) {
    throw new AppError('First name, last name, and email are required.', 400);
  }

  const normalizedEmail = String(email).trim().toLowerCase();
  const existingUser = await User.findOne({ ...tenantFilter, email: normalizedEmail }).lean();
  if (existingUser) {
    throw new AppError('An active SCAIL HRMS user already exists with this email.', 400);
  }

  const existingCandidate = await PreOnboarding.findOne({
    ...tenantFilter,
    email: normalizedEmail,
    activated: false,
  }).lean();
  if (existingCandidate) {
    throw new AppError('A pre-onboarding candidate with this email already exists.', 400);
  }

  const rawToken = crypto.randomBytes(24).toString('hex');
  const tokenExpiresAt = new Date(Date.now() + TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);

  const candidate = await PreOnboarding.create({
    ...(orgId ? { organization: orgId } : {}),
    createdBy: req.user.id,
    firstName: String(firstName).trim(),
    lastName: String(lastName).trim(),
    email: normalizedEmail,
    phone: String(phone || '').trim(),
    candidateCategory: candidateCategory === 'site' ? 'site' : 'office',
    designation: String(designation || '').trim(),
    department: department || null,
    expectedJoiningDate: expectedJoiningDate ? new Date(expectedJoiningDate) : null,
    requiredDocuments:
      Array.isArray(requiredDocuments) && requiredDocuments.length > 0
        ? requiredDocuments
        : ['aadhar', 'pan', 'resume', 'bank-proof', 'photo-id'],
    hrNotes: String(hrNotes || '').trim(),
    status: 'Invited',
    inviteTokenHash: hashToken(rawToken),
    inviteTokenEncrypted: encryptToken(rawToken),
    tokenExpiresAt,
  });

  const data = await serializeForHr(candidate);
  res.status(201).json({
    success: true,
    message: 'Candidate profile created and secure onboarding link generated.',
    data,
  });
});

// GET /api/pre-onboarding
exports.listCandidates = asyncHandler(async (req, res) => {
  const tenantFilter = getTenantFilter(req);
  const { status, search } = req.query;

  const query = { ...tenantFilter };
  if (status && status !== 'All') {
    query.status = status;
  }

  const rows = await PreOnboarding.find(query)
    .populate('department', 'name')
    .sort({ createdAt: -1 })
    .lean();

  let list = await Promise.all(rows.map((r) => serializeForHr(r)));
  if (search && String(search).trim()) {
    const q = String(search).trim().toLowerCase();
    list = list.filter(
      (c) =>
        `${c.firstName} ${c.lastName}`.toLowerCase().includes(q) ||
        (c.email || '').toLowerCase().includes(q) ||
        (c.designation || '').toLowerCase().includes(q) ||
        (c.activatedEmployeeId || '').toLowerCase().includes(q)
    );
  }

  res.status(200).json({
    success: true,
    count: list.length,
    data: list,
  });
});

// GET /api/pre-onboarding/:id
exports.getCandidate = asyncHandler(async (req, res) => {
  const tenantFilter = getTenantFilter(req);
  const candidate = await PreOnboarding.findOne({ _id: req.params.id, ...tenantFilter })
    .populate('department', 'name')
    .lean();
  if (!candidate) {
    throw new AppError('Candidate not found', 404);
  }
  const data = await serializeForHr(candidate);
  res.status(200).json({ success: true, data });
});

// POST /api/pre-onboarding/:id/regenerate-link
exports.regenerateInviteLink = asyncHandler(async (req, res) => {
  const tenantFilter = getTenantFilter(req);
  const candidate = await PreOnboarding.findOne({ _id: req.params.id, ...tenantFilter });
  if (!candidate) throw new AppError('Candidate not found', 404);
  if (candidate.activated) {
    throw new AppError('Candidate is already converted to an active employee.', 400);
  }

  const rawToken = crypto.randomBytes(24).toString('hex');
  candidate.inviteTokenHash = hashToken(rawToken);
  candidate.inviteTokenEncrypted = encryptToken(rawToken);
  candidate.tokenExpiresAt = new Date(Date.now() + TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);
  await candidate.save();

  const data = await serializeForHr(candidate);
  res.status(200).json({
    success: true,
    message: 'New secure onboarding link generated.',
    data,
  });
});

// POST /api/pre-onboarding/:id/documents/:docId/review
exports.reviewDocument = asyncHandler(async (req, res) => {
  const tenantFilter = getTenantFilter(req);
  const { decision, remarks = '' } = req.body || {};

  if (!['approve', 'reject'].includes(decision)) {
    throw new AppError('Decision must be "approve" or "reject".', 400);
  }
  if (decision === 'reject' && !String(remarks).trim()) {
    throw new AppError('Remarks are required when rejecting a document.', 400);
  }

  const candidate = await PreOnboarding.findOne({ _id: req.params.id, ...tenantFilter });
  if (!candidate) throw new AppError('Candidate not found', 404);

  const doc = candidate.documents.id(req.params.docId);
  if (!doc) throw new AppError('Document not found', 404);

  doc.status = decision === 'approve' ? 'approved' : 'rejected';
  doc.remarks = String(remarks || '').trim();
  doc.reviewedBy = req.user.id;
  doc.reviewedAt = new Date();

  recomputeCandidateStatus(candidate);
  await candidate.save();

  const data = await serializeForHr(candidate);
  res.status(200).json({
    success: true,
    message: `Document ${doc.status}.`,
    data,
  });
});

// POST /api/pre-onboarding/:id/create-employee
exports.createEmployeeFromCandidate = asyncHandler(async (req, res) => {
  const tenantFilter = getTenantFilter(req);
  const orgId = getTenantId(req);
  const {
    employeeId: requestedEmployeeId,
    password,
    role = 'employee',
    weekendType,
    probationPeriodMonths = 6,
    dateOfJoining,
    shift,
    workMode = 'on-site',
  } = req.body || {};

  const candidate = await PreOnboarding.findOne({ _id: req.params.id, ...tenantFilter });
  if (!candidate) throw new AppError('Candidate not found', 404);

  if (candidate.activated && candidate.activatedUserId) {
    throw new AppError(
      `Employee already created (${candidate.activatedEmployeeId}).`,
      400
    );
  }

  // Enforce: ALL required documents must be approved before creating employee
  const missingOrUnapproved = (candidate.requiredDocuments || []).filter(
    (reqType) =>
      !candidate.documents.some((d) => d.type === reqType && d.status === 'approved')
  );
  if (missingOrUnapproved.length > 0 || candidate.status !== 'Approved') {
    throw new AppError(
      `Cannot create employee until all required documents are approved. Pending: ${missingOrUnapproved.join(', ')}`,
      400
    );
  }

  if (!password || String(password).length < 6) {
    throw new AppError('Temporary password (min 6 characters) is required.', 400);
  }

  const finalEmployeeId = requestedEmployeeId
    ? String(requestedEmployeeId).trim().toUpperCase()
    : await generateOfficialEmployeeId(candidate.candidateCategory, orgId);

  const duplicate = await User.findOne({
    ...tenantFilter,
    $or: [{ email: candidate.email }, { employeeId: finalEmployeeId }],
  }).lean();
  if (duplicate) {
    throw new AppError('Email or Employee ID already exists in Users.', 400);
  }

  const empType = resolveEmployeeType(finalEmployeeId);
  const finalWeekend =
    empType === 'site'
      ? 'none'
      : weekendType === 'saturday_sunday'
        ? 'saturday_sunday'
        : 'sunday';

  const joinDate = dateOfJoining
    ? new Date(dateOfJoining)
    : candidate.expectedJoiningDate || new Date();
  const probMonths = Number(probationPeriodMonths ?? 6);
  const probEnd = new Date(joinDate);
  probEnd.setMonth(probEnd.getMonth() + probMonths);

  const pd = candidate.personalDetails || {};
  const user = await User.create({
    ...(orgId ? { organization: orgId } : {}),
    employeeId: finalEmployeeId,
    employeeType: empType,
    firstName: candidate.firstName,
    lastName: candidate.lastName,
    email: candidate.email,
    password: String(password),
    phone: candidate.phone || '0000000000',
    role,
    designation: candidate.designation || '',
    department: candidate.department || undefined,
    shift: shift || undefined,
    workMode,
    weekendType: finalWeekend,
    dateOfJoining: joinDate,
    probationPeriodMonths: probMonths,
    probationStartDate: joinDate,
    probationEndDate: probEnd,
    originalProbationEndDate: probEnd,
    probationStatus: 'In Probation',
    isProbationCompleted: false,
    gender: ['male', 'female', 'other'].includes(String(pd.gender || '').toLowerCase())
      ? String(pd.gender).toLowerCase()
      : undefined,
    dateOfBirth: pd.dateOfBirth ? new Date(pd.dateOfBirth) : undefined,
    panNumber: pd.panNumber || undefined,
    aadhaarNumber: pd.aadhaarNumber || undefined,
    bankDetails: {
      accountNumber: pd.bankAccountNumber || undefined,
      ifscCode: pd.ifscCode || undefined,
      bankName: pd.bankName || undefined,
    },
    isActive: true,
    status: 'active',
  });

  candidate.activated = true;
  candidate.activatedUserId = user._id;
  candidate.activatedEmployeeId = user.employeeId;
  candidate.activatedAt = new Date();
  candidate.activatedBy = req.user.id;
  await candidate.save();

  res.status(201).json({
    success: true,
    message: `Employee ${user.employeeId} created and activated successfully.`,
    data: {
      employee: {
        _id: user._id,
        employeeId: user.employeeId,
        employeeType: user.employeeType,
        fullName: `${user.firstName} ${user.lastName}`,
        email: user.email,
        weekendType: user.weekendType,
      },
      candidate: await serializeForHr(candidate),
    },
  });
});

// DELETE /api/pre-onboarding/:id
exports.deleteCandidate = asyncHandler(async (req, res) => {
  const tenantFilter = getTenantFilter(req);
  const candidate = await PreOnboarding.findOne({ _id: req.params.id, ...tenantFilter });
  if (!candidate) throw new AppError('Candidate not found', 404);
  if (candidate.activated) {
    throw new AppError('Cannot delete an already activated candidate.', 400);
  }
  await PreOnboarding.deleteOne({ _id: candidate._id });
  res.status(200).json({ success: true, message: 'Candidate deleted.' });
});

const ensureAllRequiredDocsApproved = (candidate) => {
  const reqDocs = candidate.requiredDocuments || [];
  const allApproved =
    candidate.status === 'Approved' ||
    (reqDocs.length > 0 &&
      reqDocs.every((type) =>
        (candidate.documents || []).some((d) => d.type === type && d.status === 'approved')
      ));
  if (!allApproved) {
    throw new AppError(
      'All required documents must be verified and approved before generating or sending an offer letter.',
      400
    );
  }
};

// GET /api/pre-onboarding/:id/offer-letter
exports.generateOfferLetter = asyncHandler(async (req, res) => {
  const tenantFilter = getTenantFilter(req);
  const candidate = await PreOnboarding.findOne({ _id: req.params.id, ...tenantFilter })
    .populate('department', 'name');
  if (!candidate) throw new AppError('Candidate not found', 404);
  ensureAllRequiredDocsApproved(candidate);

  const organization = await Organization.findById(candidate.organization).lean();
  const offeredSalary =
    req.query.offeredSalary !== undefined
      ? Number(req.query.offeredSalary)
      : Number(candidate.offerLetter?.offeredSalary || 0);
  const joiningDate = req.query.joiningDate || candidate.offerLetter?.joiningDate || candidate.expectedJoiningDate;
  const workLocation = req.query.workLocation !== undefined ? String(req.query.workLocation) : candidate.offerLetter?.workLocation || '';
  const remarks = req.query.remarks !== undefined ? String(req.query.remarks) : candidate.offerLetter?.remarks || '';
  const refNo =
    candidate.offerLetter?.referenceNumber ||
    `OFFER-${new Date().getFullYear()}-${String(candidate._id).slice(-5).toUpperCase()}`;

  candidate.offerLetter = {
    ...(candidate.offerLetter || {}),
    referenceNumber: refNo,
    offeredSalary,
    joiningDate: joiningDate ? new Date(joiningDate) : null,
    workLocation,
    remarks,
    generatedAt: new Date(),
    generatedBy: req.user._id,
  };
  await candidate.save();

  const html = generateOfferLetterHtml({
    candidate,
    organization,
    offeredSalary,
    joiningDate,
    workLocation,
    remarks,
    referenceNumber: refNo,
  });

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `inline; filename="Offer-Letter-${String(candidate.firstName || 'Candidate').replace(/\s+/g, '_')}.html"`
  );
  res.send(html);
});

// POST /api/pre-onboarding/:id/offer-letter/send
exports.sendOfferLetterEmail = asyncHandler(async (req, res) => {
  const tenantFilter = getTenantFilter(req);
  const candidate = await PreOnboarding.findOne({ _id: req.params.id, ...tenantFilter })
    .populate('department', 'name');
  if (!candidate) throw new AppError('Candidate not found', 404);
  ensureAllRequiredDocsApproved(candidate);

  const organization = await Organization.findById(candidate.organization).lean();
  const orgName = organization?.name || 'SCAIL HRMS';
  const body = req.body || {};

  const offeredSalary =
    body.offeredSalary !== undefined
      ? Number(body.offeredSalary)
      : Number(candidate.offerLetter?.offeredSalary || 0);
  const joiningDate = body.joiningDate || candidate.offerLetter?.joiningDate || candidate.expectedJoiningDate;
  const workLocation = body.workLocation !== undefined ? String(body.workLocation) : candidate.offerLetter?.workLocation || '';
  const remarks = body.remarks !== undefined ? String(body.remarks) : candidate.offerLetter?.remarks || '';
  const refNo =
    candidate.offerLetter?.referenceNumber ||
    `OFFER-${new Date().getFullYear()}-${String(candidate._id).slice(-5).toUpperCase()}`;

  const offerHtml = generateOfferLetterHtml({
    candidate,
    organization,
    offeredSalary,
    joiningDate,
    workLocation,
    remarks,
    referenceNumber: refNo,
  });

  const fullName = `${candidate.firstName || ''} ${candidate.lastName || ''}`.trim();
  const subject = body.subject || `Offer of Employment — ${orgName} (${refNo})`;
  const emailResult = await emailService.sendEmail({
    to: candidate.email,
    subject,
    html: offerHtml,
    text: `Dear ${fullName}, congratulations! Your pre-onboarding documents have been verified. Please find your Offer Letter (${refNo}) from ${orgName}.`,
    attachments: [
      {
        filename: `Offer-Letter-${fullName.replace(/\s+/g, '_')}.html`,
        content: offerHtml,
        contentType: 'text/html',
      },
    ],
  });

  candidate.offerLetter = {
    ...(candidate.offerLetter || {}),
    referenceNumber: refNo,
    offeredSalary,
    joiningDate: joiningDate ? new Date(joiningDate) : null,
    workLocation,
    remarks,
    generatedAt: candidate.offerLetter?.generatedAt || new Date(),
    generatedBy: candidate.offerLetter?.generatedBy || req.user._id,
    sentAt: new Date(),
    sentBy: req.user._id,
    sentTo: candidate.email,
  };
  await candidate.save();

  res.status(200).json({
    success: true,
    message: `Offer letter sent to ${candidate.email}`,
    emailResult,
    data: await serializeForHr(candidate),
  });
});

// ============================================================================
// PUBLIC TOKEN-BASED CANDIDATE PORTAL
// ============================================================================

const loadCandidateByToken = async (rawToken) => {
  if (!rawToken) throw new AppError('Onboarding token is required.', 400);
  const candidate = await PreOnboarding.findOne({
    inviteTokenHash: hashToken(rawToken),
  }).populate('department', 'name');

  if (!candidate) {
    throw new AppError('Invalid or unknown onboarding link.', 404);
  }
  if (candidate.tokenExpiresAt && new Date(candidate.tokenExpiresAt) < new Date()) {
    throw new AppError('This onboarding link has expired. Please contact HR for a new link.', 410);
  }
  return candidate;
};

// GET /api/pre-onboarding/portal/:token
exports.getCandidatePortal = asyncHandler(async (req, res) => {
  const candidate = await loadCandidateByToken(req.params.token);
  const obj = candidate.toObject();
  const documents = await signDocuments(obj.documents);

  res.status(200).json({
    success: true,
    data: {
      firstName: obj.firstName,
      lastName: obj.lastName,
      email: obj.email,
      phone: obj.phone,
      candidateCategory: obj.candidateCategory,
      designation: obj.designation,
      department: obj.department?.name || '',
      expectedJoiningDate: obj.expectedJoiningDate,
      personalDetails: obj.personalDetails || {},
      requiredDocuments: (obj.requiredDocuments || []).map((t) => ({
        type: t,
        label: DOC_LABELS[t] || t,
      })),
      documents,
      status: obj.status,
      activated: obj.activated,
      activatedEmployeeId: obj.activatedEmployeeId || '',
      submittedAt: obj.submittedAt,
      tokenExpiresAt: obj.tokenExpiresAt,
    },
  });
});

// PUT /api/pre-onboarding/portal/:token/details
exports.updateCandidatePersonalDetails = asyncHandler(async (req, res) => {
  const candidate = await loadCandidateByToken(req.params.token);
  if (candidate.activated) {
    throw new AppError('Your onboarding is already completed and account activated.', 400);
  }

  const { phone, personalDetails = {} } = req.body || {};
  if (phone !== undefined) candidate.phone = String(phone).trim();

  candidate.personalDetails = {
    ...(candidate.personalDetails?.toObject?.() || candidate.personalDetails || {}),
    dateOfBirth: String(personalDetails.dateOfBirth ?? candidate.personalDetails?.dateOfBirth ?? ''),
    gender: String(personalDetails.gender ?? candidate.personalDetails?.gender ?? ''),
    address: String(personalDetails.address ?? candidate.personalDetails?.address ?? ''),
    emergencyContactName: String(personalDetails.emergencyContactName ?? candidate.personalDetails?.emergencyContactName ?? ''),
    emergencyContactPhone: String(personalDetails.emergencyContactPhone ?? candidate.personalDetails?.emergencyContactPhone ?? ''),
    panNumber: String(personalDetails.panNumber ?? candidate.personalDetails?.panNumber ?? ''),
    aadhaarNumber: String(personalDetails.aadhaarNumber ?? candidate.personalDetails?.aadhaarNumber ?? ''),
    bankAccountNumber: String(personalDetails.bankAccountNumber ?? candidate.personalDetails?.bankAccountNumber ?? ''),
    ifscCode: String(personalDetails.ifscCode ?? candidate.personalDetails?.ifscCode ?? ''),
    bankName: String(personalDetails.bankName ?? candidate.personalDetails?.bankName ?? ''),
  };

  recomputeCandidateStatus(candidate);
  await candidate.save();

  res.status(200).json({
    success: true,
    message: 'Personal details saved.',
    data: { status: candidate.status, personalDetails: candidate.personalDetails },
  });
});

// POST /api/pre-onboarding/portal/:token/documents
exports.uploadCandidateDocument = asyncHandler(async (req, res) => {
  const candidate = await loadCandidateByToken(req.params.token);
  if (candidate.activated) {
    throw new AppError('Your onboarding is already completed.', 400);
  }
  if (!req.file) {
    throw new AppError('Please attach a document file.', 400);
  }
  const type = String(req.body?.type || 'other').trim();
  if (!DOC_LABELS[type]) {
    throw new AppError(`Invalid document type: ${type}`, 400);
  }

  const { storageBucket, storagePath } = await uploadPrivateDocument(
    req.file,
    candidate.organization,
    candidate._id,
    type
  );

  // Replace existing document of the same type (supports re-upload after rejection!)
  const existingIdx = candidate.documents.findIndex((d) => d.type === type);
  const newDoc = {
    type,
    label: DOC_LABELS[type],
    fileName: req.file.originalname || `${type}`,
    storageBucket,
    storagePath,
    fileSize: req.file.size || 0,
    mimeType: req.file.mimetype || 'application/octet-stream',
    status: 'pending',
    remarks: '',
    reviewedBy: null,
    reviewedAt: null,
    uploadedAt: new Date(),
  };

  if (existingIdx !== -1) {
    candidate.documents[existingIdx] = newDoc;
  } else {
    candidate.documents.push(newDoc);
  }

  recomputeCandidateStatus(candidate);
  await candidate.save();

  const documents = await signDocuments(candidate.documents);
  res.status(200).json({
    success: true,
    message: `${DOC_LABELS[type]} uploaded successfully.`,
    data: { status: candidate.status, documents },
  });
});

// POST /api/pre-onboarding/portal/:token/submit
exports.submitCandidateApplication = asyncHandler(async (req, res) => {
  const candidate = await loadCandidateByToken(req.params.token);
  if (candidate.activated) {
    throw new AppError('Your onboarding is already completed.', 400);
  }

  const missing = (candidate.requiredDocuments || []).filter(
    (t) => !candidate.documents.some((d) => d.type === t)
  );
  if (missing.length > 0) {
    throw new AppError(
      `Please upload all required documents before submitting: ${missing.map((t) => DOC_LABELS[t] || t).join(', ')}`,
      400
    );
  }

  candidate.submittedAt = new Date();
  recomputeCandidateStatus(candidate);
  await candidate.save();

  // Notify HR creator
  if (candidate.createdBy) {
    Notification.create({
      user: candidate.createdBy,
      organization: candidate.organization,
      type: 'general',
      title: 'Pre-Onboarding Submitted',
      message: `${candidate.firstName} ${candidate.lastName} submitted their pre-onboarding details and documents for HR review.`,
      metadata: { category: 'pre-onboarding', candidateId: String(candidate._id) },
    }).catch(() => {});
  }

  res.status(200).json({
    success: true,
    message: 'Your documents and details have been submitted for HR review.',
    data: { status: candidate.status, submittedAt: candidate.submittedAt },
  });
});

// controllers/recruitmentController.js
const mongoose = require('mongoose');
const JobOpening = require('../models/JobOpening');
const CandidateApplication = require('../models/CandidateApplication');
const { APPLICATION_STAGES } = require('../models/CandidateApplication');
const Interview = require('../models/Interview');
const User = require('../models/User');
const Department = require('../models/Department');
const Organization = require('../models/Organization');
const Shift = require('../models/Shift');
const Onboarding = require('../models/Onboarding');
const Task = require('../models/Task');
const {
  ONBOARDING_TASKS,
  ONBOARDING_DOCUMENTS,
} = require('../constants/onboardingTemplate');
const { ACCESS_ROLES, normalizeRoleName } = require('../constants/roles');
const AppError = require('../utils/appError');
const asyncHandler = require('../utils/asyncHandler');
const { getTenantFilter, getTenantId } = require('../utils/tenantFilter');
const { uploadResume, deleteFromCloudinary } = require('../middleware/upload');
const emailService = require('../services/emailService');

// ────────────────────────────────────────────────────────────────
// Helpers
// ────────────────────────────────────────────────────────────────

const generateJobCode = async (orgId) => {
  const year = new Date().getFullYear();
  const count = await JobOpening.countDocuments({ organization: orgId });
  let seq = count + 1;
  while (true) {
    const code = `JOB-${year}-${String(seq).padStart(3, '0')}`;
    const exists = await JobOpening.exists({ organization: orgId, jobCode: code });
    if (!exists) return code;
    seq++;
  }
};

const generateApplicationNumber = async (orgId) => {
  const year = new Date().getFullYear();
  const count = await CandidateApplication.countDocuments({ organization: orgId });
  let seq = count + 1;
  while (true) {
    const appNo = `APP-${year}-${String(seq).padStart(4, '0')}`;
    const exists = await CandidateApplication.exists({ organization: orgId, applicationNumber: appNo });
    if (!exists) return appNo;
    seq++;
  }
};

const generateNextEmployeeId = async (orgId) => {
  let prefix = 'EMP';
  if (orgId) {
    const org = await Organization.findById(orgId).select('companyCode').lean();
    if (org?.companyCode) {
      prefix = org.companyCode.replace(/[^A-Z0-9]/gi, '').toUpperCase().slice(0, 6) || 'EMP';
    }
  }
  const latest = await User.find({
    ...(orgId ? { organization: orgId } : {}),
    employeeId: new RegExp(`^${prefix}\\d+$`, 'i'),
  })
    .select('employeeId')
    .sort({ createdAt: -1 })
    .limit(50)
    .lean();

  let maxNum = 0;
  const re = new RegExp(`^${prefix}(\\d+)$`, 'i');
  for (const u of latest) {
    const m = re.exec(u.employeeId || '');
    if (m) {
      const n = parseInt(m[1], 10);
      if (n > maxNum) maxNum = n;
    }
  }
  let candidateNum = maxNum + 1;
  while (true) {
    const empId = `${prefix}${String(candidateNum).padStart(3, '0')}`;
    const exists = await User.exists({ employeeId: empId });
    if (!exists) return empId;
    candidateNum++;
  }
};

const parseSkills = (raw) => {
  if (Array.isArray(raw)) return raw.map((s) => String(s).trim()).filter(Boolean);
  if (typeof raw === 'string') {
    return raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
};

const parseLinesOrList = (raw) => {
  if (Array.isArray(raw)) return raw.map((s) => String(s).trim()).filter(Boolean);
  if (typeof raw === 'string') {
    return raw
      .split(/\r?\n|;/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
};

const normalizeEligibility = (raw = {}) => {
  if (!raw || typeof raw !== 'object') return {};
  const minAge = raw.ageLimit?.min !== '' && raw.ageLimit?.min !== null && raw.ageLimit?.min !== undefined
    ? Number(raw.ageLimit.min)
    : null;
  const maxAge = raw.ageLimit?.max !== '' && raw.ageLimit?.max !== null && raw.ageLimit?.max !== undefined
    ? Number(raw.ageLimit.max)
    : null;
  const maxNotice =
    raw.maxNoticePeriodDays !== '' && raw.maxNoticePeriodDays !== null && raw.maxNoticePeriodDays !== undefined
      ? Number(raw.maxNoticePeriodDays)
      : null;

  return {
    minQualification: raw.minQualification ? String(raw.minQualification).trim() : '',
    preferredDegrees: parseSkills(raw.preferredDegrees),
    minPercentageOrCgpa: raw.minPercentageOrCgpa ? String(raw.minPercentageOrCgpa).trim() : '',
    allowedPassoutYears: raw.allowedPassoutYears ? String(raw.allowedPassoutYears).trim() : '',
    maxNoticePeriodDays: Number.isFinite(maxNotice) ? maxNotice : null,
    requiredCertifications: parseSkills(raw.requiredCertifications),
    languagesRequired: parseSkills(raw.languagesRequired),
    ageLimit: {
      min: Number.isFinite(minAge) ? minAge : null,
      max: Number.isFinite(maxAge) ? maxAge : null,
    },
    additionalCriteria: parseLinesOrList(raw.additionalCriteria),
  };
};

const computeEligibilityMatch = (candidate, job) => {
  if (!candidate || !job) return null;
  const checks = [];
  let passed = 0;
  let total = 0;

  const minExp = job.experienceRange?.min || 0;
  const maxExp = job.experienceRange?.max || 0;
  if (minExp > 0 || maxExp > 0) {
    total++;
    const exp = Number(candidate.totalExperienceYears) || 0;
    const ok = exp >= minExp && (maxExp === 0 || exp <= maxExp + 2);
    if (ok) passed++;
    checks.push({
      label: `Experience (${minExp}–${maxExp || '+'} yrs)`,
      met: ok,
      detail: `${exp} yrs`,
    });
  }

  const maxNotice = job.eligibility?.maxNoticePeriodDays;
  if (maxNotice !== null && maxNotice !== undefined) {
    total++;
    const notice = Number(candidate.noticePeriodDays ?? 30);
    const ok = notice <= maxNotice;
    if (ok) passed++;
    checks.push({
      label: `Max Notice (${maxNotice}d)`,
      met: ok,
      detail: `${notice}d`,
    });
  }

  const minQual = job.eligibility?.minQualification;
  if (minQual) {
    total++;
    const candQual = String(candidate.highestQualification || '').trim();
    const ok = Boolean(candQual);
    if (ok) passed++;
    checks.push({
      label: `Min Qual: ${minQual}`,
      met: ok,
      detail: candQual || 'Not specified',
    });
  }

  return total > 0 ? { passed, total, checks } : null;
};

const recalculateCandidateRating = async (applicationId) => {
  const interviews = await Interview.find({ application: applicationId }).select('feedbacks').lean();
  const allRatings = [];
  for (const iv of interviews) {
    if (Array.isArray(iv.feedbacks)) {
      for (const fb of iv.feedbacks) {
        if (typeof fb.overallRating === 'number' && fb.overallRating > 0) {
          allRatings.push(fb.overallRating);
        }
      }
    }
  }
  const avg = allRatings.length
    ? Math.round((allRatings.reduce((a, b) => a + b, 0) / allRatings.length) * 10) / 10
    : 0;
  await CandidateApplication.findByIdAndUpdate(applicationId, { overallRating: avg });
  return avg;
};

const resolveOrgFromParamOrReq = async (req) => {
  const orgId = getTenantId(req);
  if (orgId) return orgId;
  throw new AppError('Organization context is required', 400, { code: 'MISSING_ORG' });
};

const createInitialOnboarding = async (employee, orgId, initiatorId, joiningDate) => {
  const existing = await Onboarding.findOne({ employee: employee._id });
  if (existing) return existing;

  const startDate = joiningDate ? new Date(joiningDate) : new Date();
  const addDays = (d, days) => new Date(d.getTime() + days * 24 * 60 * 60 * 1000);

  const checklist = [
    ...ONBOARDING_TASKS.map((t) => ({
      key: `task-${t.key}`,
      label: t.title,
      category: 'task',
      required: true,
      completed: false,
    })),
    ...ONBOARDING_DOCUMENTS.map((d) => ({
      key: d.key,
      label: d.label,
      category: 'document',
      required: d.required,
      completed: false,
    })),
  ];

  const onboarding = await Onboarding.create({
    employee: employee._id,
    initiatedBy: initiatorId,
    organization: orgId,
    status: 'pending',
    startDate,
    targetCompletionDate: addDays(startDate, 30),
    checklist,
    metadata: { template: 'default-v1', source: 'ats_conversion' },
  });

  const taskDocs = ONBOARDING_TASKS.map((t) => ({
    organization: orgId || null,
    title: t.title,
    description: t.description,
    category: t.category,
    assignee:
      t.assignTo === 'employee'
        ? employee._id
        : t.assignTo === 'manager' && employee.reportingManager
        ? employee.reportingManager
        : initiatorId,
    assigner: initiatorId,
    dueDate: addDays(startDate, t.dueInDays ?? 3),
  }));

  if (taskDocs.length) {
    const createdTasks = await Task.insertMany(taskDocs);
    const taskByTitle = new Map(createdTasks.map((t) => [t.title, t._id]));
    for (const item of onboarding.checklist) {
      if (item.category !== 'task') continue;
      const tpl = ONBOARDING_TASKS.find((t) => `task-${t.key}` === item.key);
      if (tpl) item.taskId = taskByTitle.get(tpl.title) || null;
    }
    onboarding.taskIds = createdTasks.map((t) => t._id);
    onboarding.recomputeStatus();
    await onboarding.save();
  }

  return onboarding;
};

// ────────────────────────────────────────────────────────────────
// DASHBOARD STATS & NEXT EMPLOYEE ID
// ────────────────────────────────────────────────────────────────

// GET /api/recruitment/stats
exports.getRecruitmentStats = asyncHandler(async (req, res) => {
  const tenantFilter = getTenantFilter(req);

  const [jobStats, appStageStats, upcomingInterviewsCount, totalInterviewsCount] = await Promise.all([
    JobOpening.aggregate([
      { $match: { ...tenantFilter } },
      { $group: { _id: '$status', count: { $sum: 1 }, totalOpenings: { $sum: '$openingsCount' } } },
    ]),
    CandidateApplication.aggregate([
      { $match: { ...tenantFilter } },
      { $group: { _id: '$stage', count: { $sum: 1 } } },
    ]),
    Interview.countDocuments({
      ...tenantFilter,
      status: { $in: ['scheduled', 'rescheduled'] },
      scheduledAt: { $gte: new Date() },
    }),
    Interview.countDocuments({ ...tenantFilter }),
  ]);

  const jobsByStatus = { draft: 0, open: 0, on_hold: 0, closed: 0 };
  let totalOpenPositions = 0;
  for (const j of jobStats) {
    jobsByStatus[j._id] = j.count;
    if (j._id === 'open') totalOpenPositions += j.totalOpenings;
  }

  const pipeline = {};
  for (const s of APPLICATION_STAGES) pipeline[s] = 0;
  let totalCandidates = 0;
  for (const a of appStageStats) {
    pipeline[a._id] = a.count;
    totalCandidates += a.count;
  }

  res.status(200).json({
    success: true,
    data: {
      openJobs: jobsByStatus.open,
      totalJobs: Object.values(jobsByStatus).reduce((a, b) => a + b, 0),
      totalOpenPositions,
      jobsByStatus,
      totalCandidates,
      pipeline,
      upcomingInterviews: upcomingInterviewsCount,
      totalInterviews: totalInterviewsCount,
      offered: pipeline.offered || 0,
      hired: pipeline.hired || 0,
    },
  });
});

// GET /api/recruitment/next-employee-id
exports.getNextEmployeeId = asyncHandler(async (req, res) => {
  const orgId = getTenantId(req);
  const nextId = await generateNextEmployeeId(orgId);
  res.status(200).json({ success: true, data: { employeeId: nextId } });
});

// ────────────────────────────────────────────────────────────────
// JOB OPENINGS CRUD
// ────────────────────────────────────────────────────────────────

// GET /api/recruitment/jobs
exports.getJobOpenings = asyncHandler(async (req, res) => {
  const tenantFilter = getTenantFilter(req);
  const { status, department, employmentType, workMode, search } = req.query;

  const filter = { ...tenantFilter };
  if (status) filter.status = status;
  if (department && mongoose.Types.ObjectId.isValid(department)) filter.department = department;
  if (employmentType) filter.employmentType = employmentType;
  if (workMode) filter.workMode = workMode;
  if (search && search.trim()) {
    const rx = new RegExp(search.trim(), 'i');
    filter.$or = [{ title: rx }, { jobCode: rx }, { designation: rx }, { location: rx }];
  }

  const jobs = await JobOpening.find(filter)
    .populate('department', 'name code')
    .populate('hiringManager', 'firstName lastName email employeeId designation')
    .populate('createdBy', 'firstName lastName email')
    .populate('organization', 'name companyCode slug')
    .sort({ createdAt: -1 })
    .lean();

  // Attach applicant counts per job
  const jobIds = jobs.map((j) => j._id);
  const counts = await CandidateApplication.aggregate([
    { $match: { jobOpening: { $in: jobIds } } },
    {
      $group: {
        _id: '$jobOpening',
        total: { $sum: 1 },
        hired: { $sum: { $cond: [{ $eq: ['$stage', 'hired'] }, 1, 0] } },
        offered: { $sum: { $cond: [{ $eq: ['$stage', 'offered'] }, 1, 0] } },
        interviewing: { $sum: { $cond: [{ $eq: ['$stage', 'interview'] }, 1, 0] } },
      },
    },
  ]);

  const countMap = new Map(counts.map((c) => [String(c._id), c]));
  const enriched = jobs.map((j) => {
    const c = countMap.get(String(j._id)) || { total: 0, hired: 0, offered: 0, interviewing: 0 };
    const orgCode = j.organization?.companyCode || j.organization?.slug || '';
    return {
      ...j,
      sharePath: orgCode ? `/careers/${orgCode}/job/${j._id}` : `/apply/${j._id}`,
      shortSharePath: `/apply/${j._id}`,
      applicantStats: {
        total: c.total,
        hired: c.hired,
        offered: c.offered,
        interviewing: c.interviewing,
      },
    };
  });

  res.status(200).json({ success: true, count: enriched.length, data: enriched });
});

// GET /api/recruitment/jobs/:id
exports.getJobOpeningById = asyncHandler(async (req, res) => {
  const tenantFilter = getTenantFilter(req);
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
    throw new AppError('Invalid job opening ID', 400);
  }

  const job = await JobOpening.findOne({ _id: req.params.id, ...tenantFilter })
    .populate('department', 'name code')
    .populate('hiringManager', 'firstName lastName email employeeId designation')
    .populate('createdBy', 'firstName lastName email')
    .lean();

  if (!job) throw new AppError('Job opening not found', 404);

  const applicantsCount = await CandidateApplication.countDocuments({ jobOpening: job._id });
  res.status(200).json({ success: true, data: { ...job, applicantsCount } });
});

// POST /api/recruitment/jobs
exports.createJobOpening = asyncHandler(async (req, res) => {
  const orgId = await resolveOrgFromParamOrReq(req);
  const {
    title,
    jobCode,
    department,
    designation,
    employmentType,
    workMode,
    location,
    openingsCount,
    experienceRange,
    salaryRange,
    skills,
    description,
    requirements,
    responsibilities,
    hiringManager,
    status,
    applicationDeadline,
    isPublic,
    eligibility,
  } = req.body;

  if (!title || !String(title).trim()) {
    throw new AppError('Job title is required', 400);
  }

  const resolvedCode =
    jobCode && String(jobCode).trim()
      ? String(jobCode).trim().toUpperCase()
      : await generateJobCode(orgId);

  const existingCode = await JobOpening.exists({ organization: orgId, jobCode: resolvedCode });
  if (existingCode) {
    throw new AppError(`Job code ${resolvedCode} already exists`, 400);
  }

  const job = await JobOpening.create({
    organization: orgId,
    jobCode: resolvedCode,
    title: String(title).trim(),
    department: department && mongoose.Types.ObjectId.isValid(department) ? department : null,
    designation: designation ? String(designation).trim() : String(title).trim(),
    employmentType: employmentType || 'full-time',
    workMode: workMode || 'on-site',
    location: location ? String(location).trim() : '',
    openingsCount: Math.max(1, Number(openingsCount) || 1),
    experienceRange: {
      min: Number(experienceRange?.min) || 0,
      max: Number(experienceRange?.max) || 0,
    },
    salaryRange: {
      min: Number(salaryRange?.min) || 0,
      max: Number(salaryRange?.max) || 0,
      currency: salaryRange?.currency || 'INR',
    },
    skills: parseSkills(skills),
    description: description || '',
    requirements: requirements || '',
    responsibilities: responsibilities || '',
    eligibility: normalizeEligibility(eligibility),
    hiringManager:
      hiringManager && mongoose.Types.ObjectId.isValid(hiringManager) ? hiringManager : null,
    status: status || 'open',
    applicationDeadline: applicationDeadline ? new Date(applicationDeadline) : null,
    isPublic: isPublic !== undefined ? Boolean(isPublic) : true,
    createdBy: req.user._id,
  });

  const populated = await JobOpening.findById(job._id)
    .populate('department', 'name code')
    .populate('hiringManager', 'firstName lastName email employeeId')
    .populate('organization', 'name companyCode slug')
    .lean();

  const orgCode = populated?.organization?.companyCode || populated?.organization?.slug || '';
  const sharePath = orgCode ? `/careers/${orgCode}/job/${job._id}` : `/apply/${job._id}`;

  res.status(201).json({
    success: true,
    message: 'Job opening created successfully',
    data: {
      ...populated,
      sharePath,
      shortSharePath: `/apply/${job._id}`,
    },
  });
});

// PUT /api/recruitment/jobs/:id
exports.updateJobOpening = asyncHandler(async (req, res) => {
  const tenantFilter = getTenantFilter(req);
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
    throw new AppError('Invalid job opening ID', 400);
  }

  const job = await JobOpening.findOne({ _id: req.params.id, ...tenantFilter });
  if (!job) throw new AppError('Job opening not found', 404);

  const updatableFields = [
    'title',
    'designation',
    'employmentType',
    'workMode',
    'location',
    'description',
    'requirements',
    'responsibilities',
    'status',
    'isPublic',
  ];

  for (const key of updatableFields) {
    if (req.body[key] !== undefined) {
      job[key] = req.body[key];
    }
  }

  if (req.body.department !== undefined) {
    job.department =
      req.body.department && mongoose.Types.ObjectId.isValid(req.body.department)
        ? req.body.department
        : null;
  }
  if (req.body.hiringManager !== undefined) {
    job.hiringManager =
      req.body.hiringManager && mongoose.Types.ObjectId.isValid(req.body.hiringManager)
        ? req.body.hiringManager
        : null;
  }
  if (req.body.openingsCount !== undefined) {
    job.openingsCount = Math.max(1, Number(req.body.openingsCount) || 1);
  }
  if (req.body.experienceRange !== undefined) {
    job.experienceRange = {
      min: Number(req.body.experienceRange.min) || 0,
      max: Number(req.body.experienceRange.max) || 0,
    };
  }
  if (req.body.salaryRange !== undefined) {
    job.salaryRange = {
      min: Number(req.body.salaryRange.min) || 0,
      max: Number(req.body.salaryRange.max) || 0,
      currency: req.body.salaryRange.currency || 'INR',
    };
  }
  if (req.body.skills !== undefined) {
    job.skills = parseSkills(req.body.skills);
  }
  if (req.body.eligibility !== undefined) {
    job.eligibility = normalizeEligibility(req.body.eligibility);
  }
  if (req.body.applicationDeadline !== undefined) {
    job.applicationDeadline = req.body.applicationDeadline
      ? new Date(req.body.applicationDeadline)
      : null;
  }

  await job.save();

  const populated = await JobOpening.findById(job._id)
    .populate('department', 'name code')
    .populate('hiringManager', 'firstName lastName email employeeId')
    .lean();

  res.status(200).json({
    success: true,
    message: 'Job opening updated successfully',
    data: populated,
  });
});

// PATCH /api/recruitment/jobs/:id/status
exports.updateJobStatus = asyncHandler(async (req, res) => {
  const tenantFilter = getTenantFilter(req);
  const { status } = req.body;
  if (!['draft', 'open', 'on_hold', 'closed'].includes(status)) {
    throw new AppError('Invalid job status', 400);
  }

  const job = await JobOpening.findOneAndUpdate(
    { _id: req.params.id, ...tenantFilter },
    { status },
    { new: true }
  );

  if (!job) throw new AppError('Job opening not found', 404);
  res.status(200).json({ success: true, message: `Job status updated to ${status}`, data: job });
});

// DELETE /api/recruitment/jobs/:id
exports.deleteJobOpening = asyncHandler(async (req, res) => {
  const tenantFilter = getTenantFilter(req);
  const job = await JobOpening.findOne({ _id: req.params.id, ...tenantFilter });
  if (!job) throw new AppError('Job opening not found', 404);

  const appCount = await CandidateApplication.countDocuments({ jobOpening: job._id });
  if (appCount > 0 && req.query.force !== 'true') {
    throw new AppError(
      `This job has ${appCount} candidate application(s). Close it instead, or confirm force delete.`,
      400
    );
  }

  if (appCount > 0) {
    const apps = await CandidateApplication.find({ jobOpening: job._id });
    for (const app of apps) {
      if (app.resume?.publicId) {
        await deleteFromCloudinary(app.resume.publicId, { resource_type: 'raw' }).catch(() => {});
        await deleteFromCloudinary(app.resume.publicId).catch(() => {});
      }
    }
    await Interview.deleteMany({ jobOpening: job._id });
    await CandidateApplication.deleteMany({ jobOpening: job._id });
  }

  await job.deleteOne();
  res.status(200).json({ success: true, message: 'Job opening deleted successfully' });
});

// ────────────────────────────────────────────────────────────────
// CANDIDATE APPLICATIONS & RESUME UPLOADS
// ────────────────────────────────────────────────────────────────

// GET /api/recruitment/applications
exports.getApplications = asyncHandler(async (req, res) => {
  const tenantFilter = getTenantFilter(req);
  const { jobOpening, stage, search, source } = req.query;

  const filter = { ...tenantFilter };
  if (jobOpening && mongoose.Types.ObjectId.isValid(jobOpening)) {
    filter.jobOpening = jobOpening;
  }
  if (stage) filter.stage = stage;
  if (source) filter.source = source;
  if (search && search.trim()) {
    const rx = new RegExp(search.trim(), 'i');
    filter.$or = [
      { firstName: rx },
      { lastName: rx },
      { email: rx },
      { phone: rx },
      { applicationNumber: rx },
      { currentCompany: rx },
      { skills: rx },
    ];
  }

  const applications = await CandidateApplication.find(filter)
    .populate({
      path: 'jobOpening',
      select: 'title jobCode designation employmentType workMode location department openingsCount filledCount experienceRange eligibility',
      populate: { path: 'department', select: 'name code' },
    })
    .populate('referredBy', 'firstName lastName employeeId')
    .populate('convertedEmployee', 'firstName lastName employeeId email')
    .sort({ createdAt: -1 })
    .lean({ virtuals: true });

  // Attach interview counts
  const appIds = applications.map((a) => a._id);
  const interviewCounts = await Interview.aggregate([
    { $match: { application: { $in: appIds } } },
    {
      $group: {
        _id: '$application',
        total: { $sum: 1 },
        scheduled: {
          $sum: { $cond: [{ $in: ['$status', ['scheduled', 'rescheduled']] }, 1, 0] },
        },
        completed: {
          $sum: { $cond: [{ $eq: ['$status', 'completed'] }, 1, 0] },
        },
      },
    },
  ]);

  const ivMap = new Map(interviewCounts.map((c) => [String(c._id), c]));
  const enriched = applications.map((a) => ({
    ...a,
    fullName: `${a.firstName || ''} ${a.lastName || ''}`.trim(),
    interviewStats: ivMap.get(String(a._id)) || { total: 0, scheduled: 0, completed: 0 },
    eligibilityMatch: computeEligibilityMatch(a, a.jobOpening),
  }));

  res.status(200).json({ success: true, count: enriched.length, data: enriched });
});

// GET /api/recruitment/applications/:id
exports.getApplicationById = asyncHandler(async (req, res) => {
  const tenantFilter = getTenantFilter(req);
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
    throw new AppError('Invalid application ID', 400);
  }

  const application = await CandidateApplication.findOne({ _id: req.params.id, ...tenantFilter })
    .populate({
      path: 'jobOpening',
      populate: [
        { path: 'department', select: 'name code' },
        { path: 'hiringManager', select: 'firstName lastName email employeeId' },
      ],
    })
    .populate('referredBy', 'firstName lastName employeeId')
    .populate('convertedEmployee', 'firstName lastName employeeId email designation dateOfJoining')
    .populate('stageHistory.changedBy', 'firstName lastName email')
    .populate('notes.author', 'firstName lastName email')
    .lean({ virtuals: true });

  if (!application) throw new AppError('Candidate application not found', 404);

  const interviews = await Interview.find({ application: application._id })
    .populate('interviewers', 'firstName lastName email employeeId designation')
    .populate('feedbacks.interviewer', 'firstName lastName email designation')
    .sort({ roundNumber: 1, scheduledAt: 1 })
    .lean();

  res.status(200).json({
    success: true,
    data: {
      ...application,
      fullName: `${application.firstName || ''} ${application.lastName || ''}`.trim(),
      interviews,
      eligibilityMatch: computeEligibilityMatch(application, application.jobOpening),
    },
  });
});

// Internal shared logic for creating application (used by both HR and Public Career Portal)
const createApplicationCore = async ({
  body,
  file,
  orgId,
  userId = null,
  defaultSource = 'direct',
  requireOpenPublic = false,
}) => {
  const {
    jobOpening,
    firstName,
    lastName,
    email,
    phone,
    currentCompany,
    currentDesignation,
    totalExperienceYears,
    highestQualification,
    currentCTC,
    expectedCTC,
    noticePeriodDays,
    location,
    skills,
    linkedinUrl,
    portfolioUrl,
    coverLetter,
    source,
    referredBy,
  } = body;

  if (!jobOpening || !mongoose.Types.ObjectId.isValid(jobOpening)) {
    throw new AppError('Valid job opening is required', 400);
  }
  if (!firstName || !lastName || !email || !phone) {
    throw new AppError('First name, last name, email, and phone are required', 400);
  }

  const job = await JobOpening.findOne({ _id: jobOpening, organization: orgId });
  if (!job) throw new AppError('Job opening not found', 404);
  if (requireOpenPublic && (job.status !== 'open' || !job.isPublic)) {
    throw new AppError('This job opening is no longer accepting applications', 400);
  }

  const normalizedEmail = String(email).toLowerCase().trim();
  const duplicate = await CandidateApplication.findOne({
    organization: orgId,
    jobOpening: job._id,
    email: normalizedEmail,
  });

  if (duplicate) {
    throw new AppError(
      `An application with email ${normalizedEmail} already exists for this job opening`,
      409
    );
  }

  let resumeData = {
    url: body.resumeUrl || '',
    publicId: '',
    originalName: body.resumeOriginalName || '',
    mimeType: '',
    fileSize: 0,
    uploadedAt: body.resumeUrl ? new Date() : null,
  };

  if (file && file.buffer) {
    const uploaded = await uploadResume(file.buffer, {
      folder: `recruitment_resumes/${orgId}`,
      mimeType: file.mimetype,
      originalFilename: file.originalname,
    });
    resumeData = {
      url: uploaded.url,
      publicId: uploaded.publicId,
      originalName: file.originalname || uploaded.originalFilename || 'resume',
      mimeType: file.mimetype || '',
      fileSize: file.size || uploaded.bytes || 0,
      uploadedAt: new Date(),
    };
  }

  const applicationNumber = await generateApplicationNumber(orgId);

  const application = await CandidateApplication.create({
    organization: orgId,
    jobOpening: job._id,
    applicationNumber,
    firstName: String(firstName).trim(),
    lastName: String(lastName).trim(),
    email: normalizedEmail,
    phone: String(phone).trim(),
    currentCompany: currentCompany ? String(currentCompany).trim() : '',
    currentDesignation: currentDesignation ? String(currentDesignation).trim() : '',
    totalExperienceYears: Number(totalExperienceYears) || 0,
    highestQualification: highestQualification ? String(highestQualification).trim() : '',
    currentCTC: Number(currentCTC) || 0,
    expectedCTC: Number(expectedCTC) || 0,
    noticePeriodDays: noticePeriodDays !== undefined && noticePeriodDays !== '' ? Number(noticePeriodDays) : 30,
    location: location ? String(location).trim() : '',
    skills: parseSkills(skills),
    linkedinUrl: linkedinUrl ? String(linkedinUrl).trim() : '',
    portfolioUrl: portfolioUrl ? String(portfolioUrl).trim() : '',
    coverLetter: coverLetter ? String(coverLetter).trim() : '',
    source: source || defaultSource,
    referredBy: referredBy && mongoose.Types.ObjectId.isValid(referredBy) ? referredBy : null,
    resume: resumeData,
    stage: 'applied',
    stageHistory: [
      {
        stage: 'applied',
        changedBy: userId,
        changedAt: new Date(),
        note: userId ? 'Application added by HR/Recruiter' : 'Applied via Career Portal',
      },
    ],
    createdBy: userId,
  });

  return { application, job };
};

// POST /api/recruitment/applications (HR / Admin / Manager)
exports.createApplication = asyncHandler(async (req, res) => {
  const orgId = await resolveOrgFromParamOrReq(req);
  const { application } = await createApplicationCore({
    body: req.body,
    file: req.file,
    orgId,
    userId: req.user._id,
    defaultSource: 'direct',
  });

  const populated = await CandidateApplication.findById(application._id)
    .populate('jobOpening', 'title jobCode designation')
    .lean({ virtuals: true });

  res.status(201).json({
    success: true,
    message: 'Candidate application created successfully',
    data: {
      ...populated,
      fullName: `${populated.firstName} ${populated.lastName}`.trim(),
    },
  });
});

// POST /api/recruitment/applications/:id/resume
exports.uploadCandidateResume = asyncHandler(async (req, res) => {
  const tenantFilter = getTenantFilter(req);
  const application = await CandidateApplication.findOne({ _id: req.params.id, ...tenantFilter });
  if (!application) throw new AppError('Candidate application not found', 404);

  if (!req.file || !req.file.buffer) {
    throw new AppError('Resume file is required (field name: resume)', 400);
  }

  // Delete previous resume from Cloudinary if it exists
  if (application.resume?.publicId) {
    await deleteFromCloudinary(application.resume.publicId, { resource_type: 'raw' }).catch(() => {});
    await deleteFromCloudinary(application.resume.publicId).catch(() => {});
  }

  const uploaded = await uploadResume(req.file.buffer, {
    folder: `recruitment_resumes/${application.organization}`,
    mimeType: req.file.mimetype,
    originalFilename: req.file.originalname,
  });

  application.resume = {
    url: uploaded.url,
    publicId: uploaded.publicId,
    originalName: req.file.originalname || uploaded.originalFilename || 'resume',
    mimeType: req.file.mimetype || '',
    fileSize: req.file.size || uploaded.bytes || 0,
    uploadedAt: new Date(),
  };

  await application.save();

  res.status(200).json({
    success: true,
    message: 'Resume uploaded successfully',
    data: application.resume,
  });
});

// PATCH /api/recruitment/applications/:id/stage
exports.updateApplicationStage = asyncHandler(async (req, res) => {
  const tenantFilter = getTenantFilter(req);
  const { stage, note, rejectionReason, offerDetails } = req.body;

  if (!APPLICATION_STAGES.includes(stage)) {
    throw new AppError(`Invalid stage. Allowed: ${APPLICATION_STAGES.join(', ')}`, 400);
  }

  const application = await CandidateApplication.findOne({ _id: req.params.id, ...tenantFilter });
  if (!application) throw new AppError('Candidate application not found', 404);

  application.stage = stage;
  application.stageHistory.push({
    stage,
    changedBy: req.user._id,
    changedAt: new Date(),
    note: note || `Moved to ${stage}`,
  });

  if (stage === 'rejected' && rejectionReason) {
    application.rejectionReason = String(rejectionReason).trim();
  }

  if (stage === 'offered' && offerDetails) {
    application.offerDetails = {
      offeredSalary: Number(offerDetails.offeredSalary) || application.expectedCTC || 0,
      offeredRole: offerDetails.offeredRole || application.offerDetails?.offeredRole || '',
      joiningDate: offerDetails.joiningDate ? new Date(offerDetails.joiningDate) : null,
      offeredAt: new Date(),
      offerStatus: offerDetails.offerStatus || 'sent',
      offerNotes: offerDetails.offerNotes || '',
    };
  }

  await application.save();

  res.status(200).json({
    success: true,
    message: `Candidate moved to ${stage}`,
    data: application,
  });
});

// POST /api/recruitment/applications/:id/notes
exports.addApplicationNote = asyncHandler(async (req, res) => {
  const tenantFilter = getTenantFilter(req);
  const { text } = req.body;
  if (!text || !String(text).trim()) {
    throw new AppError('Note text is required', 400);
  }

  const application = await CandidateApplication.findOne({ _id: req.params.id, ...tenantFilter });
  if (!application) throw new AppError('Candidate application not found', 404);

  application.notes.push({
    text: String(text).trim(),
    author: req.user._id,
    createdAt: new Date(),
  });

  await application.save();

  const updated = await CandidateApplication.findById(application._id)
    .populate('notes.author', 'firstName lastName email')
    .select('notes')
    .lean();

  res.status(201).json({
    success: true,
    message: 'Note added',
    data: updated.notes,
  });
});

// DELETE /api/recruitment/applications/:id
exports.deleteApplication = asyncHandler(async (req, res) => {
  const tenantFilter = getTenantFilter(req);
  const application = await CandidateApplication.findOne({ _id: req.params.id, ...tenantFilter });
  if (!application) throw new AppError('Candidate application not found', 404);

  if (application.convertedEmployee) {
    throw new AppError('Cannot delete an application that has already been converted to an employee', 400);
  }

  if (application.resume?.publicId) {
    await deleteFromCloudinary(application.resume.publicId, { resource_type: 'raw' }).catch(() => {});
    await deleteFromCloudinary(application.resume.publicId).catch(() => {});
  }

  await Interview.deleteMany({ application: application._id });
  await application.deleteOne();

  res.status(200).json({ success: true, message: 'Candidate application deleted' });
});

// ────────────────────────────────────────────────────────────────
// INTERVIEWS & FEEDBACK
// ────────────────────────────────────────────────────────────────

// GET /api/recruitment/interviews
exports.getInterviews = asyncHandler(async (req, res) => {
  const tenantFilter = getTenantFilter(req);
  const { status, application, jobOpening, myInterviews } = req.query;

  const filter = { ...tenantFilter };
  if (status) filter.status = status;
  if (application && mongoose.Types.ObjectId.isValid(application)) filter.application = application;
  if (jobOpening && mongoose.Types.ObjectId.isValid(jobOpening)) filter.jobOpening = jobOpening;

  const userRole = normalizeRoleName(req.user?.role);
  const isManagerOrAbove = [
    ACCESS_ROLES.PLATFORM_SUPERADMIN,
    ACCESS_ROLES.SUPER_ADMIN,
    ACCESS_ROLES.HR_ADMIN,
    ACCESS_ROLES.MANAGER,
  ].includes(userRole);

  if (myInterviews === 'true' || !isManagerOrAbove) {
    filter.interviewers = req.user._id;
  }

  const interviews = await Interview.find(filter)
    .populate({
      path: 'application',
      select: 'firstName lastName email phone stage resume overallRating applicationNumber',
    })
    .populate('jobOpening', 'title jobCode designation')
    .populate('interviewers', 'firstName lastName email employeeId designation')
    .populate('feedbacks.interviewer', 'firstName lastName email designation')
    .sort({ scheduledAt: 1 })
    .lean();

  res.status(200).json({ success: true, count: interviews.length, data: interviews });
});

// POST /api/recruitment/interviews
exports.scheduleInterview = asyncHandler(async (req, res) => {
  const orgId = await resolveOrgFromParamOrReq(req);
  const tenantFilter = getTenantFilter(req);

  const {
    applicationId,
    roundNumber,
    roundName,
    interviewType,
    scheduledAt,
    durationMinutes,
    meetingLink,
    location,
    interviewers,
    notes,
    sendEmailInvite,
  } = req.body;

  if (!applicationId || !mongoose.Types.ObjectId.isValid(applicationId)) {
    throw new AppError('Valid applicationId is required', 400);
  }
  if (!scheduledAt) {
    throw new AppError('Interview date & time is required', 400);
  }

  const application = await CandidateApplication.findOne({ _id: applicationId, ...tenantFilter })
    .populate('jobOpening', 'title');
  if (!application) throw new AppError('Candidate application not found', 404);

  const existingCount = await Interview.countDocuments({ application: application._id });
  const round = Number(roundNumber) || existingCount + 1;

  const validInterviewers = Array.isArray(interviewers)
    ? interviewers.filter((id) => mongoose.Types.ObjectId.isValid(id))
    : [];

  const interview = await Interview.create({
    organization: orgId,
    application: application._id,
    jobOpening: application.jobOpening._id || application.jobOpening,
    roundNumber: round,
    roundName: roundName ? String(roundName).trim() : `Round ${round}`,
    interviewType: interviewType || 'video',
    scheduledAt: new Date(scheduledAt),
    durationMinutes: Number(durationMinutes) || 45,
    meetingLink: meetingLink ? String(meetingLink).trim() : '',
    location: location ? String(location).trim() : '',
    interviewers: validInterviewers,
    status: 'scheduled',
    notes: notes ? String(notes).trim() : '',
    createdBy: req.user._id,
  });

  // Automatically advance early-stage candidates into 'interview' stage
  if (['applied', 'screening', 'shortlisted'].includes(application.stage)) {
    application.stage = 'interview';
    application.stageHistory.push({
      stage: 'interview',
      changedBy: req.user._id,
      changedAt: new Date(),
      note: `Interview scheduled (${interview.roundName})`,
    });
    await application.save();
  }

  // Best-effort email invitation to candidate
  if (sendEmailInvite !== false && application.email) {
    const dtStr = new Date(scheduledAt).toLocaleString('en-IN', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Asia/Kolkata',
    });
    const jobTitle = application.jobOpening?.title || 'Open Position';
    emailService
      .sendEmail({
        to: application.email,
        subject: `Interview Scheduled: ${jobTitle} (${interview.roundName})`,
        html: `
          <div style="font-family: Arial, sans-serif; color: #1f2937; max-width: 600px;">
            <h2 style="color: #1d4ed8;">Interview Invitation</h2>
            <p>Hi ${application.firstName},</p>
            <p>We are pleased to invite you for <strong>${interview.roundName}</strong> for the <strong>${jobTitle}</strong> position.</p>
            <div style="background: #f8fafc; padding: 14px; border-radius: 8px; border: 1px solid #e2e8f0; margin: 16px 0;">
              <p style="margin: 4px 0;"><strong>Date & Time:</strong> ${dtStr} (IST)</p>
              <p style="margin: 4px 0;"><strong>Format:</strong> ${interview.interviewType.replace('_', ' ').toUpperCase()}</p>
              <p style="margin: 4px 0;"><strong>Duration:</strong> ${interview.durationMinutes} minutes</p>
              ${interview.meetingLink ? `<p style="margin: 4px 0;"><strong>Meeting Link:</strong> <a href="${interview.meetingLink}">${interview.meetingLink}</a></p>` : ''}
              ${interview.location ? `<p style="margin: 4px 0;"><strong>Location:</strong> ${interview.location}</p>` : ''}
            </div>
            ${interview.notes ? `<p><strong>Notes:</strong> ${interview.notes}</p>` : ''}
            <p>Best regards,<br/>Recruitment Team</p>
          </div>
        `,
      })
      .catch(() => {});
  }

  const populated = await Interview.findById(interview._id)
    .populate('application', 'firstName lastName email phone stage applicationNumber')
    .populate('jobOpening', 'title jobCode designation')
    .populate('interviewers', 'firstName lastName email employeeId designation')
    .lean();

  res.status(201).json({
    success: true,
    message: 'Interview scheduled successfully',
    data: populated,
  });
});

// PATCH /api/recruitment/interviews/:id
exports.updateInterview = asyncHandler(async (req, res) => {
  const tenantFilter = getTenantFilter(req);
  const interview = await Interview.findOne({ _id: req.params.id, ...tenantFilter });
  if (!interview) throw new AppError('Interview not found', 404);

  const {
    roundName,
    interviewType,
    scheduledAt,
    durationMinutes,
    meetingLink,
    location,
    interviewers,
    status,
    notes,
  } = req.body;

  if (roundName !== undefined) interview.roundName = String(roundName).trim();
  if (interviewType !== undefined) interview.interviewType = interviewType;
  if (scheduledAt !== undefined) interview.scheduledAt = new Date(scheduledAt);
  if (durationMinutes !== undefined) interview.durationMinutes = Number(durationMinutes) || 45;
  if (meetingLink !== undefined) interview.meetingLink = String(meetingLink).trim();
  if (location !== undefined) interview.location = String(location).trim();
  if (Array.isArray(interviewers)) {
    interview.interviewers = interviewers.filter((id) => mongoose.Types.ObjectId.isValid(id));
  }
  if (status !== undefined) interview.status = status;
  if (notes !== undefined) interview.notes = String(notes).trim();

  await interview.save();

  const populated = await Interview.findById(interview._id)
    .populate('application', 'firstName lastName email phone stage applicationNumber')
    .populate('jobOpening', 'title jobCode designation')
    .populate('interviewers', 'firstName lastName email employeeId designation')
    .lean();

  res.status(200).json({
    success: true,
    message: 'Interview updated successfully',
    data: populated,
  });
});

// POST /api/recruitment/interviews/:id/feedback
exports.submitInterviewFeedback = asyncHandler(async (req, res) => {
  const tenantFilter = getTenantFilter(req);
  const interview = await Interview.findOne({ _id: req.params.id, ...tenantFilter });
  if (!interview) throw new AppError('Interview not found', 404);

  const {
    technicalRating,
    communicationRating,
    cultureFitRating,
    problemSolvingRating,
    overallRating,
    recommendation,
    strengths,
    weaknesses,
    comments,
    markCompleted = true,
  } = req.body;

  if (!technicalRating || !communicationRating || !cultureFitRating || !recommendation) {
    throw new AppError(
      'Technical, communication, culture fit ratings and recommendation are required',
      400
    );
  }

  const tech = Math.min(5, Math.max(1, Number(technicalRating)));
  const comm = Math.min(5, Math.max(1, Number(communicationRating)));
  const culture = Math.min(5, Math.max(1, Number(cultureFitRating)));
  const prob = problemSolvingRating ? Math.min(5, Math.max(1, Number(problemSolvingRating))) : 3;
  const computedOverall = overallRating
    ? Math.min(5, Math.max(1, Number(overallRating)))
    : Math.round(((tech + comm + culture + prob) / 4) * 10) / 10;

  const feedbackPayload = {
    interviewer: req.user._id,
    interviewerName: `${req.user.firstName || ''} ${req.user.lastName || ''}`.trim() || req.user.email,
    technicalRating: tech,
    communicationRating: comm,
    cultureFitRating: culture,
    problemSolvingRating: prob,
    overallRating: computedOverall,
    recommendation,
    strengths: strengths ? String(strengths).trim() : '',
    weaknesses: weaknesses ? String(weaknesses).trim() : '',
    comments: comments ? String(comments).trim() : '',
    submittedAt: new Date(),
  };

  // Replace existing feedback from same interviewer if present
  const existingIdx = interview.feedbacks.findIndex(
    (fb) => String(fb.interviewer) === String(req.user._id)
  );
  if (existingIdx >= 0) {
    interview.feedbacks[existingIdx] = feedbackPayload;
  } else {
    interview.feedbacks.push(feedbackPayload);
  }

  if (markCompleted) {
    interview.status = 'completed';
  }

  await interview.save();

  // Recalculate candidate's overall rating
  const avgRating = await recalculateCandidateRating(interview.application);

  const populated = await Interview.findById(interview._id)
    .populate('interviewers', 'firstName lastName email employeeId designation')
    .populate('feedbacks.interviewer', 'firstName lastName email designation')
    .lean();

  res.status(200).json({
    success: true,
    message: 'Interview feedback submitted successfully',
    data: { interview: populated, candidateOverallRating: avgRating },
  });
});

// ────────────────────────────────────────────────────────────────
// CONVERT SELECTED CANDIDATE INTO EMPLOYEE
// ────────────────────────────────────────────────────────────────

// POST /api/recruitment/applications/:id/convert
exports.convertCandidateToEmployee = asyncHandler(async (req, res) => {
  const tenantFilter = getTenantFilter(req);
  const orgId = getTenantId(req);

  const application = await CandidateApplication.findOne({ _id: req.params.id, ...tenantFilter })
    .populate({
      path: 'jobOpening',
      populate: [{ path: 'department', select: '_id name' }],
    });

  if (!application) throw new AppError('Candidate application not found', 404);
  if (application.convertedEmployee) {
    throw new AppError('This candidate has already been converted to an employee', 400);
  }

  const {
    employeeId: requestedEmpId,
    password,
    role = ACCESS_ROLES.EMPLOYEE,
    department: requestedDept,
    designation: requestedDesignation,
    dateOfJoining,
    employmentType,
    workMode,
    workLocation,
    weekendType = 'sunday',
    shift,
    reportingManager,
    probationPeriodMonths = 6,
    noticePeriodDays,
    salary,
    initiateOnboarding = true,
  } = req.body;

  if (!password || String(password).length < 8) {
    throw new AppError('Temporary password (minimum 8 characters) is required', 400);
  }

  const employeeId =
    requestedEmpId && String(requestedEmpId).trim()
      ? String(requestedEmpId).trim().toUpperCase()
      : await generateNextEmployeeId(application.organization || orgId);

  const existingUser = await User.findOne({
    $or: [{ email: application.email }, { employeeId }],
  });
  if (existingUser) {
    throw new AppError(
      existingUser.email === application.email
        ? `An employee account with email ${application.email} already exists`
        : `Employee ID ${employeeId} already exists`,
      409
    );
  }

  // Resolve department: request body -> jobOpening.department -> fallback create/find 'GENERAL'
  let deptId = null;
  if (requestedDept && mongoose.Types.ObjectId.isValid(requestedDept)) {
    deptId = requestedDept;
  } else if (application.jobOpening?.department?._id) {
    deptId = application.jobOpening.department._id;
  } else if (application.jobOpening?.department) {
    deptId = application.jobOpening.department;
  } else {
    let fallbackDept = await Department.findOne({
      organization: application.organization,
      isActive: true,
    });
    if (!fallbackDept) {
      fallbackDept = await Department.create({
        organization: application.organization,
        name: 'GENERAL',
        code: 'GEN',
        head: req.user._id,
      });
    }
    deptId = fallbackDept._id;
  }

  let shiftId = null;
  if (shift && mongoose.Types.ObjectId.isValid(shift)) {
    const s = await Shift.findOne({ _id: shift, isActive: true });
    if (s) shiftId = s._id;
  }

  let reportingManagerId = null;
  if (reportingManager && mongoose.Types.ObjectId.isValid(reportingManager)) {
    reportingManagerId = reportingManager;
  } else if (application.jobOpening?.hiringManager) {
    reportingManagerId = application.jobOpening.hiringManager;
  }

  const joiningDt = dateOfJoining
    ? new Date(dateOfJoining)
    : application.offerDetails?.joiningDate
    ? new Date(application.offerDetails.joiningDate)
    : new Date();

  const probMonths = Number(probationPeriodMonths) >= 0 ? Number(probationPeriodMonths) : 6;
  const probEnd = new Date(joiningDt);
  if (probMonths > 0) probEnd.setMonth(probEnd.getMonth() + probMonths);

  const documents = [];
  if (application.resume?.url) {
    documents.push({
      type: 'resume',
      fileName: application.resume.originalName || 'Candidate_Resume.pdf',
      fileUrl: application.resume.url,
      fileSize: application.resume.fileSize || 0,
      mimeType: application.resume.mimeType || 'application/pdf',
      uploadedBy: req.user._id,
      verified: true,
      uploadedAt: application.resume.uploadedAt || new Date(),
    });
  }

  const basicSalary = Number(salary?.basic) || Number(application.offerDetails?.offeredSalary) || 0;

  const user = new User({
    organization: application.organization,
    employeeId,
    firstName: application.firstName,
    lastName: application.lastName,
    email: application.email,
    password: String(password),
    phone: application.phone,
    role: role || ACCESS_ROLES.EMPLOYEE,
    department: deptId,
    designation:
      (requestedDesignation && String(requestedDesignation).trim()) ||
      application.offerDetails?.offeredRole ||
      application.jobOpening?.designation ||
      application.jobOpening?.title ||
      'Employee',
    dateOfJoining: joiningDt,
    employmentType: employmentType || application.jobOpening?.employmentType || 'full-time',
    workMode: workMode || application.jobOpening?.workMode || 'on-site',
    workLocation: workLocation || application.jobOpening?.location || '',
    weekendType: weekendType || 'sunday',
    shift: shiftId,
    shiftAssignedAt: shiftId ? new Date() : null,
    shiftAssignedBy: shiftId ? req.user._id : null,
    reportingManager: reportingManagerId,
    probationPeriodMonths: probMonths,
    probationStartDate: joiningDt,
    probationEndDate: probEnd,
    isProbationCompleted: probMonths === 0,
    noticePeriodDays:
      noticePeriodDays !== undefined && noticePeriodDays !== ''
        ? Number(noticePeriodDays)
        : application.noticePeriodDays || 30,
    highestQualification: application.highestQualification || '',
    totalExperienceYears: application.totalExperienceYears || 0,
    salary: {
      basic: basicSalary,
      hra: Number(salary?.hra) || 0,
      medicalConveyance: Number(salary?.medicalConveyance) || 0,
      conveyanceAllowance: Number(salary?.conveyanceAllowance) || 0,
      specialAllowance: Number(salary?.specialAllowance) || 0,
    },
    documents,
    createdBy: req.user._id,
    isActive: true,
    isVerified: req.user.role === ACCESS_ROLES.SUPER_ADMIN,
  });

  await user.save();

  if (typeof user.calculateNetSalary === 'function') {
    try {
      user.calculateNetSalary();
      await user.save();
    } catch (_) {}
  }

  await Department.findByIdAndUpdate(deptId, { $inc: { employeeCount: 1 } }).catch(() => {});

  // Update application conversion state
  application.stage = 'hired';
  application.convertedEmployee = user._id;
  application.convertedAt = new Date();
  application.convertedBy = req.user._id;
  if (application.offerDetails) {
    application.offerDetails.offerStatus = 'accepted';
  }
  application.stageHistory.push({
    stage: 'hired',
    changedBy: req.user._id,
    changedAt: new Date(),
    note: `Converted to Employee (${user.employeeId})`,
  });
  await application.save();

  // Increment job filledCount and auto-close if filled
  if (application.jobOpening?._id) {
    const updatedJob = await JobOpening.findByIdAndUpdate(
      application.jobOpening._id,
      { $inc: { filledCount: 1 } },
      { new: true }
    );
    if (updatedJob && updatedJob.filledCount >= updatedJob.openingsCount && updatedJob.status === 'open') {
      updatedJob.status = 'closed';
      await updatedJob.save();
    }
  }

  // Optionally initiate onboarding workflow
  let onboardingRecord = null;
  if (initiateOnboarding) {
    try {
      onboardingRecord = await createInitialOnboarding(
        user,
        application.organization,
        req.user._id,
        joiningDt
      );
    } catch (obErr) {
      console.warn('[ATS] Onboarding auto-initiation skipped:', obErr.message);
    }
  }

  // Best-effort welcome email
  emailService.sendWelcomeEmail(user, password).catch(() => {});

  const safeUser = user.toObject();
  delete safeUser.password;

  res.status(201).json({
    success: true,
    message: `Candidate converted to employee ${user.employeeId} successfully`,
    data: {
      employee: safeUser,
      application,
      onboardingId: onboardingRecord?._id || null,
    },
  });
});

// ────────────────────────────────────────────────────────────────
// PUBLIC CAREERS PORTAL ENDPOINTS (No Auth Required)
// ────────────────────────────────────────────────────────────────

// GET /api/recruitment/public/:orgCode/jobs
exports.getPublicJobOpenings = asyncHandler(async (req, res) => {
  const rawCode = String(req.params.orgCode || '').trim();
  if (!rawCode) throw new AppError('Organization code is required', 400);

  const org = await Organization.findOne({
    $or: [{ companyCode: rawCode.toUpperCase() }, { slug: rawCode.toLowerCase() }],
    isActive: true,
  })
    .select('name companyCode slug logo website address')
    .lean();

  if (!org) throw new AppError('Organization not found or inactive', 404);

  const jobs = await JobOpening.find({
    organization: org._id,
    status: 'open',
    isPublic: true,
  })
    .populate('department', 'name code')
    .select(
      'jobCode title department designation employmentType workMode location openingsCount filledCount experienceRange salaryRange skills description requirements responsibilities eligibility applicationDeadline createdAt'
    )
    .sort({ createdAt: -1 })
    .lean();

  res.status(200).json({
    success: true,
    data: {
      organization: org,
      jobs,
    },
  });
});

// GET /api/recruitment/public/job/:jobId  (direct lookup by jobId for short share links)
exports.getPublicJobById = asyncHandler(async (req, res) => {
  const { jobId } = req.params;
  if (!mongoose.Types.ObjectId.isValid(jobId)) {
    throw new AppError('Invalid job opening link', 400);
  }

  const job = await JobOpening.findById(jobId)
    .populate('department', 'name code')
    .populate('organization', 'name companyCode slug logo website address isActive')
    .select(
      'jobCode title department designation employmentType workMode location openingsCount filledCount experienceRange salaryRange skills description requirements responsibilities eligibility applicationDeadline status isPublic organization createdAt'
    )
    .lean();

  if (!job || !job.organization || !job.organization.isActive) {
    throw new AppError('Job opening not found', 404);
  }

  if (job.status !== 'open' || !job.isPublic) {
    throw new AppError('This job opening is currently closed or not accepting applications', 404);
  }

  res.status(200).json({
    success: true,
    data: {
      organization: job.organization,
      job,
    },
  });
});

// POST /api/recruitment/public/job/:jobId/apply
exports.submitPublicApplicationByJobId = asyncHandler(async (req, res) => {
  const { jobId } = req.params;
  if (!mongoose.Types.ObjectId.isValid(jobId)) {
    throw new AppError('Invalid job opening ID', 400);
  }

  const jobDoc = await JobOpening.findById(jobId).populate('organization', 'name companyCode slug isActive').lean();
  if (!jobDoc || !jobDoc.organization || !jobDoc.organization.isActive) {
    throw new AppError('Job opening or organization not found', 404);
  }

  const org = jobDoc.organization;
  const { application, job } = await createApplicationCore({
    body: { ...req.body, jobOpening: jobId },
    file: req.file,
    orgId: org._id,
    userId: null,
    defaultSource: 'career_portal',
    requireOpenPublic: true,
  });

  emailService
    .sendEmail({
      to: application.email,
      subject: `Application Received: ${job.title} (${org.name})`,
      html: `
        <div style="font-family: Arial, sans-serif; color: #1f2937;">
          <h2 style="color: #1d4ed8;">Thank you for applying to ${org.name}</h2>
          <p>Hi ${application.firstName},</p>
          <p>We have received your application for <strong>${job.title}</strong>.</p>
          <p><strong>Application Reference:</strong> ${application.applicationNumber}</p>
          <p>Our recruitment team will review your profile and get back to you soon.</p>
          <p>Best regards,<br/>${org.name} Talent Team</p>
        </div>
      `,
    })
    .catch(() => {});

  res.status(201).json({
    success: true,
    message: 'Application submitted successfully!',
    data: {
      applicationNumber: application.applicationNumber,
      fullName: `${application.firstName} ${application.lastName}`.trim(),
      jobTitle: job.title,
    },
  });
});

// POST /api/recruitment/public/:orgCode/jobs/:jobId/apply
exports.submitPublicApplication = asyncHandler(async (req, res) => {
  const rawCode = String(req.params.orgCode || '').trim();
  const org = await Organization.findOne({
    $or: [{ companyCode: rawCode.toUpperCase() }, { slug: rawCode.toLowerCase() }],
    isActive: true,
  }).lean();

  if (!org) throw new AppError('Organization not found or inactive', 404);

  const { application, job } = await createApplicationCore({
    body: { ...req.body, jobOpening: req.params.jobId },
    file: req.file,
    orgId: org._id,
    userId: null,
    defaultSource: 'career_portal',
    requireOpenPublic: true,
  });

  // Best-effort confirmation email to candidate
  emailService
    .sendEmail({
      to: application.email,
      subject: `Application Received: ${job.title} (${org.name})`,
      html: `
        <div style="font-family: Arial, sans-serif; color: #1f2937;">
          <h2 style="color: #1d4ed8;">Thank you for applying to ${org.name}</h2>
          <p>Hi ${application.firstName},</p>
          <p>We have received your application for <strong>${job.title}</strong>.</p>
          <p><strong>Application Reference:</strong> ${application.applicationNumber}</p>
          <p>Our recruitment team will review your profile and get back to you soon.</p>
          <p>Best regards,<br/>${org.name} Talent Team</p>
        </div>
      `,
    })
    .catch(() => {});

  res.status(201).json({
    success: true,
    message: 'Application submitted successfully!',
    data: {
      applicationNumber: application.applicationNumber,
      fullName: `${application.firstName} ${application.lastName}`.trim(),
      jobTitle: job.title,
    },
  });
});

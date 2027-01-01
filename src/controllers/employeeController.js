// controllers/employeeController.js
const mongoose = require('mongoose');
const User = require('../models/User');
const Department = require('../models/Department');
const { isUserOnline, debugUserConnection } = require('../socket/chat');
const AppError = require('../utils/appError');
const asyncHandler = require('../utils/asyncHandler');
const { getTenantFilter, getTenantId } = require('../utils/tenantFilter');
const { resolveEmployeeType } = require('../utils/employeeType');
const Notification = require('../models/Notification');
const { sendFcmToUsers } = require('../firebase/notificationService');
const {
  ACCESS_ROLES,
  normalizeRoleName,
  isSuperAdmin,
  isHrAdminOrAbove,
  ROLE_CREATION_MATRIX,
} = require('../constants/roles');
const { MANAGER_PERMISSIONS } = require('../constants/managerPermissions');
const { wouldCreateReportingCycle } = require('../utils/reportingHierarchy');

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const isValidObjectId = (id) => mongoose.Types.ObjectId.isValid(id);

const assertValidObjectId = (id, label = 'id') => {
  if (!isValidObjectId(id)) {
    throw new AppError(`Invalid ${label}`, 400, { code: 'INVALID_ID' });
  }
};

const parsePagination = (page, limit, defaultLimit = 10) => {
  const pageNum = Math.max(parseInt(page, 10) || 1, 1);
  const limitNum = Math.min(Math.max(parseInt(limit, 10) || defaultLimit, 1), 100);
  return { pageNum, limitNum, skip: (pageNum - 1) * limitNum };
};

const escapeRegex = (str) => String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const buildPhoneConditions = (raw) => {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length < 4) return [];
  const candidates = new Set([digits]);
  if (digits.length > 10 && digits.startsWith('91')) {
    candidates.add(digits.slice(2));
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    candidates.add(digits.slice(1));
  }
  if (digits.length === 10) {
    candidates.add(`91${digits}`);
  }
  return Array.from(candidates).map((c) => ({
    phone: { $regex: escapeRegex(c), $options: 'i' },
  }));
};

const buildSearchFilter = (search) => {
  const trimmed = String(search || '').trim();
  if (!trimmed) return null;

  const isPhoneLike = /^[\d\s+\-()]+$/.test(trimmed) && trimmed.replace(/\D/g, '').length >= 4;
  if (isPhoneLike) {
    const phoneConds = buildPhoneConditions(trimmed);
    const rx = { $regex: escapeRegex(trimmed), $options: 'i' };
    return {
      $or: [
        ...phoneConds,
        { employeeId: rx },
      ],
    };
  }

  const tokens = trimmed.split(/\s+/).filter(Boolean);
  if (tokens.length <= 1) {
    const rx = { $regex: escapeRegex(trimmed), $options: 'i' };
    return {
      $or: [
        { firstName: rx },
        { lastName: rx },
        { email: rx },
        { employeeId: rx },
        { designation: rx },
        { phone: rx },
        ...buildPhoneConditions(trimmed),
      ],
    };
  }
  return {
    $and: tokens.map((tok) => {
      const rx = { $regex: escapeRegex(tok), $options: 'i' };
      return {
        $or: [
          { firstName: rx },
          { lastName: rx },
          { email: rx },
          { employeeId: rx },
          { designation: rx },
          { phone: rx },
          ...buildPhoneConditions(tok),
        ],
      };
    }),
  };
};

/**
 * Who can edit a given employee record?
 *  - superadmin / hr_admin: anyone
 *  - manager: anyone whose rank is strictly below them (enforced loosely here)
 *  - everyone else: only themselves
 */
const canManageEmployee = (actor, targetEmployee) => {
  const actorRole = normalizeRoleName(actor.role);
  const targetRole = normalizeRoleName(targetEmployee.role);

  if (['platform_superadmin', 'platform_admin'].includes(actorRole)) return true;

  const actorOrg = (actor.organization?._id || actor.organization || '').toString();
  const targetOrg = (targetEmployee.organization?._id || targetEmployee.organization || '').toString();
  if (actorOrg && targetOrg && actorOrg !== targetOrg) return false;

  if (isHrAdminOrAbove(actorRole)) return true;

  // managers can manage their reports / non-privileged users
  if (actorRole === ACCESS_ROLES.MANAGER) {
    return targetRole !== ACCESS_ROLES.SUPER_ADMIN &&
           targetRole !== ACCESS_ROLES.HR_ADMIN;
  }

  // self
  return actor.id === String(targetEmployee._id);
};

// ---------------------------------------------------------------------------
// GET /api/employees
// ---------------------------------------------------------------------------

exports.getAllEmployees = asyncHandler(async (req, res) => {
  const {
    page,
    limit,
    search,
    designation,
    status,
    department,
    isActive,
    sortBy = 'createdAt',
    order = 'desc',
  } = req.query;

  const { pageNum, limitNum, skip } = parsePagination(page, limit, 10);

  const tenantFilter = getTenantFilter(req);
  const baseQuery = {
    ...tenantFilter,
    role: {
      $in: [
        ACCESS_ROLES.EMPLOYEE,
        ACCESS_ROLES.TEAM_LEAD,
        ACCESS_ROLES.MANAGER,
        ACCESS_ROLES.HR_ADMIN,
        ACCESS_ROLES.FINANCE,
      ],
    },
  };

  // Hide logged-in user's own profile for employee-level roles
  const restrictedRoles = [
    ACCESS_ROLES.EMPLOYEE,
    ACCESS_ROLES.TEAM_LEAD,
    ACCESS_ROLES.MANAGER,
  ];

  if (restrictedRoles.includes(req.user.role)) {
    baseQuery._id = { $ne: req.user._id };
  }

  const query = { ...baseQuery };
  const andConditions = [];

  const searchFilter = buildSearchFilter(search);
  if (searchFilter) andConditions.push(searchFilter);

  if (designation && String(designation).trim()) {
    andConditions.push({
      designation: { $regex: escapeRegex(String(designation).trim()), $options: 'i' },
    });
  }

  if (department && department !== 'all') {
    assertValidObjectId(department, 'department');
    query.department = department;
  }

  if (status && status !== 'all') {
    const cleanStatus = String(status).trim().toLowerCase();
    if (cleanStatus === 'inactive') {
      andConditions.push({
        $or: [
          { isActive: false },
          { status: { $regex: '^inactive$', $options: 'i' } },
        ],
      });
    } else if (cleanStatus === 'active') {
      andConditions.push({
        isActive: true,
        status: { $regex: '^active$', $options: 'i' },
      });
    } else {
      query.status = { $regex: `^${escapeRegex(cleanStatus)}$`, $options: 'i' };
    }
  } else if (isActive !== undefined) {
    query.isActive = isActive === 'true';
  }

  if (andConditions.length > 0) {
    query.$and = andConditions;
  }

  const sort = {};
  sort[sortBy] = order === 'asc' ? 1 : -1;

  const directorySafeProjection =
    'firstName lastName email employeeId designation department reportingManager profilePicture isActive status lastSeen';
  const selectFields =
    normalizeRoleName(req.user.role) === ACCESS_ROLES.EMPLOYEE && !req.user?.managerAccess?.enabled
      ? directorySafeProjection
      : '-password';

  const [employees, count, totalAll, activeCount, pendingCount, inactiveCount, verifiedCount] = await Promise.all([
    User.find(query)
      .populate('department', 'name code')
      .populate(
        'reportingManager',
        'firstName lastName email employeeId'
      )
      .sort(sort)
      .limit(limitNum)
      .skip(skip)
      .select(selectFields)
      .lean(),

    User.countDocuments(query),
    User.countDocuments(baseQuery),
    User.countDocuments({ ...baseQuery, isActive: true, status: { $regex: '^active$', $options: 'i' } }),
    User.countDocuments({ ...baseQuery, status: { $regex: '^pending$', $options: 'i' } }),
    User.countDocuments({ ...baseQuery, isActive: false }),
    User.countDocuments({ ...baseQuery, isVerified: true }),
  ]);

  res.status(200).json({
    success: true,
    count: employees.length,
    totalPages: Math.ceil(count / limitNum),
    currentPage: pageNum,
    totalEmployees: count,
    stats: {
      total: totalAll,
      active: activeCount,
      pending: pendingCount,
      inactive: inactiveCount,
      verified: verifiedCount,
    },
    employees,
  });
});

// ---------------------------------------------------------------------------
// GET /api/employees/list
// ---------------------------------------------------------------------------
exports.getEmployeeList = asyncHandler(async (req, res) => {
  const { pageNum, limitNum, skip } = parsePagination(
    req.query.page,
    req.query.limit,
    20
  );

  const tenantFilter = getTenantFilter(req);
  const filter = { ...tenantFilter, role: { $ne: ACCESS_ROLES.SUPER_ADMIN } };

  const directorySafeProjection =
    'firstName lastName email employeeId designation department reportingManager profilePicture isActive status lastSeen';
  const listSelectFields =
    normalizeRoleName(req.user.role) === ACCESS_ROLES.EMPLOYEE && !req.user?.managerAccess?.enabled
      ? directorySafeProjection
      : '-password';

  const [totalEmployees, employees] = await Promise.all([
    User.countDocuments(filter),
    User.find(filter)
      .populate('department', 'name code description head')
      .populate(
        'reportingManager',
        'firstName lastName email employeeId profilePicture designation'
      )
      .select(listSelectFields)
      .sort({ firstName: 1 })
      .skip(skip)
      .limit(limitNum)
      .lean(),
  ]);

  // Base URL used to resolve relative profile-picture paths.
  // Prefer an explicit env var; fall back to the request's own host.
  const baseUrl =
    process.env.API_PUBLIC_URL ||
    `${req.protocol}://${req.get('host')}`;

  const resolvePicture = (raw) => {
    if (!raw || typeof raw !== 'string') return '';
    const trimmed = raw.trim();
    if (trimmed === '') return '';
    // Already an absolute URL (http:// or https:// or data:)
    if (/^(https?:)?\/\//i.test(trimmed) || trimmed.startsWith('data:')) {
      return trimmed;
    }
    // Relative path → make absolute
    return trimmed.startsWith('/')
      ? `${baseUrl}${trimmed}`
      : `${baseUrl}/${trimmed}`;
  };

  const employeeList = employees.map((emp) => {
    const userId = String(emp._id);
    const online = isUserOnline(userId);
    const connectionInfo = debugUserConnection(userId) || {};

    let lastSeen = emp.lastSeen;
    if (online) lastSeen = 'Now';
    else if (!lastSeen) lastSeen = 'Never';

    const fullName = `${emp.firstName || ''} ${emp.lastName || ''}`.trim();

    return {
      // IDs
      id: userId,
      _id: userId, // keep both for safety (User.fromJson checks both)

      // Names (needed by Flutter's User.fromJson to build initials / title)
      name: fullName,
      firstName: emp.firstName || '',
      lastName: emp.lastName || '',
      fullName,

      // Core fields
      email: emp.email,
      employeeId: emp.employeeId,
      role: emp.role,
      designation: emp.designation || null,

      // 👇 THE FIX: profile picture was missing before
      profilePicture: resolvePicture(emp.profilePicture),

      // Relations
      department: emp.department,
      reportingManager: emp.reportingManager,

      // Presence
      isOnline: online,
      lastSeen,
      socketConnections: connectionInfo.socketIds || [],
      currentConnections: connectionInfo.currentConnections || 0,
    };
  });

  res.status(200).json({
    success: true,
    page: pageNum,
    limit: limitNum,
    totalEmployees,
    totalPages: Math.ceil(totalEmployees / limitNum),
    employees: employeeList,
  });
});

// ---------------------------------------------------------------------------
// GET /api/employees/hr
// ---------------------------------------------------------------------------
exports.getAllHRs = asyncHandler(async (req, res) => {
  const {
    page,
    limit,
    search,
    department,
    isActive,
    isAvailable,
    sortBy = 'createdAt',
    order = 'desc',
  } = req.query;

  const { pageNum, limitNum, skip } = parsePagination(page, limit, 10);

  const tenantFilter = getTenantFilter(req);
  const query = { ...tenantFilter, role: ACCESS_ROLES.HR_ADMIN };

  const searchFilter = buildSearchFilter(search);
  if (searchFilter) query.$or = searchFilter;

  if (department) {
    assertValidObjectId(department, 'department');
    query.department = department;
  }
  if (isActive !== undefined) query.isActive = isActive === 'true';
  if (isAvailable !== undefined) query.isAvailable = isAvailable === 'true';

  const sort = {};
  if (sortBy === 'isAvailable' || sortBy === 'nextAvailableAt') {
    sort[sortBy] = order === 'asc' ? 1 : -1;
    sort.firstName = 1;
  } else {
    sort[sortBy] = order === 'asc' ? 1 : -1;
  }

  const aggMatch = { role: ACCESS_ROLES.HR_ADMIN, isActive: true };
  if (tenantFilter.organization) {
    aggMatch.organization = typeof tenantFilter.organization === 'string'
      ? new mongoose.Types.ObjectId(tenantFilter.organization)
      : tenantFilter.organization;
  }

  const [hrs, count, stats] = await Promise.all([
    User.find(query)
      .populate('department', 'name code')
      .populate('reportingManager', 'firstName lastName email employeeId')
      .sort(sort)
      .limit(limitNum)
      .skip(skip)
      .select(
        '-password +availabilityStatus +nextAvailableAt +availabilityLastChanged'
      )
      .lean(),
    User.countDocuments(query),
    User.aggregate([
      { $match: aggMatch },
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          available: {
            $sum: { $cond: [{ $eq: ['$isAvailable', true] }, 1, 0] },
          },
        },
      },
    ]),
  ]);

  const statsRaw = stats[0] || { total: 0, available: 0 };
  const unavailable = statsRaw.total - statsRaw.available;

  res.status(200).json({
    success: true,
    count: hrs.length,
    totalPages: Math.ceil(count / limitNum),
    currentPage: pageNum,
    totalHRs: count,
    availabilityStats: {
      total: statsRaw.total,
      available: statsRaw.available,
      unavailable,
      availabilityRate:
        statsRaw.total > 0
          ? Math.round((statsRaw.available / statsRaw.total) * 100)
          : 0,
    },
    hrs: hrs.map((hr) => ({
      id: hr._id,
      firstName: hr.firstName,
      lastName: hr.lastName,
      email: hr.email,
      employeeId: hr.employeeId,
      profilePicture: hr.profilePicture,
      designation: hr.designation,
      department: hr.department,
      isActive: hr.isActive,
      isAvailable: hr.isAvailable,
      availabilityStatus: hr.availabilityStatus,
      nextAvailableAt: hr.nextAvailableAt,
      availabilityLastChanged: hr.availabilityLastChanged,
      phone: hr.phone,
      location: hr.location,
      joiningDate: hr.joiningDate,
    })),
  });
});

// ---------------------------------------------------------------------------
// GET /api/employees/:id
// ---------------------------------------------------------------------------
exports.getEmployee = asyncHandler(async (req, res) => {
  const { id } = req.params;
  assertValidObjectId(id, 'employee id');
  const tenantFilter = getTenantFilter(req);

  const employee = await User.findOne({ _id: id, ...tenantFilter })
    .populate('department', 'name code description head')
    .populate(
      'reportingManager',
      'firstName lastName email employeeId profilePicture designation'
    )
    .select('-password')
    .lean();

  if (!employee) {
    throw new AppError('Employee not found', 404, { code: 'EMPLOYEE_NOT_FOUND' });
  }

  // Employees may only view themselves; team_lead+ and above may view others.
  if (
    normalizeRoleName(req.user.role) === ACCESS_ROLES.EMPLOYEE &&
    String(req.user.id) !== String(employee._id)
  ) {
    throw new AppError('Not authorized to view this employee', 403, {
      code: 'NOT_AUTHORIZED',
    });
  }

  res.status(200).json({ success: true, employee });
});

// ---------------------------------------------------------------------------
// POST /api/employees
// ---------------------------------------------------------------------------
exports.createEmployee = asyncHandler(async (req, res) => {
  const employeeData = { ...req.body };
  const tenantFilter = getTenantFilter(req);
  const orgId = getTenantId(req);

  if (orgId) {
    employeeData.organization = orgId;
  }

  // Use explicit employeeType ('office' | 'site') if provided, else infer from employeeId prefix
  const explicitType = ['office', 'site'].includes(String(employeeData.employeeType || '').toLowerCase())
    ? String(employeeData.employeeType).toLowerCase()
    : null;
  const resolvedType = explicitType || resolveEmployeeType(employeeData.employeeId);
  employeeData.employeeType = resolvedType;
  if (resolvedType === 'site') {
    if (
      employeeData.weekendType === 'sunday' ||
      employeeData.weekendType === 'saturday_sunday'
    ) {
      throw new AppError(
        'Site employees (SCAIPLS) cannot be assigned Sunday Off or Saturday-Sunday Off.',
        400,
        { code: 'SITE_WEEKEND_OFF_NOT_ALLOWED' }
      );
    }
    employeeData.weekendType = 'none';
  }

  // Enforce role creation matrix
  const actorRole = normalizeRoleName(req.user.role);
  const requestedRole = normalizeRoleName(employeeData.role);
  const allowedRoles = ROLE_CREATION_MATRIX[actorRole] || [];
  if (!allowedRoles.includes(requestedRole)) {
    throw new AppError(
      `Role '${actorRole}' is not allowed to create '${requestedRole}'`,
      403,
      { code: 'ROLE_CREATION_FORBIDDEN' }
    );
  }

  const existing = await User.findOne({
    ...tenantFilter,
    $or: [
      { email: employeeData.email },
      { employeeId: employeeData.employeeId },
    ],
  }).lean();

  if (existing) {
    throw new AppError('Email or Employee ID already exists', 400, {
      code: 'DUPLICATE_EMPLOYEE',
    });
  }

  // Model should hash password. If not, hash here before create.
  const employee = await User.create(employeeData);

  try {
    const { assignEmployeesToGroupHelper } = require('./geoFenceController');
    const requestedGroup = String(req.body?.geoFenceGroup || '').toUpperCase().trim();
    if (['IHMCL', 'NON_IHMCL', 'OFFICE'].includes(requestedGroup)) {
      await assignEmployeesToGroupHelper(orgId, [employee._id], requestedGroup, 'add');
    } else if (!requestedGroup && employee.employeeType === 'office') {
      await assignEmployeesToGroupHelper(orgId, [employee._id], 'OFFICE', 'add');
    }
  } catch (geoErr) {
    console.warn('Geo-fence group auto-assign failed:', geoErr.message);
  }

  if (employee.department) {
    await Department.findByIdAndUpdate(employee.department, {
      $inc: { employeeCount: 1 },
    });
  }

  const safe = employee.toObject();
  delete safe.password;

  res.status(201).json({
    success: true,
    message: 'Employee created successfully',
    employee: safe,
  });
});

// ---------------------------------------------------------------------------
// PUT /api/employees/:id
// ---------------------------------------------------------------------------
const FIELD_LABELS = {
  firstName: 'First Name',
  lastName: 'Last Name',
  email: 'Email',
  phone: 'Phone',
  designation: 'Designation',
  department: 'Department',
  role: 'Role',
  employmentType: 'Employment Type',
  dateOfJoining: 'Date of Joining',
  weekendType: 'Weekend Type',
  workMode: 'Work Mode',
  workLocation: 'Work Location',
  client: 'Client',
  noticePeriodDays: 'Notice Period (Days)',
  probationPeriodMonths: 'Probation Period (Months)',
  gender: 'Gender',
  dateOfBirth: 'Date of Birth',
  maritalStatus: 'Marital Status',
  bloodGroup: 'Blood Group',
  panNumber: 'PAN Number',
  aadhaarNumber: 'Aadhaar Number',
  pfNumber: 'PF Number',
  uanNumber: 'UAN Number',
  esicNumber: 'ESIC Number',
  isActive: 'Active Status',
  reportingManager: 'Reporting Manager',
  shift: 'Shift',
  highestQualification: 'Highest Qualification',
  totalExperienceYears: 'Total Experience (Years)',
  workExperience: 'Work Experience',
  'salary.basic': 'Basic Salary',
  'salary.hra': 'HRA',
  'salary.medicalConveyance': 'Medical Conveyance',
  'salary.conveyanceAllowance': 'Conveyance Allowance',
  'salary.specialAllowance': 'Special Allowance',
  'salary.employerEPF': 'Employer EPF',
  'salary.employeeEPF': 'Employee EPF',
  'salary.gratuity': 'Gratuity',
  'salary.benevolentFund': 'Benevolent Fund',
  'salary.grossSalary': 'Gross Salary',
  'salary.costToCompany': 'Cost to Company (CTC)',
  'salary.netSalary': 'Net Salary',
  'bankDetails.bankName': 'Bank Name',
  'bankDetails.accountHolderName': 'Account Holder Name',
  'bankDetails.accountNumber': 'Account Number',
  'bankDetails.ifscCode': 'IFSC Code',
  'bankDetails.branchName': 'Branch Name',
  'address.street': 'Street Address',
  'address.city': 'City',
  'address.state': 'State',
  'address.postalCode': 'Postal Code',
  'address.country': 'Country',
  'emergencyContact.name': 'Emergency Contact Name',
  'emergencyContact.relationship': 'Emergency Contact Relationship',
  'emergencyContact.phone': 'Emergency Contact Phone',
};

const normalizeAuditVal = (val) => {
  if (val === undefined || val === null || val === '') return null;
  if (val instanceof Date) return val.toISOString().split('T')[0];
  if (typeof val === 'object' && val._id) return String(val._id);
  if (typeof val === 'object' && typeof val.toHexString === 'function') return val.toHexString();
  return val;
};

exports.updateEmployee = asyncHandler(async (req, res) => {
  const { id } = req.params;
  assertValidObjectId(id, 'employee id');
  const tenantFilter = getTenantFilter(req);

  const employee = await User.findOne({ _id: id, ...tenantFilter });
  if (!employee) {
    throw new AppError('Employee not found', 404, { code: 'EMPLOYEE_NOT_FOUND' });
  }

  if (!canManageEmployee(req.user, employee)) {
    throw new AppError('Not authorized to update this employee', 403, {
      code: 'NOT_AUTHORIZED',
    });
  }

  // Never allow password / organization / audit history tampering via this route
  const updateData = { ...req.body };
  delete updateData.password;
  delete updateData.organization;
  delete updateData.profileAuditHistory;

  const targetEmployeeId = updateData.employeeId || employee.employeeId;
  const explicitType = ['office', 'site'].includes(String(updateData.employeeType || '').toLowerCase())
    ? String(updateData.employeeType).toLowerCase()
    : null;
  const resolvedType = explicitType || employee.employeeType || resolveEmployeeType(targetEmployeeId);
  updateData.employeeType = resolvedType;
  if (resolvedType === 'site') {
    if (
      updateData.weekendType === 'sunday' ||
      updateData.weekendType === 'saturday_sunday'
    ) {
      throw new AppError(
        'Site employees cannot be assigned Sunday Off or Saturday-Sunday Off.',
        400,
        { code: 'SITE_WEEKEND_OFF_NOT_ALLOWED' }
      );
    }
    updateData.weekendType = 'none';
  } else if (
    resolvedType === 'office' &&
    employee.employeeType === 'site' &&
    (!updateData.weekendType || updateData.weekendType === 'none')
  ) {
    updateData.weekendType = 'sunday';
  }

  const requestedGeoFenceGroup = String(updateData.geoFenceGroup || '').toUpperCase().trim();
  delete updateData.geoFenceGroup;
  if (['IHMCL', 'NON_IHMCL', 'OFFICE'].includes(requestedGeoFenceGroup)) {
    try {
      const { assignEmployeesToGroupHelper } = require('./geoFenceController');
      await assignEmployeesToGroupHelper(
        employee.organization || getTenantId(req),
        [employee._id],
        requestedGeoFenceGroup,
        'replace'
      );
    } catch (geoErr) {
      console.warn('Geo-fence group update failed:', geoErr.message);
    }
  }
  if (updateData.role) {
    const actorRole = normalizeRoleName(req.user.role);
    const allowedRoles = ROLE_CREATION_MATRIX[actorRole] || [];
    if (!allowedRoles.includes(normalizeRoleName(updateData.role))) {
      throw new AppError('Not allowed to change role to that value', 403, {
        code: 'ROLE_UPDATE_FORBIDDEN',
      });
    }
  }

  const oldDepartment = employee.department ? String(employee.department) : null;
  const newDepartment = updateData.department ? String(updateData.department) : null;

  // Snapshot before-values for audit diff
  const beforeSnapshot = employee.toObject();
  const changedFields = [];

  const recordChange = (field, beforeVal, afterVal) => {
    const b = normalizeAuditVal(beforeVal);
    const a = normalizeAuditVal(afterVal);
    if (JSON.stringify(b) !== JSON.stringify(a)) {
      changedFields.push({
        field,
        label: FIELD_LABELS[field] || field,
        before: b,
        after: a,
      });
    }
  };

  // Merge nested objects cleanly
  const nestedKeys = ['bankDetails', 'address', 'emergencyContact', 'spouseDetails'];
  for (const key of nestedKeys) {
    if (updateData[key] && typeof updateData[key] === 'object') {
      const prevObj = (beforeSnapshot[key] && typeof beforeSnapshot[key] === 'object') ? beforeSnapshot[key] : {};
      const nextObj = { ...prevObj, ...updateData[key] };
      for (const subKey of Object.keys(updateData[key])) {
        recordChange(`${key}.${subKey}`, prevObj[subKey], nextObj[subKey]);
      }
      employee[key] = nextObj;
      employee.markModified(key);
      delete updateData[key];
    }
  }

  // Merge & recalculate Annexure-1 salary if provided
  if (updateData.salary && typeof updateData.salary === 'object') {
    const prevSal = (beforeSnapshot.salary && typeof beforeSnapshot.salary === 'object') ? beforeSnapshot.salary : {};
    const incomingSal = updateData.salary;
    const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

    const basic = incomingSal.basic !== undefined ? Number(incomingSal.basic) || 0 : (Number(prevSal.basic) || 0);
    const hra = incomingSal.hra !== undefined ? Number(incomingSal.hra) || 0 : (Number(prevSal.hra) || 0);
    const medicalConveyance = incomingSal.medicalConveyance !== undefined ? Number(incomingSal.medicalConveyance) || 0 : (Number(prevSal.medicalConveyance) || 0);
    const conveyanceAllowance = incomingSal.conveyanceAllowance !== undefined ? Number(incomingSal.conveyanceAllowance) || 0 : (Number(prevSal.conveyanceAllowance) || 0);
    const specialAllowance = incomingSal.specialAllowance !== undefined ? Number(incomingSal.specialAllowance) || 0 : (Number(prevSal.specialAllowance) || 0);
    const gratuity = incomingSal.gratuity !== undefined ? Number(incomingSal.gratuity) || 0 : (Number(prevSal.gratuity) || 0);

    const gross = basic + hra + medicalConveyance + conveyanceAllowance + specialAllowance;
    const defaultEpf = round2(Math.min(basic, 15000) * 0.12);
    const defaultBenevolent = round2(gross * 0.01);

    const earningsChanged =
      basic !== (Number(prevSal.basic) || 0) ||
      hra !== (Number(prevSal.hra) || 0) ||
      medicalConveyance !== (Number(prevSal.medicalConveyance) || 0) ||
      conveyanceAllowance !== (Number(prevSal.conveyanceAllowance) || 0) ||
      specialAllowance !== (Number(prevSal.specialAllowance) || 0);

    const employerEPF =
      incomingSal.employerEPF !== undefined && incomingSal.employerEPF !== null
        ? Number(incomingSal.employerEPF) || 0
        : (earningsChanged ? defaultEpf : (Number(prevSal.employerEPF) || defaultEpf));
    const employeeEPF =
      incomingSal.employeeEPF !== undefined && incomingSal.employeeEPF !== null
        ? Number(incomingSal.employeeEPF) || 0
        : (earningsChanged ? defaultEpf : (Number(prevSal.employeeEPF) || defaultEpf));
    const benevolentFund =
      incomingSal.benevolentFund !== undefined && incomingSal.benevolentFund !== null
        ? Number(incomingSal.benevolentFund) || 0
        : (earningsChanged ? defaultBenevolent : (Number(prevSal.benevolentFund) || defaultBenevolent));

    employee.salary = {
      ...prevSal,
      basic,
      hra,
      medicalConveyance,
      conveyanceAllowance,
      specialAllowance,
      employerEPF,
      employeeEPF,
      gratuity,
      benevolentFund,
      currency: incomingSal.currency || prevSal.currency || 'INR',
      payFrequency: incomingSal.payFrequency || prevSal.payFrequency || 'monthly',
    };

    if (typeof employee.calculateNetSalary === 'function') {
      employee.calculateNetSalary();
    }
    employee.markModified('salary');

    const salKeys = [
      'basic', 'hra', 'medicalConveyance', 'conveyanceAllowance', 'specialAllowance',
      'employerEPF', 'employeeEPF', 'gratuity', 'benevolentFund',
      'grossSalary', 'costToCompany', 'netSalary',
    ];
    for (const sk of salKeys) {
      recordChange(`salary.${sk}`, prevSal[sk], employee.salary[sk]);
    }
    delete updateData.salary;
  }

  // Sanitize workExperience array if provided
  if (Array.isArray(updateData.workExperience)) {
    const cleanExp = updateData.workExperience
      .filter((item) => item && (String(item.companyName || '').trim() || String(item.designation || '').trim()))
      .map((item) => ({
        companyName: String(item.companyName || '').trim(),
        designation: String(item.designation || '').trim(),
        fromDate: item.fromDate ? new Date(item.fromDate) : null,
        toDate: item.toDate ? new Date(item.toDate) : null,
        location: String(item.location || '').trim(),
        description: String(item.description || '').trim(),
      }));
    const prevExp = Array.isArray(beforeSnapshot.workExperience)
      ? beforeSnapshot.workExperience.map((item) => ({
          companyName: String(item.companyName || '').trim(),
          designation: String(item.designation || '').trim(),
          fromDate: item.fromDate ? new Date(item.fromDate) : null,
          toDate: item.toDate ? new Date(item.toDate) : null,
          location: String(item.location || '').trim(),
          description: String(item.description || '').trim(),
        }))
      : [];
    recordChange('workExperience', prevExp, cleanExp);
    employee.workExperience = cleanExp;
    employee.markModified('workExperience');
    delete updateData.workExperience;
  }

  // Sanitize reportingManager if provided
  if (Object.prototype.hasOwnProperty.call(updateData, 'reportingManager')) {
    const rawMgr = updateData.reportingManager;
    if (
      rawMgr === null ||
      rawMgr === undefined ||
      rawMgr === '' ||
      rawMgr === 'NA'
    ) {
      recordChange('reportingManager', beforeSnapshot.reportingManager, null);
      employee.reportingManager = null;
    } else {
      const trimmedMgr = String(rawMgr).trim();
      const mgrQuery = mongoose.Types.ObjectId.isValid(trimmedMgr)
        ? { _id: trimmedMgr }
        : { employeeId: trimmedMgr.toUpperCase() };
      const mgr = await User.findOne({
        ...mgrQuery,
        ...tenantFilter,
        isActive: true,
        role: { $ne: ACCESS_ROLES.PLATFORM_SUPERADMIN },
      });
      if (!mgr) {
        throw new AppError('Reporting manager not found or inactive', 404, {
          code: 'MANAGER_NOT_FOUND',
        });
      }
      if (String(mgr._id) === String(employee._id)) {
        throw new AppError('An employee cannot be their own reporting manager', 400, {
          code: 'SELF_ASSIGNMENT',
        });
      }
      if (await wouldCreateReportingCycle(employee._id, mgr._id, tenantFilter)) {
        throw new AppError('Circular reporting hierarchy detected', 400, {
          code: 'CIRCULAR_HIERARCHY',
        });
      }
      recordChange('reportingManager', beforeSnapshot.reportingManager, mgr._id);
      employee.reportingManager = mgr._id;
    }
    delete updateData.reportingManager;
  }

  // Apply remaining scalar fields
  for (const [key, val] of Object.entries(updateData)) {
    if (val === undefined) continue;
    recordChange(key, beforeSnapshot[key], val);
    employee[key] = val;
  }

  // Record audit entry if any field changed
  if (changedFields.length > 0) {
    const actorName = `${req.user?.firstName || ''} ${req.user?.lastName || ''}`.trim() || req.user?.email || 'Admin';
    const auditEntry = {
      updatedBy: req.user?._id,
      updatedByName: actorName,
      updatedByRole: req.user?.role || 'admin',
      updatedAt: new Date(),
      source: 'admin_panel',
      changedFields,
    };

    const existingHistory = Array.isArray(employee.profileAuditHistory) ? employee.profileAuditHistory : [];
    employee.profileAuditHistory = [auditEntry, ...existingHistory].slice(0, 100);
    employee.markModified('profileAuditHistory');

    try {
      const PlatformAuditLog = require('../models/PlatformAuditLog');
      await PlatformAuditLog.create({
        actor: req.user._id,
        action: 'UPDATE_EMPLOYEE',
        targetOrganization: employee.organization || null,
        targetEntityId: employee._id,
        targetEntityModel: 'User',
        summary: `Updated ${changedFields.length} field(s) for ${employee.firstName} ${employee.lastName} (${employee.employeeId})`,
        details: { changedFields, source: 'admin_panel' },
        ip: req.ip || null,
      });
    } catch (auditErr) {
      console.error('⚠️ Employee audit log write failed (non-blocking):', auditErr.message);
    }
  }

  await employee.save();

  const updatedEmployee = await User.findById(employee._id)
    .populate('department reportingManager shift')
    .select('-password');

  // Sync department employeeCount
  if (oldDepartment && newDepartment && oldDepartment !== newDepartment) {
    await Promise.all([
      Department.findByIdAndUpdate(oldDepartment, {
        $inc: { employeeCount: -1 },
      }),
      Department.findByIdAndUpdate(newDepartment, {
        $inc: { employeeCount: 1 },
      }),
    ]);
  }

  res.status(200).json({
    success: true,
    message: 'Employee updated successfully',
    employee: updatedEmployee,
    changedFields,
  });
});

// ---------------------------------------------------------------------------
// DELETE /api/employees/:id  (soft delete)
// ---------------------------------------------------------------------------
exports.deleteEmployee = asyncHandler(async (req, res) => {
  const { id } = req.params;
  assertValidObjectId(id, 'employee id');
  const tenantFilter = getTenantFilter(req);

  const employee = await User.findOne({ _id: id, ...tenantFilter });
  if (!employee) {
    throw new AppError('Employee not found', 404, { code: 'EMPLOYEE_NOT_FOUND' });
  }

  if (String(req.user.id) === String(employee._id)) {
    throw new AppError('You cannot deactivate your own account', 400, {
      code: 'CANNOT_DELETE_SELF',
    });
  }

  if (!isHrAdminOrAbove(req.user.role)) {
    throw new AppError('Only HR admins or above can deactivate employees', 403, {
      code: 'NOT_AUTHORIZED',
    });
  }

  employee.isActive = false;
  employee.dateOfLeaving = new Date();
  await employee.save();

  // DPDP offboarding purge: remove biometric face templates and revoke active sessions
  const FaceEmbedding = require('../models/FaceEmbedding');
  const Session = require('../models/Session');
  await Promise.all([
    FaceEmbedding.deleteMany({ employee: employee._id }),
    Session.updateMany(
      { user: employee._id, revokedAt: null },
      { $set: { revokedAt: new Date(), revokedReason: 'employee_deactivated' } }
    ),
  ]);

  if (employee.department) {
    await Department.findByIdAndUpdate(employee.department, {
      $inc: { employeeCount: -1 },
    });
  }

  res.status(200).json({
    success: true,
    message: 'Employee deactivated successfully',
  });
});

// ---------------------------------------------------------------------------
// POST /api/employees/:id/documents
// ---------------------------------------------------------------------------
exports.uploadDocument = asyncHandler(async (req, res) => {
  const { id } = req.params;
  assertValidObjectId(id, 'employee id');
  const tenantFilter = getTenantFilter(req);

  if (!req.file) {
    throw new AppError('Please upload a file', 400, { code: 'NO_FILE' });
  }

  const employee = await User.findOne({ _id: id, ...tenantFilter });
  if (!employee) {
    throw new AppError('Employee not found', 404, { code: 'EMPLOYEE_NOT_FOUND' });
  }

  // Only self, manager (of the employee), or hr_admin+ may upload documents
  if (!canManageEmployee(req.user, employee)) {
    throw new AppError('Not authorized to upload documents for this employee', 403, {
      code: 'NOT_AUTHORIZED',
    });
  }

  employee.documents.push({
    type: req.body.type || 'other',
    fileName: req.file.originalname,
    fileUrl: `/uploads/${req.file.filename}`,
  });
  await employee.save();

  res.status(200).json({
    success: true,
    message: 'Document uploaded successfully',
    document: employee.documents[employee.documents.length - 1],
  });
});

// ---------------------------------------------------------------------------
// PUT /api/employees/:id/profile-picture
// ---------------------------------------------------------------------------
exports.updateProfilePicture = asyncHandler(async (req, res) => {
  const { id } = req.params;
  assertValidObjectId(id, 'employee id');
  const tenantFilter = getTenantFilter(req);

  if (!req.file) {
    throw new AppError('Please upload an image', 400, { code: 'NO_FILE' });
  }

  const employee = await User.findOne({ _id: id, ...tenantFilter });
  if (!employee) {
    throw new AppError('Employee not found', 404, { code: 'EMPLOYEE_NOT_FOUND' });
  }

  // Only self or hr_admin+ may change a profile picture
  const self = String(req.user.id) === String(employee._id);
  if (!self && !isHrAdminOrAbove(req.user.role)) {
    throw new AppError('Not authorized to change this profile picture', 403, {
      code: 'NOT_AUTHORIZED',
    });
  }

  employee.profilePicture = `/uploads/${req.file.filename}`;
  await employee.save();

  res.status(200).json({
    success: true,
    message: 'Profile picture updated successfully',
    profilePicture: employee.profilePicture,
  });
});

// ---------------------------------------------------------------------------
// PUT /api/employees/:id/availability
// ---------------------------------------------------------------------------
exports.toggleHRAvailability = asyncHandler(async (req, res) => {
  const { id } = req.params;
  assertValidObjectId(id, 'employee id');
  const tenantFilter = getTenantFilter(req);

  const { isAvailable, availabilityStatus, nextAvailableAt } = req.body;

  const employee = await User.findOne({ _id: id, ...tenantFilter });
  if (!employee) {
    throw new AppError('Employee not found', 404, { code: 'EMPLOYEE_NOT_FOUND' });
  }

  // ✅ CORRECT role constant (was 'hr')
  if (normalizeRoleName(employee.role) !== ACCESS_ROLES.HR_ADMIN) {
    throw new AppError('This endpoint is only for HR staff', 400, {
      code: 'NOT_HR_STAFF',
    });
  }

  // Self OR hr_admin+
  const self = String(req.user.id) === String(employee._id);
  if (!self && !isHrAdminOrAbove(req.user.role)) {
    throw new AppError('Not authorized to update this HR availability', 403, {
      code: 'NOT_AUTHORIZED',
    });
  }

  const updateData = {};

  if (isAvailable !== undefined) updateData.isAvailable = isAvailable;
  if (availabilityStatus !== undefined) {
    updateData.availabilityStatus = availabilityStatus;
  }
  if (nextAvailableAt !== undefined) {
    updateData.nextAvailableAt = nextAvailableAt;
  }

  if (isAvailable === false && !nextAvailableAt) {
    const oneHourLater = new Date();
    oneHourLater.setHours(oneHourLater.getHours() + 1);
    updateData.nextAvailableAt = oneHourLater;
  }

  if (isAvailable === true) {
    updateData.nextAvailableAt = null;
    if (!availabilityStatus) updateData.availabilityStatus = 'Available';
  }

  updateData.availabilityLastChanged = new Date();

  const updatedEmployee = await User.findOneAndUpdate({ _id: id, ...tenantFilter }, updateData, {
    new: true,
    runValidators: true,
  });

  await User.findOneAndUpdate({ _id: id, ...tenantFilter }, {
    $push: {
      availabilityLogs: {
        isAvailable: updatedEmployee.isAvailable,
        status: updatedEmployee.availabilityStatus,
        changedBy: req.user.id,
        changedAt: new Date(),
      },
    },
  });

  res.status(200).json({
    success: true,
    message: 'HR availability updated successfully',
    data: {
      id: updatedEmployee._id,
      name: `${updatedEmployee.firstName} ${updatedEmployee.lastName}`,
      isAvailable: updatedEmployee.isAvailable,
      availabilityStatus: updatedEmployee.availabilityStatus,
      nextAvailableAt: updatedEmployee.nextAvailableAt,
      availabilityLastChanged: updatedEmployee.availabilityLastChanged,
    },
  });
});

// ---------------------------------------------------------------------------
// GET /api/employees/:id/availability-status
// ---------------------------------------------------------------------------
exports.getAvailabilityStatus = asyncHandler(async (req, res) => {
  const { id } = req.params;
  assertValidObjectId(id, 'employee id');
  const tenantFilter = getTenantFilter(req);

  const hr = await User.findOne({ _id: id, ...tenantFilter })
    .select(
      'firstName lastName isAvailable availabilityStatus nextAvailableAt availabilityLastChanged role'
    )
    .lean();

  if (!hr) {
    throw new AppError('Employee not found', 404, { code: 'EMPLOYEE_NOT_FOUND' });
  }

  // ✅ CORRECT role constant (was 'hr_admin' in your latest file but 'hr' elsewhere)
  if (normalizeRoleName(hr.role) !== ACCESS_ROLES.HR_ADMIN) {
    throw new AppError('This feature is only for HR', 400, {
      code: 'NOT_HR_STAFF',
    });
  }

  res.status(200).json({
    success: true,
    hrId: hr._id,
    name: `${hr.firstName} ${hr.lastName}`,
    isAvailable: hr.isAvailable,
    availabilityStatus: hr.availabilityStatus,
    nextAvailableAt: hr.isAvailable ? null : hr.nextAvailableAt,
    lastUpdated: hr.availabilityLastChanged,
  });
});

// ---------------------------------------------------------------------------
// PROBATION MANAGEMENT (HR Admin / Superadmin)
// ---------------------------------------------------------------------------

// GET /api/employees/probation
exports.getProbationEmployees = asyncHandler(async (req, res) => {
  const tenantFilter = getTenantFilter(req);
  const { status } = req.query;

  const query = {
    ...tenantFilter,
    isActive: true,
    role: { $nin: [ACCESS_ROLES.SUPERADMIN, ACCESS_ROLES.PLATFORM_SUPERADMIN, ACCESS_ROLES.PLATFORM_ADMIN] },
    $or: [
      { isProbationCompleted: false },
      { probationStatus: { $in: ['In Probation', 'Extended', 'Pending Review', 'Confirmed'] } },
    ],
  };

  const users = await User.find(query)
    .select(
      'firstName lastName email employeeId employeeType role designation department ' +
      'probationPeriodMonths probationStartDate probationEndDate originalProbationEndDate ' +
      'probationStatus isProbationCompleted probationLeaveCredited probationHistory ' +
      'leaveBalance profilePicture createdAt'
    )
    .populate('department', 'name')
    .populate('probationHistory.performedBy', 'firstName lastName email employeeId')
    .lean();

  const now = new Date();
  const msPerDay = 1000 * 60 * 60 * 24;

  let records = users
    .filter((u) => u.probationStartDate || u.probationEndDate || !u.isProbationCompleted)
    .map((u) => {
      const startDate = u.probationStartDate || u.createdAt;
      const endDate = u.probationEndDate || null;
      const originalEndDate = u.originalProbationEndDate || endDate;
      const remainingDays = endDate
        ? Math.ceil((new Date(endDate).getTime() - now.getTime()) / msPerDay)
        : null;

      let computedStatus = u.probationStatus || (u.isProbationCompleted ? 'Confirmed' : 'In Probation');
      if (!u.isProbationCompleted && remainingDays !== null && remainingDays <= 0 && computedStatus === 'In Probation') {
        computedStatus = 'Pending Review';
      }

      return {
        _id: u._id,
        firstName: u.firstName,
        lastName: u.lastName,
        fullName: `${u.firstName || ''} ${u.lastName || ''}`.trim(),
        email: u.email,
        employeeId: u.employeeId,
        employeeType: resolveEmployeeType(u),
        role: u.role,
        designation: u.designation || '',
        department: u.department?.name || (typeof u.department === 'string' ? u.department : ''),
        profilePicture: u.profilePicture || '',
        probationPeriodMonths: u.probationPeriodMonths ?? 6,
        probationStartDate: startDate,
        originalProbationEndDate: originalEndDate,
        probationEndDate: endDate,
        remainingDays,
        isEndingSoon: !u.isProbationCompleted && remainingDays !== null && remainingDays > 0 && remainingDays <= 7,
        probationStatus: computedStatus,
        isProbationCompleted: !!u.isProbationCompleted,
        probationLeaveCredited: !!u.probationLeaveCredited,
        leaveBalance: u.leaveBalance || { casual: 0, combo: 0 },
        probationHistory: Array.isArray(u.probationHistory) ? u.probationHistory : [],
      };
    });

  if (status && status !== 'All') {
    if (status === 'Ending Soon') {
      records = records.filter((r) => r.isEndingSoon);
    } else {
      records = records.filter((r) => r.probationStatus === status);
    }
  }

  // Sort: Pending Review / Ending Soon first, then shortest remainingDays, Confirmed last
  records.sort((a, b) => {
    const rank = (r) =>
      r.probationStatus === 'Pending Review'
        ? 0
        : r.isEndingSoon
          ? 1
          : r.probationStatus === 'Extended'
            ? 2
            : r.probationStatus === 'In Probation'
              ? 3
              : 4;
    const ra = rank(a);
    const rb = rank(b);
    if (ra !== rb) return ra - rb;
    return (a.remainingDays ?? 9999) - (b.remainingDays ?? 9999);
  });

  res.status(200).json({
    success: true,
    count: records.length,
    data: records,
  });
});

// POST /api/employees/:id/probation/confirm
exports.confirmProbation = asyncHandler(async (req, res) => {
  const { id } = req.params;
  assertValidObjectId(id, 'employee id');
  const tenantFilter = getTenantFilter(req);
  const { remarks = '' } = req.body || {};

  const employee = await User.findOne({ _id: id, ...tenantFilter });
  if (!employee) {
    throw new AppError('Employee not found', 404, { code: 'EMPLOYEE_NOT_FOUND' });
  }

  const now = new Date();
  const previousEndDate = employee.probationEndDate || null;

  // Idempotent guard: only credit 2 paid leaves ONCE
  const alreadyCredited =
    Boolean(employee.probationLeaveCredited) ||
    (Array.isArray(employee.leaveHistory) &&
      employee.leaveHistory.some(
        (h) =>
          h.action === 'credit' &&
          h.leaveType === 'casual' &&
          typeof h.reason === 'string' &&
          h.reason.toLowerCase().includes('probation confirmation')
      ));

  const wasAlreadyConfirmed = employee.probationStatus === 'Confirmed' && employee.isProbationCompleted;
  employee.isProbationCompleted = true;
  employee.probationStatus = 'Confirmed';
  if (!employee.originalProbationEndDate && previousEndDate) {
    employee.originalProbationEndDate = previousEndDate;
  }

  let leavesCreditedNow = 0;
  if (!alreadyCredited) {
    if (!employee.leaveBalance || typeof employee.leaveBalance !== 'object') {
      employee.leaveBalance = { casual: 0, combo: 0 };
    }
    employee.leaveBalance.casual = (Number(employee.leaveBalance.casual) || 0) + 2;
    if (!Array.isArray(employee.leaveHistory)) employee.leaveHistory = [];
    employee.leaveHistory.push({
      action: 'credit',
      leaveType: 'casual',
      amount: 2,
      balanceAfter: { ...(employee.leaveBalance.toObject?.() ?? employee.leaveBalance) },
      reason: remarks ? `Probation confirmation credit: ${remarks}` : 'Probation confirmation credit (2 paid leaves)',
      performedBy: req.user.id,
      performedAt: now,
    });
    employee.markModified('leaveBalance');
    employee.markModified('leaveHistory');
    employee.probationLeaveCredited = true;
    employee.leaveCreditType = 'probation-completion';
    employee.leaveCreditedAt = now;
    leavesCreditedNow = 2;
  } else if (!employee.probationLeaveCredited) {
    employee.probationLeaveCredited = true;
  }

  if (!wasAlreadyConfirmed) {
    if (!Array.isArray(employee.probationHistory)) employee.probationHistory = [];
    employee.probationHistory.push({
      action: 'confirm',
      previousEndDate,
      newEndDate: employee.probationEndDate || now,
      remarks: remarks || 'Probation confirmed by HR',
      performedBy: req.user.id,
      performedAt: now,
    });
  }

  await employee.save({ validateBeforeSave: false });

  // Notify employee when newly confirmed
  if (!wasAlreadyConfirmed) {
    const title = 'Probation Confirmed';
    const message =
      leavesCreditedNow > 0
        ? 'Congratulations! Your probation has been confirmed by HR and 2 paid leaves have been credited to your balance.'
        : 'Congratulations! Your probation has been confirmed by HR.';
    Notification.create({
      user: employee._id,
      organization: employee.organization || getTenantId(req),
      type: 'general',
      title,
      message,
      metadata: { category: 'probation', action: 'confirm', leavesCredited: leavesCreditedNow },
    }).catch(() => {});
    sendFcmToUsers({
      userIds: [String(employee._id)],
      title,
      body: message,
      type: 'general',
      data: { type: 'probation', action: 'confirm' },
    }).catch(() => {});
  }

  res.status(200).json({
    success: true,
    message: wasAlreadyConfirmed
      ? 'Probation was already confirmed (no duplicate leaves credited).'
      : 'Probation confirmed and 2 paid leaves credited.',
    data: {
      employeeId: employee.employeeId,
      probationStatus: employee.probationStatus,
      isProbationCompleted: employee.isProbationCompleted,
      probationLeaveCredited: employee.probationLeaveCredited,
      leavesCreditedNow,
      leaveBalance: employee.leaveBalance,
    },
  });
});

// POST /api/employees/:id/probation/extend
exports.extendProbation = asyncHandler(async (req, res) => {
  const { id } = req.params;
  assertValidObjectId(id, 'employee id');
  const tenantFilter = getTenantFilter(req);
  const { newEndDate, reason = '', remarks = '' } = req.body || {};

  if (!newEndDate) {
    throw new AppError('New probation end date is required', 400, { code: 'NEW_END_DATE_REQUIRED' });
  }
  const parsedEnd = new Date(newEndDate);
  if (Number.isNaN(parsedEnd.getTime())) {
    throw new AppError('Invalid new probation end date', 400, { code: 'INVALID_DATE' });
  }

  const finalReason = String(reason || remarks || '').trim();
  if (!finalReason) {
    throw new AppError('Reason for probation extension is required', 400, { code: 'REASON_REQUIRED' });
  }

  const employee = await User.findOne({ _id: id, ...tenantFilter });
  if (!employee) {
    throw new AppError('Employee not found', 404, { code: 'EMPLOYEE_NOT_FOUND' });
  }

  const previousEndDate = employee.probationEndDate || null;
  if (!employee.originalProbationEndDate && previousEndDate) {
    employee.originalProbationEndDate = previousEndDate;
  }

  employee.probationEndDate = parsedEnd;
  employee.isProbationCompleted = false;
  employee.probationStatus = 'Extended';
  employee.probationNotifiedStage = '';

  if (!Array.isArray(employee.probationHistory)) employee.probationHistory = [];
  employee.probationHistory.push({
    action: 'extend',
    previousEndDate,
    newEndDate: parsedEnd,
    remarks: finalReason,
    performedBy: req.user.id,
    performedAt: new Date(),
  });

  await employee.save({ validateBeforeSave: false });

  const formattedDate = parsedEnd.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const title = 'Probation Extended';
  const message = `Your probation period has been extended to ${formattedDate}. Reason: ${finalReason}`;
  Notification.create({
    user: employee._id,
    organization: employee.organization || getTenantId(req),
    type: 'general',
    title,
    message,
    metadata: { category: 'probation', action: 'extend', newEndDate: parsedEnd.toISOString() },
  }).catch(() => {});
  sendFcmToUsers({
    userIds: [String(employee._id)],
    title,
    body: message,
    type: 'general',
    data: { type: 'probation', action: 'extend' },
  }).catch(() => {});

  res.status(200).json({
    success: true,
    message: 'Probation period extended successfully (leaves not credited until confirmed).',
    data: {
      employeeId: employee.employeeId,
      originalProbationEndDate: employee.originalProbationEndDate,
      probationEndDate: employee.probationEndDate,
      probationStatus: employee.probationStatus,
      isProbationCompleted: employee.isProbationCompleted,
    },
  });
});

// POST /api/employees/:id/probation/pending-review
exports.markProbationPendingReview = asyncHandler(async (req, res) => {
  const { id } = req.params;
  assertValidObjectId(id, 'employee id');
  const tenantFilter = getTenantFilter(req);
  const { remarks = '' } = req.body || {};

  const employee = await User.findOne({ _id: id, ...tenantFilter });
  if (!employee) {
    throw new AppError('Employee not found', 404, { code: 'EMPLOYEE_NOT_FOUND' });
  }

  employee.isProbationCompleted = false;
  employee.probationStatus = 'Pending Review';
  if (!Array.isArray(employee.probationHistory)) employee.probationHistory = [];
  employee.probationHistory.push({
    action: 'pending_review',
    previousEndDate: employee.probationEndDate || null,
    newEndDate: employee.probationEndDate || null,
    remarks: String(remarks || '').trim() || 'Marked as Pending Review by HR',
    performedBy: req.user.id,
    performedAt: new Date(),
  });

  await employee.save({ validateBeforeSave: false });

  res.status(200).json({
    success: true,
    message: 'Employee marked as Pending Review.',
    data: {
      employeeId: employee.employeeId,
      probationStatus: employee.probationStatus,
      isProbationCompleted: employee.isProbationCompleted,
    },
  });
});

// ---------------------------------------------------------------------------
// PATCH /api/employees/:id/manager-access — Enable/disable Manager Access
// ---------------------------------------------------------------------------
exports.updateManagerAccess = asyncHandler(async (req, res) => {
  if (!isHrAdminOrAbove(req.user?.role)) {
    throw new AppError('Only HR Admin or Super Admin can manage Manager Access', 403, {
      code: 'NOT_AUTHORIZED',
    });
  }

  const tenantFilter = getTenantFilter(req);
  const employee = await User.findOne({ _id: req.params.id, ...tenantFilter });
  if (!employee) {
    throw new AppError('Employee not found', 404, { code: 'EMPLOYEE_NOT_FOUND' });
  }

  const { enabled, permissions } = req.body;
  const isEnabled = Boolean(enabled);
  const rawPerms = Array.isArray(permissions) ? permissions : [];
  const validPerms = [...new Set(rawPerms.filter((p) => MANAGER_PERMISSIONS.includes(p)))];

  employee.managerAccess = {
    enabled: isEnabled,
    permissions: isEnabled ? validPerms : [],
    grantedBy: req.user._id,
    grantedAt: new Date(),
  };

  // Preserve base employee role for non-admin users
  const normRole = normalizeRoleName(employee.role);
  if ([ACCESS_ROLES.MANAGER, ACCESS_ROLES.TEAM_LEAD].includes(normRole)) {
    employee.role = ACCESS_ROLES.EMPLOYEE;
  }

  await employee.save({ validateBeforeSave: false });

  res.status(200).json({
    success: true,
    message: isEnabled
      ? `Manager Access enabled for ${employee.firstName} ${employee.lastName}`
      : `Manager Access disabled for ${employee.firstName} ${employee.lastName}`,
    data: {
      _id: employee._id,
      employeeId: employee.employeeId,
      role: employee.role,
      managerAccess: employee.managerAccess,
    },
  });
});
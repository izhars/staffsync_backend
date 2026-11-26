// controllers/employeeController.js
const mongoose = require('mongoose');
const User = require('../models/User');
const Department = require('../models/Department');
const { isUserOnline, debugUserConnection } = require('../socket/chat');
const AppError = require('../utils/appError');
const asyncHandler = require('../utils/asyncHandler');
const { getTenantFilter, getTenantId } = require('../utils/tenantFilter');
const {
  ACCESS_ROLES,
  normalizeRoleName,
  isSuperAdmin,
  isHrAdminOrAbove,
  ROLE_CREATION_MATRIX,
} = require('../constants/roles');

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

const buildSearchFilter = (search) => {
  if (!search) return null;
  const rx = { $regex: search, $options: 'i' };
  return [
    { firstName: rx },
    { lastName: rx },
    { email: rx },
    { employeeId: rx },
  ];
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
    department,
    isActive,
    sortBy = 'createdAt',
    order = 'desc',
  } = req.query;

  const { pageNum, limitNum, skip } = parsePagination(page, limit, 10);

  const tenantFilter = getTenantFilter(req);
  const query = {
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
    query._id = { $ne: req.user._id };
  }

  const searchFilter = buildSearchFilter(search);
  if (searchFilter) query.$or = searchFilter;

  if (department) {
    assertValidObjectId(department, 'department');
    query.department = department;
  }

  if (isActive !== undefined) {
    query.isActive = isActive === 'true';
  }

  const sort = {};
  sort[sortBy] = order === 'asc' ? 1 : -1;

  const [employees, count] = await Promise.all([
    User.find(query)
      .populate('department', 'name code')
      .populate(
        'reportingManager',
        'firstName lastName email employeeId'
      )
      .sort(sort)
      .limit(limitNum)
      .skip(skip)
      .select('-password')
      .lean(),

    User.countDocuments(query),
  ]);

  res.status(200).json({
    success: true,
    count: employees.length,
    totalPages: Math.ceil(count / limitNum),
    currentPage: pageNum,
    totalEmployees: count,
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

  const [totalEmployees, employees] = await Promise.all([
    User.countDocuments(filter),
    User.find(filter)
      .populate('department', 'name code description head')
      .populate(
        'reportingManager',
        'firstName lastName email employeeId profilePicture designation'
      )
      .select('-password')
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

  // Never allow password / role escalation via this route
  const updateData = { ...req.body };
  delete updateData.password;
  delete updateData.organization;
  if (updateData.role) {
    const actorRole = normalizeRoleName(req.user.role);
    const allowedRoles = ROLE_CREATION_MATRIX[actorRole] || [];
    if (!allowedRoles.includes(normalizeRoleName(updateData.role))) {
      throw new AppError('Not allowed to change role to that value', 403, {
        code: 'ROLE_UPDATE_FORBIDDEN',
      });
    }
  }

  const oldDepartment = employee.department
    ? String(employee.department)
    : null;
  const newDepartment = updateData.department
    ? String(updateData.department)
    : null;

  const updatedEmployee = await User.findOneAndUpdate({ _id: id, ...tenantFilter }, updateData, {
    new: true,
    runValidators: true,
  })
    .populate('department reportingManager')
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
  }).select('-password');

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
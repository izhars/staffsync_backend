// controllers/departmentController.js
const Department = require('../models/Department');
const User = require('../models/User');
const AppError = require('../utils/appError');
const { getTenantFilter, getTenantId } = require('../utils/tenantFilter');

// @desc    Get all departments
// @route   GET /api/departments
// @access  Private
exports.getAllDepartments = async (req, res, next) => {
  try {
    const { isActive, search } = req.query;
    const tenantFilter = getTenantFilter(req);

    const query = { ...tenantFilter };
    if (isActive === 'true') {
      query.isActive = true;
    } else if (isActive === 'false') {
      query.isActive = false;
    } else if (isActive === 'all') {
      // Don't filter by isActive: returns both active and inactive
    } else if (isActive === undefined) {
      // Default for backwards compatibility: active only
      query.isActive = true;
    }

    if (search && search.trim()) {
      const s = search.trim();
      query.$or = [
        { name: { $regex: s, $options: 'i' } },
        { code: { $regex: s, $options: 'i' } },
        { description: { $regex: s, $options: 'i' } },
        { location: { $regex: s, $options: 'i' } },
      ];
    }

    const departments = await Department.find(query)
      .populate('head', 'firstName lastName email employeeId designation role profilePicture')
      .sort({ name: 1 });

    const departmentsWithCount = await Promise.all(
      departments.map(async (dept) => {
        const [employeeCount, activeEmployeeCount] = await Promise.all([
          User.countDocuments({ ...tenantFilter, department: dept._id }),
          User.countDocuments({ ...tenantFilter, department: dept._id, isActive: true }),
        ]);
        return {
          ...dept.toObject(),
          employeeCount,
          activeEmployeeCount,
        };
      })
    );

    res.status(200).json({
      success: true,
      count: departmentsWithCount.length,
      departments: departmentsWithCount,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get single department with staff and analytics
// @route   GET /api/departments/:id
// @access  Private
exports.getDepartment = async (req, res, next) => {
  try {
    const tenantFilter = getTenantFilter(req);
    const department = await Department.findOne({ _id: req.params.id, ...tenantFilter }).populate(
      'head',
      'firstName lastName email employeeId profilePicture designation role phone'
    );

    if (!department) {
      throw new AppError('Department not found', 404, {
        code: 'DEPARTMENT_NOT_FOUND',
        details: { id: req.params.id },
      });
    }

    const employees = await User.find({
      department: req.params.id,
      ...tenantFilter,
    })
      .select('firstName lastName employeeId email profilePicture designation role phone isActive dateOfJoining')
      .sort({ isActive: -1, firstName: 1 });

    // Compute department analytics
    const totalStaff = employees.length;
    const activeStaff = employees.filter((e) => e.isActive).length;
    const inactiveStaff = totalStaff - activeStaff;

    const roleDistribution = employees.reduce((acc, emp) => {
      const r = emp.role || 'employee';
      acc[r] = (acc[r] || 0) + 1;
      return acc;
    }, {});

    const designationDistribution = employees.reduce((acc, emp) => {
      const d = emp.designation || 'Unassigned';
      acc[d] = (acc[d] || 0) + 1;
      return acc;
    }, {});

    res.status(200).json({
      success: true,
      department,
      employees,
      stats: {
        totalStaff,
        activeStaff,
        inactiveStaff,
        roleDistribution,
        designationDistribution,
      },
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get overall departments statistics & distribution
// @route   GET /api/departments/stats/overview
// @access  Private (Admin / HR)
exports.getDepartmentStatsOverview = async (req, res, next) => {
  try {
    const tenantFilter = getTenantFilter(req);
    const [departments, totalEmployees, unassignedCount] = await Promise.all([
      Department.find(tenantFilter).populate('head', 'firstName lastName email designation profilePicture').sort({ name: 1 }),
      User.countDocuments({ ...tenantFilter, isActive: true }),
      User.countDocuments({
        ...tenantFilter,
        $or: [{ department: null }, { department: { $exists: false } }],
        isActive: true,
      }),
    ]);

    const total = departments.length;
    const active = departments.filter((d) => d.isActive).length;
    const inactive = total - active;

    const distribution = await Promise.all(
      departments.map(async (dept) => {
        const [count, activeCount] = await Promise.all([
          User.countDocuments({ ...tenantFilter, department: dept._id }),
          User.countDocuments({ ...tenantFilter, department: dept._id, isActive: true }),
        ]);
        return {
          _id: dept._id,
          name: dept.name,
          code: dept.code,
          isActive: dept.isActive,
          location: dept.location || 'Main Office',
          budget: dept.budget || 0,
          head: dept.head
            ? {
                id: dept.head._id,
                name: `${dept.head.firstName} ${dept.head.lastName}`,
                email: dept.head.email,
                designation: dept.head.designation,
                profilePicture: dept.head.profilePicture,
              }
            : null,
          totalEmployees: count,
          activeEmployees: activeCount,
          percentage: totalEmployees > 0 ? Math.round((activeCount / totalEmployees) * 100) : 0,
        };
      })
    );

    const sorted = [...distribution].sort((a, b) => b.activeEmployees - a.activeEmployees);
    const largestDepartment = sorted.length > 0 ? sorted[0] : null;

    res.status(200).json({
      success: true,
      stats: {
        totalDepartments: total,
        activeDepartments: active,
        inactiveDepartments: inactive,
        totalEmployeesAssigned: totalEmployees - unassignedCount,
        unassignedEmployees: unassignedCount,
        largestDepartment,
        distribution,
      },
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Bulk transfer employees from one department to another
// @route   POST /api/departments/:id/transfer-employees
// @access  Private (HR Admin, Superadmin)
exports.transferDepartmentEmployees = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { targetDepartmentId, employeeIds } = req.body;
    const tenantFilter = getTenantFilter(req);

    if (!targetDepartmentId) {
      throw new AppError('Target department ID is required', 400);
    }

    if (id === targetDepartmentId) {
      throw new AppError('Source and target departments cannot be the same', 400);
    }

    const [sourceDept, targetDept] = await Promise.all([
      Department.findOne({ _id: id, ...tenantFilter }),
      Department.findOne({ _id: targetDepartmentId, ...tenantFilter }),
    ]);

    if (!sourceDept) {
      throw new AppError('Source department not found', 404);
    }
    if (!targetDept) {
      throw new AppError('Target department not found', 404);
    }
    if (!targetDept.isActive) {
      throw new AppError('Cannot transfer employees to an inactive department', 400);
    }

    const filter = { department: id, ...tenantFilter };
    if (Array.isArray(employeeIds) && employeeIds.length > 0) {
      filter._id = { $in: employeeIds };
    }

    const result = await User.updateMany(filter, {
      $set: { department: targetDepartmentId },
    });

    const [sourceCount, targetCount] = await Promise.all([
      User.countDocuments({ department: id, ...tenantFilter }),
      User.countDocuments({ department: targetDepartmentId, ...tenantFilter }),
    ]);

    res.status(200).json({
      success: true,
      message: `Successfully transferred ${result.modifiedCount} employee(s) to ${targetDept.name}`,
      transferredCount: result.modifiedCount,
      sourceDepartmentCount: sourceCount,
      targetDepartmentCount: targetCount,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Create department
// @route   POST /api/departments
// @access  Private (HR Admin, Superadmin)
exports.createDepartment = async (req, res, next) => {
  try {
    let { name, code, description, head, location, contactEmail, budget } = req.body;
    const tenantFilter = getTenantFilter(req);
    const orgId = getTenantId(req);

    if (!name || !name.trim()) {
      throw new AppError('Department name is required', 400);
    }
    if (!code || !code.trim()) {
      throw new AppError('Department code is required', 400);
    }

    name = name.trim().toUpperCase();
    code = code.trim().toUpperCase();

    const existingDept = await Department.findOne({
      ...tenantFilter,
      $or: [
        { name: { $regex: new RegExp(`^${name}$`, 'i') } },
        { code: { $regex: new RegExp(`^${code}$`, 'i') } },
      ],
    });

    if (existingDept) {
      throw new AppError('Department name or code already exists', 409, {
        code: 'DEPARTMENT_ALREADY_EXISTS',
        details: {
          name: existingDept.name === name ? name : undefined,
          code: existingDept.code === code ? code : undefined,
        },
      });
    }

    const payload = {
      name,
      code,
      description: description ? description.trim() : '',
      location: location ? location.trim() : 'Main Office',
      contactEmail: contactEmail ? contactEmail.trim().toLowerCase() : '',
      budget: budget ? Number(budget) : 0,
      ...(orgId ? { organization: orgId } : {}),
    };

    if (head) {
      const headUser = await User.findOne({ _id: head, ...tenantFilter });
      if (headUser) payload.head = head;
    }

    const department = await Department.create(payload);
    await department.populate('head', 'firstName lastName email designation role profilePicture');

    res.status(201).json({
      success: true,
      message: 'Department created successfully',
      department,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Update department
// @route   PUT /api/departments/:id
// @access  Private (HR Admin, Superadmin)
exports.updateDepartment = async (req, res, next) => {
  try {
    const { id } = req.params;
    const tenantFilter = getTenantFilter(req);
    const updateData = { ...req.body };

    if (updateData.name) updateData.name = updateData.name.trim().toUpperCase();
    if (updateData.code) updateData.code = updateData.code.trim().toUpperCase();

    if (updateData.name || updateData.code) {
      const conflict = await Department.findOne({
        ...tenantFilter,
        _id: { $ne: id },
        $or: [
          updateData.name ? { name: { $regex: new RegExp(`^${updateData.name}$`, 'i') } } : null,
          updateData.code ? { code: { $regex: new RegExp(`^${updateData.code}$`, 'i') } } : null,
        ].filter(Boolean),
      });

      if (conflict) {
        throw new AppError('Another department with this name or code already exists', 409, {
          code: 'DEPARTMENT_ALREADY_EXISTS',
          details: {
            name: conflict.name === updateData.name ? updateData.name : undefined,
            code: conflict.code === updateData.code ? updateData.code : undefined,
          },
        });
      }
    }

    if (updateData.head === '') {
      updateData.head = null;
    }

    const updated = await Department.findOneAndUpdate(
      { _id: id, ...tenantFilter },
      updateData,
      { new: true, runValidators: true }
    );

    if (!updated) {
      throw new AppError('Department not found', 404, {
        code: 'DEPARTMENT_NOT_FOUND',
        details: { id },
      });
    }

    const department = await Department.findOne({ _id: updated._id, ...tenantFilter })
      .populate('head', 'firstName lastName email designation role profilePicture');

    res.status(200).json({
      success: true,
      message: 'Department updated successfully',
      department,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Delete department
// @route   DELETE /api/departments/:id
// @access  Private (Superadmin only)
exports.deleteDepartment = async (req, res, next) => {
  try {
    const tenantFilter = getTenantFilter(req);
    const department = await Department.findOne({ _id: req.params.id, ...tenantFilter });
    if (!department) {
      throw new AppError('Department not found', 404, {
        code: 'DEPARTMENT_NOT_FOUND',
        details: { id: req.params.id },
      });
    }

    const employeeCount = await User.countDocuments({
      department: req.params.id,
      ...tenantFilter,
    });

    if (employeeCount > 0) {
      throw new AppError(
        `Cannot delete department. There are ${employeeCount} user(s) assigned to this department. Please transfer them first.`,
        409,
        {
          code: 'DEPARTMENT_HAS_EMPLOYEES',
          details: { employeeCount },
        }
      );
    }

    await Department.deleteOne({ _id: req.params.id, ...tenantFilter });

    res.status(200).json({
      success: true,
      message: 'Department deleted successfully',
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Toggle department active status
// @route   PATCH /api/departments/:id/toggle-status
// @access  Private (HR Admin, Superadmin)
exports.toggleDepartmentStatus = async (req, res, next) => {
  try {
    const tenantFilter = getTenantFilter(req);
    const department = await Department.findOne({ _id: req.params.id, ...tenantFilter });
    if (!department) {
      throw new AppError('Department not found', 404, {
        code: 'DEPARTMENT_NOT_FOUND',
        details: { id: req.params.id },
      });
    }

    if (!department.isActive) {
      department.isActive = true;
    } else {
      const employeeCount = await User.countDocuments({
        department: req.params.id,
        isActive: true,
        ...tenantFilter,
      });

      if (employeeCount > 0) {
        throw new AppError(
          `Cannot deactivate department with ${employeeCount} active employees. Please transfer employees to another department first.`,
          409,
          {
            code: 'DEPARTMENT_HAS_ACTIVE_EMPLOYEES',
            details: { employeeCount },
          }
        );
      }

      department.isActive = false;
    }

    await department.save();

    res.status(200).json({
      success: true,
      message: `Department ${department.isActive ? 'activated' : 'deactivated'} successfully`,
      department,
    });
  } catch (error) {
    next(error);
  }
};

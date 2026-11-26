// controllers/dashboardController.js

const User = require('../models/User');
const Attendance = require('../models/Attendance');
const Leave = require('../models/Leave');
const Department = require('../models/Department');
const Announcement = require('../models/Announcement');
const Ticket = require('../models/Ticket');
const Task = require('../models/Task');
const { getEmployeeStats } = require('../services/employeeDashboardService');
const { getAdminStats } = require('../services/adminDashboardService');
const {
  getAttendanceOverviewData,
  getLeaveOverviewData,
  getEmployeeGrowthData,
} = require('../services/overviewService');
const { getPaginatedEmployees, getEmployeeById } = require('../services/employeeService');
const { parseMonthYear, getStartOfDay } = require('../utils/dateUtils');
const { sendSuccess, sendError } = require('../utils/helpers');
const { PRESENT_STATUSES, LEAVE_STATUS } = require('../constants/dashboard');
const {
  getAllTodayCelebrations,
  getAllUpComingCelebrations,
  getTodaysBirthdays,
  getTodaysMarriageAnniversaries,
  getTodaysWorkAnniversaries,
  getCelebrationStats,
} = require('./celebrationController'); // adjust path to your celebrations controller

const { getTenantFilter, getTenantId } = require('../utils/tenantFilter');

// ─────────────────────────────────────────────────────────────
// @desc    Get dashboard statistics (Role-aware)
// @route   GET /api/dashboard/stats
// @access  Private
// ─────────────────────────────────────────────────────────────
exports.getDashboardStats = async (req, res) => {
  try {
    let stats;
    const role = String(req.user?.role || '').toLowerCase();
    const orgId = getTenantId(req);

    if (role === 'employee') {
      stats = await getEmployeeStats(req.user);
    } else {
      stats = await getAdminStats(orgId);

      // If user is a manager or team lead, attach their direct team metrics
      if (role === 'manager' || role === 'team_lead') {
        const directReports = await User.find({ reportingManager: req.user._id, isActive: true })
          .select('_id firstName lastName')
          .lean();
        const reportIds = directReports.map((r) => r._id);

        const [teamPresent, teamLeaves, teamTasks] = await Promise.all([
          Attendance.countDocuments({
            employee: { $in: reportIds },
            date: getStartOfDay(),
            status: { $in: PRESENT_STATUSES },
          }).catch(() => 0),
          Leave.countDocuments({
            employee: { $in: reportIds },
            status: LEAVE_STATUS.PENDING,
          }).catch(() => 0),
          Task.countDocuments({
            assignee: { $in: reportIds },
            status: 'open',
          }).catch(() => 0),
        ]);

        stats.teamStats = {
          teamSize: reportIds.length,
          teamPresentToday: teamPresent,
          teamPendingLeaves: teamLeaves,
          teamOpenTasks: teamTasks,
        };
      }

      // If user is Finance Manager, attach financial overview metrics
      if (role === 'finance') {
        stats.financeMetrics = {
          pendingPayrollReview: stats.pendingPayrollProcessing || 0,
          pendingPayrollDisbursement: stats.pendingPayrollPayment || 0,
          paidPayrollsThisMonth: stats.paidPayrollsThisMonth || 0,
          monthlyPayrollSpend: stats.monthlyPayrollSpend || 0,
          pendingPayrollDisbursementAmount: stats.pendingPayrollDisbursementAmount || 0,
          pendingExpenses: stats.pendingExpenses || 0,
          pendingReimbursements: stats.pendingReimbursements || 0,
        };
      }
    }

    return sendSuccess(res, { stats });
  } catch (error) {
    console.error('Dashboard Stats Error:', error);
    return sendError(res, error.message);
  }
};

// ─────────────────────────────────────────────────────────────
// @desc    Get attendance overview (monthly)
// @route   GET /api/dashboard/attendance-overview?month=6&year=2025
// @access  Private (HR, Manager, Admin)
// ─────────────────────────────────────────────────────────────
exports.getAttendanceOverview = async (req, res) => {
  try {
    const { year, month } = parseMonthYear(req.query);
    const orgId = getTenantId(req);
    const overview = await getAttendanceOverviewData(year, month, orgId);

    return sendSuccess(res, { month, year, overview });
  } catch (error) {
    console.error('Attendance Overview Error:', error);
    return sendError(res, error.message);
  }
};

// ─────────────────────────────────────────────────────────────
// @desc    Get leave overview (yearly)
// @route   GET /api/dashboard/leave-overview?year=2025
// @access  Private (HR, Manager, Admin)
// ─────────────────────────────────────────────────────────────
exports.getLeaveOverview = async (req, res) => {
  try {
    const year = parseInt(req.query.year, 10) || new Date().getFullYear();
    const orgId = getTenantId(req);
    const overview = await getLeaveOverviewData(year, orgId);

    return sendSuccess(res, { year, overview });
  } catch (error) {
    console.error('Leave Overview Error:', error);
    return sendError(res, error.message);
  }
};

// ─────────────────────────────────────────────────────────────
// @desc    Get employee growth chart data
// @route   GET /api/dashboard/employee-growth?year=2025
// @access  Private (HR, Admin)
// ─────────────────────────────────────────────────────────────
exports.getEmployeeGrowth = async (req, res) => {
  try {
    const year = parseInt(req.query.year, 10) || new Date().getFullYear();
    const orgId = getTenantId(req);
    const data = await getEmployeeGrowthData(year, orgId);

    return sendSuccess(res, { year, data });
  } catch (error) {
    console.error('Employee Growth Error:', error);
    return sendError(res, error.message);
  }
};

// ─────────────────────────────────────────────────────────────
// @desc    Get all employees (with pagination)
// @route   GET /api/employees?page=1&limit=10
// @access  Private (HR, Admin)
// ─────────────────────────────────────────────────────────────
exports.getAllEmployees = async (req, res) => {
  try {
    const page = parseInt(req.query.page, 10) || 1;
    const limit = parseInt(req.query.limit, 10) || 10;
    const orgId = getTenantId(req);
    const result = await getPaginatedEmployees(page, limit, orgId);

    return sendSuccess(res, {
      count: result.employees.length,
      total: result.total,
      page: result.page,
      pages: result.pages,
      employees: result.employees,
    });
  } catch (error) {
    console.error('Get Employees Error:', error);
    return sendError(res, error.message);
  }
};

// ─────────────────────────────────────────────────────────────
// @desc    Get single employee by ID
// @route   GET /api/employees/:id
// @access  Private (HR, Admin)
// ─────────────────────────────────────────────────────────────
exports.getEmployeeById = async (req, res) => {
  try {
    const orgId = getTenantId(req);
    const employee = await getEmployeeById(req.params.id, orgId);

    if (!employee) {
      return sendError(res, 'Employee not found', 404);
    }

    return sendSuccess(res, { employee });
  } catch (error) {
    console.error('Get Employee By ID Error:', error);
    return sendError(res, error.message);
  }
};

exports.getDashboardCelebrations = async (req, res) => {
  try {
    // Delegate to the existing celebration controller methods
    // We reuse them by passing through req/res but wrapping the response
    const fakeRes = {
      statusCode: 200,
      payload: null,
      status(code) { this.statusCode = code; return this; },
      json(body) { this.payload = body; return this; },
    };

    await getAllTodayCelebrations(req, fakeRes, (err) => { throw err; });

    return sendSuccess(res, {
      celebrations: fakeRes.payload?.data?.today || {},
    });
  } catch (error) {
    console.error('Dashboard Celebrations Error:', error);
    return sendError(res, error.message);
  }
};

// ─────────────────────────────────────────────────────────────
// @desc    Get upcoming celebrations for dashboard
// @route   GET /api/dashboard/celebrations/upcoming?upcomingDays=7
// @access  Private (HR, Manager, Admin)
// ─────────────────────────────────────────────────────────────
exports.getDashboardUpcomingCelebrations = async (req, res) => {
  try {
    const fakeRes = {
      statusCode: 200,
      payload: null,
      status(code) { this.statusCode = code; return this; },
      json(body) { this.payload = body; return this; },
    };

    await getAllUpComingCelebrations(req, fakeRes, (err) => { throw err; });

    return sendSuccess(res, {
      upcoming: fakeRes.payload?.data?.upcoming || {},
      page: fakeRes.payload?.data?.page,
      limit: fakeRes.payload?.data?.limit,
    });
  } catch (error) {
    console.error('Dashboard Upcoming Celebrations Error:', error);
    return sendError(res, error.message);
  }
};

// ─────────────────────────────────────────────────────────────
// @desc    Get real-time recent activity feed
// @route   GET /api/dashboard/recent-activity
// @access  Private
// ─────────────────────────────────────────────────────────────
exports.getRecentActivity = async (req, res) => {
  try {
    const tenantFilter = getTenantFilter(req);
    const [recentAttendances, recentLeaves, recentTickets, recentTasks, recentAnnouncements] = await Promise.all([
      Attendance.find(tenantFilter)
        .sort({ createdAt: -1 })
        .limit(6)
        .populate('employee', 'firstName lastName employeeId profilePicture')
        .lean()
        .catch(() => []),
      Leave.find(tenantFilter)
        .sort({ createdAt: -1 })
        .limit(6)
        .populate('employee', 'firstName lastName employeeId profilePicture')
        .lean()
        .catch(() => []),
      Ticket.find(tenantFilter)
        .sort({ createdAt: -1 })
        .limit(6)
        .populate('user', 'firstName lastName employeeId profilePicture')
        .lean()
        .catch(() => []),
      Task.find(tenantFilter)
        .sort({ updatedAt: -1 })
        .limit(6)
        .populate('assignee', 'firstName lastName employeeId profilePicture')
        .lean()
        .catch(() => []),
      Announcement.find({ isActive: true, ...tenantFilter })
        .sort({ createdAt: -1 })
        .limit(4)
        .populate('createdBy', 'firstName lastName')
        .lean()
        .catch(() => []),
    ]);

    const activities = [];

    // Map Attendances
    recentAttendances.forEach((att) => {
      const emp = att.employee || {};
      const name = `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || 'Staff member';
      activities.push({
        id: `att-${att._id}`,
        type: 'attendance',
        title: `${name} clocked in`,
        description: att.checkInTimeFormatted ? `Check-in recorded at ${att.checkInTimeFormatted}` : `Attendance marked as ${att.status}`,
        timestamp: att.createdAt || att.date,
        user: { name, id: emp.employeeId, avatar: emp.profilePicture },
        tone: att.isLate ? 'amber' : 'green',
        icon: '✅',
      });
    });

    // Map Leaves
    recentLeaves.forEach((lv) => {
      const emp = lv.employee || {};
      const name = `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || 'Staff member';
      activities.push({
        id: `leave-${lv._id}`,
        type: 'leave',
        title: `${name} requested ${lv.leaveType || 'leave'}`,
        description: `Status: ${lv.status} (${lv.totalDays || 1} day${lv.totalDays > 1 ? 's' : ''})`,
        timestamp: lv.createdAt,
        user: { name, id: emp.employeeId, avatar: emp.profilePicture },
        tone: lv.status === 'approved' ? 'green' : lv.status === 'rejected' ? 'red' : 'amber',
        icon: '🌴',
      });
    });

    // Map Tickets
    recentTickets.forEach((tk) => {
      const usr = tk.user || {};
      const name = `${usr.firstName || ''} ${usr.lastName || ''}`.trim() || 'Staff member';
      activities.push({
        id: `ticket-${tk._id}`,
        type: 'ticket',
        title: `${tk.ticketId || 'Ticket'}: ${tk.subject}`,
        description: `Priority: ${tk.priority} · Status: ${tk.status} (${tk.category || 'Support'})`,
        timestamp: tk.createdAt,
        user: { name, id: usr.employeeId, avatar: usr.profilePicture },
        tone: tk.priority === 'Urgent' ? 'red' : 'blue',
        icon: '🎫',
      });
    });

    // Map Tasks
    recentTasks.forEach((tsk) => {
      const asg = tsk.assignee || {};
      const name = `${asg.firstName || ''} ${asg.lastName || ''}`.trim() || 'Unassigned';
      activities.push({
        id: `task-${tsk._id}`,
        type: 'task',
        title: `Task: ${tsk.title}`,
        description: `Assigned to ${name} · Status: ${tsk.status}`,
        timestamp: tsk.updatedAt || tsk.createdAt,
        user: { name, id: asg.employeeId, avatar: asg.profilePicture },
        tone: tsk.status === 'completed' ? 'green' : 'purple',
        icon: '📋',
      });
    });

    // Map Announcements
    recentAnnouncements.forEach((anc) => {
      const auth = anc.createdBy || {};
      const name = `${auth.firstName || ''} ${auth.lastName || ''}`.trim() || 'Admin';
      activities.push({
        id: `anc-${anc._id}`,
        type: 'announcement',
        title: `Announcement: ${anc.title}`,
        description: `Published to organization`,
        timestamp: anc.createdAt,
        user: { name, id: 'admin', avatar: null },
        tone: 'blue',
        icon: '📢',
      });
    });

    // Sort all events desc by timestamp
    activities.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));

    return sendSuccess(res, {
      activities: activities.slice(0, 15),
      count: activities.length,
    });
  } catch (error) {
    console.error('Recent Activity Error:', error);
    return sendError(res, error.message);
  }
};

// ─────────────────────────────────────────────────────────────
// @desc    Get department breakdown and attendance rate
// @route   GET /api/dashboard/department-stats
// @access  Private
// ─────────────────────────────────────────────────────────────
exports.getDepartmentStats = async (req, res) => {
  try {
    const today = getStartOfDay();
    const tenantFilter = getTenantFilter(req);
    const [departments, todayAttendance, allUsers] = await Promise.all([
      Department.find({ isActive: true, ...tenantFilter }).select('_id name code description employeeCount').lean(),
      Attendance.find({ date: today, ...tenantFilter }).populate('employee', 'department').lean(),
      User.find({ isActive: true, ...tenantFilter }).select('_id department').lean(),
    ]);

    const usersByDept = {};
    allUsers.forEach((u) => {
      if (u.department) {
        const dId = String(u.department);
        usersByDept[dId] = (usersByDept[dId] || 0) + 1;
      }
    });

    const presentByDept = {};
    todayAttendance.forEach((att) => {
      if (PRESENT_STATUSES.includes(att.status) && att.employee?.department) {
        const dId = String(att.employee.department);
        presentByDept[dId] = (presentByDept[dId] || 0) + 1;
      }
    });

    const stats = departments.map((dept) => {
      const deptId = String(dept._id);
      const totalEmp = usersByDept[deptId] || dept.employeeCount || 0;
      const present = presentByDept[deptId] || 0;
      const attendanceRate = totalEmp > 0 ? Math.round((present / totalEmp) * 100) : 0;
      return {
        _id: dept._id,
        name: dept.name,
        code: dept.code,
        employeeCount: totalEmp,
        presentToday: present,
        attendanceRate,
      };
    });

    return sendSuccess(res, { departments: stats });
  } catch (error) {
    console.error('Department Stats Error:', error);
    return sendError(res, error.message);
  }
};
const User = require('../models/User');
const Attendance = require('../models/Attendance');
const Leave = require('../models/Leave');
const Department = require('../models/Department');
const Announcement = require('../models/Announcement');
const Ticket = require('../models/Ticket');
const Task = require('../models/Task');
const Expense = require('../models/Expense');
const Reimbursement = require('../models/Reimbursement');
const Onboarding = require('../models/Onboarding');
const Payroll = require('../models/Payroll');
const { getStartOfDay, getStartOfMonth } = require('../utils/dateUtils');
const { ATTENDANCE_STATUS, PRESENT_STATUSES, LEAVE_STATUS } = require('../constants/dashboard');

/**
 * Count attendance statuses for today
 */
const countTodayAttendance = (attendanceRecords) => {
  const counts = {
    presentToday: 0,
    onLeaveToday: 0,
    halfDayToday: 0,
    lateToday: 0,
  };

  attendanceRecords.forEach((record) => {
    if (PRESENT_STATUSES.includes(record.status)) counts.presentToday++;
    if (record.status === ATTENDANCE_STATUS.ON_LEAVE) counts.onLeaveToday++;
    if (record.status === ATTENDANCE_STATUS.HALF_DAY) counts.halfDayToday++;
    if (record.isLate) counts.lateToday++;
  });

  return counts;
};

/**
 * Count employees who are absent today.
 * Absent = no attendance record OR record with status 'absent'
 */
const countAbsentToday = (allEmployees, todayAttendance) => {
  const attendedIds = new Set(todayAttendance.map((a) => String(a.employee?._id || a.employee)));
  const absentIds = new Set(
    todayAttendance
      .filter((a) => a.status === ATTENDANCE_STATUS.ABSENT)
      .map((a) => String(a.employee?._id || a.employee))
  );

  return allEmployees.filter((emp) => {
    const id = String(emp._id);
    return !attendedIds.has(id) || absentIds.has(id);
  }).length;
};

/**
 * Build comprehensive dashboard stats for HR / Admin / Management / Finance
 */
const getAdminStats = async (orgId = null) => {
  const cacheKey = String(orgId || 'all');
  if (!global.__adminStatsCache) global.__adminStatsCache = new Map();
  const cached = global.__adminStatsCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < 10_000) {
    return cached.data;
  }

  const today = getStartOfDay();
  const startOfMonth = getStartOfMonth();
  const activeStaffRoles = ['employee', 'manager', 'team_lead', 'finance', 'hr_admin'];
  const orgFilter = orgId ? { organization: orgId } : {};

  const [
    totalDepartments,
    pendingLeaves,
    recentAnnouncements,
    departments,
    monthLeaves,
    allEmployees,
    todayAttendance,
    openTickets,
    urgentTickets,
    openTasks,
    pendingExpenses,
    pendingReimbursements,
    activeOnboardings,
    pendingPayrollApproval,
    pendingPayrollProcessing,
    pendingPayrollPayment,
    paidPayrollsThisMonth,
    paidPayrollSpendAgg,
    pendingPayrollDisbursementAgg,
  ] = await Promise.all([
    Department.countDocuments({ ...orgFilter, isActive: true }),
    Leave.countDocuments({ ...orgFilter, status: LEAVE_STATUS.PENDING }),
    Announcement.find({ ...orgFilter, isActive: true })
      .limit(5)
      .sort({ createdAt: -1 })
      .populate('createdBy', 'firstName lastName')
      .lean(),
    Department.find({ ...orgFilter, isActive: true }).select('name code employeeCount').lean(),
    Leave.countDocuments({ ...orgFilter, startDate: { $gte: startOfMonth }, status: LEAVE_STATUS.APPROVED }),
    User.find({ ...orgFilter, isActive: true, role: { $in: activeStaffRoles } })
      .select('_id firstName lastName role department')
      .lean(),
    Attendance.find({ ...orgFilter, date: today })
      .populate('employee', '_id firstName lastName role department')
      .lean(),
    Ticket.countDocuments({ ...orgFilter, status: { $in: ['Open', 'In Progress', 'Waiting', 'Reopened'] } }).catch(() => 0),
    Ticket.countDocuments({ ...orgFilter, status: { $in: ['Open', 'In Progress', 'Waiting', 'Reopened'] }, priority: 'Urgent' }).catch(() => 0),
    Task.countDocuments({ ...orgFilter, status: 'open' }).catch(() => 0),
    Expense.countDocuments({ ...orgFilter, status: 'submitted' }).catch(() => 0),
    Reimbursement.countDocuments({ ...orgFilter, status: 'pending' }).catch(() => 0),
    Onboarding.countDocuments({ ...orgFilter, status: { $in: ['pending', 'in-progress'] } }).catch(() => 0),
    Payroll.countDocuments({ ...orgFilter, status: 'draft' }).catch(() => 0),
    Payroll.countDocuments({ ...orgFilter, status: 'approved' }).catch(() => 0),
    Payroll.countDocuments({ ...orgFilter, status: 'processed' }).catch(() => 0),
    Payroll.countDocuments({ ...orgFilter, status: 'paid', paidOn: { $gte: startOfMonth } }).catch(() => 0),
    Payroll.aggregate([
      { $match: { ...orgFilter, status: 'paid', paidOn: { $gte: startOfMonth } } },
      { $group: { _id: null, total: { $sum: '$netSalary' } } },
    ]).catch(() => []),
    Payroll.aggregate([
      { $match: { ...orgFilter, status: { $in: ['approved', 'processed'] } } },
      { $group: { _id: null, total: { $sum: '$netSalary' } } },
    ]).catch(() => []),
  ]);

  const totalEmployees = allEmployees.length;
  const attendanceCounts = countTodayAttendance(todayAttendance);
  const absentToday = countAbsentToday(allEmployees, todayAttendance);
  const monthlyPayrollSpend = Math.round((paidPayrollSpendAgg[0]?.total || 0) * 100) / 100;
  const pendingPayrollDisbursementAmount = Math.round((pendingPayrollDisbursementAgg[0]?.total || 0) * 100) / 100;

  const result = {
    totalEmployees,
    totalDepartments,
    ...attendanceCounts,
    absentToday,
    pendingLeaves,
    monthLeaves,
    openTickets,
    urgentTickets,
    openTasks,
    pendingExpenses,
    pendingReimbursements,
    activeOnboardings,
    pendingPayrollApproval,
    pendingPayrollProcessing,
    pendingPayrollPayment,
    paidPayrollsThisMonth,
    monthlyPayrollSpend,
    pendingPayrollDisbursementAmount,
    recentAnnouncements,
    departments,
  };
  global.__adminStatsCache.set(cacheKey, { data: result, ts: Date.now() });
  return result;
};

module.exports = { getAdminStats, countTodayAttendance, countAbsentToday };
// services/dashboard/employeeDashboardService.js

const Attendance = require('../models/Attendance');
const Leave = require('../models/Leave');
const Task = require('../models/Task');
const Ticket = require('../models/Ticket');
const Announcement = require('../models/Announcement');
const Department = require('../models/Department');
const User = require('../models/User');
const { getStartOfDay, getStartOfMonth } = require('../utils/dateUtils');
const { ATTENDANCE_STATUS, PRESENT_STATUSES, LEAVE_STATUS } = require('../constants/dashboard');

/**
 * Build dashboard stats for an employee user
 */
const getEmployeeStats = async (user) => {
  const today = getStartOfDay();
  const startOfMonth = getStartOfMonth();
  const userId = user._id || user.id;

  const [
    todayAttendance,
    pendingLeaves,
    monthAttendance,
    myOpenTasks,
    myActiveTickets,
    recentAnnouncements,
    totalEmployees,
    departments,
  ] = await Promise.all([
    Attendance.findOne({ employee: userId, date: today }).lean(),
    Leave.countDocuments({ employee: userId, status: LEAVE_STATUS.PENDING }),
    Attendance.find({
      employee: userId,
      date: { $gte: startOfMonth, $lte: today },
    }).lean(),
    Task.countDocuments({ assignee: userId, status: 'open' }).catch(() => 0),
    Ticket.countDocuments({ user: userId, status: { $in: ['Open', 'In Progress', 'Waiting', 'Reopened'] } }).catch(() => 0),
    Announcement.find({ isActive: true })
      .limit(5)
      .sort({ createdAt: -1 })
      .populate('createdBy', 'firstName lastName')
      .lean(),
    User.countDocuments({ isActive: true }),
    Department.find({ isActive: true }).select('name code employeeCount').lean(),
  ]);

  const monthlyStats = {
    present: monthAttendance.filter((a) => PRESENT_STATUSES.includes(a.status)).length,
    absent: monthAttendance.filter((a) => a.status === ATTENDANCE_STATUS.ABSENT).length,
    onLeave: monthAttendance.filter((a) => a.status === ATTENDANCE_STATUS.ON_LEAVE).length,
  };

  return {
    todayStatus: todayAttendance?.status ?? ATTENDANCE_STATUS.ABSENT,
    checkInTime: todayAttendance?.checkInTimeFormatted ?? null,
    checkOutTime: todayAttendance?.checkOutTimeFormatted ?? null,
    workHours: todayAttendance?.workHours ?? 0,
    isLate: todayAttendance?.isLate ?? false,
    leaveBalance: user.leaveBalance,
    pendingLeaves,
    myOpenTasks,
    myActiveTickets,
    monthlyStats,
    recentAnnouncements,
    totalEmployees,
    totalDepartments: departments.length,
    departments,
  };
};

module.exports = { getEmployeeStats };
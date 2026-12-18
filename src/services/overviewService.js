// services/dashboard/overviewService.js

const Attendance = require('../models/Attendance');
const Leave = require('../models/Leave');
const User = require('../models/User');
const {
  getEndOfMonth,
  getStartOfYear,
  getEndOfYear,
  getMonthName,
} = require('../utils/dateUtils');
const { LEAVE_STATUS, ATTENDANCE_STATUS, PRESENT_STATUSES } = require('../constants/dashboard');

/**
 * Get monthly attendance overview using aggregation
 */
const getAttendanceOverviewData = async (year, month, orgId = null) => {
  const startDate = new Date(year, month - 1, 1);
  const endDate = getEndOfMonth(year, month);
  const matchFilter = { date: { $gte: startDate, $lte: endDate } };
  if (orgId) {
    matchFilter.organization = typeof orgId === 'string' ? new (require('mongoose').Types.ObjectId)(orgId) : orgId;
  }

  const [result] = await Attendance.aggregate([
    { $match: matchFilter },
    {
      $group: {
        _id: null,
        totalRecords: { $sum: 1 },
        present: {
          $sum: { $cond: [{ $in: ['$status', PRESENT_STATUSES] }, 1, 0] },
        },
        absent: { $sum: { $cond: [{ $eq: ['$status', ATTENDANCE_STATUS.ABSENT] }, 1, 0] } },
        onLeave: { $sum: { $cond: [{ $eq: ['$status', ATTENDANCE_STATUS.ON_LEAVE] }, 1, 0] } },
        late: { $sum: { $cond: ['$isLate', 1, 0] } },
        totalWorkHours: { $sum: '$workHours' },
      },
    },
  ]);

  const data = result || {
    totalRecords: 0,
    present: 0,
    absent: 0,
    onLeave: 0,
    late: 0,
    totalWorkHours: 0,
  };

  return {
    totalRecords: data.totalRecords,
    present: data.present,
    absent: data.absent,
    halfDay: Math.max(0, data.present - data.late), // rough estimate
    onLeave: data.onLeave,
    late: data.late,
    totalWorkHours: data.totalWorkHours,
  };
};

/**
 * Get yearly leave overview
 */
const getLeaveOverviewData = async (year, orgId = null) => {
  const startOfYear = getStartOfYear(year);
  const endOfYear = getEndOfYear(year);
  const filter = {
    startDate: { $gte: startOfYear, $lte: endOfYear },
  };
  if (orgId) filter.organization = orgId;

  const leaves = await Leave.find(filter).lean();

  const countByStatus = (status) => leaves.filter((l) => l.status === status).length;
  const countByType = (type) => leaves.filter((l) => l.leaveType === type).length;

  return {
    total: leaves.length,
    pending: countByStatus(LEAVE_STATUS.PENDING),
    approved: countByStatus(LEAVE_STATUS.APPROVED),
    rejected: countByStatus(LEAVE_STATUS.REJECTED),
    cancelled: countByStatus(LEAVE_STATUS.CANCELLED),
    byType: {
      casual: countByType('casual'),
      combo: countByType('combo')
    },
    totalDays: leaves
      .filter((l) => l.status === LEAVE_STATUS.APPROVED)
      .reduce((sum, l) => sum + (l.totalDays || 0), 0),
  };
};

/**
 * Get employee growth chart data for a year
 */
const getEmployeeGrowthData = async (year, orgId = null) => {
  const staffRoles = ['employee', 'manager', 'team_lead', 'finance', 'hr_admin'];
  const orgFilter = orgId ? { organization: orgId } : {};

  const users = await User.find({
    ...orgFilter,
    role: { $in: staffRoles },
  })
    .select('dateOfJoining createdAt dateOfLeaving')
    .lean();

  const parsed = users.map((u) => {
    const joinRaw = u.dateOfJoining ?? u.createdAt;
    const joinTime = joinRaw ? new Date(joinRaw).getTime() : NaN;
    const leaveTime = u.dateOfLeaving ? new Date(u.dateOfLeaving).getTime() : NaN;
    return {
      joinTime: Number.isNaN(joinTime) ? null : joinTime,
      leaveTime: Number.isNaN(leaveTime) ? null : leaveTime,
    };
  });

  const monthlyData = [];
  for (let month = 0; month < 12; month++) {
    const startMs = new Date(year, month, 1).getTime();
    const endMs = getEndOfMonth(year, month + 1).getTime();

    let joined = 0;
    let left = 0;
    let totalAtEnd = 0;

    for (const u of parsed) {
      if (u.joinTime !== null && u.joinTime >= startMs && u.joinTime <= endMs) {
        joined++;
      }
      if (u.leaveTime !== null && u.leaveTime >= startMs && u.leaveTime <= endMs) {
        left++;
      }
      if (
        u.joinTime !== null &&
        u.joinTime <= endMs &&
        (u.leaveTime === null || u.leaveTime > endMs)
      ) {
        totalAtEnd++;
      }
    }

    monthlyData.push({
      month: month + 1,
      monthName: getMonthName(year, month),
      joined,
      left,
      total: totalAtEnd,
    });
  }

  return monthlyData;
};

module.exports = {
  getAttendanceOverviewData,
  getLeaveOverviewData,
  getEmployeeGrowthData,
};
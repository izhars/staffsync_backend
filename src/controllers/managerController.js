// controllers/managerController.js
const moment = require('moment-timezone');
const User = require('../models/User');
const Attendance = require('../models/Attendance');
const Leave = require('../models/Leave');
const ComboOff = require('../models/ComboOff');
const AttendanceRegularization = require('../models/AttendanceRegularization');
const asyncHandler = require('../utils/asyncHandler');
const { getTenantFilter } = require('../utils/tenantFilter');
const { isSystemAdmin, hasManagerPermission, MANAGER_PERMISSIONS } = require('../constants/managerPermissions');
const { getDirectReportIds } = require('../utils/reportingHierarchy');

const TIMEZONE = 'Asia/Kolkata';

const getScopedEmployeeIds = async (req, tenantFilter) => {
  if (isSystemAdmin(req.user)) {
    const all = await User.find({ ...tenantFilter, isActive: true }).select('_id').lean();
    return all.map((u) => u._id);
  }
  return getDirectReportIds(req.user._id, tenantFilter);
};

// GET /api/manager/summary
exports.getManagerSummary = asyncHandler(async (req, res) => {
  const tenantFilter = getTenantFilter(req);
  const teamIds = await getScopedEmployeeIds(req, tenantFilter);

  const todayStart = moment().tz(TIMEZONE).startOf('day').toDate();
  const todayEnd = moment().tz(TIMEZONE).endOf('day').toDate();

  const canTeam = hasManagerPermission(req.user, 'view_team');
  const canAtt = hasManagerPermission(req.user, 'view_team_attendance');
  const canLeave = hasManagerPermission(req.user, 'approve_leave');
  const canCombo = hasManagerPermission(req.user, 'approve_combo_off');
  const canReg = hasManagerPermission(req.user, 'approve_regularization');

  const [todayPresent, pendingLeaves, pendingComboOffs, pendingRegularizations] = await Promise.all([
    canAtt && teamIds.length
      ? Attendance.countDocuments({
          ...tenantFilter,
          employee: { $in: teamIds },
          date: { $gte: todayStart, $lte: todayEnd },
          'checkIn.time': { $ne: null },
        })
      : 0,
    canLeave && teamIds.length
      ? Leave.countDocuments({ ...tenantFilter, employee: { $in: teamIds }, status: 'pending' })
      : 0,
    canCombo && teamIds.length
      ? ComboOff.countDocuments({ ...tenantFilter, employee: { $in: teamIds }, status: 'pending' })
      : 0,
    canReg && teamIds.length
      ? AttendanceRegularization.countDocuments({
          ...tenantFilter,
          employee: { $in: teamIds },
          status: 'pending',
        })
      : 0,
  ]);

  const effectivePerms = isSystemAdmin(req.user)
    ? MANAGER_PERMISSIONS
    : req.user?.managerAccess?.permissions || [];

  res.status(200).json({
    success: true,
    data: {
      myTeamCount: canTeam ? teamIds.length : 0,
      todayPresent,
      pendingLeaves,
      pendingComboOffs,
      pendingRegularizations,
      permissions: effectivePerms,
    },
  });
});

// GET /api/manager/team
exports.getMyTeam = asyncHandler(async (req, res) => {
  const tenantFilter = getTenantFilter(req);
  const query = isSystemAdmin(req.user)
    ? { ...tenantFilter, isActive: true }
    : { ...tenantFilter, isActive: true, reportingManager: req.user._id, _id: { $ne: req.user._id } };

  const team = await User.find(query)
    .select('employeeId firstName lastName email phone designation department role profilePicture workMode managerAccess reportingManager')
    .populate('department', 'name code')
    .populate('reportingManager', 'firstName lastName employeeId')
    .sort({ firstName: 1 })
    .lean();

  res.status(200).json({ success: true, count: team.length, data: team });
});

// GET /api/manager/team-attendance
exports.getTeamAttendance = asyncHandler(async (req, res) => {
  const tenantFilter = getTenantFilter(req);
  const teamIds = await getScopedEmployeeIds(req, tenantFilter);

  const targetDate = req.query.date ? moment.tz(req.query.date, TIMEZONE) : moment().tz(TIMEZONE);
  const dayStart = targetDate.clone().startOf('day').toDate();
  const dayEnd = targetDate.clone().endOf('day').toDate();

  const [employees, attendances] = await Promise.all([
    User.find({ _id: { $in: teamIds }, ...tenantFilter, isActive: true })
      .select('employeeId firstName lastName designation department profilePicture')
      .populate('department', 'name code')
      .sort({ firstName: 1 })
      .lean(),
    Attendance.find({
      ...tenantFilter,
      employee: { $in: teamIds },
      date: { $gte: dayStart, $lte: dayEnd },
    }).lean(),
  ]);

  const attMap = new Map(attendances.map((a) => [String(a.employee), a]));
  const rows = employees.map((emp) => {
    const att = attMap.get(String(emp._id)) || null;
    return {
      employee: emp,
      status: att?.status || (att?.checkIn?.time ? 'present' : 'absent'),
      checkIn: att?.checkIn || null,
      checkOut: att?.checkOut || null,
      workHours: att?.workHours || att?.workingHours || 0,
    };
  });

  res.status(200).json({ success: true, count: rows.length, data: rows });
});

// GET /api/manager/team-reports
exports.getTeamReports = asyncHandler(async (req, res) => {
  const tenantFilter = getTenantFilter(req);
  const teamIds = await getScopedEmployeeIds(req, tenantFilter);

  const end = req.query.endDate
    ? moment.tz(req.query.endDate, TIMEZONE).endOf('day')
    : moment().tz(TIMEZONE).endOf('day');
  const start = req.query.startDate
    ? moment.tz(req.query.startDate, TIMEZONE).startOf('day')
    : end.clone().subtract(29, 'days').startOf('day');

  const [employees, attendances] = await Promise.all([
    User.find({ _id: { $in: teamIds }, ...tenantFilter, isActive: true })
      .select('employeeId firstName lastName designation department')
      .populate('department', 'name')
      .sort({ firstName: 1 })
      .lean(),
    Attendance.find({
      ...tenantFilter,
      employee: { $in: teamIds },
      date: { $gte: start.toDate(), $lte: end.toDate() },
    })
      .select('employee status workHours workingHours checkIn')
      .lean(),
  ]);

  const summaryMap = new Map();
  for (const emp of employees) {
    summaryMap.set(String(emp._id), {
      employee: emp,
      presentDays: 0,
      halfDays: 0,
      absentDays: 0,
      leaveDays: 0,
      totalWorkHours: 0,
    });
  }

  for (const att of attendances) {
    const row = summaryMap.get(String(att.employee));
    if (!row) continue;
    const st = String(att.status || '').toLowerCase();
    if (st === 'present' || (!st && att.checkIn?.time)) row.presentDays += 1;
    else if (st === 'half-day' || st === 'half_day') row.halfDays += 1;
    else if (st === 'on-leave' || st === 'leave') row.leaveDays += 1;
    else if (st === 'absent') row.absentDays += 1;
    row.totalWorkHours += Number(att.workHours || att.workingHours || 0);
  }

  const data = Array.from(summaryMap.values()).map((r) => ({
    ...r,
    totalWorkHours: Number(r.totalWorkHours.toFixed(2)),
  }));

  res.status(200).json({
    success: true,
    range: { startDate: start.format('YYYY-MM-DD'), endDate: end.format('YYYY-MM-DD') },
    count: data.length,
    data,
  });
});

// routes/attendanceRoutes.js
const express = require('express');
const router = express.Router();

const {
  protect,
  managerAndAbove,
  requireManagerPermission,
  hrAdminAndAbove,
} = require('../middleware/auth');
const { exportLimiter } = require('../middleware/rateLimit');

const {
  checkIn,
  checkOut,
  getMyAttendance,
  getTodayAttendance,
  getEmployeeAttendance,
  getEmployeeAttendancWithCalender,
  getAttendanceReport,
  updateAttendance,
  markStatus,
  bulkUploadAttendance,
  getAttendanceSummary,
  cancelAction,
  getAttendanceStatus,
  exportAttendance,
  getTodayAllEmployeesAttendance,
  getAllEmployeesAttendance,
  getEmployeeWorkHoursChart,
  getWorkHoursChartMonthly,
  exportMonthlyAttendanceExcel,
  exportEmployeeAttendanceExcel,
  requestRegularization,
  getMyRegularizations,
  getAllRegularizations,
  reviewRegularization,
  adminRegularizeAttendance,
} = require('../controllers/attendanceController');

// Protect all routes
router.use(protect);

// ─────────────────────────────────────────────
// Employee self-service (any authenticated user)
// ─────────────────────────────────────────────
router.post('/check-in', checkIn);
router.post('/check-out', checkOut);
router.get('/my-attendance', getMyAttendance);
router.get('/today', getTodayAttendance);
router.get('/status', getAttendanceStatus);
router.get('/work-hours-chart', getEmployeeWorkHoursChart);
router.get('/work-hours-chart-monthly', getWorkHoursChartMonthly);
router.post('/regularization', requestRegularization);
router.get('/regularization/my', getMyRegularizations);

// ─────────────────────────────────────────────
// Manager / HR / Admin
// ─────────────────────────────────────────────
router.get('/employee/:employeeId', managerAndAbove, getEmployeeAttendance);
router.get('/summary', managerAndAbove, getAttendanceSummary);
router.get('/today-all', requireManagerPermission('view_team_attendance'), getTodayAllEmployeesAttendance);
router.get('/attendance-all', managerAndAbove, getAllEmployeesAttendance);
router.get('/regularization/all', requireManagerPermission('approve_regularization'), getAllRegularizations);
router.put('/regularization/:id/status', requireManagerPermission('approve_regularization'), reviewRegularization);
router.post('/regularization/admin', hrAdminAndAbove, adminRegularizeAttendance);
router.get('/report', requireManagerPermission('view_team_reports'), getAttendanceReport);
router.get(
  '/employee-attendance/:employeeId',
  managerAndAbove,
  getEmployeeAttendancWithCalender
);
router.post('/mark-status', hrAdminAndAbove, markStatus);
router.post('/bulk-upload', hrAdminAndAbove, bulkUploadAttendance);
router.get('/export', managerAndAbove, exportLimiter, exportAttendance);
router.get('/export-monthly', managerAndAbove, exportLimiter, exportMonthlyAttendanceExcel);
router.get('/export-employee/:employeeId', managerAndAbove, exportLimiter, exportEmployeeAttendanceExcel);

// Parameterized routes — keep LAST so they don't shadow static paths
router.put('/:attendanceId', hrAdminAndAbove, updateAttendance);
router.delete('/:attendanceId/action', hrAdminAndAbove, cancelAction);

module.exports = router;
// routes/attendanceRoutes.js
const express = require('express');
const router = express.Router();

const {
  protect,
  managerAndAbove,
  hrAdminAndAbove,
} = require('../middleware/auth');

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
router.get('/today-all', managerAndAbove, getTodayAllEmployeesAttendance);
router.get('/attendance-all', managerAndAbove, getAllEmployeesAttendance);
router.get('/regularization/all', managerAndAbove, getAllRegularizations);
router.put('/regularization/:id/status', managerAndAbove, reviewRegularization);
router.get('/report', managerAndAbove, getAttendanceReport);
router.get(
  '/employee-attendance/:employeeId',
  managerAndAbove,
  getEmployeeAttendancWithCalender
);
router.post('/mark-status', hrAdminAndAbove, markStatus);
router.post('/bulk-upload', hrAdminAndAbove, bulkUploadAttendance);
router.get('/export', managerAndAbove, exportAttendance);
router.get('/export-monthly', managerAndAbove, exportMonthlyAttendanceExcel);
router.get('/export-employee/:employeeId', managerAndAbove, exportEmployeeAttendanceExcel);

// Parameterized routes — keep LAST so they don't shadow static paths
router.put('/:attendanceId', hrAdminAndAbove, updateAttendance);
router.delete('/:attendanceId/action', hrAdminAndAbove, cancelAction);

module.exports = router;
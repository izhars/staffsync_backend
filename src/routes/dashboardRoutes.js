// routes/dashboardRoutes.js

const express = require('express');
const router = express.Router();
const { protect, authorize } = require('../middleware/auth');
const { ACCESS_ROLES } = require('../constants/roles');
const {
  getDashboardStats,
  getAttendanceOverview,
  getLeaveOverview,
  getEmployeeGrowth,
  getAllEmployees,
  getEmployeeById,
  getDashboardCelebrations,
  getDashboardUpcomingCelebrations,
  getRecentActivity,
  getDepartmentStats,
} = require('../controllers/dashboardController');

// All routes require authentication
router.use(protect);

// Dashboard stats (all authenticated users)
router.get('/stats', getDashboardStats);

// Real-time recent activity feed (all authenticated users)
router.get('/recent-activity', getRecentActivity);

// Department breakdown and stats (all authenticated users)
router.get('/department-stats', getDepartmentStats);

// Analytics & charts (Super Admin, HR, Finance, Manager, Team Lead)
const analyticsRoles = authorize(
  ACCESS_ROLES.SUPER_ADMIN,
  ACCESS_ROLES.HR_ADMIN,
  ACCESS_ROLES.FINANCE,
  ACCESS_ROLES.MANAGER,
  ACCESS_ROLES.TEAM_LEAD
);

router.get('/attendance-overview', analyticsRoles, getAttendanceOverview);
router.get('/leave-overview', analyticsRoles, getLeaveOverview);
router.get('/employee-growth', analyticsRoles, getEmployeeGrowth);

// Celebrations (Super Admin, HR, Finance, Manager, Team Lead)
router.get('/celebrations', analyticsRoles, getDashboardCelebrations);
router.get('/celebrations/upcoming', analyticsRoles, getDashboardUpcomingCelebrations);

// Employee list (HR, Admin only)
const adminRoles = authorize(ACCESS_ROLES.HR_ADMIN, ACCESS_ROLES.SUPER_ADMIN);
router.get('/employees', adminRoles, getAllEmployees);
router.get('/employees/:id', adminRoles, getEmployeeById);

module.exports = router;
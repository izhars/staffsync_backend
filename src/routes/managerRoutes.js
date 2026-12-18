// routes/managerRoutes.js
const express = require('express');
const router = express.Router();
const { protect, requireManagerPermission } = require('../middleware/auth');
const {
  getManagerSummary,
  getMyTeam,
  getTeamAttendance,
  getTeamReports,
} = require('../controllers/managerController');

router.use(protect);

router.get('/summary', requireManagerPermission(), getManagerSummary);
router.get('/team', requireManagerPermission('view_team'), getMyTeam);
router.get('/team-attendance', requireManagerPermission('view_team_attendance'), getTeamAttendance);
router.get('/team-reports', requireManagerPermission('view_team_reports'), getTeamReports);

module.exports = router;

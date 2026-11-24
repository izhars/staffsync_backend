// src/routes/projectRoutes.js
const express = require('express');
const router = express.Router();

const {
  createProject,
  getAllProjects,
  getProject,
  updateProject,
  deleteProject,
  updateProjectProgress,
  getProjectTasks,
  createProjectTask,
  updateProjectTask,
  deleteProjectTask,
  addExpense,
  getExpenseHistory,
  isUserInProject,
  getMyExpenseHistory,
} = require('../controllers/projectController');

const {
  getProjectMessages,
  sendProjectMessage,
  uploadChatAttachment
} = require('../controllers/projectChatController');

const {
  addTeamMember,
  updateTeamMember,
  removeTeamMember,
  getTeamMembers,
} = require('../controllers/teamController');

const {
  addResponsibility,
  getProjectResponsibilities,
} = require('../controllers/roleController');

const { protect, managerAndAbove } = require('../middleware/auth');
const { upload } = require('../middleware/upload');

// Apply auth to all routes
router.use(protect);

/* =========================
   📦 Project Routes
========================= */

// Read & Create
router.route('/')
  .get(getAllProjects)
  .post(managerAndAbove, createProject);

router.route('/:id')
  .get(getProject)
  .put(managerAndAbove, updateProject)
  .delete(managerAndAbove, deleteProject);

// Progress update (accessible by manager and above or assigned members)
router.patch('/:id/progress', updateProjectProgress);

/* =========================
   💬 Project Chat & Messages
========================= */

router.route('/:id/messages')
  .get(getProjectMessages)
  .post(sendProjectMessage);

router.post('/:id/messages/upload', upload.single('file'), uploadChatAttachment);

/* =========================
   📋 Project Tasks
========================= */

router.route('/:id/tasks')
  .get(getProjectTasks)
  .post(managerAndAbove, createProjectTask);

router.route('/:id/tasks/:taskId')
  .put(updateProjectTask)
  .delete(managerAndAbove, deleteProjectTask);

/* =========================
   👥 Team Members
========================= */

router.route('/:projectId/team-members')
  .get(getTeamMembers)
  .post(managerAndAbove, addTeamMember);

router.route('/:projectId/team-members/:memberId')
  .put(managerAndAbove, updateTeamMember)
  .delete(managerAndAbove, removeTeamMember);

/* =========================
   🎯 Responsibilities
========================= */

router.route('/:projectId/responsibilities')
  .get(getProjectResponsibilities)
  .post(managerAndAbove, addResponsibility);

/* =========================
   💸 Expenses / Spending
========================= */

// Static sub-path MUST come before the parameterized one
router.get('/:id/expenses/me', getMyExpenseHistory);

router.route('/:id/expenses')
  .post(addExpense)
  .get(getExpenseHistory);

/* =========================
   ✅ Check if user is member of project
========================= */

router.route('/:projectId/is-member')
  .get(isUserInProject);

module.exports = router;

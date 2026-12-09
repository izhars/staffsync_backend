// routes/resignationRoutes.js
const express = require('express');
const multer = require('multer');
const router = express.Router();
const {
  protect,
  hrAdminAndAbove,
  authorize,
} = require('../middleware/auth');
const { ACCESS_ROLES } = require('../constants/roles');
const ctrl = require('../controllers/resignationController');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 5 },
});

const hrOrFinance = authorize(
  ACCESS_ROLES.PLATFORM_SUPERADMIN,
  ACCESS_ROLES.SUPER_ADMIN,
  ACCESS_ROLES.HR_ADMIN,
  ACCESS_ROLES.FINANCE
);

router.use(protect);

// ── Employee Portal ──────────────────────────────────────────────
router.post('/', upload.array('documents', 5), ctrl.submitResignation);
router.get('/me', ctrl.getMyResignation);
router.put('/:id/withdraw', ctrl.withdrawResignation);

// ── Role-scoped Dashboard & Detail ───────────────────────────────
router.get('/', ctrl.listResignations);
router.get('/:id', ctrl.getResignationById);
router.get('/:id/documents/:docType', ctrl.downloadExitDocument);

// ── HR Decision & Notice Period Management ───────────────────────
router.patch('/:id/decision', hrAdminAndAbove, ctrl.reviewResignationDecision);
router.patch('/:id/notice-period', hrAdminAndAbove, ctrl.updateNoticePeriod);

// ── Department-wise Exit Clearance (per-dept role check in controller) ──
router.patch('/:id/clearance/:dept', ctrl.updateDepartmentClearance);

// ── Full & Final Settlement (HR & Finance) ───────────────────────
router.post('/:id/settlement/calculate', hrOrFinance, ctrl.calculateSettlement);
router.patch('/:id/settlement/approve', hrOrFinance, ctrl.approveSettlement);

// ── Account Deactivation (HR / Super Admin) ──────────────────────
router.post('/:id/deactivate', hrAdminAndAbove, ctrl.deactivateEmployeeAccount);

module.exports = router;

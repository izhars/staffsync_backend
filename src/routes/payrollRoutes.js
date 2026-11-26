// routes/payrollRoutes.js
const express = require('express');
const router = express.Router();

const {
  protect,
  hrAdminAndAbove,
  financeAndAbove,
  financeOnly,
  authorizeOrFinance,
} = require('../middleware/auth');
const idempotency = require('../middleware/idempotency');

const {
  generatePayroll,
  getAllPayrolls,
  getPayrollSummary,
  getPayrollReports,
  getPayrollById,
  getMyPayroll,
  updatePayroll,
  approvePayroll,
  returnPayrollToDraft,
  processPayroll,
  markAsPaid,
} = require('../controllers/payrollController');

router.use(protect);

// ─── Static Routes (must be declared before parameterized /:id) ──────────────
router.post('/generate', hrAdminAndAbove, idempotency, generatePayroll);
router.get('/',          authorizeOrFinance('superadmin', 'hr_admin'), getAllPayrolls);
router.get('/all',       authorizeOrFinance('superadmin', 'hr_admin'), getAllPayrolls);
router.get('/summary',   financeAndAbove, getPayrollSummary);
router.get('/reports',   financeAndAbove, getPayrollReports);
router.get('/my-payroll', getMyPayroll);

// ─── Parameterized Routes ───────────────────────────────────────────────────
router.get('/:id', authorizeOrFinance('superadmin', 'hr_admin'), getPayrollById);

// HR / Finance updates
router.put('/:id',                 financeAndAbove, updatePayroll);
router.put('/:id/approve',         hrAdminAndAbove, idempotency, approvePayroll);
router.put('/:id/return-to-draft', financeAndAbove, returnPayrollToDraft);

// Finance: process + pay (strictly Finance Manager & Super Admin)
router.put('/:id/process', financeOnly, processPayroll);
router.put('/:id/pay',     financeOnly, idempotency, markAsPaid);

module.exports = router;
// routes/expenseRoutes.js
const express = require('express');
const router = express.Router();

const expenseController = require('../controllers/expenseController');
const { protect, hrAdminAndAbove, financeAndAbove } = require('../middleware/auth');
const { expenseUpload } = require('../middleware/upload');

router.use(protect);

// ─────────────────────────────────────────────
// HR / ADMIN ROUTES — declared FIRST
// ─────────────────────────────────────────────
router.get('/hr/all', financeAndAbove, expenseController.getAllExpensesForHR);
router.get('/hr/pending', financeAndAbove, expenseController.getPendingExpenses);
router.get('/hr/approved', financeAndAbove, expenseController.getApprovedExpenses);
router.get('/hr/rejected', financeAndAbove, expenseController.getRejectedExpenses);
router.get('/hr/stats', financeAndAbove, expenseController.getExpenseStats);
router.get('/hr/department', financeAndAbove, expenseController.getDepartmentExpenses);
router.get('/hr/export', financeAndAbove, expenseController.exportExpenses);
router.post('/hr/bulk-approve', hrAdminAndAbove, expenseController.bulkApproveExpenses);

// ─────────────────────────────────────────────
// EMPLOYEE ROUTES — static paths first
// ─────────────────────────────────────────────
router.get('/me', expenseController.getMyExpenses);

router.post(
  '/',
  expenseUpload.single('receipt'),
  expenseController.createExpense
);

// ─────────────────────────────────────────────
// Parameterized routes LAST
// ─────────────────────────────────────────────
router.get('/:id', expenseController.getExpenseById);

router.put(
  '/:id',
  expenseUpload.single('receipt'),
  expenseController.updateExpense
);

router.delete('/:id', expenseController.deleteExpense);

router.post('/:id/submit', expenseController.submitExpense);
router.post('/:id/resubmit', expenseController.resubmitExpense);

router.put('/:id/hr-approve', hrAdminAndAbove, expenseController.hrApproveExpense);

module.exports = router;
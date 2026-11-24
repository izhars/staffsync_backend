// routes/reimbursementRoutes.js
const express = require('express');
const router = express.Router();

const {
  createReimbursement,
  listReimbursements,
  getReimbursement,
  payDirect,
  cancelReimbursement,
} = require('../controllers/reimbursementController');

const {
  protect,
  financeAndAbove,
  authorizeOrFinance,
} = require('../middleware/auth');

router.use(protect);

// Finance creates/pays; HR + Finance read
router.post('/',        financeAndAbove, createReimbursement);
router.get('/',         authorizeOrFinance('superadmin', 'hr_admin'), listReimbursements);
router.get('/:id',      authorizeOrFinance('superadmin', 'hr_admin'), getReimbursement);

router.put('/:id/pay',    financeAndAbove, payDirect);
router.put('/:id/cancel', financeAndAbove, cancelReimbursement);

module.exports = router;
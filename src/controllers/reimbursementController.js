// controllers/reimbursementController.js
const Reimbursement = require('../models/Reimbursement');
const Expense = require('../models/Expense');
const { notifyReimbursementPaid } = require('../utils/expenseNotifications');
const { ACCESS_ROLES } = require('../constants/roles');
const { getTenantFilter, getTenantId } = require('../utils/tenantFilter');

// ─────────────────────────────────────────────
// Finance: create reimbursement batch from approved expenses
// POST /api/reimbursements
// ─────────────────────────────────────────────
exports.createReimbursement = async (req, res) => {
  try {
    const { claimIds, payoutMethod, month, year } = req.body;
    const tenantFilter = getTenantFilter(req);
    const orgId = getTenantId(req);

    if (!Array.isArray(claimIds) || claimIds.length === 0) {
      return res.status(400).json({ success: false, message: 'claimIds required' });
    }
    if (!['payroll', 'bank-transfer', 'cash'].includes(payoutMethod)) {
      return res.status(400).json({ success: false, message: 'Invalid payoutMethod' });
    }
    if (payoutMethod === 'payroll' && (!month || !year)) {
      return res.status(400).json({
        success: false,
        message: 'month and year are required when payoutMethod = payroll',
      });
    }

    const claims = await Expense.find({
      _id: { $in: claimIds },
      status: 'approved',
      reimbursement: null,
      ...tenantFilter,
    });

    if (claims.length !== claimIds.length) {
      return res.status(400).json({
        success: false,
        message: 'Some expenses are not eligible (must be approved and not already batched)',
      });
    }

    const empIds = [...new Set(claims.map((c) => String(c.employee)))];
    if (empIds.length !== 1) {
      return res.status(400).json({
        success: false,
        message: 'All expenses in a batch must belong to the same employee',
      });
    }

    const total = claims.reduce((s, c) => s + c.amount, 0);

    const reimbursement = await Reimbursement.create({
      employee: claims[0].employee,
      organization: orgId,
      claims: claims.map((c) => c._id),
      totalAmount: total,
      payoutMethod,
      month: month ? Number(month) : undefined,
      year: year ? Number(year) : undefined,
      status: 'pending',
    });

    await Expense.updateMany(
      { _id: { $in: claims.map((c) => c._id) }, ...tenantFilter },
      { reimbursement: reimbursement._id }
    );

    res.status(201).json({
      success: true,
      message: 'Reimbursement batch created',
      reimbursement,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────
// Finance / HR: list reimbursements
// GET /api/reimbursements
// ─────────────────────────────────────────────
exports.listReimbursements = async (req, res) => {
  try {
    const { status, employeeId, month, year, payoutMethod } = req.query;
    const tenantFilter = getTenantFilter(req);
    const q = { ...tenantFilter };
    if (status) q.status = status;
    if (employeeId) q.employee = employeeId;
    if (payoutMethod) q.payoutMethod = payoutMethod;
    if (month) q.month = Number(month);
    if (year) q.year = Number(year);

    const items = await Reimbursement.find(q)
      .populate('employee', 'firstName lastName email department employeeId')
      .populate('payroll', 'month year status netSalary')
      .populate('claims', 'category amount date status')
      .sort({ createdAt: -1 });

    res.json({ success: true, count: items.length, reimbursements: items });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────
// Finance / HR / Owner: get single reimbursement
// GET /api/reimbursements/:id
// ─────────────────────────────────────────────
exports.getReimbursement = async (req, res) => {
  try {
    const tenantFilter = getTenantFilter(req);
    const r = await Reimbursement.findOne({ _id: req.params.id, ...tenantFilter })
      .populate('employee', 'firstName lastName email department employeeId')
      .populate({
        path: 'claims',
        populate: [
          { path: 'category', select: 'name' },
          { path: 'approvedBy', select: 'firstName lastName' },
        ],
      })
      .populate('payroll');

    if (!r) return res.status(404).json({ success: false, message: 'Not found' });

    const isOwner = String(r.employee._id) === String(req.user.id);
    const priv = [
      ACCESS_ROLES.SUPER_ADMIN,
      ACCESS_ROLES.HR_ADMIN,
      ACCESS_ROLES.FINANCE,
    ].includes(req.user.role);

    if (!isOwner && !priv) {
      return res.status(403).json({ success: false, message: 'Not authorized' });
    }
    res.json({ success: true, reimbursement: r });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────
// Finance: pay directly (bank-transfer / cash)
// PUT /api/reimbursements/:id/pay
// ─────────────────────────────────────────────
exports.payDirect = async (req, res) => {
  try {
    const { transactionId, paymentReference } = req.body;
    const tenantFilter = getTenantFilter(req);
    const r = await Reimbursement.findOne({ _id: req.params.id, ...tenantFilter });
    if (!r) return res.status(404).json({ success: false, message: 'Not found' });

    if (r.payoutMethod === 'payroll') {
      return res.status(400).json({
        success: false,
        message: 'This reimbursement is scheduled via payroll — mark the payroll as paid instead',
      });
    }
    if (r.status === 'paid') {
      return res.status(400).json({ success: false, message: 'Already paid' });
    }
    if (r.status === 'cancelled') {
      return res.status(400).json({ success: false, message: 'Cannot pay a cancelled reimbursement' });
    }

    r.status = 'paid';
    r.paidOn = new Date();
    r.processedBy = req.user.id;
    r.transactionId = transactionId;
    r.paymentReference = paymentReference;
    await r.save();

    await Expense.updateMany(
      { _id: { $in: r.claims }, ...tenantFilter },
      { status: 'reimbursed' }
    );

    await r.populate('employee', 'firstName lastName employeeId');
    await notifyReimbursementPaid(r);

    res.json({ success: true, message: 'Reimbursement paid', reimbursement: r });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────
// Finance: cancel a pending reimbursement
// PUT /api/reimbursements/:id/cancel
// ─────────────────────────────────────────────
exports.cancelReimbursement = async (req, res) => {
  try {
    const tenantFilter = getTenantFilter(req);
    const r = await Reimbursement.findOne({ _id: req.params.id, ...tenantFilter });
    if (!r) return res.status(404).json({ success: false, message: 'Not found' });
    if (r.status !== 'pending') {
      return res.status(400).json({
        success: false,
        message: `Cannot cancel a '${r.status}' reimbursement`,
      });
    }
    r.status = 'cancelled';
    r.note = req.body.note || '';
    await r.save();

    await Expense.updateMany(
      { _id: { $in: r.claims }, ...tenantFilter },
      { reimbursement: null }
    );

    res.json({ success: true, message: 'Reimbursement cancelled', reimbursement: r });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// controllers/expenseClaimController.js
const ExpenseClaim = require('../models/Expense');
const User = require('../models/User');
const { notifyClaimSubmitted, notifyClaimReviewed } = require('../utils/expenseNotifications');
const { getTenantFilter, getTenantId } = require('../utils/tenantFilter');

// ─────────────────────────────────────────────
// @desc    Employee submits expense claim
// @route   POST /api/expenses
// @access  Private (Employee)
// ─────────────────────────────────────────────
exports.createClaim = async (req, res) => {
  try {
    const { category, amount, currency, description, receiptUrl, expenseDate } = req.body;
    const orgId = getTenantId(req);

    if (!category || amount === undefined || !expenseDate) {
      return res.status(400).json({
        success: false,
        message: 'category, amount, and expenseDate are required',
      });
    }
    if (Number(amount) <= 0) {
      return res.status(400).json({ success: false, message: 'amount must be > 0' });
    }

    const claim = await ExpenseClaim.create({
      employee: req.user.id,
      organization: orgId,
      category,
      amount: Number(amount),
      currency: currency || 'INR',
      description,
      receiptUrl,
      expenseDate,
    });

    await claim.populate('employee', 'firstName lastName employeeId email');

    // notify HR / manager
    await notifyClaimSubmitted(claim);

    res.status(201).json({ success: true, message: 'Claim submitted', claim });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────
// @desc    Get my expense claims
// @route   GET /api/expenses/my
// @access  Private
// ─────────────────────────────────────────────
exports.getMyClaims = async (req, res) => {
  try {
    const { status, year, month } = req.query;
    const tenantFilter = getTenantFilter(req);
    const q = { employee: req.user.id, ...tenantFilter };
    if (status) q.status = status;
    if (year || month) {
      const y = year ? Number(year) : new Date().getFullYear();
      const mStart = month ? Number(month) - 1 : 0;
      const mEnd   = month ? Number(month) - 1 : 11;
      q.expenseDate = {
        $gte: new Date(Date.UTC(y, mStart, 1)),
        $lte: new Date(Date.UTC(y, mEnd + 1, 0, 23, 59, 59)),
      };
    }
    const claims = await ExpenseClaim.find(q).sort({ expenseDate: -1 });
    res.json({ success: true, count: claims.length, claims });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────
// @desc    HR: list claims (optionally filtered)
// @route   GET /api/expenses
// @access  Private (HR, Finance read-only)
// ─────────────────────────────────────────────
exports.getAllClaims = async (req, res) => {
  try {
    const { status, employeeId, year, month } = req.query;
    const tenantFilter = getTenantFilter(req);
    const q = { ...tenantFilter };
    if (status) q.status = status;
    if (employeeId) q.employee = employeeId;
    if (year || month) {
      const y = year ? Number(year) : new Date().getFullYear();
      const mStart = month ? Number(month) - 1 : 0;
      const mEnd   = month ? Number(month) - 1 : 11;
      q.expenseDate = {
        $gte: new Date(Date.UTC(y, mStart, 1)),
        $lte: new Date(Date.UTC(y, mEnd + 1, 0, 23, 59, 59)),
      };
    }
    const claims = await ExpenseClaim.find(q)
      .populate('employee', 'firstName lastName employeeId email department')
      .populate('reviewedBy', 'firstName lastName')
      .sort({ createdAt: -1 });
    res.json({ success: true, count: claims.length, claims });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────
// @desc    HR: approve claim
// @route   PUT /api/expenses/:id/approve
// @access  Private (HR)
// ─────────────────────────────────────────────
exports.approveClaim = async (req, res) => {
  try {
    const tenantFilter = getTenantFilter(req);
    const claim = await ExpenseClaim.findOne({ _id: req.params.id, ...tenantFilter }).populate('employee');
    if (!claim) return res.status(404).json({ success: false, message: 'Claim not found' });
    if (claim.status !== 'submitted') {
      return res.status(400).json({
        success: false,
        message: `Cannot approve a claim in '${claim.status}' state`,
      });
    }
    claim.status = 'approved';
    claim.reviewedBy = req.user.id;
    claim.reviewedOn = new Date();
    claim.reviewNote = req.body.note || '';
    await claim.save();

    await notifyClaimReviewed(claim, { approved: true });
    res.json({ success: true, message: 'Claim approved', claim });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────
// @desc    HR: reject claim
// @route   PUT /api/expenses/:id/reject
// @access  Private (HR)
// ─────────────────────────────────────────────
exports.rejectClaim = async (req, res) => {
  try {
    const tenantFilter = getTenantFilter(req);
    const claim = await ExpenseClaim.findOne({ _id: req.params.id, ...tenantFilter }).populate('employee');
    if (!claim) return res.status(404).json({ success: false, message: 'Claim not found' });
    if (claim.status !== 'submitted') {
      return res.status(400).json({
        success: false,
        message: `Cannot reject a claim in '${claim.status}' state`,
      });
    }
    claim.status = 'rejected';
    claim.reviewedBy = req.user.id;
    claim.reviewedOn = new Date();
    claim.reviewNote = req.body.note || 'Rejected';
    await claim.save();

    await notifyClaimReviewed(claim, { approved: false });
    res.json({ success: true, message: 'Claim rejected', claim });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────
// @desc    Employee: cancel a pending (submitted) claim
// @route   PUT /api/expenses/:id/cancel
// @access  Private (Owner)
// ─────────────────────────────────────────────
exports.cancelClaim = async (req, res) => {
  try {
    const tenantFilter = getTenantFilter(req);
    const claim = await ExpenseClaim.findOne({ _id: req.params.id, ...tenantFilter });
    if (!claim) return res.status(404).json({ success: false, message: 'Claim not found' });
    if (String(claim.employee) !== String(req.user.id)) {
      return res.status(403).json({ success: false, message: 'Not authorized' });
    }
    if (claim.status !== 'submitted') {
      return res.status(400).json({
        success: false,
        message: 'Only submitted claims can be cancelled',
      });
    }
    claim.status = 'cancelled';
    await claim.save();
    res.json({ success: true, message: 'Claim cancelled', claim });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// src/controllers/planController.js
const Plan = require('../models/Plan');
const asyncHandler = require('../utils/asyncHandler');
const AppError = require('../utils/appError');

// @desc    Get all active public plans
// @route   GET /api/plans
// @access  Public
exports.getPlans = asyncHandler(async (req, res) => {
  const plans = await Plan.find({ isActive: true }).sort({ sortOrder: 1 });
  res.status(200).json({
    success: true,
    count: plans.length,
    data: plans,
  });
});

// @desc    Get single plan by code
// @route   GET /api/plans/:code
// @access  Public
exports.getPlanByCode = asyncHandler(async (req, res) => {
  const plan = await Plan.findOne({
    code: req.params.code.toUpperCase(),
    isActive: true,
  });

  if (!plan) {
    throw new AppError('Plan not found', 404, { code: 'PLAN_NOT_FOUND' });
  }

  res.status(200).json({
    success: true,
    data: plan,
  });
});

// @desc    Create new plan
// @route   POST /api/plans
// @access  Private (Platform Admin)
exports.createPlan = asyncHandler(async (req, res) => {
  const plan = await Plan.create(req.body);
  res.status(201).json({
    success: true,
    data: plan,
  });
});

// @desc    Update plan
// @route   PUT /api/plans/:id
// @access  Private (Platform Admin)
exports.updatePlan = asyncHandler(async (req, res) => {
  const plan = await Plan.findByIdAndUpdate(req.params.id, req.body, {
    new: true,
    runValidators: true,
  });

  if (!plan) {
    throw new AppError('Plan not found', 404, { code: 'PLAN_NOT_FOUND' });
  }

  res.status(200).json({
    success: true,
    data: plan,
  });
});

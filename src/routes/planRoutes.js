// src/routes/planRoutes.js
const express = require('express');
const router = express.Router();
const { getPlans, getPlanByCode, createPlan, updatePlan } = require('../controllers/planController');
const { protect, platformAdminOnly } = require('../middleware/auth');

// Public endpoints
router.get('/', getPlans);
router.get('/:code', getPlanByCode);

// Platform Admin management endpoints
router.post('/', protect, platformAdminOnly, createPlan);
router.put('/:id', protect, platformAdminOnly, updatePlan);

module.exports = router;

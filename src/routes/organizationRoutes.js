// src/routes/organizationRoutes.js
const express = require('express');
const router = express.Router();
const {
  registerOrganization,
  resolveOrganization,
  getCurrentOrganization,
  updateCurrentOrganization,
  getAllOrganizations,
  updateOrganizationStatus,
} = require('../controllers/organizationController');
const { protect, platformAdminOnly, hrAdminAndAbove } = require('../middleware/auth');

// Public endpoints
router.post('/register', registerOrganization);
router.get('/resolve/:codeOrSlug', resolveOrganization);

// Tenant member endpoints
router.get('/current', protect, getCurrentOrganization);
router.put('/current', protect, hrAdminAndAbove, updateCurrentOrganization);

// Platform Admin endpoints
router.get('/', protect, platformAdminOnly, getAllOrganizations);
router.put('/:id/status', protect, platformAdminOnly, updateOrganizationStatus);

module.exports = router;

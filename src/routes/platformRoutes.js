// src/routes/platformRoutes.js
const express = require('express');
const router = express.Router();
const {
  getPlatformOverview,
  getOrganizations,
  getOrganizationById,
  updateOrganizationStatus,
  extendTrial,
  overrideLimits,
  getSubscriptions,
  changeSubscriptionPlan,
  cancelSubscription,
  getPlans,
  createPlan,
  updatePlan,
  deletePlan,
  getRevenueAnalytics,
  getInvoices,
  recordOfflinePayment,
  getEmployeeAnalytics,
  getUsageAnalytics,
  getSupportTickets,
  getAuditLogs,
} = require('../controllers/platformController');
const { protect, platformSuperAdminOnly } = require('../middleware/auth');

// All platform routes require authentication and platform_superadmin authority
router.use(protect, platformSuperAdminOnly);

// 1. Overview
router.get('/overview', getPlatformOverview);

// 2. Organizations
router.get('/organizations', getOrganizations);
router.get('/organizations/:id', getOrganizationById);
router.patch('/organizations/:id/status', updateOrganizationStatus);
router.post('/organizations/:id/extend-trial', extendTrial);
router.put('/organizations/:id/limits', overrideLimits);

// 3. Subscriptions
router.get('/subscriptions', getSubscriptions);
router.post('/subscriptions/change-plan', changeSubscriptionPlan);
router.post('/subscriptions/:id/cancel', cancelSubscription);

// 4. Plans & Pricing
router.get('/plans', getPlans);
router.post('/plans', createPlan);
router.put('/plans/:id', updatePlan);
router.delete('/plans/:id', deletePlan);

// 5. Revenue & Payments
router.get('/revenue/analytics', getRevenueAnalytics);
router.get('/invoices', getInvoices);
router.post('/invoices/record-payment', recordOfflinePayment);

// 6. Employee Analytics (Aggregate, Privacy Safe)
router.get('/analytics/employees', getEmployeeAnalytics);

// 7. Usage Analytics
router.get('/analytics/usage', getUsageAnalytics);

// 8. Support & Audit Logs
router.get('/support/tickets', getSupportTickets);
router.get('/audit-logs', getAuditLogs);

module.exports = router;

// src/routes/devRoutes.js
const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth');
const { devLimiter, devUnlockLimiter } = require('../middleware/rateLimit');
const { devEnvironmentGate, devRoleGate } = require('../middleware/devDiagnosticsGuard');
const ctrl = require('../controllers/devDiagnosticsController');

// 1. Rate-limit all diagnostic requests
router.use(devLimiter);

// 2. Environment gate (development only by default)
router.use(devEnvironmentGate);

// 2b. Development-only single-password shortcut from Login screen (strictly rate-limited)
router.post('/unlock', devUnlockLimiter, ctrl.unlockDiagnostics);

// 3. Authentication & authorized developer/superadmin role gate
router.use(protect);
router.use(devRoleGate);

// 4. Diagnostic endpoints
router.get('/health', ctrl.getSystemHealth);
router.get('/database', ctrl.getDatabaseDiagnostics);
router.get('/apis', ctrl.getRegisteredApis);
router.post('/api-test', ctrl.testEndpoint);
router.get('/errors', ctrl.getRecentErrors);
router.delete('/errors', ctrl.clearDiagnosticErrors);
router.get('/auth', ctrl.getAuthDiagnostics);
router.get('/config', ctrl.getConfigDiagnostics);

module.exports = router;

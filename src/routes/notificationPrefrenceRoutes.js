// routes/notificationRoutes.js
const express = require('express');
const rateLimit = require('express-rate-limit');
const { protect } = require('../middleware/auth');
const ctrl = require('../controllers/notificationPrefrenceController');

const router = express.Router();

// Light rate-limit on token churn
const tokenLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many requests, try again shortly.' },
});

router.use(protect); // every notification route requires auth

router
  .route('/preferences')
  .get(ctrl.getPreferences)
  .put(ctrl.updatePreferences)
  .patch(ctrl.updatePreferences); // accept PATCH too

router.post('/register-token', tokenLimiter, ctrl.registerToken);
router.delete('/unregister-token', tokenLimiter, ctrl.unregisterToken);
router.post('/preferences/2fa/setup', ctrl.setupTwoFactor);
router.post('/preferences/2fa/enable', ctrl.enableTwoFactor);
router.post('/preferences/2fa/disable/request', ctrl.requestDisableTwoFactor);
router.post('/preferences/2fa/disable', ctrl.disableTwoFactor);

router.get('/history', ctrl.getHistory);
router.patch('/read-all', ctrl.markAllAsRead);
router.patch('/:id/read', ctrl.markAsRead);

module.exports = router;
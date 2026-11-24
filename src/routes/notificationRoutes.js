// routes/notificationRoutes.js
const express = require('express');
const router = express.Router();

const {
  createNotification,
  getMyNotifications,
  markAsRead,
  markAllAsRead,
  deleteNotification,
  deleteMultiple,
  getNotificationCounts,
  clearAllNotifications,
  sendCallNotification,
} = require('../controllers/notificationController');
const prefCtrl = require('../controllers/notificationPrefrenceController');

const { protect, hrAndAbove } = require('../middleware/auth');

// All notification routes require authentication
router.use(protect);

// ── Preferences routes (aliased directly on /notifications/preferences) ──
router
  .route('/preferences')
  .get(prefCtrl.getPreferences)
  .put(prefCtrl.updatePreferences)
  .patch(prefCtrl.updatePreferences);

router.post('/register-token', prefCtrl.registerToken);
router.delete('/unregister-token', prefCtrl.unregisterToken);

// ── Collection-level routes (specific paths first) ─────────────
router.post('/', hrAndAbove, createNotification);
router.post('/call/:callId', sendCallNotification); // ✅ fixed: callId param required by controller

router.get('/me', getMyNotifications);
router.get('/counts', getNotificationCounts);

router.patch('/read-all', markAllAsRead);

router.delete('/clear-all', clearAllNotifications);
router.delete('/', deleteMultiple);

// ── Item-level routes (with :id) come LAST ─────────────────────
router.patch('/:id/read', markAsRead);
router.delete('/:id', deleteNotification);

module.exports = router;
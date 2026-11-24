// controllers/notificationController.js
const NotificationPreference = require('../models/NotificationPreference');
const Notification = require('../models/Notification');
const User = require('../models/User');
const { CATEGORY_KEYS, TYPE_TO_CATEGORY, resolveCategory } = NotificationPreference;
const MAX_FCM_TOKENS = 10;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const bad = (res, message) => res.status(400).json({ success: false, message });
const { issueOtp, consumeOtp, OTP_TTL_MS } = require('../services/otpService');


const shapePreference = (pref) => ({
  pushEnabled: pref.pushEnabled,
  categories: pref.getCategories(),
  quietHours: {
    enabled: pref.quietHours?.enabled ?? false,
    start: pref.quietHours?.start ?? '22:00',
    end: pref.quietHours?.end ?? '07:00',
    timezone: pref.quietHours?.timezone ?? 'Asia/Kolkata',
  },
  security: {
    twoFactorEnabled: pref.security?.twoFactorEnabled ?? false,
    twoFactorMethod: pref.security?.twoFactorMethod ?? 'email',
    twoFactorEnabledAt: pref.security?.twoFactorEnabledAt ?? null,
    twoFactorLastVerifiedAt: pref.security?.twoFactorLastVerifiedAt ?? null,
  },
});

const shapeNotification = (n) => ({
  id: n._id,
  title: n.title,
  body: n.message,
  category: resolveCategory(n.type) || TYPE_TO_CATEGORY[n.type] || n.type,
  data: { ...(n.meta || {}), ...(n.link ? { link: n.link } : {}) },
  isUrgent: false,
  isRead: n.read,
  sentAt: n.createdAt,
});

// GET /api/notifications/preferences
exports.getPreferences = async (req, res, next) => {
  try {
    const pref = await NotificationPreference.getOrCreateForUser(req.user._id);
    res.status(200).json({ success: true, data: shapePreference(pref) });
  } catch (err) {
    next(err);
  }
};

// PUT|PATCH /api/notifications/preferences  (partial patch)
exports.updatePreferences = async (req, res, next) => {
  try {
    const { pushEnabled, categories, quietHours } = req.body || {};

    // ── validate everything first, mutate after ──
    if (pushEnabled !== undefined && typeof pushEnabled !== 'boolean') {
      return bad(res, 'pushEnabled must be a boolean');
    }

    if (categories !== undefined) {
      if (!categories || typeof categories !== 'object') return bad(res, 'categories must be an object');
      for (const [key, val] of Object.entries(categories)) {
        if (!CATEGORY_KEYS.includes(key)) return bad(res, `Unknown notification category: ${key}`);
        if (typeof val !== 'boolean') return bad(res, `Category '${key}' must be a boolean`);
      }
    }

    if (quietHours !== undefined) {
      if (!quietHours || typeof quietHours !== 'object') return bad(res, 'quietHours must be an object');
      if (quietHours.enabled !== undefined && typeof quietHours.enabled !== 'boolean') {
        return bad(res, 'quietHours.enabled must be a boolean');
      }
      for (const f of ['start', 'end']) {
        if (quietHours[f] !== undefined && !(typeof quietHours[f] === 'string' && HHMM.test(quietHours[f]))) {
          return bad(res, `quietHours.${f} must be HH:mm`);
        }
      }
      if (quietHours.timezone !== undefined) {
        try {
          new Intl.DateTimeFormat('en-US', { timeZone: quietHours.timezone }).format();
        } catch {
          return bad(res, 'Invalid timezone');
        }
      }
    }

    // ── apply ──
    const pref = await NotificationPreference.getOrCreateForUser(req.user._id);

    if (pushEnabled !== undefined) pref.pushEnabled = pushEnabled;
    if (categories) pref.categories = { ...pref.getCategories(), ...categories };
    if (quietHours) {
      for (const f of ['enabled', 'start', 'end', 'timezone']) {
        if (quietHours[f] !== undefined) pref.set(`quietHours.${f}`, quietHours[f]);
      }
    }

    await pref.save();
    res.status(200).json({ success: true, data: shapePreference(pref) });
  } catch (err) {
    next(err);
  }
};

// POST /api/notifications/register-token  (tokens live on User.fcmToken)
exports.registerToken = async (req, res, next) => {
  try {
    const { fcmToken } = req.body || {};
    if (!fcmToken || typeof fcmToken !== 'string') return bad(res, 'fcmToken is required');

    // De-dupe, then append and keep only the most recent devices.
    await User.updateOne({ _id: req.user._id }, { $pull: { fcmToken } });
    await User.updateOne(
      { _id: req.user._id },
      { $push: { fcmToken: { $each: [fcmToken], $slice: -MAX_FCM_TOKENS } } }
    );
    res.status(200).json({ success: true, message: 'Device registered for push notifications' });
  } catch (err) {
    next(err);
  }
};

// DELETE /api/notifications/unregister-token
exports.unregisterToken = async (req, res, next) => {
  try {
    const { fcmToken } = req.body || {};
    if (!fcmToken) return bad(res, 'fcmToken is required');
    await User.updateOne({ _id: req.user._id }, { $pull: { fcmToken } });
    res.status(200).json({ success: true, message: 'Device unregistered' });
  } catch (err) {
    next(err);
  }
};

// GET /api/notifications/history
exports.getHistory = async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const filter = { user: req.user._id, deleted: false };

    if (CATEGORY_KEYS.includes(req.query.category)) {
      filter.type = {
        $in: Object.keys(TYPE_TO_CATEGORY).filter((t) => TYPE_TO_CATEGORY[t] === req.query.category),
      };
    }
    if (req.query.unread === 'true') filter.read = false;

    const [items, total, unreadCount] = await Promise.all([
      Notification.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit),
      Notification.countDocuments(filter),
      Notification.countDocuments({ user: req.user._id, deleted: false, read: false }),
    ]);

    res.status(200).json({
      success: true,
      data: {
        items: items.map(shapeNotification),
        pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
        unreadCount,
      },
    });
  } catch (err) {
    next(err);
  }
};

// PATCH /api/notifications/:id/read
exports.markAsRead = async (req, res, next) => {
  try {
    const item = await Notification.findOneAndUpdate(
      { _id: req.params.id, user: req.user._id, deleted: false },
      { $set: { read: true } },
      { new: true }
    );
    if (!item) return res.status(404).json({ success: false, message: 'Notification not found' });
    res.status(200).json({ success: true, data: shapeNotification(item) });
  } catch (err) {
    next(err);
  }
};

// PATCH /api/notifications/read-all
exports.markAllAsRead = async (req, res, next) => {
  try {
    const result = await Notification.updateMany(
      { user: req.user._id, deleted: false, read: false },
      { $set: { read: true } }
    );
    res.status(200).json({
      success: true,
      message: 'All notifications marked as read',
      modified: result.modifiedCount,
      modifiedCount: result.modifiedCount,
    });
  } catch (err) {
    next(err);
  }
};


// POST /api/notifications/preferences/2fa/setup  ← code bhejo
exports.setupTwoFactor = async (req, res, next) => {
  try {
    const pref = await NotificationPreference.getOrCreateForUser(req.user._id);
    if (pref.security?.twoFactorEnabled) return bad(res, '2FA already enabled.');

    const user = await User.findById(req.user._id).select('email');
    if (!user?.email) return bad(res, 'Add an email first.');

    const { maskedEmail } = await issueOtp({ user, purpose: 'enable' });
    res.json({ success: true, message: `Code sent to ${maskedEmail}`, data: { maskedEmail } });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message });
    next(err);
  }
};

// POST /api/notifications/preferences/2fa/enable  body: { code }
exports.enableTwoFactor = async (req, res, next) => {
  try {
    const { code } = req.body || {};
    if (!code) return bad(res, 'code required');

    const pref = await NotificationPreference.getOrCreateForUser(req.user._id);
    if (pref.security?.twoFactorEnabled) return bad(res, '2FA already enabled.');

    const result = await consumeOtp({ userId: req.user._id, code, purpose: 'enable' });
    if (result.error === 'invalid_code') return bad(res, `Incorrect code. ${result.attemptsLeft} left.`);
    if (result.error) return bad(res, 'Code expired. Request new one.');

    pref.security = {
      ...(pref.security || {}),
      twoFactorEnabled: true,
      twoFactorMethod: 'email',
      twoFactorEnabledAt: new Date(),
      twoFactorLastVerifiedAt: new Date(),
    };
    await pref.save();

    res.json({ success: true, message: '2FA enabled.', data: shapePreference(pref) });
  } catch (err) { next(err); }
};

// POST /api/notifications/preferences/2fa/disable/request  ← code bhejo
exports.requestDisableTwoFactor = async (req, res, next) => {
  try {
    const pref = await NotificationPreference.getOrCreateForUser(req.user._id);
    if (!pref.security?.twoFactorEnabled) return bad(res, '2FA not enabled.');

    const user = await User.findById(req.user._id).select('email');
    const { maskedEmail } = await issueOtp({ user, purpose: 'disable' });
    res.json({ success: true, message: `Code sent to ${maskedEmail}` });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message });
    next(err);
  }
};

// POST /api/notifications/preferences/2fa/disable  body: { code }
exports.disableTwoFactor = async (req, res, next) => {
  try {
    const { code } = req.body || {};
    if (!code) return bad(res, 'code required');

    const pref = await NotificationPreference.getOrCreateForUser(req.user._id);
    if (!pref.security?.twoFactorEnabled) return bad(res, '2FA not enabled.');

    const result = await consumeOtp({ userId: req.user._id, code, purpose: 'disable' });
    if (result.error === 'invalid_code') return bad(res, `Incorrect code. ${result.attemptsLeft} left.`);
    if (result.error) return bad(res, 'Code expired. Request new one.');

    pref.security = { ...(pref.security || {}), twoFactorEnabled: false, twoFactorEnabledAt: null };
    await pref.save();

    res.json({ success: true, message: '2FA disabled.', data: shapePreference(pref) });
  } catch (err) { next(err); }
};
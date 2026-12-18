// services/notificationService.js
const mongoose = require('mongoose');
const admin = require('./firebase'); // single init point
const Notification = require('../models/Notification');
const NotificationPreference = require('../models/NotificationPreference');
const User = require('../models/User');
const EmployeeInteraction = require('../models/EmployeeInteraction');
const { ACCESS_ROLES, NOTIFICATION_TARGET_MATRIX, normalizeRoleName } = require('../constants/roles');
const { TYPE_TO_CATEGORY, blockReason } = NotificationPreference;

// ============================================================================
// CONSTANTS
// ============================================================================

// NOTE: 'messaging/invalid-argument' is deliberately NOT here. It signals a bad
// payload, not a dead token — treating it as invalid would wipe good tokens.
const INVALID_TOKEN_ERRORS = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
]);

const BATCH_SIZE = 500;
const FCM_TTL_MS = 60 * 60 * 1000;
const CHANNELS = { CALLS: 'staffsync_calls', GENERAL: 'staffsync_general' };
const SOUNDS = { CALLS: 'ringtone', DEFAULT: 'default' };

const CALL_TEMPLATES = {
  incoming_call: (c) => ({
    title: `📞 Incoming ${c.callType === 'audio' ? 'Audio' : 'Video'} Call`,
    body: `${c.callerName} is calling you`,
  }),
  call_accepted: (c) => ({ title: '✅ Call Accepted', body: `${c.receiverName} accepted your call` }),
  call_declined: (c) => ({ title: '❌ Call Declined', body: `${c.callerName} declined your call` }),
  call_ended: (c) => ({ title: '📞 Call Ended', body: c.reason || `${c.callerName} ended the call` }),
  call_missed: (c) => ({ title: '⏰ Missed Call', body: `Missed call from ${c.callerName}` }),
};

const INTERACTION_TEMPLATES = {
  viewed_profile: (n) => ({ title: '👀 Profile Viewed', body: `${n} viewed your profile`, action: 'VIEW_PROFILE' }),
  viewed_contact: (n) => ({ title: '📞 Contact Viewed', body: `${n} viewed your contact info`, action: 'VIEW_CONTACT' }),
  messaged: (n, msg) => ({ title: '💬 New Message', body: msg || `${n} sent you a message`, action: 'VIEW_MESSAGES' }),
  shared_profile: (n) => ({ title: '📤 Profile Shared', body: `${n} shared your profile`, action: 'VIEW_PROFILE' }),
  saved_contact: (n) => ({ title: '⭐ Contact Saved', body: `${n} saved your contact`, action: 'VIEW_CONTACT' }),
  downloaded_resume: (n) => ({ title: '📥 Resume Downloaded', body: `${n} downloaded your resume`, action: 'VIEW_RESUME' }),
  started_call: (n) => ({ title: '📞 Call Initiated', body: `${n} started a call with you`, action: 'VIEW_CALL' }),
};

// ============================================================================
// PURE HELPERS
// ============================================================================

const chunk = (arr, size) =>
  Array.from({ length: Math.ceil(arr.length / size) }, (_, i) => arr.slice(i * size, (i + 1) * size));

const toStr = (v) => (v == null ? '' : String(v));
const fullName = (u, fallback) => `${u?.firstName || ''} ${u?.lastName || ''}`.trim() || fallback;
const isCallType = (type) => TYPE_TO_CATEGORY[type] === 'calls';

const normalizeTokens = (t) => (Array.isArray(t) ? t.filter(Boolean) : t ? [t] : []);

const flattenData = (data = {}) =>
  Object.fromEntries(
    Object.entries(data).map(([k, v]) => [k, v !== null && typeof v === 'object' ? JSON.stringify(v) : toStr(v)])
  );

const extractInvalidTokens = (tokens, responses = []) =>
  responses.flatMap((res, i) =>
    !res.success && res.error && INVALID_TOKEN_ERRORS.has(res.error.code) ? [tokens[i]] : []
  );

/** FCM payload: `data` for the app + `notification` blocks so the OS shows it when backgrounded/killed. */
/**
 * FCM payload: `data` for the app + `notification` blocks so the OS shows it
 * when backgrounded/killed. A collapse ID makes repeat deliveries of the same
 * event replace each other in the tray instead of stacking.
 */
function buildFcmMessage({ tokens, title, body, imageUrl, data = {} }) {
  const flat = flattenData(data);
  const safeTitle = toStr(title || 'Notification');
  const safeBody = toStr(body || '');
  const type = toStr(data?.type);
  const isIncomingCall = type === 'incoming_call';

  const eventId = toStr(data?.notificationId || data?.callId);
  const collapseId = eventId ? `${type || 'n'}:${eventId}`.slice(0, 64) : '';

  const payload = {
    ...flat,
    title: safeTitle,
    body: safeBody,
    type,
    ...(imageUrl && { imageUrl: toStr(imageUrl) }),
    ...(collapseId && { collapseId }),
    click_action: flat.click_action || 'FLUTTER_NOTIFICATION_CLICK',
  };

  return {
    tokens,
    data: payload, // <-- sole delivery channel
    android: {
      priority: 'high',
      ttl: FCM_TTL_MS,
      ...(collapseId && { collapseKey: collapseId }), // still useful for offline merge
    },
    apns: {
      headers: {
        'apns-priority': isIncomingCall ? '10' : '5',
        'apns-push-type': 'background',
        ...(collapseId && { 'apns-collapse-id': collapseId }),
      },
      payload: {
        aps: {
          'content-available': 1, // wake the app to process `data`
        },
        ...payload,
      },
    },
  };
}

// ============================================================================
// SERVICE
// ============================================================================

class NotificationService {
  constructor() {
    // Bind every method so `const { sendNotification } = require(...)` keeps working.
    for (const name of Object.getOwnPropertyNames(NotificationService.prototype)) {
      if (name !== 'constructor' && typeof this[name] === 'function') this[name] = this[name].bind(this);
    }
    this.buildFcmMessage = buildFcmMessage;
    this._buildFcmMessage = buildFcmMessage; // used by the verification script
  }

  // ── Token cleanup ────────────────────────────────────────────────────────

  async cleanupInvalidTokensBulk(invalidTokens, tokenToUserMap) {
    if (!invalidTokens?.length) return 0;

    const byUser = new Map();
    for (const token of invalidTokens) {
      const uid = tokenToUserMap.get(token);
      if (!uid) continue;
      if (!byUser.has(uid)) byUser.set(uid, []);
      byUser.get(uid).push(token);
    }

    await Promise.all(
      [...byUser].map(([uid, tokens]) =>
        User.updateOne({ _id: uid }, { $pull: { fcmToken: { $in: tokens } } })
      )
    );
    return [...byUser.values()].reduce((n, t) => n + t.length, 0);
  }

  // ── FCM core ─────────────────────────────────────────────────────────────

  /**
   * Push to a set of users. Honors NotificationPreference (push switch,
   * category, quiet hours), supports multiple tokens per user, prunes dead tokens.
   * `urgent` bypasses quiet hours; `skipOnlineUsers` skips users with a live socket.
   */
  async sendFcmToUsers({
    userIds,
    title,
    body,
    message, // alias for body
    type = 'general',
    data = {},
    skipOnlineUsers = false,
    urgent = false,
  }) {
    const report = { attempted: 0, success: 0, failure: 0, invalidTokens: [], skipped: [], reason: null };

    if (!admin.apps?.length) {
      report.reason = 'firebase-admin not initialized';
      console.warn('[notif/fcm]', report.reason);
      return report;
    }
    if (!userIds?.length) {
      report.reason = 'no recipients';
      return report;
    }

    const users = await User.find({ _id: { $in: userIds }, isActive: true })
      .select('_id fcmToken isOnline')
      .lean();

    const prefs = await NotificationPreference.find({ user: { $in: users.map((u) => u._id) } })
      .select('user pushEnabled categories quietHours')
      .lean();
    const prefByUser = new Map(prefs.map((p) => [p.user.toString(), p]));

    const tokenToUser = new Map();

    for (const u of users) {
      const uid = u._id.toString();

      const reason = blockReason(prefByUser.get(uid), type, { urgent });
      if (reason) {
        report.skipped.push({ userId: uid, reason });
        continue;
      }
      // `isOnline` is what the socket layer actually persists.
      if (skipOnlineUsers && u.isOnline === true) {
        report.skipped.push({ userId: uid, reason: 'online (live socket)' });
        continue;
      }
      const tokens = normalizeTokens(u.fcmToken);
      if (!tokens.length) {
        report.skipped.push({ userId: uid, reason: 'no fcmToken' });
        continue;
      }
      for (const t of tokens) tokenToUser.set(t, uid);
    }

    const allTokens = [...tokenToUser.keys()];
    if (!allTokens.length) {
      report.reason = 'no tokens available';
      return report;
    }
    report.attempted = allTokens.length;

    const finalBody = body ?? message ?? '';
    for (const tokens of chunk(allTokens, BATCH_SIZE)) {
      try {
        const resp = await admin
          .messaging()
          .sendEachForMulticast(buildFcmMessage({ tokens, title, body: finalBody, data: { ...data, type } }));
        report.success += resp.successCount;
        report.failure += resp.failureCount;
        for (const t of extractInvalidTokens(tokens, resp.responses)) {
          report.invalidTokens.push({ userId: tokenToUser.get(t), token: t });
        }
      } catch (err) {
        console.error('[notif/fcm] chunk failed:', err.message);
        report.failure += tokens.length;
      }
    }

    if (report.invalidTokens.length) {
      try {
        await this.cleanupInvalidTokensBulk(report.invalidTokens.map((t) => t.token), tokenToUser);
      } catch (e) {
        console.warn('[notif/fcm] failed to prune invalid tokens:', e.message);
      }
    }
    return report;
  }

  async sendPushToUser(userId, payload) {
    const user = await User.findById(userId).select('_id isActive').lean();
    if (!user || user.isActive === false) return { success: false, reason: 'user_not_found' };

    const report = await this.sendFcmToUsers({
      userIds: [userId],
      title: payload.title,
      body: payload.body,
      type: payload.data?.type || 'general',
      data: payload.data,
      urgent: payload.urgent === true,
    });

    return {
      success: report.success > 0,
      successCount: report.success,
      failureCount: report.failure,
      totalTokens: report.attempted,
      reason: report.reason || report.skipped[0]?.reason,
    };
  }

  /** Raw-token multicast (legacy). No preference checks. */
  async sendBulkNotifications(tokens, payload, tokenToUserMap = new Map()) {
    if (!tokens?.length) return { successCount: 0, failureCount: 0, invalidTokensCleaned: 0 };

    let successCount = 0;
    let failureCount = 0;
    const invalid = [];

    for (const tokenChunk of chunk(tokens, BATCH_SIZE)) {
      const resp = await admin.messaging().sendEachForMulticast(
        buildFcmMessage({ tokens: tokenChunk, title: payload.title, body: payload.body, data: payload.data })
      );
      successCount += resp.successCount;
      failureCount += resp.failureCount;
      invalid.push(...extractInvalidTokens(tokenChunk, resp.responses));
    }

    const invalidTokensCleaned = await this.cleanupInvalidTokensBulk(invalid, tokenToUserMap);
    return { successCount, failureCount, invalidTokensCleaned };
  }

  // ── Socket (lazy require avoids a circular import) ──────────────────────

  _emitSocket(notifications, label) {
    try {
      const socketSvc = require('../socket/notification');
      const reports = notifications.map((n) =>
        socketSvc.sendNotification({ userIds: [n.user], roles: [], notification: n.toObject?.() ?? n })
      );
      return {
        delivered: reports.some((r) => r?.delivered),
        listenerTotal: reports.reduce((t, r) => t + (r?.listenerTotal || 0), 0),
        reports,
      };
    } catch (err) {
      console.error(`[notif/socket] ${label} emit failed:`, err.message);
      return { error: err.message };
    }
  }

  // ── High-level: persist + socket + push ─────────────────────────────────

  async createNotificationDirect(payload, actor, opts = {}) {
    const { userIds = [], roles = [], title, message, type = 'general', link, meta = {}, isGlobal = false } = payload;
    const { skipFcm = false, skipSocket = false, urgent = false } = opts;

    const orgId = actor?.organization?._id || actor?.organization || payload.organization || null;
    const targets = new Map();
    for (const id of userIds) {
      const uid = id.toString();
      targets.set(uid, { userId: uid, role: null, isGlobal });
    }
    if (roles.length) {
      for (const r of await this.resolveRecipientsForRoles(roles, orgId)) {
        const uid = r.userId.toString();
        if (!targets.has(uid)) targets.set(uid, { userId: uid, role: r.role, isGlobal: r.isGlobal || isGlobal });
      }
    }
    if (!targets.size) return { docs: [], recipientIds: [], fcm: null };

    const base = { title, message, type, link, meta, createdBy: actor?._id, organization: orgId };
    const docs = [...targets.values()].map((t) => ({ ...base, user: t.userId, role: t.role, isGlobal: t.isGlobal }));
    const inserted = await Notification.insertMany(docs);
    const recipientIds = [...targets.keys()];

    const socket = skipSocket ? null : this._emitSocket(inserted, 'direct');

    let fcm = null;
    if (!skipFcm) {
      try {
        fcm = await this.sendFcmToUsers({
          userIds: recipientIds,
          title,
          body: message,
          type,
          data: { ...meta, type, link: link ?? '', notificationId: String(inserted[0]?._id ?? '') },
          urgent,
        });
      } catch (err) {
        console.error('[notif/fcm] unexpected failure:', err.message);
        fcm = { error: err.message };
      }
    }

    return { docs: inserted, recipientIds, socket, fcm };
  }

  /** Single-recipient entry point used by the domain helpers. */
  async sendNotification(userId, payload = {}) {
    if (!userId) return { success: false, reason: 'no_user' };

    const data = payload.data || {};
    const type = data.type || payload.type || 'general';

    const result = await this.createNotificationDirect(
      {
        userIds: [userId],
        title: payload.title || 'Notification',
        message: payload.message ?? payload.body ?? '',
        type,
        link: payload.link ?? data.link,
        meta: data,
      },
      null,
      { urgent: payload.urgent === true || type === 'incoming_call' }
    );

    const fcm = result.fcm || {};
    return {
      success: fcm.success > 0,
      successCount: fcm.success || 0,
      failureCount: fcm.failure || 0,
      totalTokens: fcm.attempted || 0,
      reason: fcm.reason || fcm.skipped?.[0]?.reason,
      notification: result.docs[0] || null,
      socket: result.socket,
    };
  }

  async sendRoleBasedNotification({
    title,
    message,
    type = 'info',
    targetRoles = [],
    targetUsers = [],
    meta = {},
    createdBy,
    isGlobal = false,
    organization = null,
  }) {
    if (!createdBy) throw new Error('sendRoleBasedNotification: createdBy is required');

    let orgId = organization;
    if (!orgId) {
      const creator = await User.findById(createdBy).select('organization').lean();
      orgId = creator?.organization || null;
    }
    const orgFilter = orgId ? { organization: orgId } : {};

    const rows = [];
    const seen = new Set();
    const add = (u, extra = {}) => {
      const id = toStr(u._id);
      if (seen.has(id)) return;
      seen.add(id);
      rows.push({ title, message, type, user: u._id, role: null, isGlobal, meta, createdBy, organization: orgId, ...extra });
    };

    if (targetUsers?.length) {
      (await User.find({ _id: { $in: targetUsers }, ...orgFilter }).select('_id role').lean()).forEach((u) => add(u));
    }

    if (targetRoles?.length) {
      if (targetRoles.includes('all')) {
        for await (const u of User.find({ isActive: true, ...orgFilter }).select('_id role').lean().cursor()) {
          add(u, { isGlobal: true });
        }
      } else {
        (await User.find({ role: { $in: targetRoles }, isActive: true, ...orgFilter }).select('_id role').lean()).forEach((u) => add(u));
      }
    }

    const inserted = [];
    for (const batch of chunk(rows, BATCH_SIZE)) {
      inserted.push(...(await Notification.insertMany(batch, { ordered: false })));
    }

    const recipientIds = [...seen];
    let socket = null;
    let fcm = null;

    if (recipientIds.length) {
      socket = this._emitSocket(inserted, 'role');
      try {
        fcm = await this.sendFcmToUsers({
          userIds: recipientIds,
          title,
          body: message,
          type,
          data: { type, ...flattenData(meta) },
        });
      } catch (err) {
        console.error('[notif/fcm] role push failed:', err.message);
        fcm = { error: err.message };
      }
    }

    return { count: inserted.length, recipientIds, socket, fcm };
  }

  // ── Domain: calls ───────────────────────────────────────────────────────

  async sendCallNotification({
    callerId,
    receiverId,
    callId,
    roomId,
    callType = 'audio',
    notificationType,
    actionBy = null,
    reason = '',
    metadata = {},
  }) {
    if (toStr(callerId) === toStr(receiverId)) return { success: false, reason: 'self_call' };

    const [caller, receiver] = await Promise.all([
      User.findById(callerId).select('firstName lastName profilePicture'),
      User.findById(receiverId).select('firstName lastName'),
    ]);
    if (!caller || !receiver) throw new Error('User not found');

    const callerName = fullName(caller, 'Unknown');
    const receiverName = fullName(receiver, 'User');

    const template = CALL_TEMPLATES[notificationType] || (() => ({ title: '📞 Call Update', body: 'Call status updated' }));
    const { title, body } = template({ callType, callerName, receiverName, reason });

    const actionField = { call_declined: 'declinedBy', call_ended: 'endedBy', call_missed: 'missedBy' }[notificationType];

    return this.sendNotification(receiverId, {
      title,
      body,
      imageUrl: caller.profilePicture || null,
      urgent: notificationType === 'incoming_call',
      data: {
        type: notificationType,
        callId: toStr(callId),
        roomId: toStr(roomId),
        callerId: toStr(callerId),
        callerName,
        receiverId: toStr(receiverId),
        receiverName,
        callType,
        reason,
        metadata: JSON.stringify(metadata),
        timestamp: new Date().toISOString(),
        click_action: 'FLUTTER_NOTIFICATION_CLICK',
        ...(actionBy && { actionBy: toStr(actionBy) }),
        ...(actionField && actionBy && { [actionField]: toStr(actionBy) }),
      },
    });
  }

  // ── Domain: employee interactions ───────────────────────────────────────

  async sendEmployeeInteractionNotification({ senderId, receiverId, interactionType, message = '', metadata = {} }) {
    if (toStr(senderId) === toStr(receiverId)) return { success: false, reason: 'self_interaction' };

    const [sender, receiver] = await Promise.all([
      User.findById(senderId).select('firstName lastName profilePicture'),
      User.findById(receiverId).select('_id'),
    ]);
    if (!sender || !receiver) throw new Error('User not found');

    const senderName = fullName(sender, 'Someone');
    const template =
      INTERACTION_TEMPLATES[interactionType] ||
      (() => ({ title: '📱 New Activity', body: `${senderName} interacted with your profile`, action: 'VIEW_PROFILE' }));
    const { title, body, action } = template(senderName, message);

    return this.sendNotification(receiverId, {
      title,
      body,
      imageUrl: sender.profilePicture || null,
      data: {
        type: 'employee_interaction',
        interactionType,
        senderId: toStr(senderId),
        senderName,
        receiverId: toStr(receiverId),
        action,
        metadata: JSON.stringify(metadata),
        timestamp: new Date().toISOString(),
        click_action: 'FLUTTER_NOTIFICATION_CLICK',
      },
    });
  }

  // ── Interaction logging & queries ───────────────────────────────────────

  logEmployeeInteraction({ senderId, receiverId, interactionType, notificationSent = false, metadata = {} }) {
    return EmployeeInteraction.create({ senderId, receiverId, interactionType, notificationSent, metadata });
  }

  getUserInteractions(userId, { limit = 50, offset = 0, interactionType, startDate, endDate } = {}) {
    const query = { $or: [{ senderId: userId }, { receiverId: userId }] };
    if (interactionType) query.interactionType = interactionType;
    if (startDate || endDate) {
      query.createdAt = {
        ...(startDate && { $gte: new Date(startDate) }),
        ...(endDate && { $lte: new Date(endDate) }),
      };
    }

    return EmployeeInteraction.find(query)
      .sort({ createdAt: -1 })
      .skip(parseInt(offset, 10))
      .limit(parseInt(limit, 10))
      .populate('senderId', 'firstName lastName profilePicture')
      .populate('receiverId', 'firstName lastName profilePicture')
      .lean();
  }

  async getInteractionStats(userId) {
    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const receiverId = new mongoose.Types.ObjectId(userId);

    const [stats, totalInteractions] = await Promise.all([
      EmployeeInteraction.aggregate([
        { $match: { receiverId, createdAt: { $gte: since } } },
        { $group: { _id: '$interactionType', count: { $sum: 1 } } },
      ]),
      EmployeeInteraction.countDocuments({ receiverId }),
    ]);

    return { last30Days: Object.fromEntries(stats.map((s) => [s._id, s.count])), totalInteractions };
  }

  // ── RBAC ────────────────────────────────────────────────────────────────

  buildVisibilityFilter(user) {
    const rawId = user._id ? (user._id._id || user._id) : null;
    const userId = rawId ? rawId.toString() : '';
    const userObjId = rawId && mongoose.Types.ObjectId.isValid(rawId) ? new mongoose.Types.ObjectId(rawId) : null;
    const role = normalizeRoleName(user.role);
    const orgId = user.organization?._id || user.organization || null;

    if (role === 'platform_superadmin' || role === 'platform_admin') {
      return { deleted: false };
    }

    const orgFilter = orgId ? { organization: orgId } : {};

    if (role === ACCESS_ROLES.SUPER_ADMIN) {
      return {
        deleted: false,
        ...orgFilter,
        $or: [
          ...(userObjId ? [{ user: userObjId }] : []),
          { user: userId },
          { isGlobal: true },
          { user: null },
        ],
      };
    }

    // Own tier is covered by `user: userId`; role-wide entries only apply when not tied to a specific user.
    const visible = this._visibleRoles(role).filter((r) => r !== role);
    return {
      deleted: false,
      ...orgFilter,
      $or: [
        ...(userObjId ? [{ user: userObjId }] : []),
        { user: userId },
        { isGlobal: true },
        ...visible.map((r) => ({ role: r, user: null })),
      ],
    };
  }

  canUserActOnNotification(user, notification) {
    const role = normalizeRoleName(user.role);
    if (role === 'platform_superadmin' || role === 'platform_admin') return true;
    const userOrg = (user.organization?._id || user.organization || '').toString();
    const notifOrg = (notification.organization?._id || notification.organization || '').toString();
    if (userOrg && notifOrg && userOrg !== notifOrg) return false;
    if (role === ACCESS_ROLES.SUPER_ADMIN) {
      return !notification.user || notification.user.toString() === user._id.toString() || Boolean(notification.isGlobal);
    }
    if (notification.user && notification.user.toString() === user._id.toString()) return true;
    if (notification.isGlobal) return true;
    return !notification.user && !!notification.role && this._visibleRoles(role).includes(notification.role);
  }

  /** Roles whose role-targeted notifications a given role may see/act on (own tier and below, plus 'all'). */
  _visibleRoles(role) {
    const { HR_ADMIN, MANAGER, TEAM_LEAD, EMPLOYEE } = ACCESS_ROLES;
    const tiers = { [HR_ADMIN]: [HR_ADMIN, MANAGER, TEAM_LEAD, EMPLOYEE], [MANAGER]: [MANAGER, TEAM_LEAD, EMPLOYEE], [TEAM_LEAD]: [TEAM_LEAD, EMPLOYEE], [EMPLOYEE]: [EMPLOYEE] };
    return tiers[role] ? [...tiers[role], 'all'] : [];
  }

  async resolveRecipientsForRoles(roles, organization = null) {
    const recipients = [];
    const orgFilter = organization ? { organization } : {};
    if (roles.includes('all')) {
      const users = await User.find({ isActive: true, ...orgFilter }).select('_id').lean();
      recipients.push(...users.map((u) => ({ userId: u._id, role: 'all', isGlobal: true })));
    }
    const specific = roles.filter((r) => r !== 'all');
    if (specific.length) {
      const users = await User.find({ role: { $in: specific }, isActive: true, ...orgFilter }).select('_id role').lean();
      recipients.push(...users.map((u) => ({ userId: u._id, role: u.role })));
    }
    return recipients;
  }

  validateNotificationTargets(actorRole, targetRoles) {
    const allowed = NOTIFICATION_TARGET_MATRIX[normalizeRoleName(actorRole)] || [];
    const unauthorized = targetRoles.filter((r) => !allowed.includes(r));
    return { allowed: unauthorized.length === 0, unauthorized };
  }
}

module.exports = new NotificationService();
module.exports.NotificationService = NotificationService; // for tests / DI
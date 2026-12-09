// models/Session.js
const mongoose = require('mongoose');

const sessionSchema = new mongoose.Schema(
  {
    organization: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      index: true,
    },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    sessionId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    deviceId: {
      type: String,
      required: true,
      index: true,
    },
    fcmToken: { type: String, default: null },
    userAgent: { type: String, default: null },
    ip: { type: String, default: null },
    platform: {
      type: String,
      enum: ['android', 'ios', 'web', 'unknown'],
      default: 'unknown',
    },
    deviceLabel: { type: String, default: null }, // "Pixel 7", "Chrome on Mac"
    createdAt: { type: Date, default: Date.now },
    lastActiveAt: { type: Date, default: Date.now },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
    revokedReason: {
      type: String,
      enum: [
        null,
        'logout',
        'password_change',
        'password_reset',
        'admin_reset',
        'replaced',
        'user_revoked',
        'user_revoked_all',
        'expired',
        'resigned',
        'deactivated',
      ],
      default: null,
    },
    revokedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  { timestamps: true }
);

// TTL — Mongo auto-deletes expired sessions (keeps DB small).
// Note: we still filter by revokedAt/expiresAt in queries; TTL is just cleanup.
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
sessionSchema.index({ user: 1, revokedAt: 1, expiresAt: 1 });

// Convenience static — revoke every active session for a user.
sessionSchema.statics.revokeAllForUser = async function (
  userId,
  { reason, exceptSessionId = null, revokedBy = null } = {}
) {
  const filter = { user: userId, revokedAt: null };
  if (exceptSessionId) filter.sessionId = { $ne: exceptSessionId };

  const now = new Date();
  const result = await this.updateMany(filter, {
    $set: {
      revokedAt: now,
      revokedReason: reason || 'user_revoked_all',
      revokedBy,
    },
  });
  return result.modifiedCount;
};

module.exports = mongoose.model('Session', sessionSchema);
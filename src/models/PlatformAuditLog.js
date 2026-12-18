// src/models/PlatformAuditLog.js
const mongoose = require('mongoose');

const platformAuditLogSchema = new mongoose.Schema(
  {
    actor: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    action: {
      type: String,
      required: true,
      enum: [
        'SUSPEND_ORGANIZATION',
        'ACTIVATE_ORGANIZATION',
        'EXTEND_TRIAL',
        'CHANGE_PLAN',
        'OVERRIDE_LIMITS',
        'CREATE_PLAN',
        'UPDATE_PLAN',
        'DELETE_PLAN',
        'RECORD_PAYMENT',
        'CANCEL_SUBSCRIPTION',
        'RESOLVE_TICKET',
        'UPDATE_EMPLOYEE',
      ],
    },
    targetOrganization: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      default: null,
    },
    targetEntityId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
    targetEntityModel: {
      type: String,
      default: null,
    },
    summary: {
      type: String,
      required: true,
      trim: true,
    },
    details: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    ip: {
      type: String,
      default: null,
    },
  },
  { timestamps: true }
);

platformAuditLogSchema.index({ createdAt: -1 });
platformAuditLogSchema.index({ targetOrganization: 1 });
platformAuditLogSchema.index({ action: 1 });

module.exports = mongoose.model('PlatformAuditLog', platformAuditLogSchema);

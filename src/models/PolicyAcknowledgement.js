// models/PolicyAcknowledgement.js
const mongoose = require('mongoose');

const policyAcknowledgementSchema = new mongoose.Schema(
  {
    organization: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      index: true,
    },
    policy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'CompanyPolicy',
      required: true,
    },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    employeeId: {
      type: String,
      trim: true,
      default: '',
    },
    policyVersion: {
      type: String,
      required: true,
      trim: true,
    },
    acknowledgedAt: {
      type: Date,
      default: Date.now,
      index: true,
    },
    ipAddress: {
      type: String,
      default: '',
    },
    userAgent: {
      type: String,
      default: '',
    },
    comments: {
      type: String,
      default: '',
    },
  },
  {
    timestamps: true,
  }
);

policyAcknowledgementSchema.index({ policy: 1, user: 1, policyVersion: 1 }, { unique: true });
policyAcknowledgementSchema.index({ user: 1, acknowledgedAt: -1 });

module.exports = mongoose.model('PolicyAcknowledgement', policyAcknowledgementSchema);

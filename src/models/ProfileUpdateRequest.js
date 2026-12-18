const mongoose = require('mongoose');

const profileUpdateRequestSchema = new mongoose.Schema(
  {
    organization: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      index: true,
    },
    employee: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    requestedChanges: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
    previousValues: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    status: {
      type: String,
      enum: ['pending', 'approved', 'rejected'],
      default: 'pending',
      index: true,
    },
    reviewedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    reviewedAt: {
      type: Date,
      default: null,
    },
    reviewRemarks: {
      type: String,
      default: null,
      trim: true,
    },
    requestType: {
      type: String,
      default: 'profile_update_request',
      index: true,
    },
  },
  { timestamps: true }
);

profileUpdateRequestSchema.index({ organization: 1, status: 1, createdAt: -1 });

module.exports = mongoose.model('ProfileUpdateRequest', profileUpdateRequestSchema, 'profilelogs');

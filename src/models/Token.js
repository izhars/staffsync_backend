const mongoose = require('mongoose');

const tokenSchema = new mongoose.Schema(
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
    },

    token: {
      type: String,
      required: true,
    },

    role: {
      type: String,
      required: true, // employee | manager | hr | superadmin
    },

    tokenType: {
      type: String,
      enum: ['employee', 'manager', 'hr', 'superadmin'],
      required: true,
    },

    issuedAt: {
      type: Date,
      required: true,
    },

    expiresAt: {
      type: Date,
      required: true,
    },
  },
  { timestamps: true }
);

// ⚡ One active token per user
tokenSchema.index({ user: 1 }, { unique: true });
tokenSchema.index({ organization: 1, role: 1 });

module.exports = mongoose.model('Token', tokenSchema);

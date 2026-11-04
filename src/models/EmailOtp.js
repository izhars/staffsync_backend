// models/EmailOtp.js
const mongoose = require('mongoose');

const schema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    codeHash: { type: String, required: true, select: false },
    purpose: { type: String, enum: ['login', 'enable', 'disable'], required: true },
    expiresAt: { type: Date, required: true },
    consumedAt: { type: Date, default: null },
    attempts: { type: Number, default: 0 },
    ticketId: { type: String, default: null, index: true },
  },
  { timestamps: true }
);

schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 }); // auto-cleanup

module.exports = mongoose.model('EmailOtp', schema);
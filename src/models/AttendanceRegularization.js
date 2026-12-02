// src/models/AttendanceRegularization.js
const mongoose = require('mongoose');

const attendanceRegularizationSchema = new mongoose.Schema(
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
    date: {
      type: Date,
      required: true,
      index: true,
    },
    requestedCheckIn: {
      type: Date,
      required: true,
    },
    requestedCheckOut: {
      type: Date,
      default: null,
    },
    originalCheckIn: {
      type: Date,
      default: null,
    },
    originalCheckOut: {
      type: Date,
      default: null,
    },
    requestedFields: {
      checkIn: { type: Boolean, default: false },
      checkOut: { type: Boolean, default: false },
    },
    reason: {
      type: String,
      required: true,
      trim: true,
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
    attendance: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Attendance',
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

// Prevent duplicate pending regularization requests for same employee and date
attendanceRegularizationSchema.index(
  { employee: 1, date: 1, status: 1 }
);

module.exports = mongoose.model(
  'AttendanceRegularization',
  attendanceRegularizationSchema
);

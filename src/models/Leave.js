const mongoose = require('mongoose');

const leaveSchema = new mongoose.Schema({
  organization: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Organization',
    index: true,
  },
  employee: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  leaveType: {
    type: String,
    enum: ['casual', 'combo'],   // ← trimmed
    required: true,
  },

  // 👇 Added for full-day or half-day selection
  leaveDuration: {
    type: String,
    enum: ['full', 'half'],
    default: 'full',
    required: true
  },

  // 👇 Only required if leaveDuration is 'half'
  halfDayType: {
    type: String,
    enum: ['first_half', 'second_half', null],
    default: null
  },

  startDate: { type: Date, required: true },
  endDate: { type: Date, required: true },
  totalDays: { type: Number, required: true },

  reason: { type: String, required: true, trim: true },

  status: {
    type: String,
    enum: ['pending', 'approved', 'rejected', 'cancelled'],
    default: 'pending',
    index: true
  },

  cancelledBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  cancellationReason: String,

  approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  approvedAt: Date,
  rejectionReason: String,

  // Smart Leave Approval & Attendance Sync fields
  approvalDeadline: { type: Date, default: null, index: true },
  balanceDeducted: { type: Boolean, default: false },
  attendanceConflict: {
    hasConflict: { type: Boolean, default: false },
    reason: { type: String, default: '' },
    detectedAt: { type: Date, default: null },
    punchedInAt: { type: Date, default: null },
  },
  reconciledAt: { type: Date, default: null },
  reconciledAction: { type: String, default: '' },
  auditLogs: [
    {
      action: { type: String, required: true },
      performedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      performedByName: { type: String, default: '' },
      previousStatus: { type: String, default: '' },
      newStatus: { type: String, default: '' },
      attendanceStatusApplied: { type: String, default: '' },
      remarks: { type: String, default: '' },
      details: { type: String, default: '' },
      performedAt: { type: Date, default: Date.now },
      _id: false,
    },
  ],

  documents: [
    {
      fileName: String,
      fileUrl: String
    }
  ],

  appliedOn: { type: Date, default: Date.now }
}, {
  timestamps: true
});

// ✅ Validate end date is after start date
leaveSchema.pre('validate', function (next) {
  if (this.endDate < this.startDate) {
    return next(new Error('End date must be after start date'));
  }

  // ✅ Half-day validation
  if (this.leaveDuration === 'half') {
    if (!this.halfDayType) {
      return next(new Error('Half day type (first_half or second_half) is required for half-day leave'));
    }
    this.totalDays = 0.5;
  }

  next();
});

// Compound multi-tenant indexes
leaveSchema.index({ organization: 1, employee: 1, status: 1 });
leaveSchema.index({ organization: 1, startDate: 1, endDate: 1 });
leaveSchema.index({ organization: 1, status: 1, createdAt: -1 });

module.exports = mongoose.model('Leave', leaveSchema);

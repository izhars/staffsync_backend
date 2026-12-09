// models/Resignation.js
const mongoose = require('mongoose');

const CLEARANCE_DEPARTMENTS = ['HR', 'IT', 'Finance', 'Reporting Manager', 'Admin'];

const supportingDocSchema = new mongoose.Schema(
  {
    fileName: { type: String, required: true, trim: true },
    storageBucket: { type: String, default: 'staffsync-exit-docs' },
    storagePath: { type: String, required: true },
    mimeType: { type: String, default: 'application/octet-stream' },
    fileSize: { type: Number, default: 0 },
    uploadedAt: { type: Date, default: Date.now },
  },
  { _id: true }
);

const noticeHistorySchema = new mongoose.Schema(
  {
    action: { type: String, required: true, trim: true },
    mode: {
      type: String,
      enum: ['standard', 'early_release', 'waiver', 'buyout'],
      default: 'standard',
    },
    previousLwd: { type: Date, default: null },
    newLwd: { type: Date, default: null },
    waivedDays: { type: Number, default: 0 },
    buyoutDays: { type: Number, default: 0 },
    buyoutAmount: { type: Number, default: 0 },
    remarks: { type: String, trim: true, default: '' },
    performedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    performedByName: { type: String, default: '' },
    performedAt: { type: Date, default: Date.now },
  },
  { _id: true }
);

const clearanceItemSchema = new mongoose.Schema(
  {
    department: {
      type: String,
      enum: CLEARANCE_DEPARTMENTS,
      required: true,
    },
    status: {
      type: String,
      enum: ['Pending', 'Cleared', 'Not Applicable'],
      default: 'Pending',
    },
    remarks: { type: String, trim: true, default: '' },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    updatedByName: { type: String, default: '' },
    updatedAt: { type: Date, default: null },
  },
  { _id: false }
);

const auditEntrySchema = new mongoose.Schema(
  {
    action: { type: String, required: true, trim: true },
    category: {
      type: String,
      enum: ['resignation', 'notice_period', 'clearance', 'settlement', 'document', 'deactivation'],
      default: 'resignation',
    },
    details: { type: String, trim: true, default: '' },
    previousValue: { type: mongoose.Schema.Types.Mixed, default: null },
    newValue: { type: mongoose.Schema.Types.Mixed, default: null },
    performedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    performedByName: { type: String, default: '' },
    performedByRole: { type: String, default: '' },
    performedAt: { type: Date, default: Date.now },
  },
  { _id: true }
);

const resignationSchema = new mongoose.Schema(
  {
    organization: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
      index: true,
    },
    employee: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    employeeCode: { type: String, trim: true, default: '' },
    employeeName: { type: String, trim: true, default: '' },
    employeeEmail: { type: String, trim: true, default: '' },
    department: { type: mongoose.Schema.Types.ObjectId, ref: 'Department', default: null },
    departmentName: { type: String, trim: true, default: '' },
    designation: { type: String, trim: true, default: '' },
    reportingManager: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },

    resignationDate: { type: Date, required: true, default: Date.now },
    proposedLastWorkingDate: { type: Date, required: true },
    approvedLastWorkingDate: { type: Date, default: null },
    effectiveLastWorkingDate: { type: Date, default: null },

    reason: { type: String, required: true, trim: true },
    remarks: { type: String, trim: true, default: '' },
    hrRemarks: { type: String, trim: true, default: '' },
    rejectionReason: { type: String, trim: true, default: '' },

    supportingDocuments: {
      type: [supportingDocSchema],
      default: [],
    },

    status: {
      type: String,
      enum: ['Pending Approval', 'Approved', 'Notice Period', 'Rejected', 'Withdrawn', 'Completed'],
      default: 'Pending Approval',
      index: true,
    },

    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    reviewedByName: { type: String, default: '' },
    reviewedAt: { type: Date, default: null },

    noticePeriod: {
      policyDays: { type: Number, default: 30, min: 0 },
      expectedEndDate: { type: Date, default: null },
      mode: {
        type: String,
        enum: ['standard', 'early_release', 'waiver', 'buyout'],
        default: 'standard',
      },
      adjustedDays: { type: Number, default: 30, min: 0 },
      waivedDays: { type: Number, default: 0, min: 0 },
      buyoutDays: { type: Number, default: 0, min: 0 },
      buyoutAmount: { type: Number, default: 0, min: 0 },
      earlyReleaseRequested: { type: Boolean, default: false },
      earlyReleaseDate: { type: Date, default: null },
      hrApproved: { type: Boolean, default: false },
      approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      approvedAt: { type: Date, default: null },
      remarks: { type: String, trim: true, default: '' },
      history: { type: [noticeHistorySchema], default: [] },
    },

    clearances: {
      type: [clearanceItemSchema],
      default: () => CLEARANCE_DEPARTMENTS.map((dept) => ({
        department: dept,
        status: 'Pending',
        remarks: '',
      })),
    },

    settlement: {
      status: {
        type: String,
        enum: ['Draft', 'Pending Approval', 'Approved', 'Paid'],
        default: 'Draft',
      },
      workingDaysInExitMonth: { type: Number, default: 0 },
      payableDaysInExitMonth: { type: Number, default: 0 },
      pendingSalary: { type: Number, default: 0 },
      leaveEncashmentDays: { type: Number, default: 0 },
      leaveEncashmentAmount: { type: Number, default: 0 },
      reimbursements: { type: Number, default: 0 },
      bonusOrIncentives: { type: Number, default: 0 },
      advances: { type: Number, default: 0 },
      deductions: { type: Number, default: 0 },
      noticePeriodRecovery: { type: Number, default: 0 },
      taxDeduction: { type: Number, default: 0 },
      grossEarnings: { type: Number, default: 0 },
      totalDeductions: { type: Number, default: 0 },
      netPayable: { type: Number, default: 0 },
      notes: { type: String, trim: true, default: '' },
      calculatedAt: { type: Date, default: null },
      calculatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      approvedAt: { type: Date, default: null },
      approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      approvedByName: { type: String, default: '' },
      paidAt: { type: Date, default: null },
      paymentReference: { type: String, trim: true, default: '' },
    },

    exitDocuments: {
      referenceNumber: { type: String, default: '' },
      relievingLetterGeneratedAt: { type: Date, default: null },
      experienceLetterGeneratedAt: { type: Date, default: null },
      fnfStatementGeneratedAt: { type: Date, default: null },
      clearanceReportGeneratedAt: { type: Date, default: null },
    },

    deactivation: {
      isDeactivated: { type: Boolean, default: false, index: true },
      deactivatedAt: { type: Date, default: null },
      deactivatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      deactivatedByName: { type: String, default: '' },
      sessionsRevoked: { type: Number, default: 0 },
      reason: { type: String, default: '' },
    },

    auditTrail: {
      type: [auditEntrySchema],
      default: [],
    },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

resignationSchema.index({ organization: 1, status: 1, createdAt: -1 });
resignationSchema.index({ organization: 1, employee: 1, createdAt: -1 });
resignationSchema.index({ organization: 1, reportingManager: 1, status: 1 });

module.exports = mongoose.model('Resignation', resignationSchema);
module.exports.CLEARANCE_DEPARTMENTS = CLEARANCE_DEPARTMENTS;

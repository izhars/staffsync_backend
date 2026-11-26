// models/Payroll.js
const mongoose = require('mongoose');

const payrollSchema = new mongoose.Schema({
  organization: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Organization',
    index: true,
  },
  employee: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },

  month: { type: Number, required: true, min: 1, max: 12 },
  year: { type: Number, required: true },

  // ─────────────────────────────────────────────
  // Earnings
  // ─────────────────────────────────────────────
  earnings: {
    basicSalary: { type: Number, required: true, default: 0 },
    hra: { type: Number, default: 0 },
    medical: { type: Number, default: 0 },
    conveyance: { type: Number, default: 0 },
    specialAllowance: { type: Number, default: 0 },
    transport: { type: Number, default: 0 },

    employerEPF: { type: Number, default: 0 },

    bonus: { type: Number, default: 0 },
    overtime: { type: Number, default: 0 },
    other: { type: Number, default: 0 },

    grossSalary: { type: Number, default: 0 },
    costToCompany: { type: Number, default: 0 },
    total: { type: Number, default: 0 },
  },

  // ─────────────────────────────────────────────
  // Deductions
  // ─────────────────────────────────────────────
  deductions: {
    pf: { type: Number, default: 0 },
    benevolentFund: { type: Number, default: 0 },
    gratuity: { type: Number, default: 0 },
    tax: { type: Number, default: 0 },
    pt: { type: Number, default: 0 },
    insurance: { type: Number, default: 0 },
    advance: { type: Number, default: 0 },
    other: { type: Number, default: 0 },

    total: { type: Number, default: 0 },
  },

  // ─────────────────────────────────────────────
  // Attendance snapshot
  // ─────────────────────────────────────────────
  attendance: {
    workDays: { type: Number, default: 0 },
    presentDays: { type: Number, default: 0 },
    absentDays: { type: Number, default: 0 },
    leaveDays: { type: Number, default: 0 },
    halfDays: { type: Number, default: 0 },
    offDays: { type: Number, default: 0 },
    publicHolidays: { type: Number, default: 0 },
    payableDays: { type: Number, default: 0 },

    lateDays: { type: Number, default: 0 },
    totalLateMinutes: { type: Number, default: 0 },
    shortDays: { type: Number, default: 0 },
    totalShortMinutes: { type: Number, default: 0 },
    comboOffDays: { type: Number, default: 0 },
    lateDeduction: { type: Number, default: 0 },

    employedDays: { type: Number, default: 0 },
    calendarDays: { type: Number, default: 0 },
    preJoiningDays: { type: Number, default: 0 },
    postLeavingDays: { type: Number, default: 0 },
    prorationRatio: { type: Number, default: 1 },
    dateOfJoining: { type: Date, default: null },
    dateOfLeaving: { type: Date, default: null },
  },

  reimbursements: {
    linkedIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Reimbursement' }],
    totalAmount: { type: Number, default: 0 },
  },

  approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  approvedOn: Date,

  netSalary: { type: Number, required: true, default: 0 },

  status: {
    type: String,
    enum: ['draft', 'approved', 'processed', 'paid'],
    default: 'draft',
  },

  paidOn: Date,
  paymentMethod: { type: String, enum: ['bank-transfer', 'cash', 'cheque'] },
  transactionId: String,

  generatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  paidBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
}, {
  timestamps: true,
});

payrollSchema.index({ employee: 1, month: 1, year: 1 }, { unique: true });
payrollSchema.index({ organization: 1, month: 1, year: 1 });
payrollSchema.index({ organization: 1, status: 1 });

function round2(n) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function recalc(doc) {
  const e = doc.earnings || {};
  const d = doc.deductions || {};

  const gross =
    (e.basicSalary || 0) + (e.hra || 0) + (e.medical || 0) +
    (e.conveyance || 0) + (e.specialAllowance || 0);

  const totalEarnings = gross +
    (e.bonus || 0) + (e.overtime || 0) + (e.other || 0);

  const ctc = gross + (e.employerEPF || 0);

  const totalDeductions =
    (d.pf || 0) + (d.benevolentFund || 0) + (d.tax || 0) + (d.pt || 0) +
    (d.insurance || 0) + (d.advance || 0) + (d.other || 0);

  const reimbTotal = doc.reimbursements?.totalAmount || 0;

  doc.earnings.grossSalary   = round2(gross);
  doc.earnings.total         = round2(totalEarnings);
  doc.earnings.costToCompany = round2(ctc);
  doc.deductions.total       = round2(totalDeductions);
  doc.netSalary              = round2(totalEarnings + reimbTotal - totalDeductions);
}

payrollSchema.methods.recalculate = function () {
  recalc(this);
  return this;
};

payrollSchema.pre('save', function (next) {
  recalc(this);
  next();
});

payrollSchema.pre('findOneAndUpdate', function (next) {
  const update = this.getUpdate() || {};
  if (
    update.earnings || update.deductions ||
    update.$set?.earnings || update.$set?.deductions
  ) {
    this._recalcAfterUpdate = true;
  }
  next();
});

payrollSchema.post('findOneAndUpdate', async function (doc) {
  if (this._recalcAfterUpdate && doc) {
    recalc(doc);
    await doc.save();
  }
});

payrollSchema.virtual('grossSalary').get(function () {
  return this.earnings?.grossSalary || this.earnings?.total || 0;
});

payrollSchema.virtual('reimbursementTotal').get(function () {
  return this.reimbursements?.totalAmount || 0;
});

payrollSchema.set('toJSON', { virtuals: true });
payrollSchema.set('toObject', { virtuals: true });

module.exports = mongoose.model('Payroll', payrollSchema);
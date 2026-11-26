// models/Reimbursement.js
const mongoose = require('mongoose');

const reimbursementSchema = new mongoose.Schema({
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
  claims: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Expense', // ← changed from ExpenseClaim
  }],
  totalAmount: {
    type: Number,
    required: true,
    min: 0,
  },

  payoutMethod: {
    type: String,
    enum: ['payroll', 'bank-transfer', 'cash'],
    required: true,
  },

  status: {
    type: String,
    enum: ['pending', 'scheduled', 'paid', 'cancelled'],
    default: 'pending',
  },

  payroll: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Payroll',
    default: null,
  },
  month: Number,
  year: Number,

  processedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  paidOn: Date,
  transactionId: String,
  paymentReference: String,
  note: String,
}, { timestamps: true });

reimbursementSchema.index({ employee: 1, status: 1 });
reimbursementSchema.index({ payroll: 1 });
reimbursementSchema.index({ employee: 1, month: 1, year: 1, payoutMethod: 1, status: 1 });

module.exports = mongoose.model('Reimbursement', reimbursementSchema);
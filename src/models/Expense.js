// models/Expense.js
const mongoose = require('mongoose');

const expenseSchema = new mongoose.Schema({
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
  amount: {
    type: Number,
    required: true,
    min: 0,
  },
  description: {
    type: String,
    required: true,
    trim: true,
  },
  category: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'ExpenseCategory',
    required: true,
  },
  date: {
    type: Date,
    required: true,
    default: Date.now,
  },
  currency: {
    type: String,
    default: 'INR',
  },
  receipt: {
    type: String,
    default: null,
  },
  receiptPublicId: {
    type: String,
    default: null,
  },

  // draft → submitted → approved → reimbursed
  //         ↳ rejected → (resubmit) → draft
  status: {
    type: String,
    enum: ['draft', 'submitted', 'approved', 'rejected', 'reimbursed'],
    default: 'draft',
  },

  submittedAt: Date,

  approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  approvedAt: Date,
  approvalComments: String,

  rejectedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  rejectedAt: Date,
  rejectionReason: String,

  hrComments: String,

  // ── Reimbursement bridge (replaces ExpenseClaim) ──
  reimbursement: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Reimbursement',
    default: null,
  },
}, {
  timestamps: true,
});

expenseSchema.index({ employee: 1, status: 1, createdAt: -1 });
expenseSchema.index({ status: 1, submittedAt: -1 });
expenseSchema.index({ reimbursement: 1 });
expenseSchema.index({ organization: 1, status: 1, createdAt: -1 });

module.exports = mongoose.model('Expense', expenseSchema);
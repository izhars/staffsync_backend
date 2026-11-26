// src/models/Ticket.js
const mongoose = require('mongoose');

const TICKET_CATEGORIES = ['Attendance', 'Payroll', 'Leave', 'Technical', 'HR', 'Other'];
const TICKET_PRIORITIES = ['Low', 'Medium', 'High', 'Urgent'];
const TICKET_STATUSES = ['Open', 'In Progress', 'Waiting', 'Resolved', 'Closed', 'Reopened'];

const attachmentSchema = new mongoose.Schema({
  url: { type: String, required: true },
  filename: { type: String },
  originalName: { type: String },
  mimeType: { type: String },
  size: { type: Number },
  publicId: { type: String }
}, { _id: false });

const replySchema = new mongoose.Schema({
  sender: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  message: { type: String, required: true, trim: true },
  attachments: [attachmentSchema],
  isPrivateNote: { type: Boolean, default: false },
  createdAt: { type: Date, default: Date.now }
});

const statusHistorySchema = new mongoose.Schema({
  status: { type: String, enum: TICKET_STATUSES, required: true },
  changedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  notes: { type: String, trim: true },
  changedAt: { type: Date, default: Date.now }
}, { _id: false });

const ticketSchema = new mongoose.Schema({
  organization: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Organization',
    index: true,
  },
  ticketId: {
    type: String,
    unique: true,
    uppercase: true,
    trim: true,
    index: true,
    default: () => {
      const timestamp = Date.now().toString().slice(-4);
      const random = Math.floor(100 + Math.random() * 900);
      return `TIC-${timestamp}-${random}`;
    }
  },
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  subject: {
    type: String,
    required: [true, 'Subject is required'],
    trim: true,
    maxlength: 250
  },
  category: {
    type: String,
    enum: TICKET_CATEGORIES,
    required: [true, 'Category is required'],
    index: true
  },
  priority: {
    type: String,
    enum: TICKET_PRIORITIES,
    default: 'Medium',
    index: true
  },
  status: {
    type: String,
    enum: TICKET_STATUSES,
    default: 'Open',
    index: true
  },
  description: {
    type: String,
    required: [true, 'Description is required'],
    trim: true
  },
  attachments: [attachmentSchema],
  assignedTo: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
    index: true
  },
  assignedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null
  },
  assignedAt: {
    type: Date,
    default: null
  },
  replies: [replySchema],
  statusHistory: [statusHistorySchema],
  resolvedAt: {
    type: Date,
    default: null
  },
  closedAt: {
    type: Date,
    default: null
  },
  reopenedAt: {
    type: Date,
    default: null
  }
}, {
  timestamps: true
});

// Helper pre-save to auto-generate ticketId if missing
ticketSchema.pre('validate', async function (next) {
  if (!this.ticketId) {
    const timestamp = Date.now().toString().slice(-4);
    const random = Math.floor(100 + Math.random() * 900);
    this.ticketId = `TIC-${timestamp}-${random}`;
  }
  next();
});

// Indexes for common queries
ticketSchema.index({ user: 1, createdAt: -1 });
ticketSchema.index({ status: 1, priority: 1, createdAt: -1 });
ticketSchema.index({ organization: 1, status: 1, createdAt: -1 });

module.exports = mongoose.model('Ticket', ticketSchema);
module.exports.TICKET_CATEGORIES = TICKET_CATEGORIES;
module.exports.TICKET_PRIORITIES = TICKET_PRIORITIES;
module.exports.TICKET_STATUSES = TICKET_STATUSES;

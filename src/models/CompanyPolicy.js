// models/CompanyPolicy.js
const mongoose = require('mongoose');

const POLICY_CATEGORIES = [
  'attendance',
  'leave',
  'payroll',
  'reimbursement',
  'code_of_conduct',
  'it_security',
  'employment',
  'wfh',
  'general',
];

const versionHistorySchema = new mongoose.Schema(
  {
    version: { type: String, required: true },
    documentUrl: { type: String, required: true },
    documentPublicId: { type: String, default: '' },
    documentName: { type: String, default: '' },
    fileSize: { type: Number, default: 0 },
    mimeType: { type: String, default: 'application/pdf' },
    summaryOfChanges: { type: String, default: '' },
    effectiveDate: { type: Date, default: Date.now },
    publishedAt: { type: Date, default: Date.now },
    publishedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { _id: true, timestamps: true }
);

const companyPolicySchema = new mongoose.Schema(
  {
    organization: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      index: true,
    },
    title: {
      type: String,
      required: [true, 'Policy title is required'],
      trim: true,
      maxlength: 200,
      index: true,
    },
    description: {
      type: String,
      trim: true,
      default: '',
    },
    category: {
      type: String,
      required: [true, 'Category is required'],
      enum: POLICY_CATEGORIES,
      index: true,
    },
    documentUrl: {
      type: String,
      default: '',
    },
    documentPublicId: {
      type: String,
      default: '',
    },
    documentName: {
      type: String,
      default: '',
    },
    fileSize: {
      type: Number,
      default: 0,
    },
    mimeType: {
      type: String,
      default: 'application/pdf',
    },
    version: {
      type: String,
      default: '1.0',
      trim: true,
    },
    effectiveDate: {
      type: Date,
      default: Date.now,
      index: true,
    },
    isMandatory: {
      type: Boolean,
      default: true,
      index: true,
    },
    status: {
      type: String,
      enum: ['draft', 'published', 'archived'],
      default: 'published',
      index: true,
    },
    visibility: {
      all: {
        type: Boolean,
        default: true,
      },
      departments: [
        {
          type: mongoose.Schema.Types.ObjectId,
          ref: 'Department',
        },
      ],
      roles: [
        {
          type: String,
          trim: true,
        },
      ],
    },
    versionHistory: [versionHistorySchema],
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
    publishedAt: {
      type: Date,
      default: Date.now,
    },
    deleted: {
      type: Boolean,
      default: false,
      index: true,
    },
    deletedAt: {
      type: Date,
      default: null,
    },
    deletedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

companyPolicySchema.index({ deleted: 1, status: 1, category: 1 });
companyPolicySchema.index({ 'visibility.all': 1 });
companyPolicySchema.index({ 'visibility.departments': 1 });
companyPolicySchema.index({ 'visibility.roles': 1 });

module.exports = mongoose.model('CompanyPolicy', companyPolicySchema);
module.exports.POLICY_CATEGORIES = POLICY_CATEGORIES;

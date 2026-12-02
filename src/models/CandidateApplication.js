// models/CandidateApplication.js
const mongoose = require('mongoose');

const APPLICATION_STAGES = [
  'applied',
  'screening',
  'shortlisted',
  'interview',
  'offered',
  'hired',
  'rejected',
  'withdrawn',
];

const candidateApplicationSchema = new mongoose.Schema(
  {
    organization: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      required: [true, 'Organization is required'],
      index: true,
    },
    jobOpening: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'JobOpening',
      required: [true, 'Job opening is required'],
      index: true,
    },
    applicationNumber: {
      type: String,
      trim: true,
      uppercase: true,
    },
    firstName: {
      type: String,
      required: [true, 'First name is required'],
      trim: true,
    },
    lastName: {
      type: String,
      required: [true, 'Last name is required'],
      trim: true,
    },
    email: {
      type: String,
      required: [true, 'Email is required'],
      lowercase: true,
      trim: true,
      match: [/^\S+@\S+\.\S+$/, 'Please enter a valid email address'],
    },
    phone: {
      type: String,
      required: [true, 'Phone number is required'],
      trim: true,
    },
    currentCompany: { type: String, trim: true, default: '' },
    currentDesignation: { type: String, trim: true, default: '' },
    totalExperienceYears: { type: Number, default: 0, min: 0 },
    highestQualification: { type: String, trim: true, default: '' },
    currentCTC: { type: Number, default: 0, min: 0 },
    expectedCTC: { type: Number, default: 0, min: 0 },
    noticePeriodDays: { type: Number, default: 30, min: 0 },
    location: { type: String, trim: true, default: '' },
    skills: { type: [String], default: [] },
    linkedinUrl: { type: String, trim: true, default: '' },
    portfolioUrl: { type: String, trim: true, default: '' },
    coverLetter: { type: String, trim: true, default: '' },
    source: {
      type: String,
      enum: ['career_portal', 'linkedin', 'referral', 'job_board', 'direct', 'agency'],
      default: 'direct',
    },
    referredBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    resume: {
      url: { type: String, default: '' },
      publicId: { type: String, default: '' },
      originalName: { type: String, default: '' },
      mimeType: { type: String, default: '' },
      fileSize: { type: Number, default: 0 },
      uploadedAt: { type: Date, default: null },
    },
    stage: {
      type: String,
      enum: APPLICATION_STAGES,
      default: 'applied',
      index: true,
    },
    stageHistory: [
      {
        stage: { type: String, enum: APPLICATION_STAGES, required: true },
        changedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
        changedAt: { type: Date, default: Date.now },
        note: { type: String, trim: true, default: '' },
        _id: false,
      },
    ],
    overallRating: {
      type: Number,
      default: 0,
      min: 0,
      max: 5,
    },
    offerDetails: {
      offeredSalary: { type: Number, default: 0, min: 0 },
      offeredRole: { type: String, trim: true, default: '' },
      joiningDate: { type: Date, default: null },
      offeredAt: { type: Date, default: null },
      offerStatus: {
        type: String,
        enum: ['none', 'sent', 'accepted', 'declined'],
        default: 'none',
      },
      offerNotes: { type: String, trim: true, default: '' },
    },
    rejectionReason: {
      type: String,
      trim: true,
      default: '',
    },
    convertedEmployee: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    convertedAt: {
      type: Date,
      default: null,
    },
    convertedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    notes: [
      {
        text: { type: String, required: true, trim: true },
        author: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
        createdAt: { type: Date, default: Date.now },
      },
    ],
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

candidateApplicationSchema.virtual('fullName').get(function () {
  return `${this.firstName || ''} ${this.lastName || ''}`.trim();
});

candidateApplicationSchema.index({ organization: 1, jobOpening: 1, email: 1 }, { unique: true });
candidateApplicationSchema.index({ organization: 1, stage: 1, createdAt: -1 });
candidateApplicationSchema.index({ organization: 1, applicationNumber: 1 }, { unique: true, sparse: true });

module.exports = mongoose.model('CandidateApplication', candidateApplicationSchema);
module.exports.APPLICATION_STAGES = APPLICATION_STAGES;

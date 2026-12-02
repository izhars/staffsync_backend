// models/JobOpening.js
const mongoose = require('mongoose');

const jobOpeningSchema = new mongoose.Schema(
  {
    organization: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      required: [true, 'Organization is required'],
      index: true,
    },
    jobCode: {
      type: String,
      trim: true,
      uppercase: true,
    },
    title: {
      type: String,
      required: [true, 'Job title is required'],
      trim: true,
      maxlength: [150, 'Job title cannot exceed 150 characters'],
    },
    department: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Department',
      default: null,
      index: true,
    },
    designation: {
      type: String,
      trim: true,
      default: '',
    },
    employmentType: {
      type: String,
      enum: ['full-time', 'part-time', 'contract', 'intern'],
      default: 'full-time',
    },
    workMode: {
      type: String,
      enum: ['on-site', 'remote', 'hybrid'],
      default: 'on-site',
    },
    location: {
      type: String,
      trim: true,
      default: '',
    },
    openingsCount: {
      type: Number,
      default: 1,
      min: [1, 'At least 1 opening is required'],
    },
    filledCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    experienceRange: {
      min: { type: Number, default: 0, min: 0 },
      max: { type: Number, default: 5, min: 0 },
    },
    salaryRange: {
      min: { type: Number, default: 0, min: 0 },
      max: { type: Number, default: 0, min: 0 },
      currency: { type: String, default: 'INR' },
    },
    skills: {
      type: [String],
      default: [],
    },
    description: {
      type: String,
      trim: true,
      default: '',
    },
    requirements: {
      type: String,
      trim: true,
      default: '',
    },
    responsibilities: {
      type: String,
      trim: true,
      default: '',
    },
    eligibility: {
      minQualification: { type: String, trim: true, default: '' },
      preferredDegrees: { type: [String], default: [] },
      minPercentageOrCgpa: { type: String, trim: true, default: '' },
      allowedPassoutYears: { type: String, trim: true, default: '' },
      maxNoticePeriodDays: { type: Number, default: null, min: 0 },
      requiredCertifications: { type: [String], default: [] },
      languagesRequired: { type: [String], default: [] },
      ageLimit: {
        min: { type: Number, default: null, min: 14 },
        max: { type: Number, default: null, min: 14 },
      },
      additionalCriteria: { type: [String], default: [] },
    },
    hiringManager: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    status: {
      type: String,
      enum: ['draft', 'open', 'on_hold', 'closed'],
      default: 'open',
      index: true,
    },
    applicationDeadline: {
      type: Date,
      default: null,
    },
    isPublic: {
      type: Boolean,
      default: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

jobOpeningSchema.index({ organization: 1, jobCode: 1 }, { unique: true, sparse: true });
jobOpeningSchema.index({ organization: 1, status: 1, createdAt: -1 });

module.exports = mongoose.model('JobOpening', jobOpeningSchema);

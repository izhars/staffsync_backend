// src/models/Organization.js
const mongoose = require('mongoose');

const organizationSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Organization name is required'],
      trim: true,
      maxlength: [100, 'Organization name cannot exceed 100 characters'],
    },
    slug: {
      type: String,
      required: [true, 'Organization slug is required'],
      unique: true,
      lowercase: true,
      trim: true,
      index: true,
      match: [/^[a-z0-9-]+$/, 'Slug can only contain lowercase letters, numbers, and hyphens'],
    },
    companyCode: {
      type: String,
      required: [true, 'Company code is required for mobile and employee lookup'],
      unique: true,
      uppercase: true,
      trim: true,
      index: true,
      match: [/^[A-Z0-9_-]+$/, 'Company code can only contain uppercase letters, numbers, and hyphens'],
    },
    logo: {
      type: String,
      default: null,
    },
    website: {
      type: String,
      trim: true,
      default: null,
    },
    contactEmail: {
      type: String,
      required: [true, 'Contact email is required'],
      lowercase: true,
      trim: true,
      match: [/^\S+@\S+\.\S+$/, 'Please enter a valid email address'],
    },
    contactPhone: {
      type: String,
      trim: true,
      default: null,
    },
    address: {
      street: { type: String, default: '' },
      city: { type: String, default: '' },
      state: { type: String, default: '' },
      country: { type: String, default: 'India' },
      postalCode: { type: String, default: '' },
    },
    status: {
      type: String,
      enum: ['trialing', 'active', 'past_due', 'suspended', 'cancelled'],
      default: 'trialing',
      index: true,
    },
    plan: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Plan',
      required: true,
    },
    currentSubscription: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Subscription',
      default: null,
    },
    trialEndsAt: {
      type: Date,
      default: null,
    },
    gracePeriodEndsAt: {
      type: Date,
      default: null,
    },
    settings: {
      currency: { type: String, default: 'INR' },
      timezone: { type: String, default: 'Asia/Kolkata' },
      dateFormat: { type: String, default: 'DD/MM/YYYY' },
      fiscalYearStartMonth: { type: Number, default: 4 }, // April
      primaryColor: { type: String, default: '#185FA5' },
    },
    limits: {
      maxEmployees: { type: Number, default: 25 },
      maxStorageMb: { type: Number, default: 1024 },
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

// Virtual to check if organization is in valid operational state
organizationSchema.virtual('isValidSubscription').get(function () {
  if (this.status === 'active') return true;
  if (this.status === 'trialing' && this.trialEndsAt && new Date() <= this.trialEndsAt) return true;
  if (this.status === 'past_due' && this.gracePeriodEndsAt && new Date() <= this.gracePeriodEndsAt) return true;
  return false;
});

module.exports = mongoose.model('Organization', organizationSchema);

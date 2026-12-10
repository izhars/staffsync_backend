// models/PreOnboarding.js
const mongoose = require('mongoose');

const preOnboardingDocSchema = new mongoose.Schema(
  {
    type: {
      type: String,
      enum: [
        'aadhar',
        'aadhar-front',
        'aadhar-back',
        'pan',
        'passport',
        'resume',
        'experience',
        'photo-id',
        'bank-proof',
        'education',
        'offer-letter',
        'other',
      ],
      required: true,
    },
    label: { type: String, trim: true, default: '' },
    fileName: { type: String, required: true },
    storageBucket: { type: String, required: true },
    storagePath: { type: String, required: true },
    fileSize: { type: Number, default: 0 },
    mimeType: { type: String, default: 'application/octet-stream' },
    status: {
      type: String,
      enum: ['pending', 'approved', 'rejected'],
      default: 'pending',
    },
    remarks: { type: String, trim: true, default: '' },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    reviewedAt: { type: Date, default: null },
    uploadedAt: { type: Date, default: Date.now },
  },
  { _id: true }
);

const preOnboardingSchema = new mongoose.Schema(
  {
    organization: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      index: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },

    // Candidate basic & personal details (stored separately from Users until activation)
    firstName: { type: String, required: true, trim: true },
    lastName: { type: String, required: true, trim: true },
    email: { type: String, required: true, trim: true, lowercase: true, index: true },
    phone: { type: String, trim: true, default: '' },
    candidateCategory: {
      type: String,
      enum: ['office', 'site'],
      default: 'office',
    },
    designation: { type: String, trim: true, default: '' },
    department: { type: mongoose.Schema.Types.ObjectId, ref: 'Department', default: null },
    expectedJoiningDate: { type: Date, default: null },

    personalDetails: {
      dateOfBirth: { type: String, default: '' },
      gender: { type: String, default: '' },
      address: { type: String, default: '' },
      emergencyContactName: { type: String, default: '' },
      emergencyContactPhone: { type: String, default: '' },
      panNumber: { type: String, default: '' },
      aadhaarNumber: { type: String, default: '' },
      bankAccountNumber: { type: String, default: '' },
      ifscCode: { type: String, default: '' },
      bankName: { type: String, default: '' },
    },

    requiredDocuments: {
      type: [String],
      default: ['aadhar', 'pan', 'resume', 'bank-proof', 'photo-id'],
    },
    documents: [preOnboardingDocSchema],

    status: {
      type: String,
      enum: [
        'Invited',
        'In Progress',
        'Submitted',
        'Under Review',
        'Rejected',
        'Approved',
      ],
      default: 'Invited',
      index: true,
    },

    // Secure token link
    inviteTokenHash: { type: String, required: true, unique: true, index: true },
    inviteTokenEncrypted: { type: String, default: '' },
    tokenExpiresAt: { type: Date, required: true },
    submittedAt: { type: Date, default: null },

    // Activation / Employee conversion tracking
    activated: { type: Boolean, default: false, index: true },
    activatedUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    activatedEmployeeId: { type: String, default: '' },
    activatedAt: { type: Date, default: null },
    activatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },

    hrNotes: { type: String, trim: true, default: '' },

    offerLetter: {
      referenceNumber: { type: String, default: '' },
      offeredSalary: { type: Number, default: 0 },
      joiningDate: { type: Date, default: null },
      workLocation: { type: String, trim: true, default: '' },
      remarks: { type: String, trim: true, default: '' },
      generatedAt: { type: Date, default: null },
      generatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      sentAt: { type: Date, default: null },
      sentBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      sentTo: { type: String, default: '' },
    },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

preOnboardingSchema.index({ organization: 1, status: 1, createdAt: -1 });
preOnboardingSchema.index({ organization: 1, email: 1 });

module.exports = mongoose.model('PreOnboarding', preOnboardingSchema);

// src/models/Plan.js
const mongoose = require('mongoose');

const planSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Plan name is required'],
      trim: true,
    },
    code: {
      type: String,
      required: [true, 'Plan code is required'],
      unique: true,
      uppercase: true,
      trim: true,
      index: true,
    },
    description: {
      type: String,
      default: '',
    },
    pricing: {
      monthly: {
        type: Number,
        required: [true, 'Monthly price is required'],
        min: 0,
      },
      yearly: {
        type: Number,
        required: [true, 'Yearly price is required'],
        min: 0,
      },
      currency: {
        type: String,
        default: 'INR',
      },
    },
    trialDays: {
      type: Number,
      default: 14,
    },
    limits: {
      maxEmployees: {
        type: Number,
        required: true,
        default: 25,
      },
      maxStorageMb: {
        type: Number,
        default: 2048,
      },
    },
    features: {
      faceRecognition: { type: Boolean, default: false },
      geoFencing: { type: Boolean, default: true },
      payroll: { type: Boolean, default: false },
      reimbursements: { type: Boolean, default: true },
      projects: { type: Boolean, default: false },
      projectChat: { type: Boolean, default: false },
      shiftManagement: { type: Boolean, default: true },
      customPolicies: { type: Boolean, default: true },
      apiAccess: { type: Boolean, default: false },
      auditLogs: { type: Boolean, default: false },
      prioritySupport: { type: Boolean, default: false },
    },
    isPopular: {
      type: Boolean,
      default: false,
    },
    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
    sortOrder: {
      type: Number,
      default: 0,
    },
  },
  {
    timestamps: true,
  }
);

module.exports = mongoose.model('Plan', planSchema);

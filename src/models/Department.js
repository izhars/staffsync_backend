// models/Department.js
const mongoose = require('mongoose');

const departmentSchema = new mongoose.Schema(
  {
    organization: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      required: [true, 'Organization is required'],
      index: true,
    },
    name: {
      type: String,
      required: [true, 'Department name is required'],
      trim: true,
      uppercase: true,
    },
    code: {
      type: String,
      required: [true, 'Department code is required'],
      uppercase: true,
      trim: true,
      minlength: 2,
      maxlength: 10,
    },
    description: { type: String, trim: true },
    head: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
    location: {
      type: String,
      trim: true,
      default: 'Main Office',
    },
    contactEmail: {
      type: String,
      trim: true,
      lowercase: true,
      default: '',
    },
    budget: {
      type: Number,
      default: 0,
      min: 0,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    // Denormalized count — informational only. Source of truth is User.department.
    employeeCount: {
      type: Number,
      default: 0,
      min: 0,
    },
  },
  { timestamps: true }
);

departmentSchema.index({ organization: 1, name: 1 }, { unique: true });
departmentSchema.index({ organization: 1, code: 1 }, { unique: true });
departmentSchema.index({ isActive: 1 });

departmentSchema.pre('save', async function () {
  if (!this.isModified('employeeCount')) return;
  if (this.employeeCount < 0) {
    throw new Error('Employee count cannot be negative');
  }
  
});

module.exports = mongoose.model('Department', departmentSchema);
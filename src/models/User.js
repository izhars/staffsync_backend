// models/User.js
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const { resolveEmployeeType } = require('../utils/employeeType');
const Session = require('./Session');
require('./Organization');
const jwt = require('jsonwebtoken');
const { ACCESS_ROLES, ADMIN_ROLES } = require('../constants/roles');
const { MANAGER_PERMISSIONS } = require('../constants/managerPermissions');

// ────────────────────────────────────────────────────────────────
// Constants
// ────────────────────────────────────────────────────────────────
const PROBATION_MONTHS = 6;
const MONTHLY_CASUAL_CREDIT = 2;   // 2 casual leaves per month after probation
const MAX_FCM_TOKENS = 10;         // most recent devices kept per user

const ZERO_LEAVE_QUOTA = {
  casual: 0,
  combo: 0,
};

// ────────────────────────────────────────────────────────────────
// Schema
// ────────────────────────────────────────────────────────────────
const userSchema = new mongoose.Schema(
  {
    organization: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      required: function () {
        return this.role !== ACCESS_ROLES.PLATFORM_ADMIN && this.role !== ACCESS_ROLES.PLATFORM_SUPERADMIN;
      },
      index: true,
    },
    employeeId: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
    },
    firstName: { type: String, required: [true, 'First name is required'], trim: true },
    lastName: { type: String, required: [true, 'Last name is required'], trim: true },
    email: {
      type: String,
      required: false,
      lowercase: true,
      trim: true,
      validate: {
        validator: function (v) {
          return !v || /^\S+@\S+\.\S+$/.test(v);
        },
        message: 'Please enter a valid email address',
      },
    },
    password: {
      type: String,
      required: [true, 'Password is required'],
      minlength: 8,
      select: false,
    },
    deviceId: { type: String, default: null },
    allowWebLogin: { type: Boolean, default: false },
    lastLoginDevice: { type: String, default: null },
    lastSeen: { type: Date, default: null },
    lastLogin: { type: Date },
    // One entry per device. Multiple devices = multiple tokens.
    // Legacy rows stored a single string; `normalizeTokens()` and the
    // pre-save hook below migrate those transparently.
    fcmToken: {
      type: [String],
      default: [],
    },

    lastActive: { type: Date, default: Date.now },

    // ── Single active session enforcement ──────────────────────
    currentSessionId: { type: String, default: null, index: true },
    currentSessionDeviceId: { type: String, default: null },
    sessionStartedAt: { type: Date, default: null },
    lastLoginIp: { type: String, default: null },
    lastLoginUserAgent: { type: String, default: null },

    role: {
      type: String,
      enum: Object.values(ACCESS_ROLES),
      default: ACCESS_ROLES.EMPLOYEE,
      required: true,
      index: true,
    },
    department: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Department',
      required: function () {
        return this.role !== ACCESS_ROLES.PLATFORM_ADMIN && this.role !== ACCESS_ROLES.PLATFORM_SUPERADMIN;
      },
    },
    shift: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Shift',
      default: null,
      index: true,
    },
    shiftAssignedAt: {
      type: Date,
      default: null,
    },
    shiftAssignedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    designation: {
      type: String,
      required: [true, 'Designation is required'],
      trim: true,
      maxlength: 100,
    },
    reportingManager: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    managerAccess: {
      enabled: {
        type: Boolean,
        default: false,
        index: true,
      },
      permissions: {
        type: [String],
        enum: MANAGER_PERMISSIONS,
        default: [],
      },
      grantedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        default: null,
      },
      grantedAt: {
        type: Date,
        default: null,
      },
    },
    team: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Team',
      default: null,
      index: true,
    },

    dateOfJoining: {
      type: Date,
      required: true,
    },
    employmentType: {
      type: String,
      enum: ['full-time', 'part-time', 'contract', 'intern'],
      default: 'full-time',
      required: function () {
        return !ADMIN_ROLES.includes(this.role);
      },
    },
    weekendType: {
      type: String,
      enum: ['sunday', 'saturday_sunday', 'none'],
      default: 'sunday',
      required: function () {
        return !ADMIN_ROLES.includes(this.role);
      },
    },
    employeeType: {
      type: String,
      enum: ['office', 'site'],
      index: true,
    },
    client: { type: String, trim: true, default: '' },
    status: {
      type: String,
      enum: ['active', 'resigned', 'on-leave', 'terminated'],
      default: 'active',
    },
    workMode: {
      type: String,
      enum: ['on-site', 'remote', 'hybrid'],
      default: 'on-site',
    },
    workLocation: { type: String, trim: true, default: '' },
    shiftTiming: String,
    noticePeriodDays: { type: Number, default: 30, min: 0 },

    // ── Probation ──────────────────────────────────────────────
    probationPeriodMonths: { type: Number, default: 6, min: 0 },
    probationStartDate: { type: Date },
    probationEndDate: { type: Date },
    originalProbationEndDate: { type: Date },
    probationStatus: {
      type: String,
      enum: ['In Probation', 'Extended', 'Pending Review', 'Confirmed'],
      default: 'In Probation',
      index: true,
    },
    isProbationCompleted: { type: Boolean, default: false, index: true },
    probationLeaveCredited: { type: Boolean, default: false },
    probationNotifiedStage: { type: String, default: '' },
    probationHistory: [{
      action: { type: String, enum: ['confirm', 'extend', 'pending_review', 'note'] },
      previousEndDate: { type: Date },
      newEndDate: { type: Date },
      remarks: { type: String, default: '' },
      performedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
      performedAt: { type: Date, default: Date.now },
    }],

    dateOfLeaving: Date,
    phone: {
      type: String,
      trim: true,
      validate: {
        validator: (v) => !v || /^\d{10}$/.test(v),
        message: 'Please enter a valid 10-digit phone number',
      },
    },
    gender: { type: String, enum: ['male', 'female', 'other'] },
    dateOfBirth: {
      type: Date,
      validate: {
        validator: (v) => !v || v < new Date(),
        message: 'Date of birth must be in the past',
      },
    },
    maritalStatus: {
      type: String,
      enum: ['', 'single', 'married', 'divorced', 'widowed', 'separated', 'other'],
      default: '',
    },
    marriageAnniversary: {
      type: Date,
      validate: {
        validator: function (v) {
          return this.maritalStatus !== 'married' || !v || v < new Date();
        },
        message: 'Marriage anniversary must be in the past',
      },
    },
    spouseDetails: {
      name: String,
      dateOfBirth: Date,
      occupation: String,
      phone: String,
      email: String,
      isWorking: { type: Boolean, default: false },
      companyName: String,
      annualIncome: Number,
    },
    bloodGroup: {
      type: String,
      enum: ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'],
    },
    alternatePhone: String,
    address: {
      street: String,
      city: String,
      state: String,
      country: { type: String, default: 'India' },
      postalCode: String,
    },

    salary: {
      basic: { type: Number, default: 0, min: 0 },
      hra: { type: Number, default: 0, min: 0 },
      medicalConveyance: { type: Number, default: 0, min: 0 },
      conveyanceAllowance: { type: Number, default: 0, min: 0 },
      specialAllowance: { type: Number, default: 0, min: 0 },
      grossSalary: { type: Number, default: 0, min: 0 },        // computed
      employerEPF: { type: Number, default: 0, min: 0 },
      costToCompany: { type: Number, default: 0, min: 0 },     // computed
      employeeEPF: { type: Number, default: 0, min: 0 },
      gratuity: { type: Number, default: 0, min: 0 },
      benevolentFund: { type: Number, default: 0, min: 0 },
      netSalary: { type: Number, default: 0, min: 0 },         // computed
      currency: { type: String, default: 'INR' },
      payFrequency: { type: String, enum: ['monthly', 'bi-weekly'], default: 'monthly' },
    },
    bankDetails: {
      accountNumber: String,
      bankName: String,
      ifscCode: String,
      accountHolderName: String,
      branchName: String,
    },
    pfNumber: String,
    uanNumber: String,
    esicNumber: String,
    panNumber: {
      type: String,
      uppercase: true,
      trim: true,
      // match: [
      //   /^[A-Z]{5}[0-9]{4}[A-Z]$/,
      //   'Invalid PAN Number format',
      // ],
    },
    aadhaarNumber: {
      type: String,
      trim: true,
      validate: {
        validator: function(v) {
          return !v || /^\d{12}$/.test(v);
        },
        message: 'Aadhaar number must be exactly 12 digits'
      }
    },
    highestQualification: { type: String, trim: true, default: '' },
    totalExperienceYears: { type: Number, default: 0, min: 0 },
    workExperience: [{
      companyName: { type: String, trim: true, default: '' },
      designation: { type: String, trim: true, default: '' },
      fromDate: { type: Date },
      toDate: { type: Date },
      location: { type: String, trim: true, default: '' },
      description: { type: String, trim: true, default: '' },
    }],
    leaveBalance: {
      casual: { type: Number, default: 0, min: 0 },
      combo: { type: Number, default: 0, min: 0 },
    },
    leaveCreditedAt: { type: Date, default: null },
    lastCasualResetYear: { type: Number, default: null },
    leaveCreditType: {
      type: String,
      enum: ['none', 'probation-completion', 'monthly-accrual', 'manual-adjustment'],
      default: 'none',
    },
    leaveHistory: [{
      action: { type: String, enum: ['credit', 'debit', 'adjustment', 'reset'] },
      leaveType: { type: String, enum: ['casual', 'combo', 'all'] },
      amount: Number,
      balanceAfter: mongoose.Schema.Types.Mixed,
      reason: String,
      performedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
      performedAt: { type: Date, default: Date.now },
      _id: false,
    }],

    emergencyContact: {
      name: String,
      relationship: String,
      phone: String,
    },
    documents: [{
      type: { type: String, enum: ['aadhar', 'pan', 'passport', 'resume', 'offer-letter', 'experience', 'photo-id', 'bank-proof', 'marriage-certificate'] },
      fileName: String,
      fileUrl: String,
      fileSize: Number,
      mimeType: String,
      uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
      verified: { type: Boolean, default: false },
      expiryDate: Date,
      uploadedAt: { type: Date, default: Date.now },
    }],
    profilePicture: { type: String, default: '' },
    profilePicturePublicId: { type: String, default: null },

    chatSettings: {
      soundEnabled: { type: Boolean, default: true },
      notificationEnabled: { type: Boolean, default: true },
      theme: { type: String, default: 'light', enum: ['light', 'dark'] },
      messagePreview: { type: Boolean, default: true },
    },

    socketIds: [{
      socketId: String,
      connectedAt: { type: Date, default: Date.now },
      userAgent: String,
      platform: String,
      _id: false,
    }],

    notificationSettings: {
      messageSound: { type: Boolean, default: true },
      messageVibrate: { type: Boolean, default: true },
      groupSound: { type: Boolean, default: true },
      mentionsOnly: { type: Boolean, default: false },
    },

    isActive: { type: Boolean, default: true },
    isVerified: { type: Boolean, default: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },

    resetPasswordToken: String,
    resetPasswordExpire: Date,

    isAvailable: {
      type: Boolean,
      default: true,
      required: function () { return this.role === ACCESS_ROLES.HR_ADMIN; },
    },
    availabilityStatus: {
      type: String,
      default: 'Available',
      trim: true,
      required: function () { return this.role === ACCESS_ROLES.HR_ADMIN; },
    },
    nextAvailableAt: { type: Date, default: null },
    availabilityLastChanged: { type: Date, default: Date.now },
    availabilityLogs: [{
      isAvailable: Boolean,
      status: String,
      changedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
      changedAt: { type: Date, default: Date.now },
      _id: false,
    }],

    faceData: {
      faceId: { type: String, unique: true, sparse: true },
      registered: { type: Boolean, default: false },
      registeredAt: Date,
      lastUpdated: Date,
      lastVerified: Date,
      verificationCount: { type: Number, default: 0 },
      images: [{
        imageId: String,
        base64: String,
        features: mongoose.Schema.Types.Mixed,
        confidence: Number,
        boundingBox: mongoose.Schema.Types.Mixed,
        createdAt: { type: Date, default: Date.now },
      }],
      features: mongoose.Schema.Types.Mixed,
      confidence: Number,
      boundingBox: mongoose.Schema.Types.Mixed,
      googleFaceId: String,
    },

    // Temporary HR-approved bypass allowing location-only punch without face check
    faceBypassUntil: {
      type: Date,
      default: null,
    },
    faceBypassReason: {
      type: String,
      default: null,
      trim: true,
    },
    faceBypassApprovedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    profileAuditHistory: [
      {
        updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
        updatedByName: { type: String, trim: true },
        updatedByRole: { type: String, trim: true },
        updatedAt: { type: Date, default: Date.now },
        source: { type: String, default: 'admin_panel' },
        changedFields: [
          {
            field: String,
            label: String,
            before: mongoose.Schema.Types.Mixed,
            after: mongoose.Schema.Types.Mixed,
          },
        ],
      },
    ],
    dpdpConsent: {
      accepted: { type: Boolean, default: false },
      version: { type: String, default: '2027-01' },
      acceptedAt: { type: Date, default: null },
      withdrawnAt: { type: Date, default: null },
      ip: { type: String, default: null },
      biometricConsent: { type: Boolean, default: false },
      locationConsent: { type: Boolean, default: false },
    },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

// ────────────────────────────────────────────────────────────────
// Indexes
// ────────────────────────────────────────────────────────────────
userSchema.index({ organization: 1, employeeId: 1 }, { unique: true, sparse: true });
userSchema.index({ organization: 1, email: 1 });
userSchema.index({ organization: 1, role: 1, isActive: 1 });
userSchema.index({ organization: 1, department: 1 });
userSchema.index({ department: 1 });
userSchema.index({ role: 1, isActive: 1 });
userSchema.index({ dateOfJoining: -1 });
userSchema.index({ maritalStatus: 1 });
userSchema.index({ marriageAnniversary: 1 });
userSchema.index({ probationEndDate: 1, isProbationCompleted: 1 });
userSchema.index({ isProbationCompleted: 1, probationEndDate: 1, status: 1 });


// ────────────────────────────────────────────────────────────────
// Virtuals
// ────────────────────────────────────────────────────────────────
userSchema.virtual('fullName').get(function () {
  return `${this.firstName} ${this.lastName}`.trim();
});

userSchema.virtual('daysToAnniversary').get(function () {
  if (this.maritalStatus !== 'married' || !this.marriageAnniversary) return null;
  const today = new Date();
  const thisYearAnniv = new Date(
    today.getFullYear(),
    this.marriageAnniversary.getMonth(),
    this.marriageAnniversary.getDate()
  );
  if (thisYearAnniv < today) thisYearAnniv.setFullYear(today.getFullYear() + 1);
  return Math.ceil((thisYearAnniv - today) / (1000 * 60 * 60 * 24));
});

userSchema.virtual('isAdmin').get(function () {
  return ADMIN_ROLES.includes(this.role);
});

userSchema.virtual('canManageUsers').get(function () {
  return [
    ACCESS_ROLES.SUPER_ADMIN,
    ACCESS_ROLES.HR_ADMIN,
    ACCESS_ROLES.MANAGER,
  ].includes(this.role);
});

// Is the employee currently in probation?
userSchema.virtual('isOnProbation').get(function () {
  if (ADMIN_ROLES.includes(this.role)) return false;
  if (this.isProbationCompleted) return false;
  return this.probationEndDate ? new Date() < this.probationEndDate : true;
});

// Days remaining in probation
userSchema.virtual('probationDaysRemaining').get(function () {
  if (!this.isOnProbation || !this.probationEndDate) return 0;
  const diff = this.probationEndDate - new Date();
  return Math.max(0, Math.ceil(diff / (1000 * 60 * 60 * 24)));
});

// Total leave balance (excluding unpaid)
userSchema.virtual('totalPaidLeave').get(function () {
  const lb = this.leaveBalance || {};
  return (lb.casual || 0) + (lb.combo || 0);
});

userSchema.virtual('currentShiftTiming').get(function () {
  if (this.shift && this.shift.startTime) {
    return `${this.shift.startTime} - ${this.shift.endTime}`;
  }
  return null;
});

// ────────────────────────────────────────────────────────────────
// Pre-save Hooks
// ────────────────────────────────────────────────────────────────

// 0. Normalise FCM tokens into a clean, de-duplicated array.
//    Legacy single-string values were auto-cast into a 1-element array by
//    mongoose, so this hook mostly guards against duplicates and junk.
userSchema.pre('save', function () {
  if (this.isModified('fcmToken')) {
    const raw = Array.isArray(this.fcmToken) ? this.fcmToken : [this.fcmToken];
    const seen = new Set();
    this.fcmToken = raw
      .filter((t) => typeof t === 'string' && t.trim() && t !== 'null' && t !== 'undefined')
      .map((t) => t.trim())
      .filter((t) => (seen.has(t) ? false : seen.add(t)))
      .slice(-MAX_FCM_TOKENS); // keep the most recent devices
  }
});

// 1. Hash password
userSchema.pre('save', async function () {
  if (!this.isModified('password')) return;
  if (
    this.password.startsWith('$2a$') ||
    this.password.startsWith('$2b$') ||
    this.password.startsWith('$2y$')
  ) return;

  const salt = await bcrypt.genSalt(12);
  this.password = await bcrypt.hash(this.password, salt);
});

// 2. Clear employee-specific fields for admin access roles
userSchema.pre('save', function () {
  if (ADMIN_ROLES.includes(this.role)) {
    this.phone = undefined;
    this.dateOfBirth = undefined;
    this.gender = undefined;
    this.maritalStatus = 'single';
    this.marriageAnniversary = undefined;
    this.spouseDetails = {};
    this.salary = { basic: 0, hra: 0, transport: 0, allowances: 0, deductions: 0, netSalary: 0 };
    this.bankDetails = {};
    this.panNumber = undefined;
    this.aadhaarNumber = undefined;
    this.pfNumber = undefined;
    this.uanNumber = undefined;
    this.esicNumber = undefined;
    this.highestQualification = undefined;
    this.totalExperienceYears = undefined;
    this.workMode = undefined;
    this.noticePeriodDays = undefined;
    this.leaveBalance = { ...ZERO_LEAVE_QUOTA };
    this.employmentType = undefined;
    this.weekendType = undefined;
    if (
      this.role === ACCESS_ROLES.SUPER_ADMIN ||
      this.role === ACCESS_ROLES.PLATFORM_SUPERADMIN
    ) {
      this.reportingManager = null;
    }
    this.probationStartDate = undefined;
    this.probationEndDate = undefined;
    this.isProbationCompleted = true;
    return;
  }

  // Auto-detect Office ('SCAIPLH') vs Site ('SCAIPLS') from employeeId prefix only if not explicitly set
  if (!this.employeeType || !['office', 'site'].includes(this.employeeType)) {
    this.employeeType = resolveEmployeeType(this.employeeId);
  }
  if (this.employeeType === 'site') {
    this.weekendType = 'none';
  } else if (!this.weekendType || this.weekendType === 'none') {
    this.weekendType = 'sunday';
  }

  if (this.probationEndDate && !this.originalProbationEndDate) {
    this.originalProbationEndDate = this.probationEndDate;
  }
  if (this.isProbationCompleted && this.probationStatus !== 'Confirmed') {
    this.probationStatus = 'Confirmed';
  }
});

// 3. Auto-set probation period (only on first save)
//    + Auto-complete if end date passed
//    + Start monthly credit clock from probation end
userSchema.pre('save', function () {
  if (this.isNew && !ADMIN_ROLES.includes(this.role)) {
    if (!this.lastCasualResetYear) {
      this.lastCasualResetYear = new Date().getFullYear();
    }
    this.probationStartDate = this.dateOfJoining || new Date();
    const months = typeof this.probationPeriodMonths === 'number' ? this.probationPeriodMonths : PROBATION_MONTHS;
    if (months === 0) {
      this.probationEndDate = new Date(this.probationStartDate);
      this.isProbationCompleted = true;
      if (!this.leaveCreditedAt) {
        this.leaveCreditedAt = this.probationEndDate;
      }
    } else {
      const end = new Date(this.probationStartDate);
      end.setMonth(end.getMonth() + months);
      this.probationEndDate = end;
      this.isProbationCompleted = false;
    }
  }

  // Auto-complete if end date passed
  if (
    (this.isNew || this.isSelected('isProbationCompleted')) &&
    !ADMIN_ROLES.includes(this.role) &&
    this.probationEndDate &&
    this.isProbationCompleted === false &&
    new Date() >= this.probationEndDate
  ) {
    this.isProbationCompleted = true;

    // ✅ Start the monthly credit clock from probation end.
    // The cron job `creditProbationCompletionLeave` will credit
    // 2 casual leaves 1 month from this date, and every month after.
    if (!this.leaveCreditedAt) {
      this.leaveCreditedAt = this.probationEndDate;
    }
  }
});

// 4. Marriage anniversary & spouse validation
userSchema.pre('save', function () {
  if ((this.isNew || this.isSelected('maritalStatus')) && !ADMIN_ROLES.includes(this.role)) {
    if (this.maritalStatus === 'married') {
      if (!this.marriageAnniversary) {
        throw new Error('Marriage anniversary date is required for married employees');
      }
    } else if (this.maritalStatus) {
      this.marriageAnniversary = undefined;
      this.spouseDetails = {};
    }
  }
});

// 5. Probation-aware leave balance enforcement
//    - During probation  → leave balance must stay ZERO
//    - On probation end  → DO NOT credit here; the cron job
//      `creditProbationCompletionLeave` handles monthly credits
//      starting 1 month after probation completion.
//    - Combo Off is handled separately in comboOffController.
userSchema.pre('save', function () {
  if (ADMIN_ROLES.includes(this.role)) return;

  // Only enforce zero leave balance when isProbationCompleted is actually
  // loaded/new and explicitly false (never clobber on partial .select() saves).
  if ((this.isNew || this.isSelected('isProbationCompleted')) && this.isProbationCompleted === false) {
    this.leaveBalance = { ...ZERO_LEAVE_QUOTA };
    this.leaveCreditType = 'none';
    this.leaveCreditedAt = null;
    return;
  }

  // ✅ Post-probation: do NOT auto-credit here.
  // Monthly credits are handled by the cron job.
});

// ────────────────────────────────────────────────────────────────
// Instance Methods
// ────────────────────────────────────────────────────────────────
userSchema.methods.matchPassword = async function (candidatePassword) {
  if (!candidatePassword || !this.password) {
    return false;
  }
  return await bcrypt.compare(candidatePassword, this.password);
};

userSchema.methods.getSignedJwtToken = function () {
  return jwt.sign(
    { id: this._id, role: this.role, employeeId: this.employeeId },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRE || '30d' }
  );
};

userSchema.methods.calculateNetSalary = function () {
  if (ADMIN_ROLES.includes(this.role)) return 0;
  const s = this.salary;

  // Gross (A)
  s.grossSalary = (s.basic || 0)
    + (s.hra || 0)
    + (s.medicalConveyance || 0)
    + (s.conveyanceAllowance || 0)
    + (s.specialAllowance || 0);

  // CTC (A + B)
  s.costToCompany = s.grossSalary + (s.employerEPF || 0);

  // Net (A - (C + D))
  s.netSalary = Math.max(
    0,
    s.grossSalary - (s.employeeEPF || 0) - (s.benevolentFund || 0)
  );

  return s.netSalary;
};

userSchema.methods.getResetPasswordToken = function () {
  const crypto = require('crypto');

  // 1. Generate a strong raw token (goes into the email link)
  const resetToken = crypto.randomBytes(32).toString('hex');

  // 2. Store only the SHA-256 hash in the DB
  this.resetPasswordToken = crypto
    .createHash('sha256')
    .update(resetToken)
    .digest('hex');

  // 3. 30-minute expiry
  this.resetPasswordExpire = new Date(Date.now() + 30 * 60 * 1000);

  // Return the RAW token — this is what the email link must contain
  return resetToken;
};

/**
 * Manually complete probation for this user.
 * Does NOT credit leaves — the cron job
 * `creditProbationCompletionLeave` handles monthly credits,
 * starting 1 month after probation end.
 */
userSchema.methods.completeProbation = async function (performedBy = null) {
  if (this.isProbationCompleted) return this;

  this.isProbationCompleted = true;
  if (!this.probationEndDate) this.probationEndDate = new Date();

  // ✅ Start the monthly credit clock from probation end
  if (!this.leaveCreditedAt) {
    this.leaveCreditedAt = this.probationEndDate;
  }

  return this.save();
};

/**
 * Apply a leave debit / adjustment and log it.
 */
userSchema.methods.adjustLeave = async function ({
  leaveType,
  amount,
  action = 'debit',
  reason = '',
  performedBy = null,
}) {
  if (this.leaveBalance[leaveType] === undefined) {
    throw new Error(`Invalid leave type: ${leaveType}`);
  }

  const current = this.leaveBalance[leaveType] || 0;
  let next = current;

  if (action === 'debit') {
    next = Math.max(0, current - amount);
  } else if (action === 'credit' || action === 'adjustment') {
    next = Math.max(0, current + amount);
  } else if (action === 'reset') {
    next = amount;
  } else {
    throw new Error(`Invalid action: ${action}`);
  }

  this.leaveBalance[leaveType] = next;

  if (!Array.isArray(this.leaveHistory)) this.leaveHistory = [];
  this.leaveHistory.push({
    action,
    leaveType,
    amount,
    balanceAfter: { ...(this.leaveBalance.toObject?.() ?? this.leaveBalance) },
    reason,
    performedBy,
    performedAt: new Date(),
  });

  return this.save();
};

// ────────────────────────────────────────────────────────────────
// Static Methods
// ────────────────────────────────────────────────────────────────

/**
 * Find all users whose probation has expired and complete it.
 * Does NOT credit leaves — the cron job
 * `creditProbationCompletionLeave` handles monthly credits.
 *
 * Usage:
 *   const count = await User.completeExpiredProbations();
 */
userSchema.statics.completeExpiredProbations = async function () {
  const now = new Date();

  const users = await this.find({
    isProbationCompleted: false,
    probationEndDate: { $lte: now },
    role: { $nin: ADMIN_ROLES },
    isActive: true,
  }).select('+password');

  let completed = 0;
  for (const user of users) {
    try {
      user.isProbationCompleted = true;

      // ✅ Start the monthly credit clock from probation end
      if (!user.leaveCreditedAt) {
        user.leaveCreditedAt = user.probationEndDate || now;
      }

      await user.save();
      completed++;
    } catch (err) {
      console.error(`Failed to complete probation for ${user.employeeId}:`, err.message);
    }
  }

  return completed;
};

/**
 * Get a summary of employees currently in probation.
 */
userSchema.statics.getActiveProbations = function () {
  return this.find({
    isProbationCompleted: false,
    role: { $nin: ADMIN_ROLES },
    isActive: true,
  })
    .select('firstName lastName employeeId designation department probationStartDate probationEndDate')
    .populate('department', 'name')
    .sort({ probationEndDate: 1 });
};


/**
 * Find a user for login based on their role.
 * - Admins (SUPER_ADMIN, HR_ADMIN, etc.) → lookup by email
 * - Everyone else                        → lookup by employeeId
 *
 * @param {string} identifier - email (for admins) or employeeId (for others)
 * @returns {Promise<Object|null>} user document with password selected, or null
 */
userSchema.statics.findForLogin = async function (identifier, organizationId = null) {
  if (!identifier) return null;

  const { ADMIN_ROLES, normalizeRoleName } = require('../constants/roles');

  // Normalize the input
  const normalized = String(identifier).trim();

  const baseQuery = organizationId ? { organization: organizationId } : {};

  // If no organizationId is provided, check for employeeId collisions across tenants
  if (!organizationId) {
    const matchingCount = await this.countDocuments({
      employeeId: normalized.toUpperCase(),
      isActive: true,
    });
    if (matchingCount > 1) {
      return { user: null, error: 'ORGANIZATION_REQUIRED' };
    }
  }

  // First, try to find by employeeId (uppercase, matches schema)
  const byEmployeeId = await this.findOne({
    ...baseQuery,
    employeeId: normalized.toUpperCase(),
  })
    .select('+password')
    .populate('organization', 'name slug companyCode logo status plan limits')
    .populate('department', 'name code')
    .populate('reportingManager', 'firstName lastName email')
    .populate(
      'shift',
      'name code startTime endTime workingDays weekendDays type isNightShift'
    );

  if (byEmployeeId) {
    const normalizedRole = normalizeRoleName(byEmployeeId.role);
    // Superadmins / Platform admins must log in via email; HR Admin & Finance may use Employee ID (mobile) or email (web).
    if (
      normalizedRole === ACCESS_ROLES.SUPER_ADMIN ||
      normalizedRole === ACCESS_ROLES.PLATFORM_SUPERADMIN
    ) {
      return { user: null, error: 'ADMIN_MUST_USE_EMAIL' };
    }
    return { user: byEmployeeId, error: null };
  }

  // Fall back to email lookup (for admins)
  const byEmail = await this.findOne({
    ...baseQuery,
    email: normalized.toLowerCase(),
  })
    .select('+password')
    .populate('organization', 'name slug companyCode logo status plan limits')
    .populate('department', 'name code')
    .populate('reportingManager', 'firstName lastName email')
    .populate(
      'shift',
      'name code startTime endTime workingDays weekendDays type isNightShift'
    );

  if (byEmail) {
    // Non-admins must use employeeId, not email
    if (!ADMIN_ROLES.includes(normalizeRoleName(byEmail.role))) {
      return { user: null, error: 'EMPLOYEE_MUST_USE_EMPLOYEE_ID' };
    }
    return { user: byEmail, error: null };
  }

  return { user: null, error: null };
};

// models/User.js  (before module.exports)

/**
 * Create a Session document for a fresh login.
 * Returns the created Session.
 */
userSchema.methods.createSession = async function ({
  sessionId,
  deviceId,
  fcmToken = null,
  userAgent = null,
  ip = null,
  platform = 'unknown',
  deviceLabel = null,
  expiresInMs = 30 * 24 * 60 * 60 * 1000,
}) {
  return Session.create({
    user: this._id,
    sessionId,
    deviceId: deviceId || 'unknown',
    fcmToken,
    userAgent,
    ip,
    platform,
    deviceLabel,
    expiresAt: new Date(Date.now() + expiresInMs),
  });
};

/**
 * Look up the Session for a given (userId, sessionId).
 */
userSchema.statics.getSession = function (userId, sessionId) {
  return Session.findOne({
    user: userId,
    sessionId,
    revokedAt: null,
    expiresAt: { $gt: new Date() },
  });
};

module.exports = mongoose.model('User', userSchema);

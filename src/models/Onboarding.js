// models/Onboarding.js
const mongoose = require('mongoose');
const mongooseLeanVirtuals = require('mongoose-lean-virtuals');

const documentSchema = new mongoose.Schema(
  {
    organization: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      index: true,
    },
    type: {
      type: String,
      enum: [
        'offer-letter',
        'aadhar',
        'aadhar-front',
        'aadhar-back',
        'pan',
        'passport',
        'resume',
        'experience',
        'photo-id',
        'bank-proof',
        'marriage-certificate',
        'education',
        'other',
      ],
      required: true,
    },
    fileName: { type: String, required: true },
    fileUrl: { type: String, required: true },
    publicId: { type: String, required: true },
    resourceType: { type: String },
    fileSize: { type: Number },
    mimeType: { type: String },
    uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    verified: { type: Boolean, default: false },
    verifiedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    verifiedAt: { type: Date, default: null },
    notes: { type: String, trim: true },
    uploadedAt: { type: Date, default: Date.now },
  },
  { _id: true }
);

const checklistItemSchema = new mongoose.Schema(
  {
    key: { type: String, required: true },        // stable id, e.g. 'offer-letter'
    label: { type: String, required: true },
    category: {
      type: String,
      enum: ['document', 'task', 'profile', 'system'],
      default: 'task',
    },
    required: { type: Boolean, default: true },
    completed: { type: Boolean, default: false },
    completedAt: { type: Date, default: null },
    completedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    taskId: { type: mongoose.Schema.Types.ObjectId, ref: 'Task', default: null },
    notes: { type: String, trim: true },
  },
  { _id: false }
);

const onboardingSchema = new mongoose.Schema(
  {
    organization: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      index: true,
    },
    employee: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true, // one onboarding per employee
      index: true,
    },
    initiatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    status: {
      type: String,
      enum: ['pending', 'in-progress', 'completed', 'cancelled'],
      default: 'pending',
      index: true,
    },
    startDate: { type: Date, default: Date.now },
    targetCompletionDate: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    completedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },

    // Documents uploaded as part of onboarding
    documents: [documentSchema],

    // Checklist derived from template + task completion
    checklist: [checklistItemSchema],

    // Snapshot of tasks generated (ids only — source of truth is Task)
    taskIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Task' }],

    notes: { type: String, trim: true },
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
  },
  {
    timestamps: true,
    // ✅ Ensure virtuals (like `progress`) are serialized in every res.json()
    //    and in .toObject() — both for documents and for lean() results.
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

onboardingSchema.index({ status: 1, startDate: -1 });
onboardingSchema.index({ employee: 1, status: 1 });
onboardingSchema.plugin(mongooseLeanVirtuals); // ← add this

// Virtual: progress percent
onboardingSchema.virtual('progress').get(function () {
  if (!this.checklist?.length) return 0;
  const required = this.checklist.filter((c) => c.required);
  if (!required.length) return 100;
  const done = required.filter((c) => c.completed).length;
  return Math.round((done / required.length) * 100);
});

// Instance: recompute completion + status
onboardingSchema.methods.recomputeStatus = function () {
  const required = this.checklist.filter((c) => c.required);
  const allDone = required.length > 0 && required.every((c) => c.completed);

  if (allDone && this.status !== 'completed') {
    this.status = 'completed';
    this.completedAt = new Date();
  } else if (!allDone && this.status === 'completed') {
    // re-opened (e.g. new required item added)
    this.status = 'in-progress';
    this.completedAt = null;
    this.completedBy = null;
  } else if (!allDone && this.status === 'pending' && required.some((c) => c.completed)) {
    this.status = 'in-progress';
  }
  return this;
};

module.exports = mongoose.model('Onboarding', onboardingSchema);
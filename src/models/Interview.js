// models/Interview.js
const mongoose = require('mongoose');

const feedbackSchema = new mongoose.Schema(
  {
    interviewer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    interviewerName: {
      type: String,
      trim: true,
      default: '',
    },
    technicalRating: { type: Number, min: 1, max: 5, required: true },
    communicationRating: { type: Number, min: 1, max: 5, required: true },
    cultureFitRating: { type: Number, min: 1, max: 5, required: true },
    problemSolvingRating: { type: Number, min: 1, max: 5, default: 3 },
    overallRating: { type: Number, min: 1, max: 5, required: true },
    recommendation: {
      type: String,
      enum: ['strong_hire', 'hire', 'neutral', 'no_hire', 'strong_no_hire'],
      required: true,
    },
    strengths: { type: String, trim: true, default: '' },
    weaknesses: { type: String, trim: true, default: '' },
    comments: { type: String, trim: true, default: '' },
    submittedAt: { type: Date, default: Date.now },
  },
  { _id: true }
);

const interviewSchema = new mongoose.Schema(
  {
    organization: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      required: [true, 'Organization is required'],
      index: true,
    },
    application: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'CandidateApplication',
      required: [true, 'Candidate application is required'],
      index: true,
    },
    jobOpening: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'JobOpening',
      required: [true, 'Job opening is required'],
      index: true,
    },
    roundNumber: {
      type: Number,
      default: 1,
      min: 1,
    },
    roundName: {
      type: String,
      trim: true,
      default: 'Interview Round 1',
    },
    interviewType: {
      type: String,
      enum: ['phone', 'video', 'in_person', 'technical_test', 'panel'],
      default: 'video',
    },
    scheduledAt: {
      type: Date,
      required: [true, 'Interview date and time is required'],
      index: true,
    },
    durationMinutes: {
      type: Number,
      default: 45,
      min: 10,
      max: 480,
    },
    meetingLink: {
      type: String,
      trim: true,
      default: '',
    },
    location: {
      type: String,
      trim: true,
      default: '',
    },
    interviewers: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
      },
    ],
    status: {
      type: String,
      enum: ['scheduled', 'completed', 'cancelled', 'rescheduled', 'no_show'],
      default: 'scheduled',
      index: true,
    },
    notes: {
      type: String,
      trim: true,
      default: '',
    },
    feedbacks: [feedbackSchema],
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
  },
  {
    timestamps: true,
  }
);

interviewSchema.index({ organization: 1, scheduledAt: 1 });
interviewSchema.index({ organization: 1, application: 1, roundNumber: 1 });

module.exports = mongoose.model('Interview', interviewSchema);

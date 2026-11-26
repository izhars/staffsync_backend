// models/ProjectMessage.js
const mongoose = require('mongoose');

const projectMessageSchema = new mongoose.Schema(
  {
    organization: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      index: true,
    },
    project: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Project',
      required: true,
      index: true
    },
    sender: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    text: {
      type: String,
      trim: true,
      default: ''
    },
    attachments: [
      {
        url: { type: String, required: true },
        name: { type: String, default: '' },
        type: { type: String, default: 'file' }, // image, doc, pdf, file
        size: { type: Number, default: 0 }
      }
    ],
    readBy: [
      {
        user: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
        readAt: { type: Date, default: Date.now }
      }
    ]
  },
  {
    timestamps: true
  }
);

projectMessageSchema.index({ project: 1, createdAt: 1 });

module.exports = mongoose.model('ProjectMessage', projectMessageSchema);

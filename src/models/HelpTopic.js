// models/helpTopic.js
const mongoose = require('mongoose');

const helpTopicSchema = new mongoose.Schema({
    organization: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      index: true,
    },
  title: {
    type: String,
    required: [true, 'Title is required'],
    trim: true,
    minlength: [2, 'Title must be at least 2 characters'],
    maxlength: [100, 'Title cannot exceed 100 characters']
  },
  icon: {
    type: String,
    trim: true,
    default: 'help'
  },
  description: {
    type: String,
    trim: true
  },
  createdAt: {
    type: Date,
    default: Date.now
  }
});

// Ensure unique index


helpTopicSchema.index({ organization: 1, title: 1 }, { unique: true });

module.exports = mongoose.model('HelpTopic', helpTopicSchema);
const mongoose = require('mongoose');

const badgeSchema = new mongoose.Schema({
    organization: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      index: true,
    },
  name: {
    type: String,
    required: [true, 'Badge name is required'],
  },
  description: {
    type: String,
  },
  imageUrl: {
    type: String,
    required: true,
  },
  cloudinaryId: {
    type: String,
    required: true,
  },
}, { timestamps: true });

module.exports = mongoose.model('Badge', badgeSchema);

// models/faqCategory.js
const mongoose = require('mongoose');

const faqCategorySchema = new mongoose.Schema({
    organization: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      index: true,
    },
  name: { type: String, required: true, trim: true, },
  description: { type: String },               // extra info
  order: { type: Number, default: 0 },         // for UI ordering
  createdAt: { type: Date, default: Date.now },
});

faqCategorySchema.index({ organization: 1, name: 1 }, { unique: true });

module.exports = mongoose.model('FAQCategory', faqCategorySchema);
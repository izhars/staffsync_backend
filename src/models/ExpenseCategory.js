const mongoose = require('mongoose');

const CategorySchema = new mongoose.Schema({
  organization: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Organization',
    index: true,
  },
  name: { 
    type: String, 
    required: true, 
    trim: true,
    maxlength: 50
  },
  description: { 
    type: String,
    trim: true,
    maxlength: 200
  },
  maxAmount: { 
    type: Number,
    min: 0
  },
  requiresApproval: { 
    type: Boolean, 
    default: true 
  },
  isActive: {
    type: Boolean,
    default: true
  },
  createdAt: { 
    type: Date, 
    default: Date.now 
  }
});

CategorySchema.index({ organization: 1, name: 1 }, { unique: true });
CategorySchema.index({ isActive: 1 });

module.exports = mongoose.model('ExpenseCategory', CategorySchema);
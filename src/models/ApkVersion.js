const mongoose = require('mongoose');

const apkVersionSchema = new mongoose.Schema(
  {
    versionName: { type: String, required: true, trim: true }, // e.g. "1.2.0"
    versionCode: { type: Number, required: true, unique: true }, // e.g. 12
    releaseNotes: { type: String, default: '' },
    isMandatory: { type: Boolean, default: false },
    apkUrl: { type: String, required: true },   // relative path, e.g. /api/apk/file/app_v1.2.0_12_....apk
    fileName: { type: String, required: true }, // actual file name on the network share
    originalName: { type: String },
    fileSize: { type: Number },                 // bytes
    isPublished: { type: Boolean, default: false },
    publishedAt: { type: Date },
    uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

// Only one published version at a time
apkVersionSchema.index(
  { isPublished: 1 },
  { unique: true, partialFilterExpression: { isPublished: true } }
);

module.exports = mongoose.model('ApkVersion', apkVersionSchema);
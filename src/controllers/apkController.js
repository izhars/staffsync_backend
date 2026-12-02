const fs = require('fs');
const path = require('path');
const ApkVersion = require('../models/ApkVersion');
const { saveApkFile, deleteApkFile, APK_FILES_PATH } = require('../middleware/upload');
const AppError = require('../utils/appError');

const APK_MIME = 'application/vnd.android.package-archive';

// ---------- helpers ----------
const removeTempFile = (file) => {
  try {
    if (file && file.path && fs.existsSync(file.path)) fs.unlinkSync(file.path);
  } catch (e) {
    console.warn('[APK] Temp file cleanup failed:', e.message);
  }
};

const absoluteUrl = (req, relativePath) => {
  if (!relativePath) return '';
  if (/^https?:\/\//i.test(relativePath)) return relativePath;
  const base = (process.env.BASE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
  return `${base}${relativePath}`;
};

const withAbsoluteUrl = (req, doc) => {
  const obj = doc.toObject ? doc.toObject() : { ...doc };
  obj.apkUrl = absoluteUrl(req, obj.apkUrl);
  return obj;
};

const sendApkFile = (res, next, fileName, downloadName) => {
  const baseName = path.basename(fileName);
  const candidatePaths = [
    path.join(APK_FILES_PATH, baseName),
    path.join(process.cwd(), 'uploads', 'apk', baseName),
    path.join(__dirname, '..', '..', 'uploads', 'apk', baseName),
    path.join(__dirname, '..', 'public', 'apk', baseName),
  ];

  let filePath = candidatePaths.find((p) => {
    try {
      return fs.existsSync(p);
    } catch (_) {
      return false;
    }
  });

  if (!filePath) {
    return next(new AppError('APK file not found on server', 404));
  }
  res.setHeader('Content-Type', APK_MIME);
  return res.download(filePath, downloadName || baseName, (err) => {
    if (err && !res.headersSent) next(err);
  });
};

// ---------- controllers ----------

// POST /api/apk/upload  (multipart, file field name: "apk")
exports.uploadApk = async (req, res, next) => {
  try {
    if (!req.file) {
      return next(new AppError('APK file is required (field name: apk)', 400));
    }

    const { versionName, versionCode, releaseNotes, isMandatory } = req.body;

    if (!versionName || !versionCode) {
      removeTempFile(req.file);
      return next(new AppError('versionName and versionCode are required', 400));
    }

    const code = Number(versionCode);
    if (!Number.isInteger(code) || code <= 0) {
      removeTempFile(req.file);
      return next(new AppError('versionCode must be a positive integer', 400));
    }

    const name = String(versionName).trim();
   if (!/^[\w.+-]+$/.test(name)) {
      removeTempFile(req.file);
      return next(new AppError('versionName may contain only letters, numbers, dots, dashes, underscores', 400));
    }

    const existing = await ApkVersion.findOne({ versionCode: code });
    if (existing) {
      removeTempFile(req.file);
      return next(new AppError(`Version code ${code} already exists`, 409));
    }

    // Rename temp file to final name on the network share
    const saved = await saveApkFile(req.file, code, name);

    let apk;
    try {
      apk = await ApkVersion.create({
        versionName: name,
        versionCode: code,
        releaseNotes: releaseNotes || '',
        isMandatory: isMandatory === 'true' || isMandatory === true,
        apkUrl: saved.apkUrl,
        fileName: saved.customFilename,
        originalName: saved.originalName,
        fileSize: saved.fileSize,
        uploadedBy: req.user._id,
      });
    } catch (dbErr) {
      // DB failed -> don't leave an orphan file on the share
      await deleteApkFile(saved.customFilename).catch(() => {});
      throw dbErr;
    }

    res.status(201).json({
      success: true,
      message: 'APK uploaded successfully',
      data: withAbsoluteUrl(req, apk),
    });
  } catch (err) {
    removeTempFile(req.file); // no-op if already renamed
    next(err);
  }
};

// PATCH /api/apk/publish/:id
exports.publishApk = async (req, res, next) => {
  try {
    const apk = await ApkVersion.findById(req.params.id);
    if (!apk) return next(new AppError('APK version not found', 404));

    // Unpublish any currently published version
    await ApkVersion.updateMany(
      { isPublished: true, _id: { $ne: apk._id } },
      { isPublished: false }
    );

    apk.isPublished = true;
    apk.publishedAt = new Date();
    await apk.save();

    res.status(200).json({ success: true, data: withAbsoluteUrl(req, apk) });
  } catch (err) {
    next(err);
  }
};

// GET /api/apk/latest  (public)
exports.getLatestVersion = async (req, res, next) => {
  try {
    const latest = await ApkVersion.findOne({ isPublished: true })
      .select('versionName versionCode releaseNotes isMandatory apkUrl fileSize publishedAt')
      .sort({ publishedAt: -1 });

    if (!latest) {
      return res.status(404).json({
        success: false,
        message: 'No published version available',
      });
    }

    res.status(200).json({ success: true, data: withAbsoluteUrl(req, latest) });
  } catch (err) {
    next(err);
  }
};

// GET /api/apk/download  (public - streams latest published APK)
exports.downloadLatest = async (req, res, next) => {
  try {
    const latest = await ApkVersion.findOne({ isPublished: true }).sort({ publishedAt: -1 });
    if (!latest) {
      return next(new AppError('No published version available', 404));
    }
    if (latest.apkUrl && /^https?:\/\//i.test(latest.apkUrl)) {
      return res.redirect(latest.apkUrl);
    }
    sendApkFile(res, next, latest.fileName, `staffsync-v${latest.versionName}.apk`);
  } catch (err) {
    next(err);
  }
};

// GET /api/apk/file/:filename  (public - only serves files registered in DB)
exports.serveApkFile = async (req, res, next) => {
  try {
    const fileName = path.basename(req.params.filename);
    const apk = await ApkVersion.findOne({ fileName });
    if (!apk) return next(new AppError('APK not found', 404));

    if (apk.apkUrl && /^https?:\/\//i.test(apk.apkUrl)) {
      return res.redirect(apk.apkUrl);
    }

    sendApkFile(res, next, apk.fileName, `staffsync-v${apk.versionName}.apk`);
  } catch (err) {
    next(err);
  }
};

// GET /api/apk  (list all versions)
exports.listVersions = async (req, res, next) => {
  try {
    const versions = await ApkVersion.find().sort({ createdAt: -1 }).select('-__v');
    res.status(200).json({
      success: true,
      data: versions.map((v) => withAbsoluteUrl(req, v)),
    });
  } catch (err) {
    next(err);
  }
};

// DELETE /api/apk/:id
exports.deleteVersion = async (req, res, next) => {
  try {
    const apk = await ApkVersion.findById(req.params.id);
    if (!apk) return next(new AppError('APK version not found', 404));

    if (apk.isPublished) {
      return next(new AppError('Unpublish/replace the published version before deleting it', 400));
    }

    try {
      await deleteApkFile(apk.fileName);
    } catch (e) {
      console.warn('[APK] File delete failed:', e.message);
    }

    await apk.deleteOne();
    res.status(200).json({ success: true, message: 'APK version deleted' });
  } catch (err) {
    next(err);
  }
};

// PATCH /api/apk/:id/url
exports.updateApkUrl = async (req, res, next) => {
  try {
    const { apkUrl } = req.body;
    if (!apkUrl) {
      return next(new AppError('apkUrl is required', 400));
    }
    const apk = await ApkVersion.findById(req.params.id);
    if (!apk) return next(new AppError('APK version not found', 404));

    apk.apkUrl = apkUrl.trim();
    await apk.save();

    res.status(200).json({
      success: true,
      message: 'APK URL updated successfully',
      data: withAbsoluteUrl(req, apk),
    });
  } catch (err) {
    next(err);
  }
};
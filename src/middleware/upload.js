// middleware/upload.js
const multer = require('multer');
const path = require('path');
const AppError = require('../utils/appError');
const fs = require('fs');

// Unified media & APK root (network share \\192.168.1.2\appmedia\hrms with local fallback)
const localUploadsDir = path.join(process.cwd(), 'uploads');
const defaultNetworkPath = '\\\\192.168.1.2\\appmedia\\hrms';
let MEDIA_STORAGE_PATH = process.env.MEDIA_STORAGE_PATH || process.env.APK_FILES_PATH || defaultNetworkPath;
try {
  if (!fs.existsSync(MEDIA_STORAGE_PATH)) {
    fs.mkdirSync(MEDIA_STORAGE_PATH, { recursive: true });
  }
} catch (err) {
  console.warn(`[MEDIA] Primary path (${MEDIA_STORAGE_PATH}) not accessible, falling back to local: ${localUploadsDir}`);
  MEDIA_STORAGE_PATH = localUploadsDir;
  if (!fs.existsSync(MEDIA_STORAGE_PATH)) {
    fs.mkdirSync(MEDIA_STORAGE_PATH, { recursive: true });
  }
}

const detectMimeAndExt = (buffer, options = {}, fallbackResourceType = 'auto') => {
  if (options.mimeType && options.ext) {
    return { mimeType: options.mimeType, ext: options.ext };
  }
  if (options.originalFilename || options.filename) {
    const ext = path.extname(options.originalFilename || options.filename).toLowerCase();
    const extMap = {
      '.pdf': 'application/pdf',
      '.doc': 'application/msword',
      '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      '.txt': 'text/plain',
      '.csv': 'text/csv',
      '.json': 'application/json',
      '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      '.xls': 'application/vnd.ms-excel',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.gif': 'image/gif',
      '.webp': 'image/webp',
      '.svg': 'image/svg+xml',
      '.mp4': 'video/mp4',
      '.mp3': 'audio/mpeg',
      '.wav': 'audio/wav',
    };
    if (ext && extMap[ext]) {
      return { mimeType: options.mimeType || extMap[ext], ext };
    }
  }

  if (Buffer.isBuffer(buffer) && buffer.length >= 4) {
    if (buffer.slice(0, 4).toString('utf8') === '%PDF') {
      return { mimeType: 'application/pdf', ext: '.pdf' };
    }
    if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
      return { mimeType: 'image/png', ext: '.png' };
    }
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
      return { mimeType: 'image/jpeg', ext: '.jpg' };
    }
    if (buffer.slice(0, 4).toString('utf8') === 'GIF8') {
      return { mimeType: 'image/gif', ext: '.gif' };
    }
    if (buffer.slice(0, 4).toString('utf8') === 'RIFF' && buffer.slice(8, 12).toString('utf8') === 'WEBP') {
      return { mimeType: 'image/webp', ext: '.webp' };
    }
    if (buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04) {
      return {
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        ext: '.docx',
      };
    }
    const textHead = buffer.slice(0, 64).toString('utf8').trimStart();
    if (textHead.startsWith('<svg')) {
      return { mimeType: 'image/svg+xml', ext: '.svg' };
    }
  }

  if (fallbackResourceType === 'image') {
    return { mimeType: 'image/jpeg', ext: '.jpg' };
  }
  return { mimeType: options.mimeType || 'application/octet-stream', ext: '' };
};


// --------------------
// APK Storage Path
// --------------------
const localApkDir = path.join(process.cwd(), 'uploads', 'apk');

let APK_FILES_PATH = process.env.APK_FILES_PATH || defaultNetworkPath;

try {
  if (!fs.existsSync(APK_FILES_PATH)) {
    fs.mkdirSync(APK_FILES_PATH, { recursive: true });
  }
} catch (err) {
  console.warn(`[APK] Primary path (${APK_FILES_PATH}) not accessible, falling back to local: ${localApkDir}`);
  APK_FILES_PATH = localApkDir;
  try {
    if (!fs.existsSync(APK_FILES_PATH)) {
      fs.mkdirSync(APK_FILES_PATH, { recursive: true });
    }
  } catch (localErr) {
    console.error('[APK] Failed to initialize fallback directory:', localErr.message);
  }
}


// --------------------
// Upload Configs
// --------------------
const uploadConfigs = {
  profile: {
    extensions: ['.jpg', '.jpeg', '.png', '.gif', '.webp'],
    mimeTypes: ['image/jpeg', 'image/jpg', 'image/png', 'image/gif', 'image/webp'],
    maxSize: 5 * 1024 * 1024, // 5MB
    folder: 'profile_pictures',
    resourceType: 'image'
  },

  badge: {
    extensions: ['.jpg', '.jpeg', '.png', '.gif', '.webp'],
    mimeTypes: ['image/jpeg', 'image/jpg', 'image/png', 'image/gif', 'image/webp'],
    maxSize: 2 * 1024 * 1024, // 2MB
    folder: 'badges',
    resourceType: 'image'
  },

  expense: {
    extensions: ['.jpg', '.jpeg', '.png', '.pdf', '.doc', '.docx', '.txt'],
    mimeTypes: [
      'image/jpeg', 'image/jpg', 'image/png',
      'application/pdf',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'text/plain'
    ],
    maxSize: 10 * 1024 * 1024, // 10MB
    folder: 'expenses',
    resourceType: 'auto'
  },

  chat: {
    extensions: ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.pdf', '.mp4', '.mp3', '.mov', '.wav'],
    mimeTypes: [
      'image/jpeg', 'image/jpg', 'image/png', 'image/gif', 'image/webp',
      'application/pdf',
      'video/mp4', 'video/quicktime',
      'audio/mpeg', 'audio/wav'
    ],
    maxSize: 25 * 1024 * 1024, // 25MB
    folder: 'chat_attachments',
    resourceType: 'auto'
  },

  bulk: {
    extensions: ['.csv', '.json', '.xlsx', '.xls'],
    mimeTypes: [
      'text/csv',
      'application/json',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-excel',
      'text/plain',
      'text/x-csv',
      'application/csv',
      'text/comma-separated-values'
    ],
    maxSize: 15 * 1024 * 1024, // 15MB
    folder: 'bulk_imports',
    resourceType: 'raw'
  },

  holiday: {
    extensions: ['.jpg', '.jpeg', '.png', '.gif', '.webp'],
    mimeTypes: [
      'image/jpeg', 'image/jpg', 'image/png', 'image/gif', 'image/webp'
    ],
    maxSize: 10 * 1024 * 1024, // 10MB
    folder: 'holiday_images',
    resourceType: 'image'
  },

  group: {
    extensions: ['.jpg', '.jpeg', '.png', '.gif', '.webp'],
    mimeTypes: ['image/jpeg', 'image/jpg', 'image/png', 'image/gif', 'image/webp'],
    maxSize: 5 * 1024 * 1024, // 5MB
    folder: 'group_avatars',
    resourceType: 'image'
  },

  chatProfile: {
    extensions: ['.jpg', '.jpeg', '.png', '.gif', '.webp'],
    mimeTypes: ['image/jpeg', 'image/jpg', 'image/png', 'image/gif', 'image/webp'],
    maxSize: 3 * 1024 * 1024, // 3MB
    folder: 'chat_profiles',
    resourceType: 'image'
  },

  messageAttachment: {
    extensions: ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.pdf', '.doc', '.docx', '.txt', '.mp3', '.mp4', '.mov', '.avi', '.zip', '.rar'],
    mimeTypes: [
      'image/jpeg', 'image/jpg', 'image/png', 'image/gif', 'image/webp',
      'application/pdf',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'text/plain',
      'audio/mpeg', 'audio/wav',
      'video/mp4', 'video/quicktime', 'video/x-msvideo',
      'application/zip', 'application/x-rar-compressed'
    ],
    maxSize: 15 * 1024 * 1024, // 15MB
    folder: 'message_attachments',
    resourceType: 'auto'
  },
  onboarding: {
    extensions: [
      '.jpg', '.jpeg', '.png', '.webp',
      '.pdf',
      '.doc', '.docx',
    ],
    mimeTypes: [
      'image/jpeg', 'image/jpg', 'image/png', 'image/webp',
      'application/pdf',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ],
    maxSize: 10 * 1024 * 1024, // 10MB
    folder: 'onboarding_documents',
    resourceType: 'auto',
  },
  policy: {
    extensions: ['.pdf', '.doc', '.docx'],
    mimeTypes: [
      'application/pdf',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ],
    maxSize: 30 * 1024 * 1024, // 30MB
    folder: 'company_policies',
    resourceType: 'auto',
  },
  resume: {
    extensions: ['.pdf', '.doc', '.docx', '.txt', '.jpg', '.jpeg', '.png'],
    mimeTypes: [
      'application/pdf',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'text/plain',
      'image/jpeg', 'image/jpg', 'image/png',
    ],
    maxSize: 10 * 1024 * 1024, // 10MB
    folder: 'recruitment_resumes',
    resourceType: 'auto',
  },
  apk: {
    extensions: ['.apk'],
    mimeTypes: [
      'application/vnd.android.package-archive',
      'application/octet-stream',
      'application/zip',
    ],
    maxSize: 150 * 1024 * 1024, // 150MB
    folder: 'apk_releases', // unused (stored on the network share), kept for consistency
    resourceType: 'raw',
  },
};

// APK: disk storage (88MB file ko RAM me nahi rakhna), seedha network share par
const apkStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, APK_FILES_PATH),
  filename: (req, file, cb) => {
    const unique = Date.now() + '-' + Math.round(Math.random() * 1e9);
    cb(null, `tmp_apk_${unique}.apk`); // final naam saveApkFile me rename hoga
  },
});

const apkUpload = multer({
  storage: apkStorage,
  fileFilter: createFileFilter('apk'),
  limits: { fileSize: uploadConfigs.apk.maxSize }, // 150MB
});


// --------------------
// Multer Setup
// --------------------
const storage = multer.memoryStorage();

// General file filter (default)
const fileFilter = (req, file, cb) => {
  const uploadType = req.body.type || 'expense';
  const config = uploadConfigs[uploadType];

  console.log(`[UPLOAD] Incoming file: ${file.originalname}, type: ${file.mimetype}, uploadType: ${uploadType}`);

  if (!config) {
    console.log('[UPLOAD] Invalid upload type:', uploadType);
    return cb(new AppError('Invalid upload type', 400));
  }

  const fileExt = path.extname(file.originalname).toLowerCase();

  // Check file extension first
  if (!config.extensions.includes(fileExt)) {
    console.log('[UPLOAD] Invalid file extension:', fileExt);
    return cb(
      new AppError(
        `Invalid file type for ${uploadType}. Allowed: ${config.extensions.join(', ')}`,
        400
      )
    );
  }

  const allowedMimeTypes = [...config.mimeTypes, 'application/octet-stream'];

  if (allowedMimeTypes.includes(file.mimetype)) {
    console.log('[UPLOAD] File accepted');
    cb(null, true);
  } else {
    console.log('[UPLOAD] Invalid MIME type:', file.mimetype);
    cb(
      new AppError(
        `Invalid file type for ${uploadType}. Allowed: ${config.extensions.join(', ')}`,
        400
      )
    );
  }
};

// Create multer instance
const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: 25 * 1024 * 1024 // max cap, per-type enforced logically
  }
});

// --------------------
// Specialized Upload Functions
// --------------------

// 1. General upload function using network share (\\192.168.1.2\appmedia\hrms) or local fallback
const uploadToMediaStorage = async (buffer, uploadType = 'expense', options = {}) => {
  const config = uploadConfigs[uploadType];

  if (!config) {
    throw new Error(`Invalid upload type: ${uploadType}`);
  }

  if (!Buffer.isBuffer(buffer)) {
    throw new Error('Invalid file buffer');
  }

  const folder = String(options.folder || config.folder || 'uploads')
    .replace(/\.\./g, '')
    .replace(/^\/+|\/+$/g, '');
  const { mimeType, ext } = detectMimeAndExt(buffer, options, options.resource_type || config.resourceType);

  const rawId = options.public_id
    ? String(options.public_id).replace(/[^a-zA-Z0-9._-]/g, '_')
    : `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

  const fileName = rawId.endsWith(ext) || !ext ? rawId : `${rawId}${ext}`;
  const targetDir = path.join(MEDIA_STORAGE_PATH, folder);
  fs.mkdirSync(targetDir, { recursive: true });

  const fullPath = path.join(targetDir, fileName);
  fs.writeFileSync(fullPath, buffer);

  const storagePath = `${folder}/${fileName}`;
  const publicBase = (process.env.API_PUBLIC_URL || '').replace(/\/+$/, '');
  const publicUrl = publicBase ? `${publicBase}/uploads/${storagePath}` : `/uploads/${storagePath}`;

  console.log(`[MEDIA STORAGE] Saved ${uploadType} -> ${fullPath}`);

  return {
    url: publicUrl,
    publicId: storagePath,
    format: ext ? ext.replace('.', '') : '',
    bytes: buffer.length,
    width: null,
    height: null,
    resourceType: mimeType.startsWith('image/') ? 'image' : mimeType.startsWith('video/') ? 'video' : 'raw',
    originalFilename: options.originalFilename || fileName,
  };
};

// Backward-compatible alias used by controllers
const uploadToCloudinary = uploadToMediaStorage;

// 2. Specialized Expense Upload
const uploadExpenseFile = async (buffer, options = {}) => {
  return uploadToCloudinary(buffer, 'expense', {
    folder: options.folder || 'expenses',
    resource_type: options.resource_type || 'auto',
    ...options
  });
};

// 3. Specialized Chat Upload
const uploadChatAttachment = async (buffer, fileType = 'auto', options = {}) => {
  // Determine resource type based on fileType
  let resourceType = 'auto';
  if (fileType) {
    if (fileType.startsWith('image/')) {
      resourceType = 'image';
    } else if (fileType.startsWith('video/')) {
      resourceType = 'video';
    } else if (fileType.startsWith('audio/')) {
      resourceType = 'video'; // Cloudinary uses 'video' for audio
    } else if (fileType.includes('pdf') || fileType.includes('document')) {
      resourceType = 'raw';
    }
  }

  return uploadToCloudinary(buffer, 'chat', {
    folder: options.folder || 'chat_attachments',
    resource_type: resourceType,
    ...options
  });
};

// 4. Base64 Upload Function (Supabase Storage)
const uploadBase64ToCloudinary = async (base64String, options = {}) => {
  let cleanBase64 = base64String;
  let detectedMime = '';

  const mimeMatch = /^data:([^;]+);base64,/.exec(String(base64String || ''));
  if (mimeMatch) {
    detectedMime = mimeMatch[1];
    cleanBase64 = base64String.split('base64,')[1];
  } else if (String(cleanBase64).includes('base64,')) {
    cleanBase64 = cleanBase64.split('base64,')[1];
  }

  if (!cleanBase64 || cleanBase64.trim() === '') {
    throw new Error('Invalid base64 data');
  }

  const buffer = Buffer.from(cleanBase64, 'base64');
  const extFromMime = {
    'image/jpeg': '.jpg',
    'image/jpg': '.jpg',
    'image/png': '.png',
    'image/webp': '.webp',
    'image/gif': '.gif',
    'application/pdf': '.pdf',
  }[detectedMime];

  return uploadToSupabase(buffer, 'expense', {
    folder: options.folder || 'uploads',
    mimeType: detectedMime || undefined,
    ext: extFromMime || undefined,
    ...options,
  });
};

// 5. Profile Picture Upload
const uploadProfilePicture = async (buffer, options = {}) => {
  return uploadToCloudinary(buffer, 'profile', {
    folder: options.folder || 'profile_pictures',
    resource_type: 'image',
    transformation: [
      { width: 500, height: 500, crop: 'fill' },
      { quality: 'auto', fetch_format: 'auto' }
    ],
    ...options
  });
};

// 6. Badge Image Upload
const uploadBadgeImage = async (buffer, options = {}) => {
  return uploadToCloudinary(buffer, 'badge', {
    folder: options.folder || 'badges',
    resource_type: 'image',
    transformation: [
      { width: 300, height: 300, crop: 'fill' },
      { quality: 'auto', fetch_format: 'auto' }
    ],
    ...options
  });
};

// 7. Bulk Import Upload
const uploadBulkFile = async (buffer, options = {}) => {
  return uploadToCloudinary(buffer, 'bulk', {
    folder: options.folder || 'bulk_imports',
    resource_type: 'raw',
    ...options
  });
};

// 8. Group Avatar Upload
const uploadGroupAvatar = async (buffer, options = {}) => {
  return uploadToCloudinary(buffer, 'group', {
    folder: options.folder || 'group_avatars',
    resource_type: 'image',
    transformation: [
      { width: 800, height: 800, crop: 'fill' },
      { quality: 'auto', fetch_format: 'auto' }
    ],
    ...options
  });
};

// 9. Chat Profile Picture Upload
const uploadChatProfile = async (buffer, options = {}) => {
  return uploadToCloudinary(buffer, 'chatProfile', {
    folder: options.folder || 'chat_profiles',
    resource_type: 'image',
    transformation: [
      { width: 500, height: 500, crop: 'fill' },
      { quality: 'auto', fetch_format: 'auto' }
    ],
    ...options
  });
};

// 10. Message Attachment Upload
const uploadMessageAttachment = async (buffer, fileType, options = {}) => {
  let resourceType = 'auto';
  if (fileType) {
    if (fileType.startsWith('image/')) {
      resourceType = 'image';
    } else if (fileType.startsWith('video/')) {
      resourceType = 'video';
    } else if (fileType.startsWith('audio/')) {
      resourceType = 'video';
    } else if (fileType.includes('pdf') || fileType.includes('document')) {
      resourceType = 'raw';
    }
  }

  return uploadToCloudinary(buffer, 'messageAttachment', {
    folder: options.folder || 'message_attachments',
    resource_type: resourceType,
    ...options
  });
};

// 11. Multi-file Upload
const uploadMultipleFiles = async (files, uploadType = 'expense', options = {}) => {
  const uploadPromises = files.map(file =>
    uploadToCloudinary(file.buffer, uploadType, {
      folder: options.folder,
      resource_type: options.resource_type,
      public_id: `${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
      ...options
    })
  );

  return Promise.all(uploadPromises);
};

// 12. Holiday Image Upload
const uploadHolidayImage = async (buffer, options = {}) => {
  return uploadToCloudinary(buffer, 'holiday', {
    folder: options.folder || 'holiday_images',
    resource_type: 'image',
    transformation: [
      { width: 1200, height: 800, crop: 'fill', gravity: 'auto' },
      { quality: 'auto', fetch_format: 'auto' }
    ],
    ...options
  });
};

// 13. Holiday Thumbnail Upload (for list views)
const uploadHolidayThumbnail = async (buffer, options = {}) => {
  return uploadToCloudinary(buffer, 'holiday', {
    folder: options.folder || 'holiday_thumbnails',
    resource_type: 'image',
    transformation: [
      { width: 400, height: 300, crop: 'fill', gravity: 'auto' },
      { quality: 'auto', fetch_format: 'auto' }
    ],
    ...options
  });
};

// 14. Onboarding Document Upload
const uploadOnboardingDocument = async (buffer, options = {}) => {
  return uploadToCloudinary(buffer, 'onboarding', {
    folder: options.folder || 'onboarding_documents',
    resource_type: 'auto',
    ...options,
  });
};

// 15. Recruitment Resume Upload
const uploadResume = async (buffer, options = {}) => {
  return uploadToCloudinary(buffer, 'resume', {
    folder: options.folder || 'recruitment_resumes',
    resource_type: 'auto',
    ...options,
  });
};


// APK save: temp file ko final naam do
const saveApkFile = async (file, versionCode, versionName) => {
  const safeName = String(versionName).replace(/[^\w.\-]/g, '');
  const customFilename = `app_v${safeName}_${versionCode}_${Date.now()}.apk`;
  const finalPath = path.join(APK_FILES_PATH, customFilename);

  fs.renameSync(file.path, finalPath);

  return {
    customFilename,
    apkUrl: `/api/apk/file/${customFilename}`,
    fileSize: file.size,
    originalName: file.originalname,
    fullPath: finalPath,
  };
};

const getLatestApkInfo = async () => {
  try {
    const files = fs.readdirSync(APK_FILES_PATH)
      .filter((f) => path.extname(f).toLowerCase() === '.apk' && !f.startsWith('tmp_apk_'));
    if (!files.length) return null;

    const withStats = files.map((file) => {
      const p = path.join(APK_FILES_PATH, file);
      return { file, stats: fs.statSync(p), path: p };
    });
    withStats.sort((a, b) => b.stats.mtimeMs - a.stats.mtimeMs);

    const latest = withStats[0];
    const m = latest.file.match(/app_v([\d.]+)_(\d+)/);
    return {
      filename: latest.file,
      versionName: m ? m[1] : '1.0.0',
      versionCode: m ? parseInt(m[2], 10) : 1,
      fileSize: latest.stats.size,
      lastModified: latest.stats.mtime,
      downloadUrl: `/api/uploads/apk/${latest.file}`,
      fullPath: latest.path,
    };
  } catch (e) {
    return null;
  }
};

const deleteApkFile = async (filename) => {
  const p = path.join(APK_FILES_PATH, path.basename(filename)); // path traversal se bachav
  if (fs.existsSync(p)) {
    fs.unlinkSync(p);
    return true;
  }
  return false;
};

// --------------------
// Helper Functions
// --------------------

// Delete file from local/network media storage
const deleteFromMediaStorage = async (publicId) => {
  if (!publicId) return { result: 'skipped' };
  const cleanPath = String(publicId).replace(/^\/+/, '').replace(/\.\./g, '');
  const targetPath = path.join(MEDIA_STORAGE_PATH, cleanPath);
  if (fs.existsSync(targetPath)) {
    fs.unlinkSync(targetPath);
    return { result: 'ok' };
  }
  return { result: 'not_found' };
};

const deleteFromCloudinary = deleteFromMediaStorage;

// Delete multiple files
const deleteMultipleFromCloudinary = async (publicIds) => {
  if (!Array.isArray(publicIds) || !publicIds.length) return { result: 'skipped' };
  return Promise.all(publicIds.map((p) => deleteFromMediaStorage(p)));
};

// Get file metadata / public URL
const getCloudinaryResourceInfo = async (publicId) => {
  const cleanPath = String(publicId || '').replace(/^\/+/, '').replace(/\.\./g, '');
  const publicBase = (process.env.API_PUBLIC_URL || '').replace(/\/+$/, '');
  return {
    publicId: cleanPath,
    url: publicBase ? `${publicBase}/uploads/${cleanPath}` : `/uploads/${cleanPath}`,
  };
};

// Generate public URL
const generateImageUrl = (publicId) => {
  const cleanPath = String(publicId || '').replace(/^\/+/, '').replace(/\.\./g, '');
  const publicBase = (process.env.API_PUBLIC_URL || '').replace(/\/+$/, '');
  return publicBase ? `${publicBase}/uploads/${cleanPath}` : `/uploads/${cleanPath}`;
};

// --------------------
// Multer Instances for Different Upload Types
// --------------------

// Helper function to create file filters for specialized uploads
function createFileFilter(uploadType) {
  return (req, file, cb) => {
    const config = uploadConfigs[uploadType];

    console.log(`[UPLOAD ${uploadType.toUpperCase()}] File: ${file.originalname}, type: ${file.mimetype}`);

    if (!config) {
      return cb(new AppError(`Invalid upload type: ${uploadType}`, 400));
    }

    const fileExt = path.extname(file.originalname).toLowerCase();

    if (!config.extensions.includes(fileExt)) {
      console.log(`[UPLOAD] Invalid file extension for ${uploadType}:`, fileExt);
      return cb(
        new AppError(
          `Invalid file type for ${uploadType}. Allowed: ${config.extensions.join(', ')}`,
          400
        )
      );
    }

    const allowedMimeTypes = [...config.mimeTypes, 'application/octet-stream'];

    if (allowedMimeTypes.includes(file.mimetype) || (uploadType === 'bulk' && config.extensions.includes(fileExt))) {
      console.log(`[UPLOAD] ${uploadType} file accepted`);
      cb(null, true);
    } else {
      console.log(`[UPLOAD] Invalid MIME type for ${uploadType}:`, file.mimetype);
      cb(
        new AppError(
          `Invalid file type for ${uploadType}. Allowed: ${config.extensions.join(', ')}`,
          400
        )
      );
    }
  };
}

// Create specialized multer instances
const profileUpload = multer({
  storage,
  fileFilter: createFileFilter('profile'),
  limits: { fileSize: uploadConfigs.profile.maxSize }
});

const badgeUpload = multer({
  storage,
  fileFilter: createFileFilter('badge'),
  limits: { fileSize: uploadConfigs.badge.maxSize }
});

const chatUpload = multer({
  storage,
  fileFilter: createFileFilter('chat'),
  limits: { fileSize: uploadConfigs.chat.maxSize }
});

const expenseUpload = multer({
  storage,
  fileFilter: createFileFilter('expense'),
  limits: { fileSize: uploadConfigs.expense.maxSize }
});

const bulkUpload = multer({
  storage,
  fileFilter: createFileFilter('bulk'),
  limits: { fileSize: uploadConfigs.bulk.maxSize }
});

const groupUpload = multer({
  storage,
  fileFilter: createFileFilter('group'),
  limits: { fileSize: uploadConfigs.group.maxSize }
});

const chatProfileUpload = multer({
  storage,
  fileFilter: createFileFilter('chatProfile'),
  limits: { fileSize: uploadConfigs.chatProfile.maxSize }
});

const messageAttachmentUpload = multer({
  storage,
  fileFilter: createFileFilter('messageAttachment'),
  limits: { fileSize: uploadConfigs.messageAttachment.maxSize }
});

const holidayUpload = multer({
  storage,
  fileFilter: createFileFilter('holiday'),
  limits: { fileSize: uploadConfigs.holiday.maxSize }
});

// Single file upload for any type (dynamic based on type field)
const singleUpload = multer({
  storage,
  fileFilter,
  limits: { fileSize: 25 * 1024 * 1024 }
}).single('file');

// Multiple file upload for any type
const multipleUpload = multer({
  storage,
  fileFilter,
  limits: { fileSize: 25 * 1024 * 1024 }
}).array('files', 10); // Max 10 files

const onboardingUpload = multer({
  storage,
  fileFilter: createFileFilter('onboarding'),
  limits: { fileSize: uploadConfigs.onboarding.maxSize },
});

const resumeUpload = multer({
  storage,
  fileFilter: createFileFilter('resume'),
  limits: { fileSize: uploadConfigs.resume.maxSize },
});

// --------------------
// Export
// --------------------
module.exports = {
  upload,
  profileUpload,
  badgeUpload,
  chatUpload,
  expenseUpload,
  bulkUpload,
  groupUpload,
  chatProfileUpload,
  messageAttachmentUpload,
  singleUpload,
  multipleUpload,
  MEDIA_STORAGE_PATH,
  uploadToMediaStorage,
  deleteFromMediaStorage,
  uploadToCloudinary,
  uploadToSupabase: uploadToMediaStorage,
  uploadExpenseFile,
  uploadChatAttachment,
  uploadBase64ToCloudinary,
  uploadProfilePicture,
  uploadBadgeImage,
  uploadBulkFile,
  uploadGroupAvatar,
  uploadChatProfile,
  uploadMessageAttachment,
  uploadMultipleFiles,
  deleteFromCloudinary,
  deleteFromSupabase: deleteFromMediaStorage,
  deleteMultipleFromCloudinary,
  getCloudinaryResourceInfo,
  generateImageUrl,
  uploadConfigs,
  cloudinary: require('../config/cloudinary'),
  holidayUpload,
  uploadHolidayImage,
  uploadHolidayThumbnail,
  onboardingUpload,
  uploadOnboardingDocument,
  resumeUpload,
  uploadResume,
  apkUpload,
  saveApkFile,
  getLatestApkInfo,
  deleteApkFile,
  APK_FILES_PATH,
};
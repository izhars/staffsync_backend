// config/cloudinary.js — Local / Network Share Storage Compatibility Layer (Cloudinary removed)
const fs = require('fs');
const path = require('path');

const localUploadsDir = path.join(process.cwd(), 'uploads');
const defaultNetworkPath = '\\\\192.168.1.2\\appmedia\\hrms';
let MEDIA_STORAGE_PATH = process.env.MEDIA_STORAGE_PATH || process.env.APK_FILES_PATH || defaultNetworkPath;
try {
  if (!fs.existsSync(MEDIA_STORAGE_PATH)) {
    fs.mkdirSync(MEDIA_STORAGE_PATH, { recursive: true });
  }
} catch (_) {
  MEDIA_STORAGE_PATH = localUploadsDir;
  if (!fs.existsSync(MEDIA_STORAGE_PATH)) {
    fs.mkdirSync(MEDIA_STORAGE_PATH, { recursive: true });
  }
}

module.exports = {
  config: () => {},
  uploader: {
    upload: async (filePathOrDataUri, options = {}) => {
      const folder = String(options.folder || 'uploads')
        .replace(/\.\./g, '')
        .replace(/^\/+|\/+$/g, '');

      let buffer;
      let ext = '.jpg';
      if (String(filePathOrDataUri).startsWith('data:')) {
        const m = /^data:([^;]+);base64,(.+)$/.exec(filePathOrDataUri);
        buffer = Buffer.from(m ? m[2] : '', 'base64');
        const mime = m ? m[1] : 'image/jpeg';
        ext = mime.includes('png') ? '.png' : mime.includes('pdf') ? '.pdf' : '.jpg';
      } else {
        buffer = fs.readFileSync(filePathOrDataUri);
        ext = path.extname(filePathOrDataUri) || '.jpg';
      }

      const fileName = `${Date.now()}_${Math.random().toString(36).slice(2, 9)}${ext}`;
      const targetDir = path.join(MEDIA_STORAGE_PATH, folder);
      fs.mkdirSync(targetDir, { recursive: true });
      fs.writeFileSync(path.join(targetDir, fileName), buffer);

      const storagePath = `${folder}/${fileName}`;
      const publicBase = (process.env.API_PUBLIC_URL || '').replace(/\/+$/, '');
      const url = publicBase ? `${publicBase}/uploads/${storagePath}` : `/uploads/${storagePath}`;
      return {
        secure_url: url,
        url,
        public_id: storagePath,
        format: ext.replace('.', ''),
        bytes: buffer.length,
        resource_type: ext === '.pdf' ? 'raw' : 'image',
      };
    },
    destroy: async (publicId) => {
      if (!publicId) return { result: 'skipped' };
      const cleanPath = String(publicId).replace(/^\/+/, '').replace(/\.\./g, '');
      const targetPath = path.join(MEDIA_STORAGE_PATH, cleanPath);
      if (fs.existsSync(targetPath)) {
        fs.unlinkSync(targetPath);
        return { result: 'ok' };
      }
      return { result: 'not_found' };
    },
  },
};

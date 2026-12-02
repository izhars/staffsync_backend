// config/cloudinary.js — Supabase Storage compatibility layer
const fs = require('fs');
const path = require('path');
const { getSupabaseClient, ensureStorageBucket, SUPABASE_BUCKET } = require('./supabase');

const guessMime = (ext) => {
  const map = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.svg': 'image/svg+xml',
    '.pdf': 'application/pdf',
    '.doc': 'application/msword',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  };
  return map[String(ext || '').toLowerCase()] || 'application/octet-stream';
};

module.exports = {
  config: () => {},
  uploader: {
    upload: async (filePathOrDataUri, options = {}) => {
      await ensureStorageBucket(SUPABASE_BUCKET);
      const client = getSupabaseClient();
      const folder = String(options.folder || 'uploads').replace(/^\/+|\/+$/g, '');

      let buffer;
      let ext = '.bin';
      if (String(filePathOrDataUri).startsWith('data:')) {
        const m = /^data:([^;]+);base64,(.+)$/.exec(filePathOrDataUri);
        buffer = Buffer.from(m ? m[2] : '', 'base64');
        const mime = m ? m[1] : 'application/octet-stream';
        ext = mime.includes('png') ? '.png' : mime.includes('pdf') ? '.pdf' : '.jpg';
      } else {
        buffer = fs.readFileSync(filePathOrDataUri);
        ext = path.extname(filePathOrDataUri) || '.jpg';
      }

      const fileName = `${Date.now()}_${Math.random().toString(36).slice(2, 9)}${ext}`;
      const storagePath = `${folder}/${fileName}`;
      const mimeType = guessMime(ext);

      const { error } = await client.storage
        .from(SUPABASE_BUCKET)
        .upload(storagePath, buffer, { contentType: mimeType, upsert: true });

      if (error) throw new Error(`Storage upload failed: ${error.message}`);

      const { data: pub } = client.storage.from(SUPABASE_BUCKET).getPublicUrl(storagePath);
      return {
        secure_url: pub?.publicUrl,
        url: pub?.publicUrl,
        public_id: storagePath,
        format: ext.replace('.', ''),
        bytes: buffer.length,
        resource_type: mimeType.startsWith('image/') ? 'image' : 'raw',
      };
    },
    destroy: async (publicId) => {
      if (!publicId) return { result: 'skipped' };
      const client = getSupabaseClient();
      const { error } = await client.storage.from(SUPABASE_BUCKET).remove([String(publicId).replace(/^\/+/, '')]);
      if (error) return { result: 'error', error: error.message };
      return { result: 'ok' };
    },
  },
};

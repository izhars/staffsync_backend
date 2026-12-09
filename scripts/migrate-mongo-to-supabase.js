// scripts/migrate-mongo-to-supabase.js
// Usage:
//   node scripts/migrate-mongo-to-supabase.js             -> migrates all data + Cloudinary media -> Supabase
//   node scripts/migrate-mongo-to-supabase.js --dry-run   -> validates source counts & checks target tables
//   node scripts/migrate-mongo-to-supabase.js --skip-media -> copies rows without downloading Cloudinary files

const path = require('path');
const fs = require('fs');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const mongoose = require('mongoose');
const { getSupabaseClient, ensureStorageBucket, SUPABASE_BUCKET } = require('../src/config/supabase');

const DRY_RUN = process.argv.includes('--dry-run');
const SKIP_MEDIA = process.argv.includes('--skip-media');
const SWITCH_ENV = process.argv.includes('--switch-env');
const ONLY_ARG = process.argv.find((a) => a.startsWith('--only='));
const ONLY_TABLES = ONLY_ARG
  ? new Set(ONLY_ARG.slice('--only='.length).split(',').map((s) => s.trim()).filter(Boolean))
  : null;

const mediaUrlCache = new Map();

const toIdStr = (val) => {
  if (val === null || val === undefined) return val;
  if (typeof val === 'string') return val;
  if (typeof val.toHexString === 'function') return val.toHexString();
  if (typeof val === 'object' && val._id !== undefined) return toIdStr(val._id);
  return String(val);
};

const serializePlain = (val) => {
  if (val === undefined) return undefined;
  if (val === null) return null;
  if (val instanceof Date) return val.toISOString();
  if (typeof val.toHexString === 'function') return val.toHexString();
  if (Buffer.isBuffer(val)) return val.toString('base64');
  if (Array.isArray(val)) return val.map(serializePlain);
  if (typeof val === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) out[k] = serializePlain(v);
    }
    return out;
  }
  return val;
};

const migrateCloudinaryUrl = async (url, collectionName, docId, client) => {
  if (!url || typeof url !== 'string' || !url.includes('res.cloudinary.com')) {
    return { url, publicId: null, migrated: false };
  }
  if (mediaUrlCache.has(url)) return mediaUrlCache.get(url);

  try {
    const resp = await fetch(url);
    if (!resp.ok) {
      return { url, publicId: null, migrated: false };
    }
    const contentType = resp.headers.get('content-type') || 'application/octet-stream';
    const arrBuf = await resp.arrayBuffer();
    const buffer = Buffer.from(arrBuf);

    const urlPath = new URL(url).pathname;
    const base = path.basename(urlPath).replace(/[^a-zA-Z0-9._-]/g, '_') || 'file';
    const ext = path.extname(base) || (contentType.includes('pdf') ? '.pdf' : contentType.includes('png') ? '.png' : '.jpg');
    const storagePath = `migrated/${collectionName}/${docId}_${base.endsWith(ext) ? base : base + ext}`;

    const { error } = await client.storage.from(SUPABASE_BUCKET).upload(storagePath, buffer, {
      contentType,
      upsert: true,
    });
    if (error) {
      return { url, publicId: null, migrated: false };
    }
    const { data: pub } = client.storage.from(SUPABASE_BUCKET).getPublicUrl(storagePath);
    const result = { url: pub.publicUrl, publicId: storagePath, migrated: true };
    mediaUrlCache.set(url, result);
    return result;
  } catch (_) {
    return { url, publicId: null, migrated: false };
  }
};

const rewriteMediaInObject = async (obj, collectionName, docId, client, stats) => {
  if (!obj || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) {
    for (let i = 0; i < obj.length; i++) {
      if (typeof obj[i] === 'string' && obj[i].includes('res.cloudinary.com')) {
        const res = await migrateCloudinaryUrl(obj[i], collectionName, docId, client);
        if (res.migrated) {
          obj[i] = res.url;
          stats.mediaMigrated++;
        }
      } else if (typeof obj[i] === 'object') {
        await rewriteMediaInObject(obj[i], collectionName, docId, client, stats);
      }
    }
    return obj;
  }

  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === 'string' && v.includes('res.cloudinary.com')) {
      const res = await migrateCloudinaryUrl(v, collectionName, docId, client);
      if (res.migrated) {
        obj[k] = res.url;
        if (obj.publicId) obj.publicId = res.publicId;
        if (obj.cloudinaryId) obj.cloudinaryId = res.publicId;
        if (obj.profilePicturePublicId && k === 'profilePicture') obj.profilePicturePublicId = res.publicId;
        stats.mediaMigrated++;
      }
    } else if (v && typeof v === 'object') {
      await rewriteMediaInObject(v, collectionName, docId, client, stats);
    }
  }
  return obj;
};

const extractSqlRow = (schema, plain) => {
  const paths = schema?.paths || {};
  const id = toIdStr(plain._id);
  const row = {
    id,
    doc: { ...plain, _id: id },
    created_at: plain.createdAt ? new Date(plain.createdAt).toISOString() : new Date().toISOString(),
    updated_at: plain.updatedAt ? new Date(plain.updatedAt).toISOString() : new Date().toISOString(),
  };

  if (paths.organization) row.organization = plain.organization ? toIdStr(plain.organization) : null;
  if (paths.user) row.user_id = plain.user ? toIdStr(plain.user) : null;
  if (paths.employee) row.employee = plain.employee ? toIdStr(plain.employee) : null;
  if (paths.email) row.email = plain.email ? String(plain.email) : null;
  if (paths.employeeId) row.employee_id = plain.employeeId ? String(plain.employeeId) : null;
  if (paths.status) row.status = plain.status ? String(plain.status) : null;
  if (paths.isActive) row.is_active = plain.isActive !== undefined ? Boolean(plain.isActive) : true;
  if (paths.date) row.date = plain.date ? new Date(plain.date).toISOString() : null;
  if (paths.companyCode) row.company_code = plain.companyCode ? String(plain.companyCode) : null;
  if (paths.slug) row.slug = plain.slug ? String(plain.slug) : null;

  return row;
};

async function run() {
  if (!process.env.MONGODB_URI) {
    console.error('❌ MONGODB_URI is missing in .env');
    process.exit(1);
  }

  // Load all Mongoose models
  const modelsDir = path.join(__dirname, '..', 'src', 'models');
  for (const f of fs.readdirSync(modelsDir).filter((x) => x.endsWith('.js')).sort()) {
    require(path.join(modelsDir, f));
  }

  await mongoose.connect(process.env.MONGODB_URI);
  console.log('✅ Connected to MongoDB source.');

  const supabase = getSupabaseClient();
  if (!DRY_RUN) {
    await ensureStorageBucket(SUPABASE_BUCKET);
  }
  console.log(`✅ Connected to Supabase Storage bucket "${SUPABASE_BUCKET}".`);

  // Verify whether schema tables exist in Supabase yet
  const { error: probeErr } = await supabase.from('users').select('id').limit(1);
  if (probeErr) {
    console.log('\n⚠️  Supabase tables are not created yet:', probeErr.message);
    console.log('👉 Please run C:\\Users\\noor\\staffsync-backend\\supabase\\schema.sql in your Supabase Dashboard -> SQL Editor.');
    if (!DRY_RUN) {
      await mongoose.disconnect();
      process.exit(2);
    }
  } else {
    console.log('✅ Supabase PostgreSQL tables detected!');
  }

  const modelNames = mongoose.modelNames().sort();
  const db = mongoose.connection.db;
  const stats = { collections: 0, docsRead: 0, docsMigrated: 0, mediaMigrated: 0 };
  const summary = [];

  for (const modelName of modelNames) {
    const model = mongoose.model(modelName);
    const table = model.collection.collectionName;
    if (ONLY_TABLES && !ONLY_TABLES.has(table)) continue;
    const rawDocs = await db.collection(table).find({}).toArray();
    stats.collections++;
    stats.docsRead += rawDocs.length;

    if (rawDocs.length === 0) {
      summary.push({ table, mongo: 0, supabase: 0, status: 'empty' });
      continue;
    }

    if (DRY_RUN) {
      summary.push({ table, mongo: rawDocs.length, supabase: 'dry-run', status: 'ready' });
      continue;
    }

    const rows = [];
    for (const raw of rawDocs) {
      const plain = serializePlain(raw);
      if (!SKIP_MEDIA) {
        await rewriteMediaInObject(plain, table, plain._id, supabase, stats);
      }
      rows.push(extractSqlRow(model.schema, plain));
    }

    const batchSize = 200;
    for (let i = 0; i < rows.length; i += batchSize) {
      const chunk = rows.slice(i, i + batchSize);
      const { error } = await supabase.from(table).upsert(chunk, { onConflict: 'id' });
      if (error) {
        throw new Error(`Failed migrating "${table}": ${error.message}`);
      }
    }

    const { count: sbCount } = await supabase
      .from(table)
      .select('id', { count: 'exact', head: true });

    stats.docsMigrated += rows.length;
    summary.push({
      table,
      mongo: rawDocs.length,
      supabase: sbCount ?? rows.length,
      status: (sbCount ?? rows.length) >= rawDocs.length ? 'OK' : 'MISMATCH',
    });
  }

  console.log('\n── Migration Summary ──────────────────────────────────────');
  const nonEmpty = summary.filter((s) => s.mongo > 0);
  console.table(nonEmpty);
  console.log(
    `Total collections: ${stats.collections} | Non-empty: ${nonEmpty.length} | Source docs: ${stats.docsRead} | Migrated docs: ${stats.docsMigrated} | Cloudinary->Supabase files: ${stats.mediaMigrated}`
  );

  if (!DRY_RUN && SWITCH_ENV) {
    const envPath = path.join(__dirname, '..', '.env');
    let envText = fs.readFileSync(envPath, 'utf8');
    envText = /^DB_PROVIDER=.*$/m.test(envText)
      ? envText.replace(/^DB_PROVIDER=.*$/m, 'DB_PROVIDER=supabase')
      : envText.trimEnd() + '\nDB_PROVIDER=supabase\n';
    fs.writeFileSync(envPath, envText, 'utf8');
    console.log('✅ Switched DB_PROVIDER=supabase in .env');
  }

  await mongoose.disconnect();
}

run().catch(async (err) => {
  console.error('❌ Migration failed:', err.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});

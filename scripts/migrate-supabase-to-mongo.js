// scripts/migrate-supabase-to-mongo.js
// Usage:
//   node scripts/migrate-supabase-to-mongo.js --dry-run   -> compares Supabase vs local MongoDB counts
//   node scripts/migrate-supabase-to-mongo.js             -> upserts all Supabase rows into local MongoDB
//   node scripts/migrate-supabase-to-mongo.js --drop-first -> drops each target collection before inserting (clean 1:1 restore)

const path = require('path');
const fs = require('fs');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const mongoose = require('mongoose');
const { getSupabaseClient } = require('../src/config/supabase');

const DRY_RUN = process.argv.includes('--dry-run');
const DROP_FIRST = process.argv.includes('--drop-first');
const OBJECT_ID_RE = /^[0-9a-fA-F]{24}$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

function hydrateDoc(val, key = '') {
  if (val === null || val === undefined) return val;
  if (Array.isArray(val)) return val.map((item) => hydrateDoc(item, key));
  if (typeof val === 'string') {
    if (
      (key === '_id' || key === 'organization' || key === 'user' || key === 'employee' || key === 'department' || key === 'reportingManager' || key === 'shift' || key === 'plan' || key === 'category' || key === 'createdBy' || key === 'approvedBy' || key === 'rejectedBy') &&
      OBJECT_ID_RE.test(val)
    ) {
      return new mongoose.Types.ObjectId(val);
    }
    if (ISO_DATE_RE.test(val)) {
      const d = new Date(val);
      if (!Number.isNaN(d.getTime())) return d;
    }
    return val;
  }
  if (typeof val === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      out[k] = hydrateDoc(v, k);
    }
    return out;
  }
  return val;
}

async function fetchAllRows(supabase, table) {
  const rows = [];
  const pageSize = 1000;
  let from = 0;

  while (true) {
    const { data, error } = await supabase
      .from(table)
      .select('id, doc')
      .range(from, from + pageSize - 1);

    if (error) {
      throw new Error(`${table}: ${error.message}`);
    }
    if (!data || data.length === 0) break;
    rows.push(...data);
    if (data.length < pageSize) break;
    from += pageSize;
  }

  return rows;
}

async function run() {
  const mongoUri = (process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/scail_hrms')
    .replace('mongodb://localhost:', 'mongodb://127.0.0.1:');

  const modelsDir = path.join(__dirname, '..', 'src', 'models');
  for (const f of fs.readdirSync(modelsDir).filter((x) => x.endsWith('.js')).sort()) {
    require(path.join(modelsDir, f));
  }

  await mongoose.connect(mongoUri);
  console.log(`✅ Connected to MongoDB: ${mongoUri}`);

  const supabase = getSupabaseClient();
  const db = mongoose.connection.db;
  const seenTables = new Set();
  const summary = [];
  let totalSupabase = 0;
  let totalMigrated = 0;

  for (const modelName of mongoose.modelNames().sort()) {
    const model = mongoose.model(modelName);
    const table = model.collection.collectionName;
    if (seenTables.has(table)) continue;
    seenTables.add(table);

    let rows = [];
    try {
      rows = await fetchAllRows(supabase, table);
    } catch (err) {
      summary.push({ table, supabase: 'ERR', mongoBefore: 0, migrated: 0, note: err.message });
      continue;
    }

    const mongoBefore = await db.collection(table).countDocuments();
    totalSupabase += rows.length;

    if (DRY_RUN || rows.length === 0) {
      summary.push({ table, supabase: rows.length, mongoBefore, migrated: 0 });
      continue;
    }

    if (DROP_FIRST) {
      await db.collection(table).deleteMany({});
    }

    const ops = rows.map((r) => {
      const rawDoc = { ...(r.doc || {}), _id: r.doc?._id || r.id };
      const hydrated = hydrateDoc(rawDoc);
      if (typeof hydrated._id === 'string' && OBJECT_ID_RE.test(hydrated._id)) {
        hydrated._id = new mongoose.Types.ObjectId(hydrated._id);
      }
      return {
        replaceOne: {
          filter: { _id: hydrated._id },
          replacement: hydrated,
          upsert: true,
        },
      };
    });

    if (ops.length > 0) {
      try {
        const res = await db.collection(table).bulkWrite(ops, { ordered: false });
        const count = (res.upsertedCount || 0) + (res.modifiedCount || 0) + (res.matchedCount || 0);
        totalMigrated += count;
        summary.push({ table, supabase: rows.length, mongoBefore, migrated: count });
      } catch (err) {
        if (err && err.result) {
          const count = (err.result.upsertedCount || 0) + (err.result.modifiedCount || 0) + (err.result.matchedCount || 0);
          const dupCount = Array.isArray(err.writeErrors) ? err.writeErrors.length : 1;
          totalMigrated += count;
          summary.push({ table, supabase: rows.length, mongoBefore, migrated: count, note: `${dupCount} duplicate(s) skipped` });
        } else {
          throw err;
        }
      }
    }
  }

  console.table(summary.filter((s) => s.supabase !== 0 || s.mongoBefore !== 0 || s.supabase === 'ERR'));
  console.log(`\n📊 Total Supabase rows: ${totalSupabase}, Migrated: ${totalMigrated}${DRY_RUN ? ' (DRY RUN)' : ''}`);

  await mongoose.disconnect();
}

run().catch((err) => {
  console.error('❌ Migration failed:', err);
  process.exit(1);
});

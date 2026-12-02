// scripts/generate-supabase-schema.js
const path = require('path');
const fs = require('fs');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const mongoose = require('mongoose');

const modelsDir = path.join(__dirname, '..', 'src', 'models');
for (const file of fs.readdirSync(modelsDir).filter((f) => f.endsWith('.js')).sort()) {
  require(path.join(modelsDir, file));
}

const modelNames = mongoose.modelNames().sort();

const lines = [
  '-- ============================================================================',
  '-- StaffSync Full PostgreSQL Schema for Supabase',
  `-- Generated from ${modelNames.length} Mongoose models`,
  '-- ============================================================================',
  '',
  'CREATE EXTENSION IF NOT EXISTS pgcrypto;',
  '',
];

for (const name of modelNames) {
  const m = mongoose.model(name);
  const table = m.collection.collectionName;
  const paths = m.schema.paths;

  lines.push(`-- Model: ${name} -> Table: ${table}`);
  lines.push(`CREATE TABLE IF NOT EXISTS public."${table}" (`);
  lines.push('  id TEXT PRIMARY KEY,');

  const extraCols = [];
  if (paths.organization) extraCols.push('  organization TEXT,');
  if (paths.user) extraCols.push('  user_id TEXT,');
  if (paths.employee) extraCols.push('  employee TEXT,');
  if (paths.email) extraCols.push('  email TEXT,');
  if (paths.employeeId) extraCols.push('  employee_id TEXT,');
  if (paths.status) extraCols.push('  status TEXT,');
  if (paths.isActive) extraCols.push('  is_active BOOLEAN DEFAULT TRUE,');
  if (paths.date) extraCols.push('  date TIMESTAMPTZ,');
  if (paths.companyCode) extraCols.push('  company_code TEXT,');
  if (paths.slug) extraCols.push('  slug TEXT,');

  lines.push(...extraCols);
  lines.push("  doc JSONB NOT NULL DEFAULT '{}'::jsonb,");
  lines.push('  created_at TIMESTAMPTZ DEFAULT NOW(),');
  lines.push('  updated_at TIMESTAMPTZ DEFAULT NOW()');
  lines.push(');');
  lines.push(`ALTER TABLE public."${table}" ENABLE ROW LEVEL SECURITY;`);

  if (paths.organization) {
    lines.push(`CREATE INDEX IF NOT EXISTS "idx_${table}_org" ON public."${table}" (organization);`);
  }
  if (paths.status) {
    lines.push(`CREATE INDEX IF NOT EXISTS "idx_${table}_status" ON public."${table}" (status);`);
  }
  if (paths.email) {
    lines.push(`CREATE INDEX IF NOT EXISTS "idx_${table}_email" ON public."${table}" (email);`);
  }
  if (paths.employeeId) {
    lines.push(`CREATE INDEX IF NOT EXISTS "idx_${table}_empid" ON public."${table}" (employee_id);`);
  }
  lines.push(`CREATE INDEX IF NOT EXISTS "idx_${table}_doc_gin" ON public."${table}" USING GIN (doc);`);
  lines.push('');
}

lines.push("NOTIFY pgrst, 'reload schema';");
lines.push('');

const outDir = path.join(__dirname, '..', 'supabase');
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, 'schema.sql');
fs.writeFileSync(outFile, lines.join('\n'), 'utf8');

console.log(`Loaded ${modelNames.length} models and generated ${outFile} (${lines.length} lines).`);

#!/usr/bin/env node
/**
 * Activate or deactivate the 119 seeded IHMCL site engineers.
 * Usage:
 *   node scripts/toggleSiteEngineers.js --deactivate
 *   node scripts/toggleSiteEngineers.js --activate
 */
const fs = require('fs');
const path = require('path');
const connectDB = require('../src/config/db');

const ORG_ID = process.env.SEED_ORG_ID || '6b0576658e4d950b7bfd390d';

function getSeededEmployeeIds() {
  const files = ['seedSiteEngineers.js', 'seedSiteEngineersBatch2.js'];
  const all = new Set();
  for (const f of files) {
    const p = path.join(__dirname, f);
    if (!fs.existsSync(p)) continue;
    const content = fs.readFileSync(p, 'utf8');
    for (const m of content.matchAll(/\['(SCAI[A-Z0-9]+)'/g)) {
      all.add(m[1]);
    }
  }
  return Array.from(all);
}

async function run() {
  const activate = process.argv.includes('--activate');
  const deactivate = process.argv.includes('--deactivate');
  if (!activate && !deactivate) {
    console.error('Pass --activate or --deactivate');
    process.exit(1);
  }

  await connectDB();
  const User = require('../src/models/User');
  const ids = getSeededEmployeeIds();

  const targetActive = activate;
  const res = await User.updateMany(
    { organization: ORG_ID, employeeId: { $in: ids } },
    { $set: { isActive: targetActive } }
  );

  const activeCount = await User.countDocuments({
    organization: ORG_ID,
    employeeId: { $in: ids },
    isActive: true,
  });
  const inactiveCount = await User.countDocuments({
    organization: ORG_ID,
    employeeId: { $in: ids },
    isActive: false,
  });

  console.log(JSON.stringify({
    action: targetActive ? 'activate' : 'deactivate',
    seededIds: ids.length,
    modifiedCount: res?.modifiedCount ?? null,
    activeCount,
    inactiveCount,
  }, null, 2));
  process.exit(0);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

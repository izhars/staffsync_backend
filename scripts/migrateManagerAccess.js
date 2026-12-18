// scripts/migrateManagerAccess.js
// Safe, idempotent migration: converts legacy `manager` / `team_lead` role users
// into base role `employee` with `managerAccess.enabled = true`.
// Preserves `platform_superadmin`, `superadmin`, `hr_admin`, `finance`, and `employee`.
require('dotenv').config();
const mongoose = require('mongoose');
const User = require('../src/models/User');
const { ACCESS_ROLES } = require('../src/constants/roles');
const { MANAGER_PERMISSIONS } = require('../src/constants/managerPermissions');

async function migrate() {
  await mongoose.connect(process.env.MONGO_URI || process.env.MONGODB_URI);
  console.log('Connected to MongoDB');

  const legacyUsers = await User.find({
    role: { $in: [ACCESS_ROLES.MANAGER, ACCESS_ROLES.TEAM_LEAD] },
  }).select('_id employeeId firstName lastName role managerAccess');

  let updated = 0;
  for (const u of legacyUsers) {
    u.role = ACCESS_ROLES.EMPLOYEE;
    if (!u.managerAccess || !u.managerAccess.enabled) {
      u.managerAccess = {
        enabled: true,
        permissions: [...MANAGER_PERMISSIONS],
        grantedAt: new Date(),
      };
    }
    await u.save({ validateBeforeSave: false });
    updated += 1;
  }

  console.log(`Migrated ${updated} legacy manager/team_lead user(s) to employee + managerAccess.`);
  await mongoose.disconnect();
}

migrate().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});

// seedAdmin.js
const User = require('./src/models/User');
const Department = require('./src/models/Department');
const Organization = require('./src/models/Organization');
const runMigration = require('./src/scripts/migrateMultiTenant');

async function createSuperAdmin() {
  try {
    // 1. Ensure Multi-Tenant SaaS baseline is seeded
    const { defaultOrg } = await runMigration();

    // 2. Ensure Administration Department exists for default organization
    let adminDept = await Department.findOne({
      name: 'Administration',
      organization: defaultOrg._id,
    });

    if (!adminDept) {
      adminDept = await Department.create({
        name: 'Administration',
        code: 'ADM',
        description: 'System Administration Department',
        organization: defaultOrg._id,
      });
      console.log('✅ Administration department created for default organization.');
    } else {
      console.log('✅ Administration department already exists.');
    }

    // 3. Ensure Platform/Tenant SuperAdmin user exists
    let existingAdmin = await User.findOne({
      email: 'admin@staffsync.com',
    });

    if (existingAdmin) {
      // Ensure organization is linked
      if (!existingAdmin.organization) {
        existingAdmin.organization = defaultOrg._id;
        await existingAdmin.save({ validateBeforeSave: false });
        console.log('✅ Linked existing superadmin to default organization.');
      }
      return;
    }

    await User.create({
      employeeId: 'ADM001',
      email: 'admin@staffsync.com',
      password: 'StaffSync@123',
      firstName: 'System',
      lastName: 'Administrator',
      role: 'superadmin',
      organization: defaultOrg._id,
      department: adminDept._id,
      designation: 'System Administrator',
      dateOfJoining: new Date(),
      isActive: true,
    });

    console.log('✅ SuperAdmin user seeded successfully with organization binding.');
  } catch (err) {
    console.error('❌ Error in createSuperAdmin:', err.message);
  }
}

module.exports = createSuperAdmin;

require('dotenv').config();
const mongoose = require('mongoose');

async function seedPlatformSuperadmin() {
  await mongoose.connect(process.env.MONGODB_URI || process.env.MONGO_URI);
  console.log('Connected to MongoDB');

  const User = require('../models/User');
  const email = 'platform@staffsync.com';
  const plainPassword = 'PlatformAdmin2026!';

  let user = await User.findOne({ email }).select('+password');

  if (user) {
    console.log('Platform superadmin user already exists, updating role and password...');
    user.role = 'platform_superadmin';
    user.password = plainPassword;
    user.organization = null;
    user.isActive = true;
    user.isVerified = true;
    await user.save();
    console.log('✅ Updated existing platform superadmin account successfully.');
  } else {
    console.log('Creating new platform superadmin user...');
    user = await User.create({
      employeeId: 'PSA001',
      email,
      password: plainPassword,
      firstName: 'StaffSync',
      lastName: 'Platform Super Admin',
      role: 'platform_superadmin',
      organization: null,
      designation: 'SaaS Platform Owner',
      isActive: true,
      isVerified: true,
      dateOfJoining: new Date(),
    });
    console.log('✅ Created platform superadmin user successfully.');
  }

  console.log('Platform Super Admin Credentials:');
  console.log('  Email:   ', email);
  console.log('  Password:', plainPassword);
  console.log('  Role:    ', user.role);

  process.exit(0);
}

seedPlatformSuperadmin().catch(err => {
  console.error('Seed error:', err);
  process.exit(1);
});

const mongoose = require('mongoose');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../../.env') });

async function verify() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log('✅ Connected to MongoDB Atlas');

  const Organization = require('../models/Organization');
  const Plan = require('../models/Plan');
  const User = require('../models/User');

  const orgs = await Organization.find().populate('plan');
  console.log(`\n🏢 Total Organizations: ${orgs.length}`);
  orgs.forEach(o => {
    console.log(`  • ${o.name} (Code: ${o.companyCode}, Slug: ${o.slug}, Plan: ${o.plan?.name || 'N/A'}, Status: ${o.status})`);
  });

  const plans = await Plan.find();
  console.log(`\n📋 SaaS Subscription Plans: ${plans.length}`);
  plans.forEach(p => {
    console.log(`  • [${p.code}] ${p.name} - ₹${p.pricing?.monthly?.inr}/mo - Max Emp: ${p.limits?.maxEmployees === -1 ? 'Unlimited' : p.limits?.maxEmployees}`);
  });

  const totalUsers = await User.countDocuments();
  const orgUsers = await User.countDocuments({ organization: { $ne: null } });
  console.log(`\n👥 User Tenant Scoping: ${orgUsers} of ${totalUsers} users have assigned organization.`);

  await mongoose.disconnect();
  console.log('✅ Disconnected cleanly.');
}

verify().catch(err => {
  console.error('❌ Verification failed:', err);
  process.exit(1);
});

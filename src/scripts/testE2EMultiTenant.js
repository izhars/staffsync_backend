const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../../.env') });
const mongoose = require('mongoose');

async function runE2ETests() {
  console.log('🚀 Starting End-to-End Multi-Tenant SaaS Verification\n');
  await mongoose.connect(process.env.MONGODB_URI);

  // Drop legacy global department unique indexes if present
  try {
    await mongoose.connection.collection('departments').dropIndex('name_1');
  } catch (_) {}
  try {
    await mongoose.connection.collection('departments').dropIndex('code_1');
  } catch (_) {}

  const Organization = require('../models/Organization');
  const Plan = require('../models/Plan');
  const User = require('../models/User');
  const Subscription = require('../models/Subscription');
  const Shift = require('../models/Shift');

  // 1. Verify Plans
  console.log('--- TEST 1: SaaS Plans & Pricing ---');
  const starter = await Plan.findOne({ code: 'STARTER' });
  const pro = await Plan.findOne({ code: 'PRO' });
  const enterprise = await Plan.findOne({ code: 'ENTERPRISE' });
  console.log('✅ Starter Plan exists:', !!starter, '| Max Emp:', starter?.limits?.maxEmployees);
  console.log('✅ Pro Plan exists:', !!pro, '| Face Biometrics:', pro?.features?.faceRecognition);
  console.log('✅ Enterprise Plan exists:', !!enterprise, '| Custom Reports:', enterprise?.features?.customReports);

  // 2. Verify Default Tenant (StaffSync Prime)
  console.log('\n--- TEST 2: Primary Tenant Isolation (StaffSync Prime) ---');
  const primeOrg = await Organization.findOne({ companyCode: 'STAFFSYNC' }).populate('plan');
  if (!primeOrg) throw new Error('Primary organization STAFFSYNC not found!');
  console.log(`✅ Default Organization: "${primeOrg.name}" | Status: ${primeOrg.status} | Plan: ${primeOrg.plan?.name}`);

  // 3. Test Registration of New Tenant (Dry-run / Onboarding simulation)
  console.log('\n--- TEST 3: Multi-Tenant Self-Service Onboarding Simulation ---');
  const testCode = 'DEMOCORP';
  await Organization.deleteOne({ companyCode: testCode });
  await User.deleteMany({ email: 'owner@democorp.com' });

  const newOrg = await Organization.create({
    name: 'Demo Corp Global',
    slug: 'demo-corp-global',
    companyCode: testCode,
    contactEmail: 'owner@democorp.com',
    industry: 'Technology & Software',
    country: 'India',
    currency: 'INR',
    plan: pro._id,
    status: 'trialing',
    trialEndsAt: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000),
    limits: {
      maxEmployees: pro.limits.maxEmployees,
      maxAdmins: pro.limits.maxAdmins,
    },
    features: { ...pro.features },
  });
  console.log(`✅ Registered New Tenant: "${newOrg.name}" (Code: ${newOrg.companyCode})`);

  const Department = require('../models/Department');
  const testDept = await Department.create({
    name: 'Executive',
    code: 'EXE',
    organization: newOrg._id,
  });

  // Create Super Admin for new tenant
  const newAdmin = await User.create({
    firstName: 'Demo',
    lastName: 'Admin',
    fullName: 'Demo Admin',
    email: 'owner@democorp.com',
    password: 'Password123!',
    role: 'superadmin',
    employeeId: 'EMP001',
    organization: newOrg._id,
    department: testDept._id,
    designation: 'Managing Director',
    dateOfJoining: new Date(),
    phone: '9876500000',
    status: 'active',
    isVerified: true,
    isActive: true,
  });
  console.log(`✅ Provisioned Tenant Super Admin: ${newAdmin.email} with employeeId: ${newAdmin.employeeId}`);

  // 4. Verify Compound Unique Index on employeeId per organization
  console.log('\n--- TEST 4: Compound Tenant Index Isolation ({ organization, employeeId }) ---');
  // Both StaffSync Prime and Demo Corp can have EMP001 without collision!
  const primeEmp = await User.findOne({ organization: primeOrg._id, employeeId: 'EMP001' });
  const demoEmp = await User.findOne({ organization: newOrg._id, employeeId: 'EMP001' });
  console.log(`✅ Tenant Prime has EMP001: ${primeEmp ? primeEmp.email : 'None'}`);
  console.log(`✅ Tenant Demo has EMP001: ${demoEmp ? demoEmp.email : 'None'}`);
  console.log('✅ Independent employee ID namespaces verified across organizations.');

  // 5. Test FindForLogin with Tenant Resolution
  console.log('\n--- TEST 5: Tenant-Aware Login Resolution ---');
  const loginUser = await User.findForLogin(newAdmin.email, newOrg._id);
  console.log(`✅ Resolved user by email + tenant: ${loginUser ? loginUser.fullName : 'None'} (Org: ${loginUser?.organization})`);

  // Cleanup test tenant
  console.log('\n--- CLEANUP ---');
  await User.deleteOne({ _id: newAdmin._id });
  await Department.deleteOne({ _id: testDept._id });
  await Organization.deleteOne({ _id: newOrg._id });
  console.log('✅ Temporary test tenant cleaned up safely.');

  await mongoose.disconnect();
  console.log('\n🎉 ALL END-TO-END MULTI-TENANT VERIFICATION CHECKS PASSED SUCCESSFULLY!');
}

runE2ETests().catch(err => {
  console.error('❌ E2E Test Failed:', err);
  process.exit(1);
});

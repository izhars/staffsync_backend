// src/scripts/migrateMultiTenant.js
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../../.env') });
const mongoose = require('mongoose');

const Plan = require('../models/Plan');
const Organization = require('../models/Organization');
const Subscription = require('../models/Subscription');

// Default Plans Definition
const DEFAULT_PLANS = [
  {
    name: 'Starter Plan',
    code: 'STARTER',
    description: 'Essential HRMS & Attendance for emerging teams up to 25 employees.',
    pricing: {
      monthly: 1999,
      yearly: 19990,
      currency: 'INR',
    },
    trialDays: 14,
    limits: {
      maxEmployees: 25,
      maxStorageMb: 2048,
    },
    features: {
      faceRecognition: false,
      geoFencing: true,
      payroll: false,
      reimbursements: true,
      projects: false,
      projectChat: false,
      shiftManagement: true,
      customPolicies: true,
      apiAccess: false,
      auditLogs: false,
      prioritySupport: false,
    },
    isPopular: false,
    sortOrder: 1,
  },
  {
    name: 'Professional Plan',
    code: 'PRO',
    description: 'Comprehensive workforce management with Biometrics, Payroll, and Projects.',
    pricing: {
      monthly: 4999,
      yearly: 49990,
      currency: 'INR',
    },
    trialDays: 14,
    limits: {
      maxEmployees: 100,
      maxStorageMb: 5120,
    },
    features: {
      faceRecognition: true,
      geoFencing: true,
      payroll: true,
      reimbursements: true,
      projects: true,
      projectChat: true,
      shiftManagement: true,
      customPolicies: true,
      apiAccess: false,
      auditLogs: true,
      prioritySupport: false,
    },
    isPopular: true,
    sortOrder: 2,
  },
  {
    name: 'Enterprise Plan',
    code: 'ENTERPRISE',
    description: 'Unlimited possibilities with dedicated priority support, custom limits, and full feature access.',
    pricing: {
      monthly: 9999,
      yearly: 99990,
      currency: 'INR',
    },
    trialDays: 14,
    limits: {
      maxEmployees: 500,
      maxStorageMb: 20480,
    },
    features: {
      faceRecognition: true,
      geoFencing: true,
      payroll: true,
      reimbursements: true,
      projects: true,
      projectChat: true,
      shiftManagement: true,
      customPolicies: true,
      apiAccess: true,
      auditLogs: true,
      prioritySupport: true,
    },
    isPopular: false,
    sortOrder: 3,
  },
];

// Collections that must be partitioned by organization
const TENANT_COLLECTIONS = [
  'users',
  'departments',
  'shifts',
  'attendances',
  'attendanceregularizations',
  'leaves',
  'holidays',
  'restrictedholidayusages',
  'combooffs',
  'announcements',
  'assets',
  'awards',
  'badges',
  'companypolicies',
  'policyacknowledgements',
  'employeeinteractions',
  'interactionlogs',
  'expenses',
  'expensecategories',
  'reimbursements',
  'faceembeddings',
  'facerecognitionlogs',
  'geofencelocations',
  'helptopics',
  'faqs',
  'faqcategories',
  'feedbacks',
  'notifications',
  'onboardings',
  'payrolls',
  'performances',
  'polls',
  'pollvotes',
  'profilelogs',
  'projects',
  'projectroles',
  'projectresponsibilities',
  'projectmessages',
  'teammembers',
  'dailytasks',
  'tasks',
  'tickets',
  'rfidscans',
  'celebrationgreetings',
  'conversations',
  'messages',
  'calls',
  'sessions',
  'tokens',
];

async function runMigration() {
  const isDirectRun = require.main === module;
  if (isDirectRun && mongoose.connection.readyState === 0) {
    const uri = process.env.MONGODB_URI;
    if (!uri) {
      console.error('❌ MONGODB_URI not found in environment');
      process.exit(1);
    }
    await mongoose.connect(uri);
    console.log('✅ Connected to MongoDB for multi-tenant migration');
  }

  const db = mongoose.connection.db;

  console.log('🚀 Step 1: Seeding Default SaaS Plans...');
  const seededPlans = {};
  for (const planData of DEFAULT_PLANS) {
    let plan = await Plan.findOne({ code: planData.code });
    if (!plan) {
      plan = await Plan.create(planData);
      console.log(`   + Created Plan: ${plan.name} (${plan.code})`);
    } else {
      // Update plan details to ensure latest feature matrix
      Object.assign(plan, planData);
      await plan.save();
      console.log(`   * Updated Plan: ${plan.name} (${plan.code})`);
    }
    seededPlans[plan.code] = plan;
  }

  console.log('🏢 Step 2: Creating Default Organization (StaffSync Prime)...');
  let defaultOrg = await Organization.findOne({
    $or: [{ slug: 'staffsync-prime' }, { slug: 'default' }, { companyCode: 'STAFFSYNC' }],
  });

  if (!defaultOrg) {
    defaultOrg = await Organization.create({
      name: 'StaffSync Prime',
      slug: 'staffsync-prime',
      companyCode: 'STAFFSYNC',
      contactEmail: 'admin@staffsync.com',
      contactPhone: '+91 9876543210',
      status: 'active',
      plan: seededPlans.ENTERPRISE._id,
      address: {
        street: 'StaffSync HQ, Tech Park',
        city: 'Bengaluru',
        state: 'Karnataka',
        country: 'India',
        postalCode: '560001',
      },
      limits: {
        maxEmployees: 1000,
        maxStorageMb: 51200,
      },
      isActive: true,
    });
    console.log(`   + Created Default Organization: StaffSync Prime (${defaultOrg.companyCode})`);
  } else {
    console.log(`   * Default Organization exists: ${defaultOrg.name} (${defaultOrg.companyCode})`);
  }

  console.log('💳 Step 3: Ensuring Subscription for Default Organization...');
  let defaultSub = await Subscription.findOne({ organization: defaultOrg._id, status: 'active' });
  if (!defaultSub) {
    const now = new Date();
    const tenYearsLater = new Date(now);
    tenYearsLater.setFullYear(now.getFullYear() + 10);

    defaultSub = await Subscription.create({
      organization: defaultOrg._id,
      plan: seededPlans.ENTERPRISE._id,
      billingCycle: 'yearly',
      status: 'active',
      currentPeriodStart: now,
      currentPeriodEnd: tenYearsLater,
      paymentGateway: 'manual',
      amount: 0,
      currency: 'INR',
    });

    defaultOrg.currentSubscription = defaultSub._id;
    defaultOrg.status = 'active';
    await defaultOrg.save();
    console.log(`   + Created active Enterprise subscription for default organization`);
  }

  console.log('🔄 Step 4: Backfilling organizationId across existing collections...');
  const collections = await db.listCollections().toArray();
  const existingCollectionNames = collections.map((c) => c.name);

  for (const colName of TENANT_COLLECTIONS) {
    if (!existingCollectionNames.includes(colName)) {
      continue;
    }

    try {
      const col = db.collection(colName);
      const result = await col.updateMany(
        {
          $or: [
            { organization: { $exists: false } },
            { organization: null },
          ],
        },
        {
          $set: { organization: defaultOrg._id },
        }
      );

      if (result.modifiedCount > 0) {
        console.log(`   ✓ [${colName}]: Backfilled ${result.modifiedCount} records with default organization`);
      }
    } catch (colErr) {
      console.warn(`   ⚠️ Error updating collection ${colName}:`, colErr.message);
    }
  }

  console.log('🔧 Step 5: Safely Rebuilding User Indexes...');
  try {
    const usersCol = db.collection('users');
    const userIndexes = await usersCol.indexes();

    // Check if legacy single employeeId_1 index exists
    const hasSingleEmpIdIndex = userIndexes.some(
      (idx) => idx.name === 'employeeId_1' && idx.unique === true
    );

    if (hasSingleEmpIdIndex) {
      console.log('   - Dropping legacy global employeeId_1 unique index...');
      await usersCol.dropIndex('employeeId_1');
      console.log('   ✓ Legacy index dropped successfully');
    }

    // Ensure compound unique index exists
    console.log('   + Ensuring compound unique index: { organization: 1, employeeId: 1 }...');
    await usersCol.createIndex(
      { organization: 1, employeeId: 1 },
      { unique: true, sparse: true, name: 'organization_1_employeeId_1' }
    );
    console.log('   ✓ Compound index active');
  } catch (idxErr) {
    console.warn('   ⚠️ Index operation warning:', idxErr.message);
  }

  console.log('🔧 Step 6: Safely Rebuilding Department Indexes...');
  try {
    const deptsCol = db.collection('departments');
    const deptIndexes = await deptsCol.indexes();

    if (deptIndexes.some((idx) => idx.name === 'name_1')) {
      await deptsCol.dropIndex('name_1');
    }
    if (deptIndexes.some((idx) => idx.name === 'code_1')) {
      await deptsCol.dropIndex('code_1');
    }

    await deptsCol.createIndex(
      { organization: 1, name: 1 },
      { unique: true, name: 'organization_1_name_1' }
    );
    await deptsCol.createIndex(
      { organization: 1, code: 1 },
      { unique: true, name: 'organization_1_code_1' }
    );
    console.log('   ✓ Department compound indexes active');
  } catch (idxErr) {
    console.warn('   ⚠️ Department index operation warning:', idxErr.message);
  }

  console.log('\n🎉 Multi-Tenant Migration Completed Successfully!\n');

  if (isDirectRun) {
    await mongoose.disconnect();
    process.exit(0);
  }

  return { defaultOrg, seededPlans };
}

if (require.main === module) {
  runMigration().catch((err) => {
    console.error('❌ Migration failed:', err);
    process.exit(1);
  });
}

module.exports = runMigration;

const mongoose = require('mongoose');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

async function backfillAndCleanIndexes() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log('Connected to MongoDB:', mongoose.connection.name);

  const db = mongoose.connection.db;

  // 1. Find default/primary organization
  let defaultOrg = await db.collection('organizations').findOne({ code: 'STAFFSYNC' });
  if (!defaultOrg) {
    defaultOrg = await db.collection('organizations').findOne();
  }
  console.log(`Default organization: ${defaultOrg.name} (${defaultOrg._id})`);

  // Build map of users -> organizationId
  const allUsers = await db.collection('users').find({}).project({ _id: 1, organization: 1 }).toArray();
  const userOrgMap = new Map();
  allUsers.forEach(u => {
    if (u.organization) {
      userOrgMap.set(String(u._id), u.organization);
    }
  });
  console.log(`Loaded ${userOrgMap.size} user organization mappings`);

  // Platform collections that should not have tenant organization
  const platformCollections = new Set([
    'organizations',
    'plans',
    'invoices',
    'platformauditlogs',
    'apkversions',
    'emailotps',
    'cronlogs',
  ]);

  const collections = await db.listCollections().toArray();
  const userFields = ['user', 'employee', 'userId', 'sender', 'callerId', 'createdBy', 'awardedTo', 'assignedTo'];

  for (const col of collections) {
    const colName = col.name;
    if (platformCollections.has(colName)) continue;
    if (colName.startsWith('system.')) continue;

    const unassignedCount = await db.collection(colName).countDocuments({
      $or: [
        { organization: null },
        { organization: { $exists: false } }
      ]
    });

    if (unassignedCount > 0) {
      console.log(`\nFixing collection [${colName}]: ${unassignedCount} documents missing organization...`);
      const cursor = db.collection(colName).find({
        $or: [
          { organization: null },
          { organization: { $exists: false } }
        ]
      });

      let updatedCount = 0;
      while (await cursor.hasNext()) {
        const doc = await cursor.next();
        let targetOrg = null;

        for (const field of userFields) {
          if (doc[field]) {
            const uid = String(doc[field]._id || doc[field]);
            if (userOrgMap.has(uid)) {
              targetOrg = userOrgMap.get(uid);
              break;
            }
          }
        }

        if (!targetOrg) {
          targetOrg = defaultOrg._id;
        }

        await db.collection(colName).updateOne(
          { _id: doc._id },
          { $set: { organization: targetOrg } }
        );
        updatedCount++;
      }
      console.log(` -> Updated ${updatedCount} documents in [${colName}]`);
    }
  }

  // 2. Drop old legacy unique indexes that conflict with multi-tenancy
  console.log('\n=== CLEANING UP LEGACY GLOBAL UNIQUE INDEXES ===');

  const legacyIndexes = [
    { col: 'faqcategories', indexName: 'name_1' },
    { col: 'geofencelocations', indexName: 'name_1' },
    { col: 'helptopics', indexName: 'title_1' },
    { col: 'projects', indexName: 'code_1' },
  ];

  for (const item of legacyIndexes) {
    try {
      const indexes = await db.collection(item.col).indexes();
      const hasIndex = indexes.some(idx => idx.name === item.indexName);
      if (hasIndex) {
        console.log(`Dropping index [${item.indexName}] from [${item.col}]...`);
        await db.collection(item.col).dropIndex(item.indexName);
        console.log(` -> Dropped index [${item.indexName}]`);
      }
    } catch (err) {
      console.log(` -> Could not drop index [${item.indexName}] on [${item.col}]: ${err.message}`);
    }
  }

  // 3. Create compound indexes
  console.log('\n=== ENSURING COMPOUND UNIQUE INDEXES ===');
  try {
    await db.collection('faqcategories').createIndex({ organization: 1, name: 1 }, { unique: true });
    console.log(' -> Created compound index on faqcategories: { organization: 1, name: 1 }');
  } catch (e) { console.log('faqcategories index:', e.message); }

  try {
    await db.collection('geofencelocations').createIndex({ organization: 1, name: 1 }, { unique: true });
    console.log(' -> Created compound index on geofencelocations: { organization: 1, name: 1 }');
  } catch (e) { console.log('geofencelocations index:', e.message); }

  try {
    await db.collection('helptopics').createIndex({ organization: 1, title: 1 }, { unique: true });
    console.log(' -> Created compound index on helptopics: { organization: 1, title: 1 }');
  } catch (e) { console.log('helptopics index:', e.message); }

  try {
    await db.collection('projects').createIndex({ organization: 1, code: 1 }, { unique: true });
    console.log(' -> Created compound index on projects: { organization: 1, code: 1 }');
  } catch (e) { console.log('projects index:', e.message); }

  console.log('\n=== MULTI-TENANT BACKFILL AND INDEX CLEANUP COMPLETE ===');
  await mongoose.disconnect();
}

backfillAndCleanIndexes().catch(console.error);

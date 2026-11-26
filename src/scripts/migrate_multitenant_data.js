require('dotenv').config();
const mongoose = require('mongoose');

async function migrate() {
  await mongoose.connect(process.env.MONGODB_URI || process.env.MONGO_URI);
  console.log('Connected to DB');
  const db = mongoose.connection.db;
  const Organization = require('../models/Organization');
  const primeOrg = await Organization.findOne({ slug: 'staffsync-prime' });
  if (!primeOrg) {
    console.error('StaffSync Prime organization not found!');
    process.exit(1);
  }
  const primeId = primeOrg._id;
  console.log('StaffSync Prime ID:', primeId);

  const collections = [
    'attendances',
    'leaves',
    'announcements',
    'shifts',
    'projects',
    'projectroles',
    'holidays',
    'tickets',
    'tasks',
    'expenses',
    'expensecategories',
    'payrolls',
    'companypolicies',
    'assets',
    'combooffs',
    'attendanceregularizations'
  ];

  for (const collName of collections) {
    try {
      const coll = db.collection(collName);
      const res = await coll.updateMany(
        { $or: [{ organization: { $exists: false } }, { organization: null }] },
        { $set: { organization: primeId } }
      );
      console.log(`Updated ${collName}: ${res.modifiedCount} documents assigned to Prime`);
    } catch (err) {
      console.log(`Error updating ${collName}: ${err.message}`);
    }
  }

  // Drop conflicting global unique indexes
  const dropIndexSafe = async (collName, idxName) => {
    try {
      await db.collection(collName).dropIndex(idxName);
      console.log(`Dropped ${idxName} from ${collName}`);
    } catch (e) {
      console.log(`Notice for ${idxName} on ${collName}: ${e.message}`);
    }
  };

  await dropIndexSafe('shifts', 'name_1');
  await dropIndexSafe('shifts', 'code_1');
  await dropIndexSafe('projects', 'code_1');
  await dropIndexSafe('holidays', 'date_1');
  await dropIndexSafe('expensecategories', 'name_1');
  await dropIndexSafe('projectroles', 'name_1');
  await dropIndexSafe('projectroles', 'code_1');

  // Create compound indexes
  try {
    await db.collection('shifts').createIndex({ organization: 1, name: 1 }, { unique: true });
    await db.collection('shifts').createIndex({ organization: 1, code: 1 }, { unique: true });
    await db.collection('projects').createIndex({ organization: 1, code: 1 }, { unique: true });
    await db.collection('holidays').createIndex({ organization: 1, date: 1 }, { unique: true });
    await db.collection('expensecategories').createIndex({ organization: 1, name: 1 }, { unique: true });
    await db.collection('projectroles').createIndex({ organization: 1, name: 1 }, { unique: true });
    await db.collection('projectroles').createIndex({ organization: 1, code: 1 }, { unique: true });
    console.log('Compound unique indexes created successfully');
  } catch (err) {
    console.error('Error creating compound indexes:', err.message);
  }

  console.log('Migration finished successfully!');
  process.exit(0);
}

migrate().catch(e => { console.error(e); process.exit(1); });

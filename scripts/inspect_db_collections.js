const mongoose = require('mongoose');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

async function inspectDb() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log('Connected to DB:', mongoose.connection.name);
  
  const collections = await mongoose.connection.db.listCollections().toArray();
  console.log(`Found ${collections.length} collections:`);
  
  for (const col of collections) {
    const colName = col.name;
    const count = await mongoose.connection.db.collection(colName).countDocuments();
    if (count > 0) {
      // Check how many have organization
      const withOrg = await mongoose.connection.db.collection(colName).countDocuments({ organization: { $ne: null } });
      const sample = await mongoose.connection.db.collection(colName).findOne();
      const hasOrgField = sample && ('organization' in sample);
      console.log(` - ${colName}: total=${count}, withOrg=${withOrg}, fieldInSample=${hasOrgField}`);
    }
  }
  
  await mongoose.disconnect();
}

inspectDb().catch(console.error);

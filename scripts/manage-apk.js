const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const mongoose = require('mongoose');
const ApkVersion = require('../src/models/ApkVersion');

async function run() {
  const uri = process.env.MONGO_URI || process.env.MONGODB_URI;
  if (!uri) {
    console.error('MONGO_URI is missing in .env');
    process.exit(1);
  }

  await mongoose.connect(uri);
  console.log('Connected to MongoDB.');

  const args = process.argv.slice(2);
  const urlIndex = args.indexOf('--url');

  if (urlIndex !== -1 && args[urlIndex + 1]) {
    const newUrl = args[urlIndex + 1].trim();
    const published = await ApkVersion.findOne({ isPublished: true });
    if (!published) {
      console.log('No published APK version found to update.');
    } else {
      console.log(`Updating published version (${published.versionName}, code: ${published.versionCode})`);
      console.log(`Old URL: ${published.apkUrl}`);
      published.apkUrl = newUrl;
      await published.save();
      console.log(`New URL: ${published.apkUrl}`);
      console.log('Successfully updated published APK download URL!');
    }
  } else {
    const versions = await ApkVersion.find().sort({ createdAt: -1 });
    console.log(`\nFound ${versions.length} APK version(s):`);
    versions.forEach((v) => {
      console.log(`- Version: ${v.versionName} (code: ${v.versionCode}) [${v.isPublished ? 'PUBLISHED' : 'DRAFT'}]`);
      console.log(`  apkUrl: ${v.apkUrl}`);
      console.log(`  fileName: ${v.fileName} (${(v.fileSize / (1024 * 1024)).toFixed(1)} MB)`);
      console.log(`  isMandatory: ${v.isMandatory}\n`);
    });
    console.log('To update published APK URL to a public cloud link (Google Drive, GitHub Releases, S3, etc.):');
    console.log('  node scripts/manage-apk.js --url "https://your-public-download-link.com/app.apk"');
  }

  await mongoose.disconnect();
}

run().catch((err) => {
  console.error('Error:', err);
  process.exit(1);
});

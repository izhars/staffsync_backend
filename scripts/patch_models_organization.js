const fs = require('fs');
const path = require('path');

const modelsDir = path.join(__dirname, '..', 'src', 'models');

const modelsToPatch = [
  'About.js', 'Approval.js', 'Award.js', 'Badge.js', 'Call.js',
  'CelebrationGreeting.js', 'Conversation.js', 'DailyTask.js', 'EmployeeInteraction.js',
  'FaceEmbedding.js', 'FaceRecognitionLog.js', 'Faq.js', 'FaqCategory.js',
  'Feedback.js', 'GeoFenceLocation.js', 'HelpTopic.js', 'InteractionLog.js',
  'Message.js', 'Notification.js', 'NotificationPreference.js', 'Onboarding.js',
  'Performance.js', 'PolicyAcknowledgement.js', 'Poll.js', 'PollVote.js',
  'ProfileLog.js', 'ProjectMessage.js', 'ProjectResponsibility.js', 'Reimbursement.js',
  'RestrictedHolidayUsage.js', 'RfidScan.js', 'Session.js', 'TeamMember.js'
];

for (const file of modelsToPatch) {
  const filePath = path.join(modelsDir, file);
  if (!fs.existsSync(filePath)) {
    console.log('Skipping missing:', file);
    continue;
  }
  let content = fs.readFileSync(filePath, 'utf8');

  if (content.includes('organization:')) {
    console.log(file, 'already has organization');
    continue;
  }

  // Find the schema constructor: `new mongoose.Schema({` or `new Schema({`
  const schemaRegex = /(new\s+(?:mongoose\.)?Schema\s*\(\s*\{)/;
  const match = content.match(schemaRegex);
  if (!match) {
    console.log('Could not find Schema in:', file);
    continue;
  }

  const orgField = `\n    organization: {\n      type: mongoose.Schema.Types.ObjectId,\n      ref: 'Organization',\n      index: true,\n    },`;

  content = content.replace(schemaRegex, `$1${orgField}`);

  // Special cases for unique constraints:
  if (file === 'FaqCategory.js') {
    content = content.replace(/unique:\s*true,?\s*/g, '');
    content = content.replace(/(module\.exports\s*=)/, `faqCategorySchema.index({ organization: 1, name: 1 }, { unique: true });\n\n$1`);
  } else if (file === 'GeoFenceLocation.js') {
    content = content.replace(/unique:\s*true,?\s*/g, '');
    content = content.replace(/(module\.exports\s*=)/, `geoFenceLocationSchema.index({ organization: 1, name: 1 }, { unique: true });\n\n$1`);
  } else if (file === 'HelpTopic.js') {
    content = content.replace(/helpTopicSchema\.index\(\{\s*title:\s*1\s*\}\s*,\s*\{\s*unique:\s*true\s*\}\);/g, '');
    content = content.replace(/unique:\s*true,?\s*/g, '');
    content = content.replace(/(module\.exports\s*=)/, `helpTopicSchema.index({ organization: 1, title: 1 }, { unique: true });\n\n$1`);
  }

  fs.writeFileSync(filePath, content, 'utf8');
  console.log('Patched:', file);
}

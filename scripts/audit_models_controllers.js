const fs = require('fs');
const path = require('path');

const modelsDir = path.join(__dirname, '..', 'src', 'models');
const controllersDir = path.join(__dirname, '..', 'src', 'controllers');

console.log('=== AUDITING MODELS ===');
const modelFiles = fs.readdirSync(modelsDir).filter(f => f.endsWith('.js'));
const modelResults = [];

// Platform-level models that naturally don't belong to a single tenant:
const platformModels = [
  'Organization.js',
  'Plan.js',
  'Invoice.js', // note: invoice can link to organization, let's check
  'PlatformAuditLog.js',
  'ApkVersion.js',
  'EmailOtp.js',
  'CronLog.js',
];

for (const file of modelFiles) {
  const content = fs.readFileSync(path.join(modelsDir, file), 'utf8');
  const hasOrg = content.includes('organization:') || content.includes('organization :') || content.includes("ref: 'Organization'") || content.includes('ref: "Organization"');
  modelResults.push({
    file,
    hasOrg,
    isPlatform: platformModels.includes(file)
  });
}

console.log('Tenant models MISSING organization field:');
const missingOrgModels = modelResults.filter(m => !m.hasOrg && !m.isPlatform);
missingOrgModels.forEach(m => console.log(' - ' + m.file));

console.log('\n=== AUDITING CONTROLLERS FOR getTenantFilter / organization ===');
const controllerFiles = fs.readdirSync(controllersDir).filter(f => f.endsWith('.js'));
const controllerResults = [];

// Platform controllers:
const platformControllers = [
  'platformController.js',
  'planController.js',
  'organizationController.js',
  'apkController.js',
  'cronTestController.js',
  'uploadController.js',
];

for (const file of controllerFiles) {
  const content = fs.readFileSync(path.join(controllersDir, file), 'utf8');
  const usesTenantFilter = content.includes('getTenantFilter') || content.includes('req.user.organization') || content.includes('req.user?.organization');
  const hasDbQueries = content.includes('.find(') || content.includes('.findOne(') || content.includes('.aggregate(') || content.includes('.countDocuments(');
  
  controllerResults.push({
    file,
    usesTenantFilter,
    hasDbQueries,
    isPlatform: platformControllers.includes(file)
  });
}

console.log('\nControllers with DB queries but NO tenant filtering detected:');
const suspiciousControllers = controllerResults.filter(c => c.hasDbQueries && !c.usesTenantFilter && !c.isPlatform);
suspiciousControllers.forEach(c => console.log(' - ' + c.file));

console.log('\nControllers that USE tenant filtering:');
const scopedControllers = controllerResults.filter(c => c.usesTenantFilter);
scopedControllers.forEach(c => console.log(' + ' + c.file));

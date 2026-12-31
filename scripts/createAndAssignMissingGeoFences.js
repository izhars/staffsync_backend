require('dotenv').config();
const XLSX = require('xlsx');
const connectDB = require('../src/config/db');

const ORG_ID = process.env.SEED_ORG_ID || '6b0576658e4d950b7bfd390d';
const IHMCL_XLSX =
  'C:/Users/noor/.gemini/antigravity/brain/4cb822d2-45db-4419-bc18-ed3dcd3253f7/.user_uploaded/media_1798613428207_91d03c4b.xlsx';
const NON_IHMCL_XLSX =
  'C:/Users/noor/.gemini/antigravity/brain/4cb822d2-45db-4419-bc18-ed3dcd3253f7/.user_uploaded/media_1798613428209_b2882d89.xlsx';

const MISSING_IHMCL_LOCATIONS = [
  { name: 'Shekhpura', latitude: 29.9888, longitude: 75.1, source: 'found' },
  { name: 'Gopal Toll Plaza', latitude: 28.4595, longitude: 77.0266, source: 'dummy' },
  { name: 'VANTADA Toll Plaza', latitude: 23.61615, longitude: 73.25447, source: 'found' },
  { name: 'BharatMala Toll Plaza', latitude: 26.9124, longitude: 75.7873, source: 'dummy' },
];

const MISSING_NON_IHMCL_LOCATIONS = [
  { name: 'Akshardham', latitude: 28.6125, longitude: 77.2772, source: 'found' },
  { name: 'Ankleshwar(Gujrat)', latitude: 21.6324, longitude: 72.99, source: 'found' },
  { name: 'Pandillapalli Toll Plaza', latitude: 15.46594, longitude: 79.07245, source: 'found' },
  { name: 'Chitoor', latitude: 13.2172, longitude: 79.1003, source: 'found' },
  { name: 'Chitoor/Agra', latitude: 13.2172, longitude: 79.1003, source: 'approx' },
  { name: 'DAK (5)', latitude: 28.4595, longitude: 77.0266, source: 'dummy' },
  { name: 'Delhi-Agra', latitude: 28.2036, longitude: 77.3119, source: 'found' },
  { name: 'Dhanbad Jharkhand/Jabalpur', latitude: 23.7957, longitude: 86.4304, source: 'approx' },
  { name: 'Dwarka Express', latitude: 28.5343, longitude: 77.035, source: 'found' },
  { name: 'Ghazipur-Ballia', latitude: 25.665, longitude: 83.855, source: 'found' },
  { name: 'Haidariya- Purvanchal Expressway PKG CR-04', latitude: 25.59, longitude: 83.56, source: 'found' },
  { name: 'Haridwar', latitude: 29.9353, longitude: 78.0737, source: 'found' },
  { name: 'HMBOT', latitude: 28.4595, longitude: 77.0266, source: 'dummy' },
  { name: 'HUBLI HAVERI KARNATAKA', latitude: 14.8895, longitude: 75.4, source: 'found' },
  { name: 'Jabalpur', latitude: 23.1815, longitude: 79.9864, source: 'found' },
  { name: 'Jammu', latitude: 32.839, longitude: 74.9403, source: 'found' },
  { name: 'Kathgodam', latitude: 29.2678, longitude: 79.5441, source: 'found' },
  { name: 'Kimankleshwar', latitude: 21.6324, longitude: 72.99, source: 'approx' },
  { name: 'KRC- Gujarat', latitude: 22.3072, longitude: 73.1812, source: 'dummy' },
  { name: 'Kulhadiya toll plaza', latitude: 25.58056, longitude: 84.76861, source: 'found' },
  { name: 'Medapi Toll plaza/PUDUCHERI', latitude: 16.024896, longitude: 79.481851, source: 'found' },
  { name: 'Mehkar Toll Plaza', latitude: 20.15, longitude: 76.5667, source: 'approx' },
  { name: 'NAGARIYA TOLL PLAZA UDAIPUR', latitude: 24.5712, longitude: 73.6918, source: 'approx' },
  { name: 'NHIT HARIDWAR', latitude: 29.9457, longitude: 78.1642, source: 'found' },
  { name: 'Pathankot Mandi', latitude: 32.2643, longitude: 75.6421, source: 'found' },
  { name: 'Purvanchal Expressway', latitude: 26.7604, longitude: 81.0853, source: 'found' },
  { name: 'Purvanchal Expressway CR-01', latitude: 26.7604, longitude: 81.0853, source: 'approx' },
  { name: 'Purvanchal Expressway CR-02', latitude: 26.6, longitude: 81.4, source: 'approx' },
  { name: 'Purvanchal Expressway CR-04', latitude: 26.15, longitude: 82.4, source: 'approx' },
  { name: 'Purvanchal Expressway CR-2', latitude: 26.6, longitude: 81.4, source: 'approx' },
  { name: 'Purvanchal Expressway CR08', latitude: 25.75, longitude: 83.2, source: 'approx' },
  { name: 'Purvanchal Expressway Lucknow', latitude: 26.7604, longitude: 81.0853, source: 'found' },
  { name: 'Purvanchal Expressway P1', latitude: 26.7604, longitude: 81.0853, source: 'approx' },
  { name: 'Purvanchal Expressway P6', latitude: 25.95, longitude: 82.85, source: 'approx' },
  { name: 'Purvanchal Expressway P7', latitude: 25.75, longitude: 83.2, source: 'approx' },
  { name: 'Raipur Odisha', latitude: 21.0581, longitude: 81.764, source: 'found' },
  { name: 'Ramalingam', latitude: 12.7409, longitude: 77.8253, source: 'approx' },
  { name: 'RNS HOSOUR (Tmilnadu)', latitude: 12.5444, longitude: 78.2011, source: 'found' },
  { name: 'RNS Maharashtra', latitude: 19.076, longitude: 72.8777, source: 'dummy' },
  { name: 'Shajahpur', latitude: 27.99978, longitude: 76.43052, source: 'found' },
  { name: 'Shamshabad', latitude: 17.192464, longitude: 78.224438, source: 'found' },
  { name: 'Sonipat Ruhana PCKG 1', latitude: 29.1378, longitude: 76.7025, source: 'found' },
  { name: 'Sonipat Ruhana Pkg 04', latitude: 29.1378, longitude: 76.7025, source: 'found' },
  { name: 'Sundarpalya', latitude: 13.011866, longitude: 78.404306, source: 'found' },
  { name: 'TP 1, Tamilnadu', latitude: 11.2678, longitude: 79.546, source: 'approx' },
];

function cleanStr(s) {
  return String(s || '')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function readSheet(filePath) {
  const wb = XLSX.readFile(filePath);
  const sheet = wb.Sheets[wb.SheetNames[0]];
  return XLSX.utils.sheet_to_json(sheet, { defval: '' });
}

async function upsertLocations(GeoFenceLocation, list, allowedEmployees) {
  const created = [];
  const updated = [];
  for (const item of list) {
    const existing = await GeoFenceLocation.findOne({
      organization: ORG_ID,
      name: item.name,
    });
    if (existing) {
      existing.allowedEmployees = allowedEmployees;
      existing.allowedDepartments = [];
      existing.isActive = true;
      await existing.save();
      updated.push(item.name);
    } else {
      await GeoFenceLocation.create({
        organization: ORG_ID,
        name: item.name,
        type: 'site',
        shape: 'circle',
        address: item.name,
        latitude: item.latitude,
        longitude: item.longitude,
        radiusMeters: 200,
        isActive: true,
        allowedEmployees,
        allowedDepartments: [],
        remarks: `Auto-added (${item.source} coordinates)`,
      });
      created.push({ name: item.name, latitude: item.latitude, longitude: item.longitude, source: item.source });
    }
  }
  return { created, updated };
}

async function main() {
  await connectDB();
  const User = require('../src/models/User');
  const GeoFenceLocation = require('../src/models/GeoFenceLocation');

  const ihmclRows = readSheet(IHMCL_XLSX);
  const nonIhmclRows = readSheet(NON_IHMCL_XLSX);

  const users = await User.find({
    organization: ORG_ID,
    isDeleted: { $ne: true },
  })
    .select('_id employeeId name employeeType')
    .lean();

  const userByEmpId = new Map();
  for (const u of users) {
    if (u.employeeId) userByEmpId.set(cleanStr(u.employeeId).toUpperCase(), u);
  }

  function resolveUser(code) {
    const upper = cleanStr(code).toUpperCase();
    if (!upper) return null;
    if (userByEmpId.has(upper)) return userByEmpId.get(upper);
    if (upper.startsWith('SCAILS')) {
      const alt = upper.replace(/^SCAILS/, 'SCAIPLS');
      if (userByEmpId.has(alt)) return userByEmpId.get(alt);
    }
    return null;
  }

  // Office (SCAIPLH / SCAILH) employees
  const officeEmpIds = users
    .filter((u) => {
      const eid = cleanStr(u.employeeId).toUpperCase();
      return eid.startsWith('SCAIPLH') || eid.startsWith('SCAILH');
    })
    .map((u) => String(u._id));
  const officeEmpIdSet = new Set(officeEmpIds);

  // IHMCL employees
  const ihmclEmpIdSet = new Set();
  for (const r of ihmclRows) {
    const u = resolveUser(r['Employee Code']);
    if (u && !officeEmpIdSet.has(String(u._id))) {
      ihmclEmpIdSet.add(String(u._id));
    }
  }
  const ihmclEmpIds = Array.from(ihmclEmpIdSet);

  // Non-IHMCL site employees (excluding SCAIPLH/office employees)
  const nonIhmclEmpIdSet = new Set();
  for (const r of nonIhmclRows) {
    const u = resolveUser(r['Employee Code']);
    if (u && !ihmclEmpIdSet.has(String(u._id)) && !officeEmpIdSet.has(String(u._id))) {
      nonIhmclEmpIdSet.add(String(u._id));
    }
  }
  for (const u of users) {
    const sid = String(u._id);
    const eid = cleanStr(u.employeeId).toUpperCase();
    if (
      (u.employeeType === 'site' || eid.startsWith('SCAIPLS') || eid.startsWith('SCAILS')) &&
      !ihmclEmpIdSet.has(sid) &&
      !officeEmpIdSet.has(sid)
    ) {
      nonIhmclEmpIdSet.add(sid);
    }
  }
  const nonIhmclEmpIds = Array.from(nonIhmclEmpIdSet);

  // Ensure existing site locations don't contain any SCAIPLH/office employees
  await GeoFenceLocation.updateMany(
    { organization: ORG_ID, type: 'site' },
    { $pull: { allowedEmployees: { $in: officeEmpIds } } }
  );

  // Create & assign missing IHMCL locations
  const ihmclRes = await upsertLocations(GeoFenceLocation, MISSING_IHMCL_LOCATIONS, ihmclEmpIds);

  // Create & assign missing Non-IHMCL locations
  const nonIhmclRes = await upsertLocations(
    GeoFenceLocation,
    MISSING_NON_IHMCL_LOCATIONS,
    nonIhmclEmpIds
  );

  // Assign ONLY Spaze Palazo to SCAIPLH / office employees
  const spazeRes = await GeoFenceLocation.findOneAndUpdate(
    { organization: ORG_ID, name: 'Spaze Palazo' },
    { $set: { allowedEmployees: officeEmpIds, allowedDepartments: [] } },
    { new: true }
  );

  const totalLocations = await GeoFenceLocation.countDocuments({ organization: ORG_ID });

  console.log(
    JSON.stringify(
      {
        totalLocationsInOrg: totalLocations,
        ihmclEmployeesCount: ihmclEmpIds.length,
        nonIhmclSiteEmployeesCount: nonIhmclEmpIds.length,
        officeEmployeesAssignedSpazePalazoCount: officeEmpIds.length,
        spazePalazoUpdated: spazeRes ? { name: spazeRes.name, assignedCount: spazeRes.allowedEmployees?.length } : null,
        ihmclAddedCount: ihmclRes.created.length,
        ihmclCreated: ihmclRes.created,
        nonIhmclAddedCount: nonIhmclRes.created.length,
        nonIhmclDummyOrApproxCount: nonIhmclRes.created.filter((x) => x.source !== 'found').length,
      },
      null,
      2
    )
  );

  process.exit(0);
}

main().catch((err) => {
  console.error('Error:', err);
  process.exit(1);
});

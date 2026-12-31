require('dotenv').config();
const XLSX = require('xlsx');
const connectDB = require('../src/config/db');

const ORG_ID = process.env.SEED_ORG_ID || '6b0576658e4d950b7bfd390d';

const IHMCL_XLSX =
  'C:/Users/noor/.gemini/antigravity/brain/4cb822d2-45db-4419-bc18-ed3dcd3253f7/.user_uploaded/media_1798613428207_91d03c4b.xlsx';
const NON_IHMCL_XLSX =
  'C:/Users/noor/.gemini/antigravity/brain/4cb822d2-45db-4419-bc18-ed3dcd3253f7/.user_uploaded/media_1798613428209_b2882d89.xlsx';

function normalize(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/\u00a0/g, ' ')
    .replace(/fee\s+toll\s+plaza/g, '')
    .replace(/toll\s*plazza/g, '')
    .replace(/toll\s*plaza/g, '')
    .replace(/tol\s*plaza/g, '')
    .replace(/tollplaza/g, '')
    .replace(/fee\s*plaza/g, '')
    .replace(/\(.*?\)/g, '')
    .replace(/[^a-z0-9]/g, '');
}

// Explicit verified aliases from IHMCL Excel Site -> DB GeoFenceLocation name(s)
const IHMCL_ALIASES = {
  'aini tol plaza': ['Aaini Toll Plaza'],
  'balguda toll plaza': ['Balgudar Toll Plaza'],
  banthadi: ['Banthri'],
  bavrikhurd: ['Vavadikhurd Toll Plaza'],
  bishanpurwa: ['Bishunpurwa Toll Plaza'],
  dulharpura: ['Dularpura Toll Plaza'],
  'phguwala toll plaza': ['Phaguwala'],
  'khuia malkhana': ['Khuian Malkna'],
  'khuia malkhan toll plaza': ['Khuian Malkna'],
  'gopalpur now on kelwad toll plaza': ['Gopalpur Toll Plaza', 'Kelwad'],
  hituota: ['Hitouta Toll Plaza'],
  'johariya sheikh toll plaza': ['Jhoria Shikeh'],
  jungwani: ['Jungawani'],
  kathpura: ['Kathpur Toll plaza'],
  'kelwad toll plazza': ['Kelwad'],
  'khareek toll plaza': ['Kharik Toll Plaza'],
  'khatkar toll plaza/ghulal': ['Khatkar Toll Plaza', 'Ghulal Toll Plaza'],
  'lathi tollplaza': ['Lathi Toll Plaza'],
  'lathi tollplaza/ramdevra toll plaza': ['Lathi Toll Plaza', 'Ramdevra Toll Plaza'],
  'mahanth maniyari toll plaza': ['Mahant Maniyari'],
  'mallain toll plaza': ['Jagjitpura Toll PLaza.( Mallian )'],
  'mejia toll plaza now on kalapathar': ['Mejia Toll Plaza', 'Kalapatthar Toll Plaza'],
  mirzapur: ['Talen Mirzapur Toll Plaza'],
  'mithun toll plaza': ['Methoon Toll Plaza'],
  'murli toll plaza/govindpur': ['Govindpur (Murlitol)'],
  rangalibanja: ['Rangalibazna Fee Plaza'],
  'salemghar toll plaza': ['Salemgarh Toll Plaza'],
  'satbhaiya toll plaza': ['Satbhaiya Fee Toll Plaza'],
  'tendua(not on salemghar toll plaza)': ['Tendua Toll Plaza'],
  'simliya toll plaza': ['Similiya Toll Plaza'],
  'dakan kotra': ['Udaipur bypass / Dakan'],
};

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

async function main() {
  await connectDB();
  const User = require('../src/models/User');
  const GeoFenceLocation = require('../src/models/GeoFenceLocation');

  const ihmclRows = readSheet(IHMCL_XLSX);
  const nonIhmclRows = readSheet(NON_IHMCL_XLSX);

  const allLocations = await GeoFenceLocation.find({ organization: ORG_ID }).lean();
  const locByNameLower = new Map();
  const locByNorm = new Map();
  for (const loc of allLocations) {
    locByNameLower.set(cleanStr(loc.name).toLowerCase(), loc);
    locByNorm.set(normalize(loc.name), loc);
  }

  // Step 1: Clear all Geo-fence assignments for all locations in org
  const clearResult = await GeoFenceLocation.updateMany(
    { organization: ORG_ID },
    { $set: { allowedEmployees: [], allowedDepartments: [] } }
  );

  // Step 2: Match IHMCL sites to DB GeoFenceLocations
  const uniqueIhmclSites = Array.from(
    new Set(ihmclRows.map((r) => cleanStr(r.Site)).filter(Boolean))
  );

  const matchedIhmclLocMap = new Map(); // _id -> loc
  const missingIhmclSites = [];
  const skippedNonLocations = [];

  for (const siteRaw of uniqueIhmclSites) {
    const lower = siteRaw.toLowerCase();
    if (lower === 'no base location') {
      skippedNonLocations.push(siteRaw);
      continue;
    }

    // Check explicit aliases first
    if (IHMCL_ALIASES[lower]) {
      for (const targetName of IHMCL_ALIASES[lower]) {
        const loc = locByNameLower.get(targetName.toLowerCase());
        if (loc) matchedIhmclLocMap.set(String(loc._id), loc);
      }
      continue;
    }

    // Exact or normalized match
    const exact = locByNameLower.get(lower);
    if (exact) {
      matchedIhmclLocMap.set(String(exact._id), exact);
      continue;
    }

    const normMatch = locByNorm.get(normalize(siteRaw));
    if (normMatch) {
      matchedIhmclLocMap.set(String(normMatch._id), normMatch);
      continue;
    }

    // Handle slash-separated combined entries (e.g. "Thakri/BharatMala Toll Plaza")
    if (siteRaw.includes('/')) {
      const parts = siteRaw.split('/').map(cleanStr).filter(Boolean);
      const missingParts = [];
      for (const part of parts) {
        const partLower = part.toLowerCase();
        const aliasTargets = IHMCL_ALIASES[partLower];
        if (aliasTargets) {
          for (const t of aliasTargets) {
            const l = locByNameLower.get(t.toLowerCase());
            if (l) matchedIhmclLocMap.set(String(l._id), l);
          }
          continue;
        }
        const m = locByNameLower.get(partLower) || locByNorm.get(normalize(part));
        if (m) {
          matchedIhmclLocMap.set(String(m._id), m);
        } else {
          missingParts.push(part);
        }
      }
      for (const mp of missingParts) {
        missingIhmclSites.push(`${mp} (from "${siteRaw}")`);
      }
      continue;
    }

    missingIhmclSites.push(siteRaw);
  }

  // Step 3: Resolve IHMCL and Non-IHMCL employees from DB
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
    // Handle SCAILSxxx vs SCAIPLSxxx typo if any
    if (upper.startsWith('SCAILS')) {
      const alt = upper.replace(/^SCAILS/, 'SCAIPLS');
      if (userByEmpId.has(alt)) return userByEmpId.get(alt);
    }
    return null;
  }

  const ihmclEmpIdSet = new Set();
  const missingIhmclUsers = [];
  for (const r of ihmclRows) {
    const code = cleanStr(r['Employee Code']);
    const u = resolveUser(code);
    if (u) {
      ihmclEmpIdSet.add(String(u._id));
    } else if (code) {
      missingIhmclUsers.push(`${code} (${cleanStr(r['Employee Name'])})`);
    }
  }

  const nonIhmclEmpIdSet = new Set();
  const missingNonIhmclUsers = [];
  for (const r of nonIhmclRows) {
    const code = cleanStr(r['Employee Code']);
    const u = resolveUser(code);
    if (u) {
      if (!ihmclEmpIdSet.has(String(u._id))) {
        nonIhmclEmpIdSet.add(String(u._id));
      }
    } else if (code) {
      missingNonIhmclUsers.push(`${code} (${cleanStr(r['Employee Name'])})`);
    }
  }

  // Also include any other site engineers in DB not in IHMCL
  for (const u of users) {
    if (u.employeeType === 'site' && !ihmclEmpIdSet.has(String(u._id))) {
      nonIhmclEmpIdSet.add(String(u._id));
    }
  }

  const ihmclEmpIds = Array.from(ihmclEmpIdSet);
  const nonIhmclEmpIds = Array.from(nonIhmclEmpIdSet);

  // Step 4: Assign IHMCL locations to all IHMCL employees
  const matchedIhmclLocIds = Array.from(matchedIhmclLocMap.keys());
  if (matchedIhmclLocIds.length > 0 && ihmclEmpIds.length > 0) {
    await GeoFenceLocation.updateMany(
      { organization: ORG_ID, _id: { $in: matchedIhmclLocIds } },
      { $set: { allowedEmployees: ihmclEmpIds } }
    );
  }

  // Step 5: Assign remaining 'site' locations to all Non-IHMCL site employees
  const remainingSiteLocs = allLocations.filter(
    (loc) => loc.type === 'site' && !matchedIhmclLocMap.has(String(loc._id))
  );
  const remainingSiteLocIds = remainingSiteLocs.map((l) => String(l._id));

  if (remainingSiteLocIds.length > 0 && nonIhmclEmpIds.length > 0) {
    await GeoFenceLocation.updateMany(
      { organization: ORG_ID, _id: { $in: remainingSiteLocIds } },
      { $set: { allowedEmployees: nonIhmclEmpIds } }
    );
  }

  // Step 6: Check Non-IHMCL Project locations not present in DB
  const nonIhmclProjects = Array.from(
    new Set(nonIhmclRows.map((r) => cleanStr(r.Project)).filter(Boolean))
  );
  const NON_IHMCL_ALIASES = {
    barkheda: ['Barkheda Barod Toll Plaza (74+684)'],
    'bhiwani hansi': ['Bawani Khera'],
    'bihari bigha': ['Biharibigha Toll Plaza'],
    'bhundelkhand pkg 04': [
      'Bundelkhand (Orai toll plaza)p-14',
      'Bundelkhand (chiriya toll plaza)p-15',
      'Bundelkhand (dakore toll plaza)p-13',
      'Bundelkhand (karampur toll plaza)p-16',
    ],
    'bundelkhand pk 04': [
      'Bundelkhand (Orai toll plaza)p-14',
      'Bundelkhand (chiriya toll plaza)p-15',
      'Bundelkhand (dakore toll plaza)p-13',
      'Bundelkhand (karampur toll plaza)p-16',
    ],
    'champa korba/jamnipali toll plaza': ['Jamnipali Toll Plaza'],
    dakankotra: ['Udaipur bypass / Dakan'],
    'dulhepura toll plaza': ['RIDPL PKG-3(Dhulepura)'],
    'dungarpur toll plaza (delhi vadodara)': ['Dungurpur Toll Plaza (Delhi-Varodra Expressway)'],
    'jaswantpura toll': ['RIDPL PKG-2(Jaswantpura)'],
    'jathon amritsher (rd-04)': ['VRC-RD4(hanumansagar toll plaza Jathon'],
    'joginada toll plaza': ['Jogiyo Ka Nada Toll Plaza'],
    'kovilvenni toll plaza/thanjavur tamilnadu': ['OM Shakti/Kovilvenni Toll Plaza'],
    'kurumudi toll plaza, chidambaram': ['RNS Chidambaram \\Kurungudi toll plaza'],
    'moti naroli toll plaza': ['Moti Naroli Toll plaza'],
    'mundala sondhiya ujjain': ['Mundla Sondhiya Toll Plaza (Ch. 68+220) Toll Plaza'],
    'patau toll plaza': ['Patau Toll DRGB2'],
    'sarai sundarpur toll plaza': ['Sarai Sunderpur'],
    'spkTP1/chengam toll plaza': ['Nangilikondan Toll Plaza -SPK1'],
    'spktp1/chengam toll plaza': ['Nangilikondan Toll Plaza -SPK1'],
    'spkt-3': ['NAGAMPATTI FEE PLAZA- SPK3'],
    'trans haryana': [
      'Chabri Toll Plaza (Tran-Haryana)',
      'Chandlana Toll Plaza (Tran-Haryana)',
      'Pubnawa Toll Plaza(Tran-Haryana)',
    ],
    'trans haryana pkg 1': [
      'Chabri Toll Plaza (Tran-Haryana)',
      'Chandlana Toll Plaza (Tran-Haryana)',
      'Pubnawa Toll Plaza(Tran-Haryana)',
    ],
    'trans haryana(wazirpur-gohana)': [
      'Chabri Toll Plaza (Tran-Haryana)',
      'Chandlana Toll Plaza (Tran-Haryana)',
      'Pubnawa Toll Plaza(Tran-Haryana)',
    ],
    'trans haryana/pabnawa toll plaza': ['Pubnawa Toll Plaza(Tran-Haryana)'],
  };

  const missingNonIhmclProjects = [];
  for (const proj of nonIhmclProjects) {
    const lower = proj.toLowerCase();
    if (lower === 'no base location' || lower === 'shifted to ho') continue;
    if (NON_IHMCL_ALIASES[lower]) continue;
    if (locByNameLower.has(lower) || locByNorm.has(normalize(proj))) continue;
    missingNonIhmclProjects.push(proj);
  }

  console.log(
    JSON.stringify(
      {
        clearedLocationsCount: clearResult.modifiedCount ?? allLocations.length,
        ihmclEmployeesMatched: ihmclEmpIds.length,
        missingIhmclUsers,
        matchedIhmclLocationsCount: matchedIhmclLocIds.length,
        missingIhmclLocations: missingIhmclSites,
        skippedIhmclNonLocations: skippedNonLocations,
        nonIhmclEmployeesMatched: nonIhmclEmpIds.length,
        missingNonIhmclUsers,
        assignedNonIhmclSiteLocationsCount: remainingSiteLocIds.length,
        assignedNonIhmclSiteLocationNames: remainingSiteLocs.map((l) => l.name),
        missingNonIhmclProjects,
        nonSiteLocationsLeftCleared: allLocations
          .filter((l) => l.type !== 'site')
          .map((l) => ({ name: l.name, type: l.type })),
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

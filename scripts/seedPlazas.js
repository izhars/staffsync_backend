#!/usr/bin/env node
/**
 * Bulk import toll plaza circle geo-fences (type: 'site', shape: 'circle', radiusMeters: 200).
 * Skips entries with empty coordinates.
 */
const connectDB = require('../src/config/db');

const ORG_ID = process.env.PLAZA_ORG_ID || '6b0576658e4d950b7bfd390d';

const RAW_CSV = `SN,Plaza Name,GEO CODE
7,Pubnawa Toll Plaza(Tran-Haryana),"29.909412, 76.647109"
8,Chabri Toll Plaza (Tran-Haryana),"29.280812, 76.469938"
9,Chandlana Toll Plaza (Tran-Haryana) ,"29.859562, 76.642062"
12,Dungurpur Toll Plaza (Delhi-Varodra Expressway),"26.666348, 76.319231"
13,Bundelkhand (Orai toll plaza)p-14,"25.917562, 79.363812"
14,Bundelkhand (dakore toll plaza)p-13,"25.866463, 79.423891"
15,Bundelkhand (karampur toll plaza)p-16,"26.501187, 79.434938"
16,Bundelkhand (chiriya toll plaza)p-15,"26.163187, 79.277453"
17,VRC-RD4(hanumansagar toll plaza Jathon,"26.952813, 72.906437"
18,Patau Toll DRGB2,"25.973937, 72.411188"
20,Udaipur bypass / Dakan ,"24.500288, 73.720766"
21,Tuptakli toll plaza,"20.078938, 77.762359"
22,RIDPL PKG-3(Dhulepura),"25.532194, 74.519926"
23,RIDPL PKG-2(Jaswantpura),"25.956312, 74.303391"
24,GHV Ahemadnagar Maharastra (ahilyanagar),"19.087038, 74.697609"
25,OM Shakti/Kovilvenni Toll Plaza,"10.786038, 79.353578"
26,RNS Chidambaram \\Kurungudi toll plaza,"11.267688, 79.546188"
28,Nangilikondan Toll Plaza -SPK1,"12.253760, 79.466436"
29,Kariyamangalam Toll Plaza-SPK2,"12.288137, 78.828328"
30,NAGAMPATTI FEE PLAZA- SPK3,"12.400737, 78.392391"
31,KRC,
33,Jamnipali Toll Plaza,"22.119387, 82.685484"
34,Mundla Sondhiya Toll Plaza (Ch. 68+220) Toll Plaza,"23.713687, 75.740813"
35,Barkheda Barod Toll Plaza (74+684),"23.785000, 75.768000"
36,Jogiyo Ka Nada Toll Plaza,"26.547013, 74.901359"
37,Adusiya Toll Plaza,"26.530000, 74.910000"
38,Biharibigha Toll Plaza,"25.437763, 85.780359"
39,Kalapatthar Toll Plaza,"23.217937, 86.936359"
40,Jiwana Toll Plaza,"29.165371, 77.276198"
41,Mejia Toll Plaza,"23.537888, 87.124641"
42,Namkhana Fee Toll Plaza,"21.751088, 88.236547"
43,Rangalibazna Fee Plaza,"26.682912, 89.224047"
44,Sulkhapara Fee Toll Plaza,"26.874192, 88.914961"
45,Ghogarkuthi Fee Toll Plaza,"26.305299, 89.618784"
46,Satbhaiya Fee Toll Plaza,"26.687536, 88.230388"
47,Umapur TOLL PLAZA,"25.207100, 81.835500"
48,Barsoni Toll Plaza,"25.804964, 87.590701"
49,Mungari,"25.298787, 81.947859"
50,Nekawala,"27.242162, 76.064328"
51,Bishunpurwa Toll Plaza,"26.997212, 84.375484"
52,Bhagalpur Toll plaza,"25.232288, 87.009734"
53,Balgudar Toll Plaza,"25.202626, 86.081856"
54,Similiya Toll Plaza,"25.170198, 76.130493"
55,Fatehpur Toll Plaza,"25.121930, 76.573100"
56,Gopalpur Toll Plaza,"25.166438, 82.479672"
57,TeliparaToll Plaza,"26.444012, 89.942641"
59,Bharatkund toll plaza,"26.640738, 82.134516"
61,Sahabpur Toll Plaza,"26.949321, 81.256447"
62,Edalhatu toll plaza,"23.179813, 85.574672"
63,Hitouta Toll Plaza,"28.264063, 80.250766"
64,Sarai Sunderpur,"28.578558, 79.863465"
65,Raha toll plaza,"26.245712, 92.541484"
66,Tendua Toll Plaza,"26.724230, 83.274426"
67,Aaini Toll Plaza,"27.297251, 81.543960"
68,Muzaina Hetim Toll Plaza,"26.733937, 83.807422"
69,Khanna Toll Plaza,"25.543337, 80.060109"
70,Khuian Malkna,"29.880763, 74.793703"
71,Chaukiman Toll Plaza,"30.825038, 75.592016"
72,Kala Tibba Toll Plaza,"30.104465, 74.261456"
73,Aliyapur Toll Plaza,"26.069990, 80.162908"
74,Talen Mirzapur Toll Plaza,"23.585438, 76.737047"
75,Salemgarh Toll Plaza,"26.631815, 84.238336"
76,Shekhpura Toll Plaza,
77,Govindpur (Murlitol),"25.590365, 85.875924"
78,Mahant Maniyari,"26.038983, 85.447400"
79,Bela Toll Plaza,"25.077538, 79.330047"
80,Jungawani,"22.378092, 79.151017"
81,Kelwad,"21.471630, 78.872522"
82,Ramnagar Toll Plaza,"25.279013, 77.615797"
83,Banthri,"27.262209, 74.347048"
84,Tamdoli,"26.870088, 74.293109"
85,Vavadikhurd Toll Plaza,"22.792262, 73.533266"
86,Nagwan Toll Plaza,"24.042738, 85.385516"
87,Mundiyar Toll Plaza,"25.208740, 77.135893"
88,Pithai Toll Plaza,"22.913018, 72.957369"
89,Sanwara Toll Plaza,"30.893113, 77.005359"
90,Patroda Toll Plaza,"29.058413, 73.094828"
91,Thakri Toll Plaza,"29.486990, 73.391018"
92,Kathpur Toll plaza,"23.410264, 72.828554"
93,Khatkar Toll Plaza,"29.394513, 76.252453"
94,Pipli Toll Plaza,"20.137163, 85.839109"
95,Methoon Toll Plaza,"24.420175, 76.503895"
96,Jhoria Shikeh,"23.797213, 78.545547"
97,Guabari Toll Plaza,"26.476808, 89.756564"
99,Jindpur,"25.865883, 80.690557"
100,Jorwara Toll Plaza,"25.246363, 81.275859"
101,Jagjitpura Toll PLaza.( Mallian ),"30.446088, 75.428859"
102,Surjapur  Toll Plaza,"25.933735, 87.843179"
103,Saukala Toll Plaza,"24.599563, 84.702828"
104,Amdi Toll Plaza,"26.365200, 82.893500"
105,Pidhi Toll Plaza,"26.348613, 82.247109"
106,Paschim Madati,"26.568944, 88.275608"
107,Ramdevra Toll Plaza,"27.012000, 71.930000"
108,Lathi Toll Plaza,"27.029988, 71.446328"
109,Maranga Toll Plaza,"25.728651, 87.458279"
110,Dularpura Toll Plaza,"27.579093, 81.633403"
111,Aindhi Toll Plaza,"26.245788, 81.593828"
112,Kharik Toll Plaza,"25.377365, 87.048734"
113,Aihar Toll Plaza,"26.191612, 81.031266"
114,Morattandi Toll Plaza,"11.981800, 79.786700"
115,Phaguwala,"30.265857, 76.148334"
116,Ghulal Toll Plaza,"30.847144, 76.132745"
117,Moti Naroli Toll plaza,"21.41326, 72.96798 "
118,Bawani Khera ,"28.980368, 76.017757"`;

function parseRows(csvText) {
  const lines = csvText.trim().split(/\r?\n/).slice(1); // skip header
  const parsed = [];
  const skippedEmpty = [];

  for (const line of lines) {
    // Match SN,Plaza Name,"lat, lng" or SN,Plaza Name,
    const match = line.match(/^(\d+),([^,]+),(.*)$/);
    if (!match) continue;
    const sn = match[1].trim();
    const name = match[2].trim();
    const rawCoords = match[3].replace(/"/g, '').trim();

    if (!rawCoords) {
      skippedEmpty.push({ sn, name });
      continue;
    }

    const parts = rawCoords.split(',').map((p) => Number(p.trim()));
    if (
      parts.length !== 2 ||
      !Number.isFinite(parts[0]) ||
      !Number.isFinite(parts[1]) ||
      parts[0] < -90 || parts[0] > 90 ||
      parts[1] < -180 || parts[1] > 180
    ) {
      skippedEmpty.push({ sn, name, rawCoords });
      continue;
    }

    parsed.push({
      sn,
      name,
      address: name,
      type: 'site',
      shape: 'circle',
      latitude: parts[0],
      longitude: parts[1],
      radiusMeters: 200,
      isActive: true,
      organization: ORG_ID,
    });
  }

  return { parsed, skippedEmpty };
}

async function run() {
  await connectDB();
  const GeoFenceLocation = require('../src/models/GeoFenceLocation');
  const { parsed, skippedEmpty } = parseRows(RAW_CSV);

  const existingDocs = await GeoFenceLocation.find({ organization: ORG_ID })
    .select('name')
    .lean();
  const existingNames = new Set(
    existingDocs.map((d) => String(d.name || '').trim().toLowerCase())
  );

  let inserted = 0;
  const skippedExisting = [];

  for (const item of parsed) {
    const key = item.name.toLowerCase();
    if (existingNames.has(key)) {
      skippedExisting.push(item.name);
      continue;
    }
    const { sn, ...docData } = item;
    await GeoFenceLocation.create(docData);
    existingNames.add(key);
    inserted += 1;
  }

  const totalAfter = await GeoFenceLocation.countDocuments({ organization: ORG_ID });
  console.log(JSON.stringify({
    organization: ORG_ID,
    totalCsvRows: parsed.length + skippedEmpty.length,
    validRows: parsed.length,
    skippedEmpty,
    inserted,
    skippedExistingCount: skippedExisting.length,
    totalLocationsInOrg: totalAfter,
  }, null, 2));
  process.exit(0);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

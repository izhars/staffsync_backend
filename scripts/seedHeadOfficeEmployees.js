#!/usr/bin/env node
/**
 * Seed 76 Office/HO Employees from Excel Sheet1.
 * Password: Scaipl@123
 * Probation: 6 months, Notice Period: 60 days (2 months), Work Mode: on-site,
 * Shift: Default Shift, Weekend Type: saturday_sunday, Employment Type: full-time,
 * Employee Type: office, Role: employee, Geo-fence: Spaze Palazo.
 */
require('dotenv').config();
const connectDB = require('../src/config/db');

const ORG_ID = process.env.SEED_ORG_ID || '6b0576658e4d950b7bfd390d';
const DEFAULT_PASSWORD = process.env.SEED_PASSWORD || 'Scaipl@123';

// [employeeId, fullName, location, joinDate(M/D/YYYY), designation, department, phone, reportingManagerName]
const EMPLOYEES = [
  ['SCAIPLH030', 'PINTU KUMAR', 'MAHIPALPUR', '9/25/2023', 'Production Engineer', 'Production', '8506923916', 'SHASHANK SINGH'],
  ['SCAIPLH033', 'SHIVAM PAL', 'MAHIPALPUR', '9/2/2020', 'Manager (Senior)', 'Production', '7706828900', 'SHASHANK SINGH'],
  ['SCAIPLH048', 'MOHD AFZAL ALI', 'MAHIPALPUR', '4/1/2021', 'Technician (Senior)', 'Production', '9354314712', 'SHASHANK SINGH'],
  ['SCAIPLH071', 'SHIV PRATAP', 'GURUGRAM', '10/1/2021', 'Project Head', 'Software', '8865998235', 'RINKU KHAN'],
  ['SCAIPLH072', 'GAURAV', 'GURUGRAM', '10/8/2021', 'Team Leader', 'Software', '9990402081', 'RINKU KHAN'],
  ['SCAIPLH073', 'HARSHIT GAUTAM', 'GURUGRAM', '10/1/2021', 'QC Manager', 'Software', '7982190375', 'RINKU KHAN'],
  ['SCAIPLH074', 'SOURAV SADHUKHAN', 'PAN INDIA', '10/18/2021', 'HOD', 'Maintenance', '7001847688', 'ABHIJEET KUMAR'],
  ['SCAIPLH075', 'ABHIJEET KUMAR', 'GURUGRAM', '10/25/2021', 'Technical Head', 'Software', '9911403135', 'ANSHUMAN SINGH'],
  ['SCAIPLH076', 'RINKU KHAN', 'GURUGRAM', '11/1/2021', 'HOD', 'Software', '9990314333', 'ABHIJEET KUMAR'],
  ['SCAIPLH090', 'MOHAMMAD AZAD', 'MAHIPALPUR', '1/31/2022', 'Technician', 'Production', '9990094673', 'SHASHANK SINGH'],
  ['SCAIPLH098', 'KARTIK SAINI', 'GURUGRAM', '3/5/2022', 'Design Manager', 'Architecture', '8595321275', 'ANSHUMAN SINGH'],
  ['SCAIPLH104', 'SUMIT NARULA', 'GURUGRAM', '4/25/2022', 'Chief Financial Officer (CFO)', 'Finance', '8445528929', 'SHASHANK SINGH'],
  ['SCAIPLH124', 'VIKRAM KUMAR BURMAN', 'GURUGRAM', '7/30/2022', 'Software Developer', 'Software', '8210216581', 'ABHIJEET KUMAR'],
  ['SCAIPLH141', 'ANAND KUMAR', 'GURUGRAM', '10/3/2022', 'SOFTWARE TEST ENGINEER', 'Software', '8235488963', 'MR. HARSHIT GAUTAM'],
  ['SCAIPLH179', 'MOHAMMAD AFRIDI', 'MAHIPALPUR', '6/13/2023', 'Technician', 'Production', '8527500727/9718786779', 'SHASHANK SINGH'],
  ['SCAIPLH197', 'SHASHANK SINGH', 'GURUGRAM', '12/1/2023', 'Software Developer', 'Software', '8957557024', 'SOURAV SADHUKHAN'],
  ['SCAIPLH198', 'KUMAR GAURAV', 'GURUGRAM', '12/15/2023', 'Assistant Manager', 'Finance', '9718618511', 'SUMIT NARULA'],
  ['SCAIPLH207', 'HIMANSHU RATHAUR', 'GURUGRAM', '11/5/2020', 'Assistant Manager', 'Software', '9411455087', 'SOURAV SADHUKHAN'],
  ['SCAIPLH209', 'SHIVAM PANDEY', 'GURUGRAM', '4/15/2024', 'Software Developer', 'Software', '8601401547', 'SOURAV SADHUKHAN'],
  ['SCAIPLH221', 'ADITYA VIKRAM SINGH', 'GURUGRAM', '7/19/2024', 'MANAGER-PROPOSAL & PRE-SALES', 'Purchase', '7007508900', 'ANSHUMAN SINGH'],
  ['SCAIPLH227', 'VICKY KUMAR', 'MAHIPALPUR', '9/12/2024', 'DISPATCH EXECUTIVE', 'Purchase', '8427269038', 'SHIVAM PAL'],
  ['SCAIPLH247', 'ANKIT KUMAR', 'GURUGRAM', '2/27/2025', 'Software Developer (Senior)', 'Software', '8878469574', 'SOURAV SADHUKHAN'],
  ['SCAIPLH254', 'BHOO DUTT SHARMA', 'GURUGRAM', '4/25/2025', 'Head of Department (HOD)', 'Operation', '8057759524', 'ANSHUMAN SINGH'],
  ['SCAIPLH266', 'SHIVANI KOUL WAZA', 'GURUGRAM', '7/7/2025', 'Chief Operating Officer (COO)', 'Operation', '9223235116', 'ANSHUMAN SINGH'],
  ['SCAIPLH269', 'VIPUL KUMAR', 'GURUGRAM', '7/21/2025', 'SYSTEM HEALTH MONITORING EXECUTIVE', 'TMCC', '8765536243', 'SOURAV SADHUKHAN'],
  ['SCAIPLH273', 'VIPUL RANJAN KAUSHIK', 'GURUGRAM', '7/28/2025', 'Assistant Manager', 'TMCC', '7759899681', 'SOURAV SADHUKHAN'],
  ['SCAIPLH274', 'SHARIQUE IZHAR', 'GURUGRAM', '8/8/2025', 'Android Developer (Senior)', 'Software', '8010080256', 'RINKU KHAN'],
  ['SCAIPLH281', 'HITESH SHARMA', 'GURUGRAM', '9/3/2025', 'DBA', 'Software', '7818027650', 'SOURAV SADHUKHAN'],
  ['SCAIPLH284', 'ABHISHEK KUMAR', 'GURUGRAM', '9/11/2025', 'DBA', 'Software', '7479709777', 'SOURAV SADHUKHAN'],
  ['SCAIPLH285', 'VIPIN MOURYA', 'MAHIPALPUR', '9/2/2025', 'PRODUCTION EXECUTIVE', 'Production', '6397729471', 'SHIVAM PAL'],
  ['SCAIPLH286', 'SHIVENDRA SINGH', 'MAHIPALPUR', '9/1/2025', 'Executive', 'Store', '8650152309', 'SHIVAM PAL'],
  ['SCAIPLH287', 'RAJA BABU', 'MAHIPALPUR', '9/13/2025', 'Technician', 'Production', '9560173247', 'SHIVAM PAL'],
  ['SCAIPLH298', 'NITIN KUMAR', 'GURUGRAM', '12/8/2025', 'BD- Executive', 'Sales', '9580109633', 'Aditya Vikram Singh'],
  ['SCAIPLH299', 'RAJKAMAL', 'MAHIPALPUR', '12/15/2025', 'System Technician', 'TMCC', '9532895603', 'VIPUL RANJAN KAUSHIK'],
  ['SCAIPLH306', 'NIKITA BANTHIA', 'GURUGRAM', '1/15/2026', 'Company Secretary', 'Compliance', '9007569700', 'ANSHUMAN SINGH'],
  ['SCAIPLH309', 'NIKITA RAJ', 'GURUGRAM', '1/27/2026', 'SR. HR Executive', 'HR', '9958360681', 'Mrs. Shivani Koul Waza'],
  ['SCAIPLH311', 'MADHAV SINGH', 'GURUGRAM', '3/12/2026', 'Assistant Manager', 'Software', '9911463933', 'Mr. Abhishek Chauhan'],
  ['SCAIPLH323', 'ASHISH RANA', 'MAHIPALPUR', '5/19/2026', 'Sr EXECUTIVE PURCHASE', 'Purchase', '9760462715', 'SHIVAM PAL'],
  ['SCAIPLH260', 'BHOOPENDER SINGH BAGHEL', 'GURUGRAM', '5/12/2025', 'Junior AI/ML Engineer', 'R&D', '9817341549', 'Chirag Kaushik'],
  ['SCAIPLH328', 'RUCHIT KUMAR', 'GURUGRAM', '6/29/2026', 'JUNIOR DBA', 'Software', '9369250965', 'SOURAV SADHUKHAN'],
  ['SCAIPLH335', 'ANKIT SINGH TOMAR', 'GURUGRAM', '7/27/2026', 'IT Support Technician', 'Software', '9131989861', 'SOURAV SADHUKHAN'],
  ['SCAIPLS765', 'RAVI SINGH', 'GURUGRAM', '2/11/2026', 'Project Manager', 'Maintenance', '9971719880', 'SOURAV SADHUKHAN'],
  ['SCAIPLS178', 'ABHISHEK KUMAR SHARMA', 'GURUGRAM', '3/22/2022', 'Project Coordinator', 'Operation', '7763897897', 'SOURAV SADHUKHAN'],
  ['SCAIPLS242', 'SUDHIR KUMAR', 'GURUGRAM', '7/22/2022', 'Project Coordinator', 'Operation', '7505737520', 'SOURAV SADHUKHAN'],
  ['SCAIPLS453', 'DEEPAK KUSHWAHA', 'GURUGRAM', '6/19/2024', 'Project Coordinator', 'Operation', '9140989485', 'SOURAV SADHUKHAN'],
  ['SCAIPLH313', 'NAVEEN', 'GURUGRAM', '8/1/2026', 'HR Executive', 'HR', '7986487807', 'Mrs.Nikita Raj'],
  ['SCAIPLH325', 'Abhishek Sengar', 'GURUGRAM', '7/15/2026', 'Software Developer', 'Software', '9540097133', 'ABHIJEET KUMAR'],
  ['SCAIPLH334', 'Rohit Kumar', 'GURUGRAM', '8/1/2026', 'Data Analyst (Senior)', 'Software', '9097243952', 'Abhishek Sengar'],
  ['SCAIPLH336', 'Amandeep Gupta', 'GURUGRAM', '8/5/2026', 'HR Admin', 'HR', '8423469795', 'Mrs. Nikita Raj'],
  ['SCAIPLH338', 'Anju', 'MAHIPALPUR', '8/1/2026', 'Purchase Data Entry', 'Purchase', '7355342987', 'SHASHANK SINGH'],
  ['SCAIPLH343', 'Megha Bachiyani', 'GURUGRAM', '8/11/2026', 'AI/ML Engineer', 'Software', '7061985191', 'Abhishek Sengar'],
  ['SCAIPLH344', 'Naveen Kumar Mourya', 'MAHIPALPUR', '7/23/2026', 'Production & Store Executive', 'Store', '8859726383', 'SHASHANK SINGH'],
  ['SCAIPLH086', 'MITHU PATEL', 'GURUGRAM', '12/10/2021', 'Office Boy', 'Pantry', '9810383165', 'ANSHUMAN SINGH'],
  ['SCAIPLH224', 'JAVED', 'MAHIPALPUR', '8/27/2024', 'Technician', 'Production', '8130323209', 'SHASHANK SINGH'],
  ['SCAIPLH252', 'MANGAL CHARAN TIWARI', 'MAHIPALPUR', '4/15/2025', 'Office Boy', 'Pantry', '8881204505', 'SHASHANK SINGH'],
  ['SCAIPLH263', 'VISHAL KUMAR', 'MAHIPALPUR', '5/26/2025', 'Executive', 'Production', '7906745461', 'SHASHANK SINGH'],
  ['SCAILH337', 'Navdeep Singh', 'GURUGRAM', '9/7/2026', 'Chief General Manager', 'Operation', '7009314969', 'ANSHUMAN SINGH'],
  ['SCAILH349', 'Harsh Nanda', 'GURUGRAM', '9/15/2026', 'Pre-sales Executive', 'Pre-Sales', '9625833892', 'Navdeep Singh'],
  ['SCAILH353', 'Raj Shekhar Singh', 'GURUGRAM', '10/12/2026', 'Sr. HR Manager', 'HR', '7217849393', 'Mrs. Shivani Koul Waza'],
  ['SCAIPLS794', 'GAURAV MISHRA', 'GURUGRAM', '3/16/2026', 'Project Coordinator', 'Operation', '8949491686', 'Mrs. Shivani Koul Waza'],
  ['SCAILH363', 'Harsh Gour', 'GURUGRAM', '11/16/2026', 'Data Analyst (Senior)', 'Software', '8008641004', 'Abhishek Sengar'],
  ['SCAILH366', 'Raghav Sharma', 'GURUGRAM', '11/16/2026', 'Data Analyst', 'Software', '8899923432', 'Abhishek Sengar'],
  ['SCAILH368', 'Sayantika Kumar', 'GURUGRAM', '11/1/2026', 'Executive', 'Software', '7001847688', 'ABHIJEET KUMAR'],
  ['SCAIPLH267', 'JYOTI PAL', 'GURUGRAM', '7/10/2025', 'Software', 'TMCC', '8858660757', 'HIMANSHU RATHAUR'],
  ['SCAIPLH319', 'NISHA KUMARI', 'GURUGRAM', '4/28/2026', 'Trainee', 'TMCC', '7428431487', 'VIPUL RANJAN KAUSHIK'],
  ['SCAILH359', 'Ayush Pratap', 'GURUGRAM', '10/22/2026', 'Software Developer', 'Software', '9219470794', 'SOURAV SADHUKHAN'],
  ['SCAILH364', 'Sudhanshu', 'GURUGRAM', '11/25/2026', 'Finance Executive', 'Finance', '9599564550', 'SUMIT NARULA'],
  ['SCAILH347', 'Hardik', 'GURUGRAM', '9/1/2026', 'Intern', 'Software', '9588195235', 'Abhishek Sengar'],
  ['SCAILH348', 'Anshika', 'GURUGRAM', '9/1/2026', 'Intern', 'Software', '8368003196', 'Abhishek Sengar'],
  ['SCAILH351', 'Deepanshu Tripathi', 'GURUGRAM', '9/21/2026', 'Intern', 'Pre-Sales', '7579966581', 'Abhishek Sengar'],
  ['SCAILH355', 'Anurag Dubey', 'GURUGRAM', '10/12/2026', 'AI Trainee', 'AI', '8218267217', 'Rishabh Senger'],
  ['SCAILH356', 'Hitesh Lodhi', 'GURUGRAM', '10/12/2026', 'AI Trainee', 'AI', '9179592966', 'Rishabh Senger'],
  ['SCAILH357', 'Astha Goyal', 'GURUGRAM', '10/19/2026', 'AI Trainee', 'AI', '7898912995', 'Rishabh Senger'],
  ['SCAILH358', 'Aman Bhadauriya', 'GURUGRAM', '10/19/2026', 'AI Trainee', 'AI', '7535856692', 'Rishabh Senger'],
  ['SCAILH361', 'SAJAL PANCHAL', 'GURUGRAM', '10/26/2026', 'AI Trainee', 'AI', '9891914951', 'Rishabh Senger'],
  ['SCAILH367', 'Krish', 'GURUGRAM', '11/19/2026', 'UI/UX & Figma Designer - Intern', 'AI', '8920290901', 'Abhishek Sengar'],
];

function normalizeName(str) {
  return String(str || '')
    .replace(/^(mr|mrs|ms|dr)\.?\s*/i, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function parseMDY(str) {
  const parts = String(str || '').trim().split('/');
  if (parts.length !== 3) return new Date();
  const month = parseInt(parts[0], 10) - 1;
  const day = parseInt(parts[1], 10);
  const year = parseInt(parts[2], 10);
  return new Date(Date.UTC(year, month, day));
}

function splitName(fullName) {
  const parts = String(fullName || '').trim().replace(/\s+/g, ' ').split(' ');
  const firstName = parts[0] || 'Employee';
  const lastName = parts.length > 1 ? parts.slice(1).join(' ') : '.';
  return { firstName, lastName };
}

function cleanPhone(raw) {
  const first = String(raw || '').split('/')[0].replace(/\D/g, '');
  return first.length >= 10 ? first.slice(-10) : '';
}

async function run() {
  await connectDB();
  const User = require('../src/models/User');
  const Department = require('../src/models/Department');
  const Shift = require('../src/models/Shift');
  const GeoFenceLocation = require('../src/models/GeoFenceLocation');

  let defaultShift = await Shift.getDefaultShift(ORG_ID);
  if (!defaultShift) {
    defaultShift = await Shift.findOne({ organization: ORG_ID, isActive: true }).sort({ isDefault: -1 });
  }
  if (!defaultShift) throw new Error('No active shift found for organization');

  // Load or create departments
  const existingDepts = await Department.find({ organization: ORG_ID }).lean();
  const deptMap = new Map(existingDepts.map((d) => [d.name.trim().toLowerCase(), d._id]));

  const ensureDept = async (deptName) => {
    const clean = String(deptName || '').trim();
    if (!clean) return null;
    const key = clean.toLowerCase();
    if (deptMap.has(key)) return deptMap.get(key);
    const code = clean.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'DEPT';
    const createdDept = await Department.create({
      organization: ORG_ID,
      name: clean,
      code: `${code}_${Math.floor(10 + Math.random() * 89)}`,
      isActive: true,
    });
    deptMap.set(key, createdDept._id);
    return createdDept._id;
  };

  // Existing users map by employeeId and normalized name
  const existingUsers = await User.find({ organization: ORG_ID })
    .select('_id employeeId firstName lastName')
    .lean();
  const idMap = new Map();
  const nameMap = new Map();
  for (const u of existingUsers) {
    if (u.employeeId) idMap.set(String(u.employeeId).trim().toUpperCase(), u._id);
    const full = normalizeName(`${u.firstName || ''} ${u.lastName || ''}`);
    if (full) nameMap.set(full, u._id);
  }

  let created = 0;
  const skipped = [];
  const failed = [];
  const allTargetUserIds = [];
  const pendingManagers = [];
  const now = new Date();

  for (const row of EMPLOYEES) {
    const [rawId, fullName, location, joinStr, designation, deptName, rawPhone, managerName] = row;
    const employeeId = rawId.trim().toUpperCase();

    if (idMap.has(employeeId)) {
      const existingId = idMap.get(employeeId);
      allTargetUserIds.push(existingId);
      skipped.push(employeeId);
      continue;
    }

    const { firstName, lastName } = splitName(fullName);
    const dateOfJoining = parseMDY(joinStr);
    const probationMonths = 6;
    const probationEnd = new Date(dateOfJoining);
    probationEnd.setMonth(probationEnd.getMonth() + probationMonths);
    const isProbationCompleted = probationEnd <= now;
    const phone = cleanPhone(rawPhone);
    const departmentId = await ensureDept(deptName);
    const mgrKey = normalizeName(managerName);

    try {
      const doc = new User({
        organization: ORG_ID,
        employeeId,
        password: DEFAULT_PASSWORD,
        firstName,
        lastName,
        role: 'employee',
        employeeType: 'office',
        department: departmentId,
        designation: String(designation || '').trim(),
        shift: defaultShift._id,
        shiftAssignedAt: now,
        dateOfJoining,
        employmentType: 'full-time',
        reportingManager: nameMap.get(mgrKey) || null,
        ...(phone ? { phone } : {}),
        weekendType: 'saturday_sunday',
        workMode: 'on-site',
        workLocation: String(location || '').trim(),
        noticePeriodDays: 60,
        probationPeriodMonths: probationMonths,
        probationStartDate: dateOfJoining,
        probationEndDate: probationEnd,
        originalProbationEndDate: probationEnd,
        probationStatus: isProbationCompleted ? 'Confirmed' : 'In Probation',
        isProbationCompleted,
        isActive: true,
        salary: {
          basic: 0, hra: 0, medicalConveyance: 0,
          conveyanceAllowance: 0, specialAllowance: 0,
          employerEPF: 0, employeeEPF: 0, gratuity: 0, benevolentFund: 0,
        },
      });
      await doc.save();

      // Force employeeType='office' in case pre-save hook checked SCAIPLS prefix
      if (doc.employeeType !== 'office') {
        await User.updateOne({ _id: doc._id }, { $set: { employeeType: 'office' } });
      }

      idMap.set(employeeId, doc._id);
      nameMap.set(normalizeName(fullName), doc._id);
      allTargetUserIds.push(doc._id);
      if (!doc.reportingManager && mgrKey) {
        pendingManagers.push({ _id: doc._id, mgrKey, rawManager: managerName });
      }
      created += 1;
    } catch (err) {
      failed.push({ employeeId, error: err.message });
    }
  }

  // Second pass for reporting managers created later in the same sheet
  let linkedManagers = 0;
  const unresolvedManagers = [];
  for (const item of pendingManagers) {
    const mgrId = nameMap.get(item.mgrKey);
    if (mgrId && String(mgrId) !== String(item._id)) {
      await User.updateOne({ _id: item._id }, { $set: { reportingManager: mgrId } });
      linkedManagers += 1;
    } else {
      unresolvedManagers.push(item.rawManager);
    }
  }

  // Assign Spaze Palazo office geo-fence
  const spazePalazo = await GeoFenceLocation.findOne({
    organization: ORG_ID,
    name: { $regex: /spaze\s*palazo/i },
  });
  let geoAssigned = false;
  if (spazePalazo && allTargetUserIds.length > 0) {
    await GeoFenceLocation.updateOne(
      { _id: spazePalazo._id },
      { $addToSet: { allowedEmployees: { $each: allTargetUserIds } } }
    );
    geoAssigned = true;
  }

  console.log(JSON.stringify({
    totalInSheet: EMPLOYEES.length,
    created,
    skippedExisting: skipped.length,
    failedCount: failed.length,
    failed,
    linkedManagersInPass2: linkedManagers,
    unresolvedManagers: [...new Set(unresolvedManagers)],
    defaultShiftUsed: defaultShift.name,
    spazePalazoFound: Boolean(spazePalazo),
    spazePalazoAssigned: geoAssigned,
  }, null, 2));

  process.exit(0);
}

run().catch((err) => {
  console.error('Seed error:', err);
  process.exit(1);
});

#!/usr/bin/env node
/**
 * Seed Site Engineers from IHMCL.xlsx (master sheet) into User collection.
 * Password for all seeded accounts: Scaipl@123
 */
const connectDB = require('../src/config/db');

const ORG_ID = process.env.SEED_ORG_ID || '6b0576658e4d950b7bfd390d';
const DEFAULT_PASSWORD = process.env.SEED_PASSWORD || 'Scaipl@123';

// [employeeId, name, phone, site, client, joinDate, designation, reportingToCode]
const EMPLOYEES = [
  ['SCAIPLS724', 'VIPIN MAURYA', '6376382465', 'Jindpur', 'IHMCL', '30-Sep-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS808', 'Vivek Singh', '8795854517', 'Aihar Toll Plaza', 'IHMCL', '05-Mar-2026', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS554', 'Chandra Prakash', '8175947475', 'Aini Tol Plaza', 'IHMCL', '23-Jan-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS574', 'Ranket Kumar', '9557700720', 'Aini Tol Plaza', 'IHMCL', '27-Feb-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS694', 'Deepak Kumar', '6390253240', 'Aliyapur toll Plaza', 'IHMCL', '04-Sep-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS640', 'PRASHANT BHADAURIYA', '7318489831', 'Aliyapur toll Plaza', 'IHMCL', '21-May-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS581', 'Rajendra Singh', '9696899794', 'Aliyapur toll Plaza', 'IHMCL', '20-Mar-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS739', 'Suvendu kumar', '8207658271', 'Amdi Toll Plaza', 'IHMCL', '07-Dec-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS512', 'Prince Kumar Mishra', '8789402274', 'Balguda toll plaza', 'IHMCL', '11-Oct-2024', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS643', 'DINESH KUMAR MEENA', '9929931641', 'Banthadi', 'IHMCL', '27-May-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS644', 'VIKRAM', '8890492503', 'Banthadi', 'IHMCL', '27-May-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS513', 'Vishal Kumar', '8789249051', 'Barsoni', 'IHMCL', '11-Oct-2024', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS664', 'THAKOR SANJAYBHAI BABUBHAI', '8140297216', 'Bavrikhurd', 'IHMCL', '08-Jun-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS602', 'Anil Sondhiya', '8818972945', 'Bela Toll Plaza', 'IHMCL', '04-Jan-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS533', 'Dharmendra Kumar Yadav', '7999137344', 'Bela Toll Plaza', 'IHMCL', '24-Dec-2024', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS511', 'Sayan Kumar', '9801020073', 'Bhagalpur', 'IHMCL', '11-Oct-2024', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS532', 'Alok kumar Pandey', '6306349573', 'Bharatkund', 'IHMCL', '20-Dec-2024', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS589', 'Samrat Tiwari', '9140669390', 'Bharatkund', 'IHMCL', '27-Mar-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS517', 'Pankaj Kumar', '6200584669', 'Bishanpurwa', 'IHMCL', '14-Nov-2024', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS787', 'Aditya Singh', '8303990390', 'Dulharpura', 'IHMCL', '08-Feb-2026', 'Site Engineer', 'SCAIPLS515'],
  ['SCAIPLS737', 'VIVEK KUMAR', '7780970467', 'Dulharpura', 'IHMCL', '07-Dec-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS673', 'ROSHAN DAS', '8757866820', 'Edalhatu', 'IHMCL', '17-Jul-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS526', 'Virendra Kumar Suman', '8005716152', 'Fatehpur Toll Plaza', 'IHMCL', '27-Nov-2024', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS500', 'Prasenjit Barmar', '9641952397', 'Ghogarkuthi', 'IHMCL', '11-Jan-2024', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS572', 'Deepak Kumar Shukla', '9988890943', 'Ghulal Toll Plaza', 'IHMCL', '22-Feb-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS614', 'HIMANSHU SHUKLA', '8874542497', 'Ghulal Toll Plaza', 'IHMCL', '28-Apr-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS567', 'Vicky', '6280904838', 'Phguwala Toll Plaza', 'IHMCL', '06-Feb-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS844', 'Maneesh yadav', '9120303790', 'Khuia Malkhana', 'IHMCL', '12-Jun-2026', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS625', 'RANVEER SINGH YADAV', '9981206698', 'Gopalpur', 'IHMCL', '14-May-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS686', 'AMAN VISHWAKARMA', '9399643308', 'Gopalpur now on Kelwad toll plaza', 'IHMCL', '31-Jul-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS721', 'BIKRAM BARMAN', '7001329406', 'Guabari Toll Plaza', 'IHMCL', '30-Sep-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS544', 'Ankit Kumar', '6395881727', 'Hituota', 'IHMCL', '07-Jan-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS575', 'Dharmendra Kumar', '9696505857', 'Hituota', 'IHMCL', '16-Feb-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS701', 'TEJPAL SHARMA', '7037759284', 'Jindpur', 'IHMCL', '30-Sep-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS702', 'KRASHNA KUMAR', '7409076066', 'Jiwana toll plaza', 'IHMCL', '30-Sep-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS671', 'MOHIT SHARMA', '8920710976', 'Jiwana toll plaza', 'IHMCL', '25-Jul-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS749', 'VIKRAM PAL SINGH', '7509553758', 'Johariya sheikh toll plaza', 'IHMCL', '16-Sep-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS719', 'MUKESH', '7509993505', 'Johariya sheikh toll plaza', 'IHMCL', '16-Sep-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS727', 'Dayaram Vishwkarma', '9455552496', 'Jorwara Toll Plaza', 'IHMCL', '16-Oct-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS758', 'Krishna Kumar', '6387011143', 'Jorwara Toll Plaza', 'IHMCL', '24-Dec-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS807', 'Himanshu Pandey', '8305122483', 'Jungwani', 'IHMCL', '09-Mar-2026', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS681', 'SHUBHAM YADAV', '8188999830', 'Jungwani', 'IHMCL', '19-Aug-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS845', 'Amit Singh', '7500992173', 'Kala Tibba', 'IHMCL', '06-Jun-2026', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS606', 'Ashish Dhar Dubey', '7705054383', 'Chaukiman', 'IHMCL', '10-Apr-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS700', 'CHIRAG RAVAL', '7575024196', 'Kathpura', 'IHMCL', '30-Sep-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS639', 'JITENDRA BANSAL', '7693084955', 'Kelwad Toll Plazza', 'IHMCL', '23-May-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS343', 'Mahendra Kumar Ahirwar', '9981229565', 'Khanna', 'IHMCL', '17-Jun-2023', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS754', 'Mayank Singh', '9315811676', 'Khanna', 'IHMCL', '12-Dec-2025', 'Site Engineer (Senior)', 'SCAIPLS515'],
  ['SCAIPLS755', 'Mohd. Tauseeb Tauseeb', '6307239086', 'Khanna', 'IHMCL', '05-Dec-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS732', 'ABHISHEK KUMAR', '7634993787', 'Khareek Toll Plaza', 'IHMCL', '03-Nov-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS630', 'Rishikant Jaiswal', '9325991296', 'Khatkar Toll Plaza', 'IHMCL', '13-Sep-2025', 'Site Engineer (Junior)', 'SCAIPLH074'],
  ['SCAIPLS565', 'Ashutosh Shukla', '6389753028', 'Khatkar Toll Plaza/Ghulal', 'IHMCL', '10-Feb-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS584', 'Pankaj Kumar Shukla', '9555181369', 'Khuia malkhan toll plaza', 'IHMCL', '10-Mar-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS748', 'BHOM SINGH', '9521555451', 'Lathi tollplaza', 'IHMCL', '30-Nov-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS668', 'KANHAIYA LAL NAI', '6367299652', 'Lathi tollplaza/Ramdevra Toll Plaza', 'IHMCL', '01-Jul-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS745', 'Ayush Kumar Sudhanshu', '9142410927', 'Mahanth Maniyari Toll Plaza', 'IHMCL', '16-Dec-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS699', 'VARINDER SINGH', '9646606542', 'Mallain Toll Plaza', 'IHMCL', '30-Sep-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS728', 'AMAN KUMAR JAISWAL', '6200766300', 'Maranga Toll Plaza', 'IHMCL', '26-Oct-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS729', 'RAVIKANT', '6202504532', 'Maranga Toll Plaza', 'IHMCL', '26-Oct-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS627', 'Eman Shit', '7001089001', 'Mejia Toll Plaza', 'IHMCL', '31-Jul-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS542', 'Preetam Karmakar', '6294045043', 'Mejia Toll Plaza now on Kalapathar', 'IHMCL', '15-Jan-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS601', 'Akhand Pratap maurya', '7754004997', 'Mirzapur', 'IHMCL', '04-Jan-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS564', 'Rahul Yadav', '8269454647', 'Mirzapur', 'IHMCL', '07-Feb-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS537', 'Ajay Kumar Sharma', '9807281664', 'Mithun Toll Plaza', 'IHMCL', '12-Nov-2024', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS716', 'K JAGADHEESAN', '9655192552', 'Morattandi Toll Plaza', 'IHMCL', '14-Nov-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS770', 'Shivmani Yadav', '9129347636', 'Motinaroli', 'IHMCL', '05-Jan-2026', 'Site Engineer', 'SCAIPLS515'],
  ['SCAIPLS837', 'Mohd Israr Ansari', '8795526387', 'Mundiyar Toll Plaza', 'IHMCL', '17-May-2026', 'Site Engineer', 'SCAIPLS515'],
  ['SCAIPLS682', 'SHIVAM YADAV', '7398102292', 'Mungari Toll Plaza', 'IHMCL', '19-Aug-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS839', 'SUJEET KUMAR', '8507801156', 'Murli Toll Plaza/Govindpur', 'IHMCL', '31-May-2026', 'Site Engineer (Junior)', 'SCAIPLH074'],
  ['SCAIPLS619', 'AVNEESH UPADHYAY', '9565400483', 'Muzaina Hetim Toll Plaza', 'IHMCL', '07-May-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS626', 'DEVENDRA PRATAP', '9807381581', 'Muzaina Hetim Toll Plaza', 'IHMCL', '15-May-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS838', 'Chandra Prakash', '7992393667', 'Nagwan Toll Plaza', 'IHMCL', '30-Apr-2026', 'Site Supervisor', 'SCAIPLH074'],
  ['SCAIPLS546', 'Shubham Bhaskar', '7491902903', 'Nagwan Toll Plaza', 'IHMCL', '10-Jan-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS497', 'Anupam Das', '9038563667', 'Namkhana', 'IHMCL', '30-Oct-2024', 'Production Engineer', 'SCAIPLH074'],
  ['SCAIPLS707', 'Dinesh Kumar Kumawat', '8824853131', 'NEKAWALA Toll Plaza', 'IHMCL', '30-Sep-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS726', 'BARUN ROY', '8972942393', 'Paschim Madati Toll Plaza', 'IHMCL', '12-Oct-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS747', 'Bijoy Prakash Sharma', '9563362437', 'Paschim Madati Toll Plaza', 'IHMCL', '16-Dec-2025', 'Site Supervisor', 'SCAIPLH074'],
  ['SCAIPLS843', 'Satyam Pandey', '9621815729', 'Phguwala Toll Plaza', 'IHMCL', '14-Jun-2026', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS704', 'KRISHN KANT', '9118652967', 'Pidhi Toll Plaza', 'IHMCL', '11-Oct-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS715', 'Pramod Rout', '9016482301', 'Pipli', 'IHMCL', '12-Nov-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS663', 'PARMAR PRAKASHKUMAR', '7359543011', 'Pithai', 'IHMCL', '20-Jun-2025', 'Site Engineer', 'SCAIPLS515'],
  ['SCAIPLS651', 'RONJIT NOMOSUDRA', '9678099613', 'Raha', 'IHMCL', '02-Jun-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS756', 'Ranjet kumar Kashyap', '9129121920', 'Ramdevra Toll Plaza', 'IHMCL', '23-Dec-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS769', 'Arjun Khateek', '8357070533', 'Ramnagar Toll Plaza', 'IHMCL', '06-Jan-2026', 'Site Engineer', 'SCAIPLS515'],
  ['SCAIPLS648', 'VIKASH MANI TRIPATHI', '8305792700', 'Ramnagar Toll Plaza', 'IHMCL', '01-Jun-2025', 'Site Engineer', 'SCAIPLS515'],
  ['SCAIPLS499', 'BHASKAR MANDAL', '8016940626', 'Rangalibanja', 'IHMCL', '11-Jan-2024', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS498', 'Subham Dutta', '8116673867', 'Rangalibanja', 'IHMCL', '11-Jan-2024', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS817', 'Abhishek Shukla', '9648257859', 'Sahabpur toll plaza', 'IHMCL', '25-Mar-2026', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS535', 'Vishal Kumar', '8853670635', 'Sahabpur toll plaza', 'IHMCL', '01-Jan-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS585', 'Sanakrshan', '9935417406', 'Salemghar toll plaza', 'IHMCL', '05-Mar-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS628', 'SAURABH SINGH', '7394061973', 'Salemghar toll plaza', 'IHMCL', '20-May-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS693', 'CHANDAN KUMAR', '7388925271', 'Sanwara', 'IHMCL', '31-Aug-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS653', 'RAHUL MISHRA', '7310403008', 'Sanwara', 'IHMCL', '04-Jun-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS504', 'Suroj Paswan', '9064642426', 'Satbhaiya Toll Plaza', 'IHMCL', '11-Jan-2024', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS582', 'Nitesh Kumar Shukla', '9125146088', 'Shekhpura', 'IHMCL', '16-Mar-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS723', 'Ajay Roy', '9064660010', 'Guabari Toll Plaza', 'IHMCL', '30-Sep-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS965', 'Ajay Yadav', '8120754278', 'Gopal Toll Plaza', 'IHMCL', '19-Aug-2026', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS924', 'Bhupendra Jingra', '7014240621', 'Nekawala', 'IHMCL', '09-Jul-2026', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS615', 'BIHARI LAL', '8953174617', 'Tendua(not on Salemghar toll plaza)', 'IHMCL', '06-May-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS725', 'BINAY KUMAR', '7903789406', 'Saukala Toll Plaza', 'IHMCL', '09-Oct-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS527', 'Devendra Meena', '8104484415', 'Simliya Toll Plaza', 'IHMCL', '22-Nov-2024', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS833', 'Dharmendra Kumar', '8191908545', 'VANTADA Toll Plaza', 'IHMCL', '14-May-2026', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS649', 'INDRARAJ MEENA MEENA', '9413714190', 'Tamdoli', 'IHMCL', '02-Jun-2025', 'Site Engineer', 'SCAIPLS515'],
  ['SCAIPLS166', 'Krishan Murari', '7897871911', 'Tendua Toll Plaza', 'IHMCL', '18-Feb-2021', 'Customer Support Engineer', 'SCAIPLH074'],
  ['SCAIPLS722', 'Millian Kanti Anchari', '8509310757', 'Surjapur Toll Plaza', 'IHMCL', '30-Sep-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS501', 'Mithun Adhikary', '6294975818', 'Sulkhapara', 'IHMCL', '11-Jan-2024', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS624', 'SANT RAMAN YADAV', '9651712251', 'Umapur Toll Plaza', 'IHMCL', '11-May-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS926', 'SANTANU MITRA', '9679912665', 'Kalapatthar', 'IHMCL', '30-Jun-2026', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS647', 'SHRIRAM KOK', '9079262083', 'Tamdoli', 'IHMCL', '02-Jun-2025', 'Site Engineer', 'SCAIPLS515'],
  ['SCAIPLS502', 'Souvik Sarkar', '8250141091', 'No Base Location', 'IHMCL', '11-Jul-2024', 'Assistant Manager', 'SCAIPLH074'],
  ['SCAIPLS540', 'Subrata Sen', '8927153571', 'Telipara', 'IHMCL', '09-Jan-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS573', 'Suraj Kumar Vishwakarma', '7084803686', 'Umapur Toll Plaza', 'IHMCL', '12-Feb-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS680', 'VIKAS KUMAR', '9549160904', 'Thakri', 'IHMCL', '10-Jul-2024', 'Site Engineer (Junior)', 'SCAIPLH074'],
  ['SCAIPLS922', 'Vinay kumar Tiwari', '8920694326', 'Phguwala Toll Plaza', 'IHMCL', '30-Jun-2026', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS670', 'VINOD KUMAR', '9509194282', 'Thakri/BharatMala Toll Plaza', 'IHMCL', '01-Jul-2025', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS967', 'VIVEK YADAV', '6396145951', 'Aindhi Toll Plaza', 'IHMCL', '07-Aug-2026', 'Site Engineer', 'SCAIPLH074'],
  ['SCAIPLS925', 'Yogendra Kumar Gurjar', '8000835982', 'Dakan Kotra', 'IHMCL', '15-Jul-2026', 'Site Engineer', 'SCAIPLH074'],
  ['SCAILS978', 'Sovanlal Bhowmick', '7908693219', 'Pipli Toll Plaza', 'IHMCL', '26-Oct-2026', 'Site Engineer', 'SCAIPLH074'],
  ['SCAILS977', 'Alok Kansi', '9234577570', 'Edalhatu', 'IHMCL', '18-Oct-2026', 'Site Engineer', 'SCAIPLH074'],
];

const MONTHS = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
  jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
};

function parseJoinDate(str) {
  const parts = String(str || '').trim().split('-');
  if (parts.length !== 3) return new Date();
  const day = parseInt(parts[0], 10);
  const mon = MONTHS[parts[1].slice(0, 3).toLowerCase()];
  let year = parseInt(parts[2], 10);
  if (year < 100) year += 2000;
  return new Date(Date.UTC(year, mon ?? 0, day || 1));
}

function splitName(fullName) {
  const parts = String(fullName || '').trim().replace(/\s+/g, ' ').split(' ');
  const firstName = parts[0] || 'Site';
  const lastName = parts.length > 1 ? parts.slice(1).join(' ') : '.';
  return { firstName, lastName };
}

async function run() {
  await connectDB();
  const User = require('../src/models/User');
  const Department = require('../src/models/Department');
  const Shift = require('../src/models/Shift');

  const engDept = await Department.findOne({
    organization: ORG_ID,
    name: { $regex: /^ENGINEERING$/i },
  }).lean();
  if (!engDept) throw new Error('ENGINEERING department not found');

  const siteShift = await Shift.findOne({
    organization: ORG_ID,
    name: { $regex: /site general shift/i },
  }).lean();
  if (!siteShift) throw new Error('Site General Shift not found');

  const existingUsers = await User.find({ organization: ORG_ID })
    .select('_id employeeId')
    .lean();
  const idMap = new Map(
    existingUsers.map((u) => [String(u.employeeId || '').trim().toUpperCase(), u._id])
  );

  let created = 0;
  const skipped = [];
  const failed = [];
  const now = new Date();

  for (const row of EMPLOYEES) {
    const [rawId, fullName, phone, site, client, joinStr, designation, managerCode] = row;
    const employeeId = rawId.trim().toUpperCase();

    if (idMap.has(employeeId)) {
      skipped.push(employeeId);
      continue;
    }

    const { firstName, lastName } = splitName(fullName);
    const dateOfJoining = parseJoinDate(joinStr);
    const probationMonths = 6;
    const probationEnd = new Date(dateOfJoining);
    probationEnd.setMonth(probationEnd.getMonth() + probationMonths);
    const isProbationCompleted = probationEnd <= now;

    try {
      const doc = new User({
        organization: ORG_ID,
        employeeId,
        password: DEFAULT_PASSWORD,
        firstName,
        lastName,
        role: 'employee',
        employeeType: 'site',
        department: engDept._id,
        designation: designation || 'Site Engineer',
        shift: siteShift._id,
        shiftAssignedAt: now,
        dateOfJoining,
        employmentType: 'full-time',
        reportingManager: idMap.get(managerCode) || null,
        phone: String(phone || '').trim(),
        maritalStatus: '',
        weekendType: 'none',
        workMode: 'on-site',
        workLocation: String(site || '').trim(),
        client: String(client || 'IHMCL').trim(),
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
      idMap.set(employeeId, doc._id);
      created += 1;
    } catch (err) {
      failed.push({ employeeId, error: err.message });
    }
  }

  console.log(JSON.stringify({
    totalInSeed: EMPLOYEES.length,
    created,
    skippedCount: skipped.length,
    failed,
  }, null, 2));
  process.exit(failed.length > 0 ? 1 : 0);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

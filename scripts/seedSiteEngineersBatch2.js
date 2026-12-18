#!/usr/bin/env node
/**
 * Seed Batch 2 Site Employees from attached Excel (master sheet, 146 rows).
 * Password for all seeded accounts: Scaipl@123
 * Created with isActive: false until app launch (toggle via toggleSiteEngineers.js).
 */
const connectDB = require('../src/config/db');

const ORG_ID = process.env.SEED_ORG_ID || '6b0576658e4d950b7bfd390d';
const DEFAULT_PASSWORD = process.env.SEED_PASSWORD || 'Scaipl@123';

// [employeeId, name, joinDate, designation, phone, project, client, reportingToCode]
const EMPLOYEES = [
  ['SCAILS979', 'Abhishek Kumar', '12-Oct-2026', 'Site Engineer', '8700530292', 'Akshardham', 'Gawar', 'SCAIPLS001'],
  ['SCAIPLS742', 'BRIJESH SINGH YADAV', '11-Dec-2025', 'Site Engineer (Senior)', '6202691006', 'Ankleshwar(Gujrat)', 'DCC', 'SCAIPLS550'],
  ['SCAIPLS802', 'GOVIND VISHVKARMA', '15-Feb-2026', 'Site Engineer', '6263602082', 'Barkheda', 'Ravi Infra', 'SCAIPLS765'],
  ['SCAIPLS408', 'Ankit Sharma', '23-Nov-2023', 'System Technician', '7037424858', 'Bhiwani Hansi', 'GAWAR', 'SCAIPLS550'],
  ['SCAIPLS829', 'Nikhil Kushwaha', '29-Apr-2026', 'System Technician', '9118999815', 'Bhiwani Hansi', 'Gawar', 'SCAIPLS001'],
  ['SCAIPLS355', 'Harendra Kumar Chauhan', '20-Jul-2023', 'Site Engineer', '9807887022', 'Bhundelkhand PKG 04', 'Gawar', 'SCAIPLH074'],
  ['SCAIPLS248', 'Mukesh Kumar sah', '08-Jan-2022', 'Site Engineer', '8709616907', 'Bhundelkhand PKG 04', 'Gawar', 'SCAIPLH074'],
  ['SCAIPLS713', 'AMARJEET YADAV', '21-Nov-2025', 'Site Engineer', '9680164879', 'Bihari Bigha', 'DSCPL', 'SCAIPLH074'],
  ['SCAIPLS368', 'Binay Kumar Patel', '08-Nov-2023', 'Site Engineer (Senior)', '6201277492', 'Bihari Bigha', 'DSCPL', 'SCAIPLH074'],
  ['SCAIPLS558', 'Abhishek Kumar', '06-Jan-2025', 'Site Engineer', '9557572474', 'Bundelkhand PK 04', 'Gawar', 'SCAIPLH074'],
  ['SCAIPLS605', 'Rajesh Kumar', '04-Jan-2025', 'Site Engineer', '9760436209', 'Bundelkhand PK 04', 'Gawar', 'SCAIPLH074'],
  ['SCAIPLS959', 'Anubhav kumar', '05-Aug-2026', 'Site Engineer', '8292199344', 'Pandillapalli Toll Plaza', 'BVSR', 'SCAIPLH074'],
  ['SCAIPLS821', 'Anand Kumar kumar', '06-Apr-2026', 'Site Engineer', '8815477797', 'Champa korba/Jamnipali Toll Plaza', 'DCC', 'SCAIPLS550'],
  ['SCAIPLS710', 'DEV KANT MISHRA', '13-Nov-2025', 'Senior Engineer', '8933910607', 'Champa korba/Jamnipali Toll Plaza', 'DCC', 'SCAIPLS550'],
  ['SCAIPLS822', 'Satish Das Vaishnav', '06-Apr-2026', 'Site Engineer', '6267612547', 'Champa korba/Jamnipali Toll Plaza', 'DCC', 'SCAIPLS550'],
  ['SCAIPLS583', 'Anand Ramsevak Jaiswal', '08-Mar-2025', 'Splicer', '9923611794', 'Chitoor', 'KCC', 'SCAIPLS550'],
  ['SCAIPLS913', 'Devendra Burdak', '27-Jun-2026', 'Site Engineer', '8233513554', 'Chitoor', 'KCC', 'SCAIPLS550'],
  ['SCAIPLS832', 'Gauri Shankar Kumar', '16-Apr-2026', 'Site Engineer', '8678882796', 'Chitoor', 'KCC', 'SCAIPLS550'],
  ['SCAIPLS086', 'Rishabh Kashyap', '01-Feb-2021', 'Site Engineer', '7068882759', 'Chitoor', 'KCC', 'SCAIPLS550'],
  ['SCAIPLS914', 'S Karimulla', '16-Jun-2026', 'Site Engineer', '9014901450', 'Chitoor', 'KCC', 'SCAIPLS550'],
  ['SCAIPLS551', 'Vinay Pratap Singh', '16-Jan-2025', 'Site Engineer', '7524095027', 'Chitoor', 'KCC', 'SCAIPLS550'],
  ['SCAIPLS846', 'Dinesh Bhadu', '08-Jun-2026', 'Site Engineer', '9256814638', 'Chitoor/Agra', 'KCC', 'SCAIPLS550'],
  ['SCAIPLS677', 'KULDIP SINGH', '22-Aug-2025', 'Site Engineer', '8077261484', 'DAK (5)', 'CDS', 'SCAIPLS550'],
  ['SCAIPLS963', 'Monu Kumar', '19-Aug-2026', 'Site Engineer', '9110029863', 'DAK5', 'CDS', 'SCAIPLS765'],
  ['SCAIPLS801', 'Rahul Vaishnav', '11-Feb-2026', 'Site Engineer', '9950541591', 'Dakankotra', 'Gawar', 'SCAIPLH074'],
  ['SCAIPLS775', 'Aashu Rajput Rajput', '20-Feb-2026', 'Team Leader', '6396366788', 'Delhi-Agra', 'IHMCL/Rest', 'SCAIPLS001'],
  ['SCAIPLS061', 'Ajay Kumar (Rathaur)', '05-Nov-2020', 'Site Engineer', '8482901765', 'Delhi-Agra', 'IHMCL/Rest', 'SCAIPLS001'],
  ['SCAIPLS689', 'AYUSH PRATAP SINGH', '08-Sep-2025', 'Site Engineer', '7318417357', 'Delhi-Agra', 'IHMCL/Rest', 'SCAIPLS001'],
  ['SCAIPLS541', 'Devendra Dhakar', '10-Jan-2025', 'System Technician', '8103279303', 'Delhi-Agra', 'IHMCL/Rest', 'SCAIPLS001'],
  ['SCAIPLS059', 'Manjeet singh', '16-Oct-2020', 'Site Engineer', '6396978691', 'Delhi-Agra', 'IHMCL/Rest', 'SCAIPLS550'],
  ['SCAIPLS482', 'Manoj Dhiman', '08-Sep-2024', 'Assistant Manager', '7007188121', 'Delhi-Agra', 'IHMCL/Rest', 'SCAIPLS001'],
  ['SCAIPLS891', 'Pushpendra Kumar', '22-Jun-2026', 'Site Engineer', '9899859634', 'Delhi-Agra', 'IHMCL/Rest', 'SCAIPLS001'],
  ['SCAIPLS083', 'Shailendra Singh Rathaur', '08-Jan-2021', 'Site Engineer', '9458788745', 'Delhi-Agra', 'IHMCL/Rest', 'SCAIPLS001'],
  ['SCAIPLS666', 'SHUSHANT SINGH', '09-Jul-2025', 'Site Engineer', '9696286274', 'Delhi-Agra', 'IHMCL/Rest', 'SCAIPLS001'],
  ['SCAIPLS438', 'SUMIT SINGH', '25-Sep-2026', 'Site Engineer', '8470947230', 'Delhi-Agra', 'IHMCL/Rest', 'SCAIPLS001'],
  ['SCAIPLS892', 'VIKAS KUMAR', '14-Jun-2026', 'Site Engineer', '7617624138', 'Delhi-Agra', 'IHMCL/Rest', 'SCAIPLS001'],
  ['SCAIPLS556', 'Vishal Singh', '16-Jan-2025', 'Site Engineer', '9389583561', 'Delhi-Agra', 'IHMCL/Rest', 'SCAIPLS001'],
  ['SCAIPLS394', 'Dipu Kumar', '09-Jan-2023', 'Electrician', '6200565325', 'Dhanbad Jharkhand/Jabalpur', 'Ashoka', 'SCAIPLS550'],
  ['SCAIPLS370', 'Teekam Chand Kumar', '20-Aug-2023', 'Site Engineer', '7597575981', 'Dulhepura Toll Plaza', 'RIDPL', 'SCAIPLH074'],
  ['SCAIPLS306', 'Kuldeep Singh Chouhan', '30-Jan-2023', 'Site Engineer (Senior)', '9569974791', 'Dungarpur Toll Plaza (Delhi Vadodara)', 'DCC', 'SCAIPLH074'],
  ['SCAIPLS478', 'Praven Kumar Jaiman', '29-Jul-2024', 'SYSTEM EXECUTIVE', '9351782514', 'Dungarpur Toll Plaza (Delhi Vadodara)', 'DCC', 'SCAIPLH074'],
  ['SCAIPLS479', 'Sonu Mirotha', '31-Jul-2024', 'SYSTEM EXECUTIVE', '8764326389', 'Dungarpur Toll Plaza (Delhi Vadodara)', 'DCC', 'SCAIPLH074'],
  ['SCAIPLS698', 'AKASH SAGAR', '09-Oct-2025', 'Site Engineer', '7014517131', 'Dwarka Express', 'IHMCL/Rest', 'SCAIPLS001'],
  ['SCAIPLS552', 'Anuj', '05-Jan-2025', 'Site Engineer', '6386862691', 'Dwarka Express', 'IHMCL/Rest', 'SCAIPLS001'],
  ['SCAILS973', 'Mr. Sumit Saini', '06-Sep-2026', 'Manager (Junior)', '9466613728', 'Dwarka Express', 'IHMCL/Rest', 'SCAIPLS001'],
  ['SCAIPLS522', 'Rahul Kumar', '15-Nov-2024', 'Site Engineer', '7388984656', 'Dwarka Express', 'IHMCL/Rest', 'SCAIPLS001'],
  ['SCAIPLS310', 'Raushan Kumar', '02-Sep-2023', 'Senior Engineer', '9110913931', 'Dwarka Express', 'IHMCL/Rest', 'SCAIPLS001'],
  ['SCAIPLS586', 'Ritik Vishwakarma', '24-Mar-2025', 'Assistant Manager', '9752786725', 'Dwarka Express', 'IHMCL/Rest', 'SCAIPLS001'],
  ['SCAIPLS835', 'Shubash nara', '01-Jun-2026', 'Controller Incharge', '8766340165', 'Dwarka Express', 'IHMCL/Rest', 'SCAIPLS001'],
  ['SCAIPLS815', 'Vinit Sharma', '30-Mar-2026', 'DATA IT ADMIN', '9050155510', 'Dwarka Express', 'IHMCL/Rest', 'SCAIPLS001'],
  ['SCAIPLS788', 'Kaushal Singh Gaur', '13-Mar-2026', 'Site Engineer', '9027422687', 'Ghazipur Baliya', 'Ravi Infra', 'SCAIPLS550'],
  ['SCAIPLS052', 'Mohd. Jubair', '10-Dec-2020', 'Site Engineer', '7007596365', 'Ghazipur Baliya', 'Ravi Infra', 'SCAIPLS550'],
  ['SCAIPLS621', 'SURENDRA BHATIYA', '12-May-2025', 'Site Engineer', '9452046660', 'Ghazipur-Ballia', 'Ravi Infra', 'SCAIPLS550'],
  ['SCAILS976', 'RANJAN KUMAR SINGH', '09-Oct-2026', 'Splicer', '8409420284', 'Haidariya- Purvanchal Expressway PKG CR-04', 'UPEIDA', 'SCAIPLS001'],
  ['SCAIPLS820', 'Aman Singh', '06-Apr-2026', 'Site Engineer', '7820094518', 'Haridwar', 'NHIT', 'SCAIPLS550'],
  ['SCAIPLS077', 'Raghav Singh', '27-Jan-2021', 'Site Engineer', '8923144554', 'Haridwar', 'NHIT', 'SCAIPLS550'],
  ['SCAIPLS678', 'RAMPRATAP SINGH', '21-Aug-2025', 'Site Engineer', '7982891964', 'Haridwar', 'NHIT', 'SCAIPLS550'],
  ['SCAIPLS070', 'Sateesh Kumar', '01-Jan-2021', 'Site Engineer', '8318054522', 'Haridwar', 'NHIT', 'SCAIPLS001'],
  ['SCAIPLS810', 'Satyam Chuhan', '28-Mar-2026', 'Site Engineer', '8882753055', 'Haridwar', 'NHIT', 'SCAIPLS550'],
  ['SCAIPLS463', 'Punit Kumar', '07-Apr-2024', 'System Technician', '8958530868', 'HMBOT', 'IRB', 'SCAIPLS001'],
  ['SCAIPLS962', 'Sonu Kumar', '19-Aug-2026', 'Site Engineer', '6239979729', 'HMBOT', 'IRB', 'SCAIPLS001'],
  ['SCAIPLS008', 'Abhinendra Singh', '16-May-2018', 'Site Engineer', '9927624347', 'HUBLI HAVERI KARNATAKA', 'Ircon/Monte Carlo', 'SCAIPLS568'],
  ['SCAIPLS049', 'Gopikrishna MC', '12-Oct-2021', 'Site Engineer', '7411821687', 'HUBLI HAVERI KARNATAKA', 'Ircon/Monte Carlo', 'SCAIPLS001'],
  ['SCAIPLS078', 'Ajeet Pal Kumar', '27-Jan-2021', 'Site Engineer', '8009395344', 'Jabalpur', 'KCC', 'SCAIPLS550'],
  ['SCAIPLS813', 'Rahul Singh', '26-Mar-2026', 'Site Engineer', '7051197430', 'Jammu', 'VSCPL', 'SCAIPLS550'],
  ['SCAIPLS432', 'Bhairu Lal Kumawat', '15-Mar-2024', 'Site Engineer', '9079763723', 'Jaswantpura Toll', 'RIDPL', 'SCAIPLH074'],
  ['SCAIPLS493', 'Amit Kumar', '22-Oct-2024', 'Electrician', '8650590923', 'Jathon Amritsher (RD-04)', 'VRC', 'SCAIPLH074'],
  ['SCAIPLS708', 'HIMMAT SINGH', '16-Oct-2025', 'Site Engineer', '6375209113', 'Joginada Toll Plaza', 'Balaji', 'SCAIPLH074'],
  ['SCAIPLS172', 'Shailendra Kumar', '03-Jan-2023', 'Site Supervisor', '6394827046', 'Kathgodam', 'Gawar', 'SCAIPLS078'],
  ['SCAIPLS780', 'Abhinesh Mishra', '24-Feb-2026', 'Site Engineer (Senior)', '8543972779', 'Kimankleshwar', 'DCC', 'SCAIPLS550'],
  ['SCAIPLS594', 'Karikalan S', '08-Apr-2025', 'Site Engineer', '9965365958', 'KOVILVENNI TOLL PLAZA/THANJAVUR TAMILNADU', 'OM SHAKTI', 'SCAIPLH074'],
  ['SCAIPLS492', 'Jatin Raval', '18-Oct-2024', 'Project Manager', '8758012503', 'KRC- Gujarat', 'KRC', 'SCAIPLH074'],
  ['SCAIPLS957', 'Ashvani', '05-Jun-2026', 'Site Engineer', '9580587675', 'Kulhadiya toll plaza', 'PNC Infra', 'SCAIPLS550'],
  ['SCAIPLS782', 'S. BalaManish', '06-Mar-2026', 'Site Engineer', '8807963919', 'Kurumudi Toll Plaza, Chidambaram', 'RNS', 'SCAIPLS765'],
  ['SCAIPLS768', 'Kupendra Talari', '20-Jan-2026', 'Site Engineer', '9491271851', 'Medapi Toll plaza/PUDUCHERI', 'BVSR', 'SCAIPLH074'],
  ['SCAIPLS617', 'AKASH GAJANAN NIKAM', '01-May-2025', 'Site Supervisor', '9921810494', 'Mehkar Toll Plaza', 'APCO', 'SCAIPLS077'],
  ['SCAIPLS964', 'Vishal', '12-Aug-2026', 'Site Engineer', '9105683004', 'Moti Naroli toll Plaza', 'DDC', 'SCAIPLH074'],
  ['SCAIPLS363', 'JITENDRA KUMAR VISHVAKARMA', '31-May-2025', 'Site Engineer', '9770858166', 'Mundala sondhiya Ujjain', 'Ravi Infra', 'SCAIPLS765'],
  ['SCAIPLS600', 'Rahul kumar', '11-Apr-2025', 'Site Engineer', '8957456236', 'NAGARIYA TOLL PLAZA UDAIPUR', 'SUTPL(Shree Nath)', 'SCAIPLS550'],
  ['SCAIPLS631', 'KAMLESH KUMAR CHAUHAN', '21-May-2025', 'Site Engineer', '9889140650', 'NHIT HARIDWAR', 'NHIT', 'SCAIPLS550'],
  ['SCAIPLS515', 'Anuj Kumar Sondhiya', '11-Nov-2024', 'Site Engineer', '6264969868', 'No Base Location', 'HEAD', 'SCAIPLH074'],
  ['SCAIPLS569', 'Lalit Verma', '27-Feb-2025', 'Site Engineer', '9634386822', 'No Base Location', 'No Base Location', 'SCAIPLH074'],
  ['SCAIPLS375', 'Sohan lal', '27-Aug-2023', 'Site Engineer', '9953148520', 'Patau Toll Plaza', 'VRC', 'SCAIPLH074'],
  ['SCAIPLS638', 'VIKAS KUMAR', '03-Jun-2025', 'Site Engineer', '7905788138', 'Pathankot Mandi', 'Gawar', 'SCAIPLS550'],
  ['SCAIPLS561', 'Jigyasu Singh', '03-Feb-2025', 'PRODUCTION PLANNING & CONTROL ENGINEER', '8960600338', 'Purvanchal Expressway', 'UPEIDA', 'SCAIPLS001'],
  ['SCAIPLS691', 'SHUBHAM PRAJAPATI', '11-Sep-2025', 'System Technician', '6306497563', 'Purvanchal Expressway P6', 'UPEIDA', 'SCAIPLS001'],
  ['SCAIPLS001', 'Abhishek Chauhan', '01-Feb-2017', 'Assistant General Manager (AGM)', '9653096087', 'Purvanchal Expressway', 'UPEIDA', 'SCAIPLH004'],
  ['SCAIPLS812', 'Aman Kumar Pathak', '31-Jan-2026', 'Site Engineer', '7800383944', 'Purvanchal Expressway', 'UPEIDA', 'SCAIPLS761'],
  ['SCAIPLS429', 'Chandra Dev Singh', '14-Feb-2024', 'Chief Project Manager (CPM)', '9140280696', 'Purvanchal Expressway', 'UPEIDA', 'SCAIPLS001'],
  ['SCAIPLS503', 'Jitesh Kumar', '11-Jan-2024', 'System Technician', '8604310213', 'Purvanchal Expressway', 'UPEIDA', 'SCAIPLS001'],
  ['SCAIPLS692', 'Nitin Sachan', '10-Sep-2025', 'Assistant Manager', '9044402968', 'Purvanchal Expressway', 'UPEIDA', 'SCAIPLS001'],
  ['SCAIPLS929', 'Pradeep Maurya', '31-Jul-2026', 'Traffic Management Engineer', '8423882461', 'Purvanchal Expressway', 'Purvanchal Expressway', 'SCAIPLS001'],
  ['SCAIPLS814', 'Rajeshwar Singh', '08-Feb-2026', 'Assistant Manager', '9399480264', 'Purvanchal Expressway', 'UPEIDA', 'SCAIPLS001'],
  ['SCAIPLS827', 'Rajmani chaurasiya', '31-Mar-2026', 'Splicer', '8765434749', 'Purvanchal Expressway', 'UPEIDA', 'SCAIPLS001'],
  ['SCAIPLS397', 'Ramsakha', '14-Nov-2022', 'Support Staff', '7234019143', 'Purvanchal Expressway', 'UPEIDA', 'SCAIPLS001'],
  ['SCAIPLS911', 'SAURABH TIWARI', '12-Jun-2026', 'Site Engineer', '7565086497', 'Purvanchal Expressway', 'UPEIDA', 'SCAIPLS592'],
  ['SCAIPLS828', 'Upendra Kushwaha', '23-Apr-2026', 'Computer Operator', '7784004533', 'Purvanchal Expressway', 'UPEIDA', 'SCAIPLS001'],
  ['SCAIPLS661', 'VIMLESH KUMAR', '07-Jun-2025', 'Site Engineer (Senior)', '9559366944', 'Purvanchal Expressway', 'UPEIDA', 'SCAIPLS001'],
  ['SCAIPLS916', 'WASIF IQBAL', '06-Jul-2026', 'Site Engineer', '9305099299', 'Purvanchal Expressway', 'UPEIDA', 'SCAIPLS001'],
  ['SCAIPLS869', 'Kaushid Alam', '19-Jun-2026', 'Traffic Engineer', '', 'Purvanchal Expressway', 'UPEIDA', 'SCAIPLS001'],
  ['SCAIPLS622', 'ABHISHEK SRIVASTAVA', '12-May-2025', 'Assistant Manager', '8178071117', 'Purvanchal Expressway CR01', 'UPEIDA', 'SCAIPLS001'],
  ['SCAIPLS818', 'Gaurav gupta', '06-Apr-2026', 'System Technician', '8878507236', 'Purvanchal Expressway CR01', 'UPEIDA', 'SCAIPLS001'],
  ['SCAIPLS819', 'Kaushik Ahirwar', '07-Apr-2026', 'Traffic Engineer', '8827011163', 'Purvanchal Expressway CR01', 'UPEIDA', 'SCAIPLS001'],
  ['SCAIPLS734', 'Srajal Verma', '13-Dec-2025', 'System Technician', '6394354978', 'Purvanchal Expressway CR-01', 'UPEIDA', 'SCAIPLS001'],
  ['SCAIPLS750', 'Abhishek Singh', '15-Dec-2025', 'System Technician', '9140686093', 'Purvanchal Expressway CR-02', 'UPEIDA', 'SCAIPLS001'],
  ['SCAIPLS785', 'Jitendra kushwaha', '02-Mar-2026', 'Computer Operator', '8545831760', 'Purvanchal Expressway CR-04', 'UPEIDA', 'SCAIPLS665'],
  ['SCAIPLS784', 'Ayush Kumar Shrivastava', '02-Mar-2026', 'Computer Operator', '9628167025', 'Purvanchal Expressway CR08', 'UPEIDA', 'SCAIPLS665'],
  ['SCAIPLS465', 'Anubhav Singh', '15-Jul-2024', 'Site Engineer', '9120535235', 'Purvanchal Expressway CR-2', 'UPEIDA', 'SCAIPLS001'],
  ['SCAIPLS419', 'Brijesh Singh', '01-Jan-2024', 'Site Engineer', '9918560624', 'Purvanchal Expressway CR-2', 'UPEIDA', 'SCAIPLS001'],
  ['SCAIPLS763', 'Alijohn Ali', '05-Feb-2026', 'Assistant Manager', '7570925742', 'Purvanchal Expressway Lucknow', 'UPEIDA', 'SCAIPLS001'],
  ['SCAIPLS773', 'Dhananjay Singh Kushwaha', '26-Jan-2026', 'Ground Staff', '9839938861', 'Purvanchal Expressway Lucknow', 'UPEIDA', 'SCAIPLS001'],
  ['SCAIPLS774', 'Hari Om Mishra OM Mishra', '26-Feb-2026', 'Site Engineer', '7800490028', 'Purvanchal Expressway Lucknow', 'UPEIDA', 'SCAIPLS001'],
  ['SCAIPLS538', 'Anoop Singh', '12-Mar-2024', 'Site Engineer', '8840172864', 'Purvanchal Expressway P1', 'UPEIDA', 'SCAIPLS001'],
  ['SCAIPLS778', 'Mr. Shahatalim', '28-Feb-2026', 'Manager', '8127669545', 'Purvanchal Expressway P1', 'UPEIDA', 'SCAIPLS001'],
  ['SCAIPLS428', 'Fazil', '15-Feb-2024', 'System Technician', '9473507504', 'Purvanchal Expressway P6', 'UPEIDA', 'SCAIPLS001'],
  ['SCAIPLS665', 'MANJEET', '15-Jul-2025', 'Assistant Manager', '9991002833', 'Purvanchal Expressway P7', 'UPEIDA', 'SCAIPLS001'],
  ['SCAIPLS481', 'Dhananjay Singh', '08-May-2024', 'Site Engineer', '8874710560', 'Purvanchal Expressway', 'UPEIDA', 'SCAIPLS001'],
  ['SCAIPLS592', 'Ram Kishor Shukla', '05-Apr-2025', 'Site Engineer', '8318497264', 'Purwanchal Expressway CR 01', 'UPEIDA', 'SCAIPLS001'],
  ['SCAIPLS712', 'ANUJ KUMAR', '20-Nov-2025', 'Site Engineer', '6307127511', 'Raipur Odisha', 'Amar Infra', 'SCAIPLS550'],
  ['SCAIPLS720', 'Ayush Sengar', '16-Dec-2025', 'Site Engineer', '7505395763', 'Raipur Odisha', 'Amar Infra', 'SCAIPLS550'],
  ['SCAIPLS187', 'Nitin Singh Chauhan', '05-Jun-2022', 'Site Engineer', '9536047497', 'Raipur Odisha', 'Amar Infra', 'SCAIPLS550'],
  ['SCAIPLS826', 'Alok Singh', '10-Apr-2026', 'Site Engineer', '8416987324', 'Ramalingam', 'RCCL', 'SCAIPLS550'],
  ['SCAIPLS920', 'Lovkush Pal', '11-Jul-2026', 'Site Engineer', '7317694419', 'RAMALINGAM', 'Hosur', 'SCAIPLS550'],
  ['SCAILS972', 'Satyam Kumar', '21-Sep-2026', 'Site Engineer', '9570474127', 'Ramalingam', 'RCCL', 'SCAIPLS550'],
  ['SCAILS971', 'Shubham Kumar', '19-Sep-2026', 'Site Engineer (Senior)', '7078512007', 'Ramalingam', 'RCCL', 'SCAIPLH254'],
  ['SCAIPLS590', 'Devesh Kumar', '02-Apr-2025', 'Site Engineer', '9696854562', 'RNS HOSOUR (Tmilnadu)', 'RNS', 'SCAIPLS550'],
  ['SCAIPLS919', 'Bhim Sen', '13-Jul-2026', 'Site Engineer', '7388549933', 'RNS Maharashtra', 'Hosur', 'SCAIPLS550'],
  ['SCAIPLS399', 'Santosh Motiram Bhaskar', '10-Oct-2023', 'Site Engineer', '9511740459', 'RNS Maharashtra', 'RNS', 'SCAIPLH074'],
  ['SCAIPLS656', 'RAGHVENDRA SINGH', '09-Jun-2025', 'Site Engineer', '8896620298', 'Sarai sundarpur toll plaza', 'SPK', 'SCAIPLH074'],
  ['SCAIPLH290', 'VISHAL RANJAN', '04-Nov-2025', 'Project Manager', '8409510060', 'Shajahpur', 'RCCL', 'SCAIPLH254'],
  ['SCAIPLS597', 'Abhishek Kumar', '11-Apr-2025', 'Site Engineer', '9555936289', 'Shamshabad', 'IRB', 'SCAIPLS001'],
  ['SCAIPLS550', 'Ghanshyam Rathaur', '23-Jan-2025', 'Site Engineer', '8279344538', 'shifted to HO', 'HEAD', 'SCAIPLH004'],
  ['SCAIPLS759', 'Amit Pippal', '21-Dec-2025', 'Technical Head', '8630567419', 'Sonipat Ruhana PCKG 1', 'Gawar', 'SCAIPLS765'],
  ['SCAIPLS102', 'Shivank Tiwari', '01-Feb-2021', 'Site Engineer', '8756012135', 'Sonipat Ruhana PCKG 1', 'Gawar', 'SCAIPLS001'],
  ['SCAILS980', 'Gaurav Pal', '23-Oct-2026', 'System Technician', '8869064729', 'Sonipat Ruhana Pkg 04', 'Gawar', 'SCAIPLS001'],
  ['SCAIPLS958', 'Dhineshkumar M', '25-Aug-2026', 'Site Engineer', '7397643949', 'SPKT-3', 'SPKT-3', 'SCAIPLH074'],
  ['SCAIPLS494', 'Syed Saleem', '23-Oct-2024', 'Site Engineer', '9789584880', 'SPKTP1/Chengam Toll Plaza', 'SPK', 'SCAIPLH074'],
  ['SCAIPLS776', 'Ashok V', '17-Feb-2026', 'Site Engineer', '7892702317', 'Sundarpalya', 'ARCON', 'SCAIPLS550'],
  ['SCAIPLS781', 'Suhas Gowde', '20-Feb-2026', 'Site Engineer', '6363330601', 'Sundarpalya', 'ARCON', 'SCAIPLS550'],
  ['SCAIPLS085', 'Suraj Kashyap', '02-Jan-2021', 'Site Engineer', '8795005620', 'Sundarpalya', 'ARCON', 'SCAIPLS550'],
  ['SCAIPLS760', 'V. Kumaravel', '31-Dec-2025', 'Site Engineer', '9524272165', 'TP 1, Tamilnadu', 'SPK', 'SCAIPLH074'],
  ['SCAIPLS246', 'Vipin Kumar', '14-Aug-2022', 'Customer Support Engineer', '9568030889', 'Trans Haryana', 'Gawar', 'SCAIPLH074'],
  ['SCAIPLS766', 'Ravi Kumar Sen', '31-Jan-2026', 'Site Engineer', '', 'Trans haryana', 'Gawar', 'SCAIPLS765'],
  ['SCAIPLS921', 'Shaurav Baliyan', '12-Jul-2026', 'Site Engineer', '9627801460', 'Trans Haryana Pkg 1', 'Gawar', 'SCAIPLH074'],
  ['SCAIPLS570', 'Avinash', '05-Jan-2025', 'Site Engineer (Junior)', '9198906185', 'Trans Haryana(Wazirpur-gohana)', 'Gawar', 'SCAIPLS765'],
  ['SCAIPLS346', 'Vishal Kumar', '28-Jun-2023', 'TRAINEE TECHNICIAN', '9193952122', 'Trans Haryana/Pabnawa Toll Plaza', 'Gawar', 'SCAIPLH074'],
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
  const pendingManagerLinks = [];
  const now = new Date();

  for (const row of EMPLOYEES) {
    const [rawId, fullName, joinStr, designation, phone, project, client, managerCode] = row;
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
    const cleanPhone = String(phone || '').trim();

    try {
      const doc = new User({
        organization: ORG_ID,
        employeeId,
        password: DEFAULT_PASSWORD,
        firstName,
        lastName,
        role: 'employee',
        employeeType: employeeId.startsWith('SCAIPLH') ? 'office' : 'site',
        department: engDept._id,
        designation: designation || 'Site Engineer',
        shift: siteShift._id,
        shiftAssignedAt: now,
        dateOfJoining,
        employmentType: 'full-time',
        reportingManager: idMap.get(managerCode) || null,
        ...(cleanPhone ? { phone: cleanPhone } : {}),
        maritalStatus: '',
        weekendType: employeeId.startsWith('SCAIPLH') ? 'sunday' : 'none',
        workMode: 'on-site',
        workLocation: String(project || '').trim(),
        client: String(client || '').trim(),
        noticePeriodDays: 60,
        probationPeriodMonths: probationMonths,
        probationStartDate: dateOfJoining,
        probationEndDate: probationEnd,
        originalProbationEndDate: probationEnd,
        probationStatus: isProbationCompleted ? 'Confirmed' : 'In Probation',
        isProbationCompleted,
        isActive: false,
        salary: {
          basic: 0, hra: 0, medicalConveyance: 0,
          conveyanceAllowance: 0, specialAllowance: 0,
          employerEPF: 0, employeeEPF: 0, gratuity: 0, benevolentFund: 0,
        },
      });
      await doc.save();
      idMap.set(employeeId, doc._id);
      if (!doc.reportingManager && managerCode) {
        pendingManagerLinks.push({ _id: doc._id, managerCode });
      }
      created += 1;
    } catch (err) {
      failed.push({ employeeId, error: err.message });
    }
  }

  // Second pass: link reportingManagers that were created in this batch
  let linkedManagers = 0;
  for (const item of pendingManagerLinks) {
    const mgrId = idMap.get(item.managerCode);
    if (mgrId) {
      await User.updateOne({ _id: item._id }, { $set: { reportingManager: mgrId } });
      linkedManagers += 1;
    }
  }

  console.log(JSON.stringify({
    totalInSeed: EMPLOYEES.length,
    created,
    skippedCount: skipped.length,
    linkedManagers,
    failed,
  }, null, 2));
  process.exit(failed.length > 0 ? 1 : 0);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

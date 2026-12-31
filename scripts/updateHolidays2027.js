require('dotenv').config();
const connectDB = require('../src/config/db');

const ORG_ID = process.env.SEED_ORG_ID || '6b0576658e4d950b7bfd390d';

const HOLIDAYS_2027 = [
  // Mandatory Holidays (13)
  { date: '2027-01-02', weekday: 'Saturday', name: 'New Year', type: 'National', category: 'Mandatory' },
  { date: '2027-01-26', weekday: 'Tuesday', name: 'Republic Day', type: 'National', category: 'Mandatory' },
  { date: '2027-03-23', weekday: 'Tuesday', name: 'Holi', type: 'Festival', category: 'Mandatory' },
  { date: '2027-03-26', weekday: 'Friday', name: 'Good Friday', type: 'Religious', category: 'Mandatory' },
  { date: '2027-04-15', weekday: 'Thursday', name: 'Ram Navmi', type: 'Religious', category: 'Mandatory' },
  { date: '2027-05-17', weekday: 'Monday', name: 'Bakrid', type: 'Religious', category: 'Mandatory' },
  { date: '2027-08-15', weekday: 'Sunday', name: 'Independence Day', type: 'National', category: 'Mandatory' },
  { date: '2027-08-17', weekday: 'Tuesday', name: 'Raksha Bandhan', type: 'Festival', category: 'Mandatory' },
  { date: '2027-08-26', weekday: 'Wednesday', name: 'Janmashtami', type: 'Religious', category: 'Mandatory' },
  { date: '2027-10-02', weekday: 'Saturday', name: 'Gandhi Jayanti', type: 'National', category: 'Mandatory' },
  { date: '2027-10-09', weekday: 'Saturday', name: 'Dussehra', type: 'Festival', category: 'Mandatory' },
  { date: '2027-10-29', weekday: 'Friday', name: 'Diwali', type: 'Festival', category: 'Mandatory' },
  { date: '2027-12-25', weekday: 'Saturday', name: 'Christmas Day', type: 'Religious', category: 'Mandatory' },

  // Restricted Holidays (7)
  { date: '2027-03-09', weekday: 'Tuesday', name: 'Eid-Ul-Fitr', type: 'Religious', category: 'Restricted' },
  { date: '2027-04-19', weekday: 'Monday', name: 'Mahavir Jayanti', type: 'Religious', category: 'Restricted' },
  { date: '2027-05-20', weekday: 'Thursday', name: 'Buddha Purnima', type: 'Religious', category: 'Restricted' },
  { date: '2027-06-16', weekday: 'Wednesday', name: 'Muharram', type: 'Religious', category: 'Restricted' },
  { date: '2027-09-03', weekday: 'Friday', name: 'Ganesh Chaturthi', type: 'Religious', category: 'Restricted' },
  { date: '2027-10-07', weekday: 'Thursday', name: 'Ashtami/Navratri', type: 'Festival', category: 'Restricted' },
  { date: '2027-11-05', weekday: 'Friday', name: 'Chhat Puja', type: 'Festival', category: 'Restricted' },
];

async function main() {
  await connectDB();
  const Holiday = require('../src/models/Holiday');

  const existing = await Holiday.find({ organization: ORG_ID }).lean();
  const existing2027Ids = existing
    .filter((h) => String(h.date).startsWith('2027'))
    .map((h) => h._id);

  if (existing2027Ids.length > 0) {
    await Holiday.deleteMany({ _id: { $in: existing2027Ids } });
  }

  for (const h of HOLIDAYS_2027) {
    await Holiday.create({
      organization: ORG_ID,
      name: h.name,
      date: new Date(`${h.date}T00:00:00.000Z`),
      weekday: h.weekday,
      type: h.type,
      category: h.category,
      applicableTo: ['all'],
      isActive: true,
    });
  }

  const after = await Holiday.find({ organization: ORG_ID }).lean();
  const after2027 = after
    .filter((h) => String(h.date).startsWith('2027'))
    .sort((a, b) => new Date(a.date) - new Date(b.date));

  console.log(
    JSON.stringify(
      {
        removedExisting2027Count: existing2027Ids.length,
        inserted2027Count: after2027.length,
        mandatoryCount: after2027.filter((h) => h.category === 'Mandatory').length,
        restrictedCount: after2027.filter((h) => h.category === 'Restricted').length,
        totalHolidaysInOrg: after.length,
        holidays2027: after2027.map((h) => ({
          name: h.name,
          date: String(h.date).slice(0, 10),
          weekday: h.weekday,
          category: h.category,
        })),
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

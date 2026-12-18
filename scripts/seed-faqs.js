// scripts/seed-faqs.js
// Idempotent seed script for default StaffSync FAQ categories and Q&As.
require('dotenv').config();
if ((process.env.DB_PROVIDER || 'mongodb').toLowerCase() === 'supabase') {
  require('../src/lib/supabaseDb').patchMongooseForSupabase();
}

const connectDB = require('../src/config/db');
const FAQCategory = require('../src/models/FaqCategory');
const FAQ = require('../src/models/Faq');

const DEFAULT_FAQS = [
  {
    name: 'Attendance & Shifts',
    description: 'Questions about daily attendance, check-in, check-out, shifts, and working hours.',
    order: 0,
    faqs: [
      {
        question: 'How do I mark my daily attendance?',
        answer: 'Go to the Attendance section to check in and check out within your assigned geo-fence location and shift timings.',
        order: 0,
      },
      {
        question: 'Can I correct my attendance if I forget to check in?',
        answer: 'Yes. You can raise an attendance regularization request from the Attendance screen by selecting the date and providing a reason.',
        order: 1,
      },
      {
        question: 'How can I check my working hours?',
        answer: 'Open the Attendance or Daily/Monthly Report section to view your check-in time, check-out time, total working hours, and attendance history.',
        order: 2,
      },
    ],
  },
  {
    name: 'Leaves & Holidays',
    description: 'Information about applying for leave, leave balances, and company holidays.',
    order: 1,
    faqs: [
      {
        question: 'How do I apply for leave?',
        answer: 'Open the Leave section from the dashboard or sidebar, tap Apply Leave, choose the leave type and date range, add a reason, and submit for approval.',
        order: 0,
      },
      {
        question: 'What is the difference between Mandatory and Restricted holidays?',
        answer: 'Mandatory holidays apply to all employees automatically. Restricted holidays are optional holidays from which you can choose up to your annual quota.',
        order: 1,
      },
      {
        question: 'Where can I check my remaining leave balance?',
        answer: 'Your available Casual and Combo leave balances are displayed at the top of the Leave screen and in your Profile summary.',
        order: 2,
      },
    ],
  },
  {
    name: 'Payroll & Salary',
    description: 'Guidance on monthly payslips, salary structure, and statutory deductions.',
    order: 2,
    faqs: [
      {
        question: 'Where can I view or download my monthly payslip?',
        answer: 'Navigate to Payroll from the menu to view your monthly salary breakdown, deductions, net payable amount, and payslip details.',
        order: 0,
      },
      {
        question: 'How are EPF and Benevolent Fund calculated?',
        answer: 'Employee and Employer EPF are calculated at 12% of Basic salary (capped at ₹15,000 wage ceiling), and Benevolent Fund is 1% of Gross Salary.',
        order: 1,
      },
      {
        question: 'What should I do if there is a discrepancy in my payslip?',
        answer: 'Please raise a support ticket under the Payroll category or contact the HR/Finance team with the month and discrepancy details.',
        order: 2,
      },
    ],
  },
  {
    name: 'Account & Security',
    description: 'Help with profile updates, password resets, and device binding.',
    order: 3,
    faqs: [
      {
        question: 'How do I reset my password if I forgot it?',
        answer: 'On the Login screen, tap Forgot Password, enter your registered email address, and follow the reset link sent to your inbox.',
        order: 0,
      },
      {
        question: 'Why does the app ask to reset my bound device?',
        answer: 'For attendance security, your account is bound to your primary mobile device. If you change phones, ask HR/Admin to reset your bound device from Employee Details.',
        order: 1,
      },
      {
        question: 'How can I update my personal or bank details?',
        answer: 'You can update basic contact details in Edit Profile. For bank, statutory, or salary updates, contact HR so they can update and audit your record.',
        order: 2,
      },
    ],
  },
  {
    name: 'Help & Support',
    description: 'Raising support tickets and tracking HR/IT resolutions.',
    order: 4,
    faqs: [
      {
        question: 'How do I raise a support ticket?',
        answer: 'Go to Help & Support from Settings or the menu, tap Raise Ticket, select a category and priority, describe your issue, and submit.',
        order: 0,
      },
      {
        question: 'How can I track the status of my ticket?',
        answer: 'Open Help & Support and tap My Tickets to view real-time status updates and replies from the support team.',
        order: 1,
      },
    ],
  },
];

(async () => {
  try {
    await connectDB();

    let createdCats = 0;
    let createdFaqs = 0;

    for (const catData of DEFAULT_FAQS) {
      let category = await FAQCategory.findOne({ name: catData.name });
      if (!category) {
        category = await FAQCategory.create({
          name: catData.name,
          description: catData.description,
          order: catData.order,
        });
        createdCats++;
      }

      for (const item of catData.faqs) {
        const existingFaq = await FAQ.findOne({
          category: category._id,
          question: item.question,
        });
        if (!existingFaq) {
          await FAQ.create({
            category: category._id,
            question: item.question,
            answer: item.answer,
            order: item.order,
            isActive: true,
          });
          createdFaqs++;
        }
      }
    }

    console.log(`✅ FAQ seed complete: ${createdCats} category(s) added, ${createdFaqs} FAQ(s) added.`);
    process.exit(0);
  } catch (err) {
    console.error('❌ FAQ seed failed:', err);
    process.exit(1);
  }
})();

// utils/holidayEmailService.js
const User = require('../models/User');
const Holiday = require('../models/Holiday');
const emailService = require('../services/emailService');
const moment = require('moment-timezone');
const { ADMIN_ROLES } = require('../constants/roles');

const COMPANY_NAME = process.env.COMPANY_NAME || process.env.APP_NAME || 'SCAIL HRMS';
const TIMEZONE = 'Asia/Kolkata';

// ────────────────────────────────────────────────────────────────
// Helpers
// ────────────────────────────────────────────────────────────────

function formatDate(date) {
  return moment(date).tz(TIMEZONE).format('DD MMMM YYYY');
}

function dayLabel(date) {
  return moment(date).tz(TIMEZONE).format('dddd');
}

/** Get holiday emoji by type */
function getHolidayEmoji(type) {
  const map = {
    National: '🇮🇳',
    Festival: '🎊',
    Regional: '🏵️',
    Religious: '🪔',
  };
  return map[type] || '🎉';
}

/** Filter employees by applicableTo (for Restricted holidays) */
function isApplicableToUser(holiday, user) {
  if (holiday.category === 'Mandatory') return true;
  if (!holiday.applicableTo || holiday.applicableTo.includes('all')) return true;

  const userTags = [
    user.role,
    user.department,
    user.designation,
  ].filter(Boolean).map((t) => String(t).toLowerCase());

  return holiday.applicableTo.some((tag) =>
    userTags.includes(String(tag).toLowerCase())
  );
}

// ────────────────────────────────────────────────────────────────
// Send Holiday Greeting Email (day-of)
// ────────────────────────────────────────────────────────────────
async function sendHolidayGreetingEmail(holiday) {
  const results = { sent: 0, failed: 0, skipped: 0, errors: [] };

  try {
    const users = await User.find({
      isActive: true,
      role: { $nin: ADMIN_ROLES },
      email: { $exists: true, $ne: null },
    }).select('firstName lastName email employeeId role department designation');

    const emoji = getHolidayEmoji(holiday.type);

    for (const user of users) {
      if (!isApplicableToUser(holiday, user)) {
        results.skipped++;
        continue;
      }

      try {
        const html = await emailService.loadTemplate('holiday-greeting.html', {
          firstName: user.firstName,
          lastName: user.lastName,
          employeeId: user.employeeId,
          holidayName: holiday.name,
          holidayDate: formatDate(holiday.date),
          holidayDay: holiday.weekday || dayLabel(holiday.date),
          holidayType: holiday.type,
          holidayCategory: holiday.category,
          holidayDescription: holiday.description || '',
          holidayImage: holiday.image?.url || null,
          emoji,
          companyName: COMPANY_NAME,
          year: new Date().getFullYear(),
        });

        await emailService.sendEmail({
          to: user.email,
          subject: `${emoji} Happy ${holiday.name}!`,
          html,
        });

        results.sent++;
        console.log(`✅ Holiday greeting sent to ${user.email} (${holiday.name})`);
      } catch (err) {
        results.failed++;
        results.errors.push({ employeeId: user.employeeId, error: err.message });
        console.error(`❌ Holiday greeting failed for ${user.email}:`, err.message);
      }
    }

    return { success: true, holiday: holiday.name, ...results };
  } catch (error) {
    console.error(`❌ sendHolidayGreetingEmail failed for ${holiday.name}:`, error);
    return { success: false, holiday: holiday.name, error: error.message };
  }
}

// ────────────────────────────────────────────────────────────────
// Send Upcoming Holiday Reminder
// ────────────────────────────────────────────────────────────────
async function sendUpcomingHolidayEmail(holiday, daysUntil) {
  const results = { sent: 0, failed: 0, skipped: 0 };

  try {
    const users = await User.find({
      isActive: true,
      role: { $nin: ADMIN_ROLES },
      email: { $exists: true, $ne: null },
    }).select('firstName lastName email employeeId role department designation');

    const emoji = getHolidayEmoji(holiday.type);
    const when = daysUntil === 1 ? 'tomorrow' : `in ${daysUntil} days`;

    for (const user of users) {
      if (!isApplicableToUser(holiday, user)) {
        results.skipped++;
        continue;
      }

      try {
        const html = await emailService.loadTemplate('holiday-reminder.html', {
          firstName: user.firstName,
          holidayName: holiday.name,
          holidayDate: formatDate(holiday.date),
          holidayDay: holiday.weekday || dayLabel(holiday.date),
          holidayType: holiday.type,
          holidayCategory: holiday.category,
          daysUntil,
          when,
          emoji,
          companyName: COMPANY_NAME,
          year: new Date().getFullYear(),
        });

        await emailService.sendEmail({
          to: user.email,
          subject: `${emoji} Reminder: ${holiday.name} is ${when}`,
          html,
        });

        results.sent++;
      } catch (err) {
        results.failed++;
        console.error(`❌ Holiday reminder failed for ${user.email}:`, err.message);
      }
    }

    return { success: true, holiday: holiday.name, daysUntil, ...results };
  } catch (error) {
    console.error(`❌ sendUpcomingHolidayEmail failed for ${holiday.name}:`, error);
    return { success: false, error: error.message };
  }
}

// ────────────────────────────────────────────────────────────────
// Send Monthly Holiday Summary to HR/Admin
// ────────────────────────────────────────────────────────────────
async function sendMonthlyHolidaySummaryEmail(holidays, month, year) {
  if (!holidays.length) return { success: true, skipped: 'no holidays' };

  try {
    const admins = await User.find({
      isActive: true,
      role: { $in: ['hr', 'superadmin', 'admin'] },
      email: { $exists: true, $ne: null },
    }).select('firstName email');

    const results = { sent: 0, failed: 0 };

    const monthName = moment(`${year}-${month}-01`).format('MMMM');

    for (const admin of admins) {
      try {
        const html = await emailService.loadTemplate('holiday-monthly-summary.html', {
          firstName: admin.firstName,
          monthName,
          year,
          holidays: holidays.map((h) => ({
            name: h.name,
            date: formatDate(h.date),
            weekday: h.weekday || dayLabel(h.date),
            type: h.type,
            category: h.category,
            isRestricted: h.category === 'Restricted',
            image: h.image?.url || null,
          })),
          totalCount: holidays.length,
          companyName: COMPANY_NAME,
        });

        await emailService.sendEmail({
          to: admin.email,
          subject: `📅 Holidays in ${monthName} ${year} — ${holidays.length} day(s)`,
          html,
        });

        results.sent++;
      } catch (err) {
        results.failed++;
        console.error(`❌ Monthly summary failed for ${admin.email}:`, err.message);
      }
    }

    return { success: true, ...results };
  } catch (error) {
    console.error('❌ sendMonthlyHolidaySummaryEmail failed:', error);
    return { success: false, error: error.message };
  }
}

// ────────────────────────────────────────────────────────────────
// Master — Send Today's Holiday Greetings (called by cron)
// ────────────────────────────────────────────────────────────────
async function sendAllHolidayEmails() {
  const today = moment().tz(TIMEZONE).startOf('day');
  const tomorrow = today.clone().add(1, 'day');

  try {
    const holidays = await Holiday.find({
      date: { $gte: today.toDate(), $lt: tomorrow.toDate() },
      isActive: true,
    }).lean();

    if (!holidays.length) {
      return { success: true, date: today.format('YYYY-MM-DD'), count: 0, message: 'No holidays today' };
    }

    console.log(`🎉 ${holidays.length} holiday(s) today — sending greetings...`);

    const details = [];
    for (const holiday of holidays) {
      const r = await sendHolidayGreetingEmail(holiday);
      details.push(r);
    }

    return {
      success: true,
      date: today.format('YYYY-MM-DD'),
      count: holidays.length,
      totalSent: details.reduce((s, d) => s + (d.sent || 0), 0),
      totalFailed: details.reduce((s, d) => s + (d.failed || 0), 0),
      details,
    };
  } catch (error) {
    console.error('❌ sendAllHolidayEmails failed:', error);
    return { success: false, error: error.message };
  }
}

module.exports = {
  sendHolidayGreetingEmail,
  sendUpcomingHolidayEmail,
  sendMonthlyHolidaySummaryEmail,
  sendAllHolidayEmails,
};
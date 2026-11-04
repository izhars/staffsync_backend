// utils/holidayNotifications.js
const { sendNotification } = require('../firebase/notificationService');
const User = require('../models/User');
const Holiday = require('../models/Holiday');
const moment = require('moment-timezone');
const { ADMIN_ROLES } = require('../constants/roles');

const TIMEZONE = 'Asia/Kolkata';

// ────────────────────────────────────────────────────────────────
// Helpers
// ────────────────────────────────────────────────────────────────

function getHolidayEmoji(type) {
  return { National: '🇮🇳', Festival: '🎊', Regional: '🏵️', Religious: '🪔' }[type] || '🎉';
}

function isApplicableToUser(holiday, user) {
  if (holiday.category === 'Mandatory') return true;
  if (!holiday.applicableTo || holiday.applicableTo.includes('all')) return true;

  const userTags = [user.role, user.department, user.designation]
    .filter(Boolean).map((t) => String(t).toLowerCase());

  return holiday.applicableTo.some((tag) =>
    userTags.includes(String(tag).toLowerCase())
  );
}

// ────────────────────────────────────────────────────────────────
// Holiday greeting (day-of push)
// ────────────────────────────────────────────────────────────────
async function notifyHolidayGreeting(holiday) {
  const emoji = getHolidayEmoji(holiday.type);

  const users = await User.find({
    isActive: true,
    role: { $nin: ADMIN_ROLES },
  }).select('_id role department designation');

  let sent = 0;
  for (const user of users) {
    if (!isApplicableToUser(holiday, user)) continue;

    try {
      await sendNotification(user._id, {
        title: `${emoji} Happy ${holiday.name}!`,
        body: holiday.description ||
          `Wishing you a joyful ${holiday.name}! Enjoy your day off. 🎉`,
        data: {
          type: 'holiday',
          action: 'holiday_greeting',
          holidayId: holiday._id.toString(),
          holidayName: holiday.name,
          holidayDate: holiday.date.toISOString(),
          holidayType: holiday.type,
          holidayCategory: holiday.category,
          imageUrl: holiday.image?.url || '',
        },
      });
      sent++;
    } catch (err) {
      console.error(`❌ Push failed for ${user._id}:`, err.message);
    }
  }
  return { holiday: holiday.name, sent };
}

// ────────────────────────────────────────────────────────────────
// Upcoming holiday reminder
// ────────────────────────────────────────────────────────────────
async function notifyUpcomingHoliday(holiday, daysUntil) {
  const emoji = getHolidayEmoji(holiday.type);
  const when = daysUntil === 1 ? 'tomorrow' : `in ${daysUntil} days`;

  const users = await User.find({
    isActive: true,
    role: { $nin: ADMIN_ROLES },
  }).select('_id role department designation');

  let sent = 0;
  for (const user of users) {
    if (!isApplicableToUser(holiday, user)) continue;

    try {
      await sendNotification(user._id, {
        title: `${emoji} Holiday Reminder`,
        body: `${holiday.name} is ${when} (${moment(holiday.date).format('DD MMM, dddd')}). Plan ahead!`,
        data: {
          type: 'holiday',
          action: 'holiday_reminder',
          holidayId: holiday._id.toString(),
          holidayName: holiday.name,
          holidayDate: holiday.date.toISOString(),
          daysUntil: String(daysUntil),
        },
      });
      sent++;
    } catch (err) {
      console.error(`❌ Push failed for ${user._id}:`, err.message);
    }
  }
  return { holiday: holiday.name, daysUntil, sent };
}

// ────────────────────────────────────────────────────────────────
// Long weekend alert (Fri holiday OR Mon holiday)
// ────────────────────────────────────────────────────────────────
async function notifyLongWeekendAlert(holiday) {
  const users = await User.find({
    isActive: true,
    role: { $nin: ADMIN_ROLES },
  }).select('_id role department designation');

  let sent = 0;
  for (const user of users) {
    if (!isApplicableToUser(holiday, user)) continue;

    try {
      await sendNotification(user._id, {
        title: '🏖️ Long Weekend Alert!',
        body: `${holiday.name} on ${holiday.weekday} — enjoy your extended break! 🎉`,
        data: {
          type: 'holiday',
          action: 'long_weekend',
          holidayId: holiday._id.toString(),
          holidayName: holiday.name,
          holidayWeekday: holiday.weekday,
        },
      });
      sent++;
    } catch (err) {
      console.error(`❌ Push failed for ${user._id}:`, err.message);
    }
  }
  return { holiday: holiday.name, sent };
}

// ────────────────────────────────────────────────────────────────
// Monthly summary to HR/Admin
// ────────────────────────────────────────────────────────────────
async function notifyHolidaySummaryToAdmin(holidays, month, year) {
  if (!holidays.length) return { sent: 0 };

  const admins = await User.find({
    isActive: true,
    role: { $in: ['hr', 'superadmin', 'admin'] },
  }).select('_id');

  const mandatory = holidays.filter((h) => h.category === 'Mandatory').length;
  const restricted = holidays.filter((h) => h.category === 'Restricted').length;

  const list = holidays
    .slice(0, 5)
    .map((h) => `• ${moment(h.date).format('DD MMM')} — ${h.name}${h.category === 'Restricted' ? ' ⭐' : ''}`)
    .join('\n');

  let sent = 0;
  for (const admin of admins) {
    try {
      await sendNotification(admin._id, {
        title: `📅 Holidays in ${moment(`${year}-${month}-01`).format('MMMM')} ${year}`,
        body: `${holidays.length} holiday(s): ${mandatory} mandatory, ${restricted} restricted\n${list}`,
        data: {
          type: 'holiday',
          action: 'monthly_summary',
          month: String(month),
          year: String(year),
          mandatoryCount: String(mandatory),
          restrictedCount: String(restricted),
          totalCount: String(holidays.length),
        },
      });
      sent++;
    } catch (err) {
      console.error(`❌ Push failed for admin ${admin._id}:`, err.message);
    }
  }
  return { sent };
}

module.exports = {
  notifyHolidayGreeting,
  notifyUpcomingHoliday,
  notifyLongWeekendAlert,
  notifyHolidaySummaryToAdmin,
};
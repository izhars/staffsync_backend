// utils/holidayScheduler.js
const cron = require('node-cron');
const moment = require('moment-timezone');
const Holiday = require('../models/Holiday');
const { updateCronRun } = require('./cronLogger');

const {
  notifyHolidayGreeting,
  notifyUpcomingHoliday,
  notifyLongWeekendAlert,
  notifyHolidaySummaryToAdmin,
} = require('./holidayNotifications');

const {
  sendHolidayGreetingEmail,
  sendUpcomingHolidayEmail,
  sendMonthlyHolidaySummaryEmail,
} = require('./holidayEmailService');

const TIMEZONE = 'Asia/Kolkata';

// ────────────────────────────────────────────────────────────────
// Fetchers
// ────────────────────────────────────────────────────────────────

async function getTodaysHolidays() {
  const today = moment().tz(TIMEZONE).startOf('day');
  return Holiday.find({
    date: { $gte: today.toDate(), $lt: today.clone().add(1, 'day').toDate() },
    isActive: true,
  }).lean();
}

async function getUpcomingHolidays(daysAhead = 3) {
  const today = moment().tz(TIMEZONE).startOf('day');
  const until = today.clone().add(daysAhead, 'days').endOf('day');
  return Holiday.find({
    date: { $gt: today.toDate(), $lte: until.toDate() },
    isActive: true,
  }).sort({ date: 1 }).lean();
}

/**
 * Detect a long weekend:
 * - Holiday on Friday (weekend = Sat+Sun)
 * - Holiday on Monday (weekend = Sat+Sun)
 */
async function detectLongWeekendHoliday() {
  const upcoming = await getUpcomingHolidays(4);
  return upcoming.find(
    (h) => h.weekday === 'Friday' || h.weekday === 'Monday'
  ) || null;
}

// ────────────────────────────────────────────────────────────────
// Jobs
// ────────────────────────────────────────────────────────────────

/** Day-of greetings: push + email */
async function sendHolidayGreetings() {
  try {
    await updateCronRun('sendHolidayGreetings');
    const holidays = await getTodaysHolidays();
    if (!holidays.length) return { success: true, count: 0, message: 'No holidays today' };

    const results = [];
    for (const h of holidays) {
      const push = await notifyHolidayGreeting(h);
      const email = await sendHolidayGreetingEmail(h);
      results.push({ holiday: h.name, push, email });
    }
    return { success: true, count: holidays.length, results };
  } catch (error) {
    console.error('❌ sendHolidayGreetings failed:', error);
    return { success: false, error: error.message };
  }
}

/** T-3 and T-1 reminders: push + email */
async function sendUpcomingHolidayReminders() {
  try {
    await updateCronRun('sendUpcomingHolidayReminders');
    const upcoming = await getUpcomingHolidays(3);

    const today = moment().tz(TIMEZONE).startOf('day');
    const details = [];

    for (const h of upcoming) {
      const daysUntil = moment(h.date).tz(TIMEZONE).startOf('day').diff(today, 'days');
      if (daysUntil === 1 || daysUntil === 3) {
        const push = await notifyUpcomingHoliday(h, daysUntil);
        const email = await sendUpcomingHolidayEmail(h, daysUntil);
        details.push({ holiday: h.name, daysUntil, push, email });
      }
    }

    // Long weekend alert (only once per holiday)
    const lwHoliday = await detectLongWeekendHoliday();
    let longWeekend = null;
    if (lwHoliday) {
      longWeekend = await notifyLongWeekendAlert(lwHoliday);
    }

    return { success: true, reminders: details, longWeekend };
  } catch (error) {
    console.error('❌ sendUpcomingHolidayReminders failed:', error);
    return { success: false, error: error.message };
  }
}

/** Monthly summary to HR/Admin — 1st of month */
async function sendMonthlyHolidaySummary() {
  try {
    await updateCronRun('sendMonthlyHolidaySummary');
    const now = moment().tz(TIMEZONE);
    const month = now.month() + 1;
    const year = now.year();

    const start = moment.tz(`${year}-${month}-01`, TIMEZONE).startOf('month').toDate();
    const end = moment(start).endOf('month').toDate();

    const holidays = await Holiday.find({
      date: { $gte: start, $lte: end },
      isActive: true,
    }).sort({ date: 1 }).lean();

    const push = await notifyHolidaySummaryToAdmin(holidays, month, year);
    const email = await sendMonthlyHolidaySummaryEmail(holidays, month, year);

    return { success: true, month, year, count: holidays.length, push, email };
  } catch (error) {
    console.error('❌ sendMonthlyHolidaySummary failed:', error);
    return { success: false, error: error.message };
  }
}

// ────────────────────────────────────────────────────────────────
// Scheduler
// ────────────────────────────────────────────────────────────────
function scheduleHolidayNotifications() {
  const greetingJob = cron.schedule(
    '0 8 * * *',              // 8:00 AM IST — day-of greetings
    sendHolidayGreetings,
    { scheduled: true, timezone: TIMEZONE }
  );

  const reminderJob = cron.schedule(
    '0 10 * * *',             // 10:00 AM IST — upcoming reminders + long weekend
    sendUpcomingHolidayReminders,
    { scheduled: true, timezone: TIMEZONE }
  );

  const summaryJob = cron.schedule(
    '0 9 1 * *',              // 1st of month, 9:00 AM IST — summary to HR
    sendMonthlyHolidaySummary,
    { scheduled: true, timezone: TIMEZONE }
  );

  return { greetingJob, reminderJob, summaryJob };
}

module.exports = {
  sendHolidayGreetings,
  sendUpcomingHolidayReminders,
  sendMonthlyHolidaySummary,
  scheduleHolidayNotifications,
  getTodaysHolidays,
  getUpcomingHolidays,
  detectLongWeekendHoliday,
};
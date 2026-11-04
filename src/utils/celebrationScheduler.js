// utils/celebrationScheduler.js
const cron = require('node-cron');
const moment = require('moment-timezone');
const User = require('../models/User');

const {
  notifyBirthdayPerson,
  notifyBirthdayAnnouncement,
  notifyWorkAnniversaryPerson,
  notifyWorkAnniversaryAnnouncement,
  notifyMarriageAnniversaryPerson,
  notifyMarriageAnniversaryAnnouncement,
} = require('./celebrationNotifications');

const {
  sendBirthdayEmail,
  sendWorkAnniversaryEmail,
  sendMarriageAnniversaryEmail,
} = require('./celebrationEmailService');

const { updateCronRun } = require('./cronLogger');
const { sendNotification } = require('../firebase/notificationService');
const { ADMIN_ROLES } = require('../constants/roles');

const TIMEZONE = 'Asia/Kolkata';

// ────────────────────────────────────────────────────────────────
// Fetch today's celebrations (unchanged — your existing function)
// ────────────────────────────────────────────────────────────────
async function getTodaysCelebrations() {
  const today = moment().tz(TIMEZONE);
  const month = today.month() + 1;
  const day = today.date();
  const year = today.year();

  const result = await User.aggregate([
    {
      $match: {
        isActive: true,
        role: 'employee',
        $or: [
          { dateOfBirth: { $exists: true, $ne: null } },
          { dateOfJoining: { $exists: true, $ne: null } },
          { marriageAnniversary: { $exists: true, $ne: null } },
        ],
      },
    },
    {
      $addFields: {
        birthMonth: { $month: '$dateOfBirth' },
        birthDay: { $dayOfMonth: '$dateOfBirth' },
        joinMonth: { $month: '$dateOfJoining' },
        joinDay: { $dayOfMonth: '$dateOfJoining' },
        marriageMonth: { $month: '$marriageAnniversary' },
        marriageDay: { $dayOfMonth: '$marriageAnniversary' },
      },
    },
    {
      $project: {
        _id: 1, employeeId: 1, firstName: 1, lastName: 1, fullName: 1, email: 1,
        designation: 1, dateOfBirth: 1, dateOfJoining: 1, marriageAnniversary: 1,
        maritalStatus: 1, spouseDetails: 1,
        hasBirthday: { $and: [{ $eq: ['$birthMonth', month] }, { $eq: ['$birthDay', day] }] },
        hasWorkAnniversary: { $and: [{ $eq: ['$joinMonth', month] }, { $eq: ['$joinDay', day] }] },
        hasMarriageAnniversary: {
          $and: [
            { $eq: ['$marriageMonth', month] },
            { $eq: ['$marriageDay', day] },
            { $eq: ['$maritalStatus', 'married'] },
          ],
        },
      },
    },
    {
      $match: {
        $or: [
          { hasBirthday: true },
          { hasWorkAnniversary: true },
          { hasMarriageAnniversary: true },
        ],
      },
    },
  ]);

  return result.map((user) => {
    const celebrations = [];
    if (user.hasBirthday) {
      const age = year - moment(user.dateOfBirth).year();
      celebrations.push({ type: 'birthday', age });
    }
    if (user.hasWorkAnniversary) {
      const years = year - moment(user.dateOfJoining).year();
      if (years >= 1) celebrations.push({ type: 'work_anniversary', years });
    }
    if (user.hasMarriageAnniversary) {
      const years = year - moment(user.marriageAnniversary).year();
      if (years >= 1) celebrations.push({ type: 'marriage_anniversary', years });
    }
    return { ...user, celebrations };
  });
}

// ────────────────────────────────────────────────────────────────
// PUSH NOTIFICATIONS ONLY
// ────────────────────────────────────────────────────────────────
async function sendCelebrationPushNotifications(celebrants) {
  let personal = 0;
  let announcements = 0;

  for (const c of celebrants) {
    for (const celebration of c.celebrations) {
      try {
        if (celebration.type === 'birthday') {
          await notifyBirthdayPerson(c._id, celebration.age);
          personal++;
          await notifyBirthdayAnnouncement(c._id, c.fullName, celebration.age);
          announcements++;
        } else if (celebration.type === 'work_anniversary') {
          await notifyWorkAnniversaryPerson(c._id, celebration.years);
          personal++;
          await notifyWorkAnniversaryAnnouncement(c._id, c.fullName, celebration.years);
          announcements++;
        } else if (celebration.type === 'marriage_anniversary') {
          const spouseName = c.spouseDetails?.name || null;
          await notifyMarriageAnniversaryPerson(c._id, celebration.years);
          personal++;
          await notifyMarriageAnniversaryAnnouncement(c._id, c.fullName, spouseName, celebration.years);
          announcements++;
        }
      } catch (err) {
        console.error(`❌ Push failed for ${c.fullName}:`, err.message);
      }
    }
  }

  return { personal, announcements };
}

// ────────────────────────────────────────────────────────────────
// EMAILS ONLY
// ────────────────────────────────────────────────────────────────
async function sendCelebrationEmails(celebrants) {
  const results = { birthdays: 0, workAnniversaries: 0, marriageAnniversaries: 0, failed: 0 };

  for (const c of celebrants) {
    // Re-fetch as plain doc for email service (needs full data)
    const userDoc = await User.findById(c._id).lean();

    for (const celebration of c.celebrations) {
      try {
        let r;
        if (celebration.type === 'birthday') {
          r = await sendBirthdayEmail(userDoc);
          if (r?.success) results.birthdays++;
        } else if (celebration.type === 'work_anniversary') {
          r = await sendWorkAnniversaryEmail(userDoc);
          if (r?.success) results.workAnniversaries++;
        } else if (celebration.type === 'marriage_anniversary') {
          r = await sendMarriageAnniversaryEmail(userDoc);
          if (r?.success) results.marriageAnniversaries++;
        }
        if (r && !r.success) results.failed++;
      } catch (err) {
        results.failed++;
        console.error(`❌ Email failed for ${c.fullName}:`, err.message);
      }
    }
  }

  return results;
}

// ────────────────────────────────────────────────────────────────
// ADMIN SUMMARY (push)
// ────────────────────────────────────────────────────────────────
async function sendCelebrationSummaryToAdmin(celebrants) {
  try {
    const admins = await User.find({
      isActive: true,
      role: { $in: ['hr', 'superadmin', 'admin'] },
    }).select('_id');

    if (!admins.length || !celebrants.length) return;

    const bday = celebrants.filter((c) => c.celebrations.some((x) => x.type === 'birthday')).length;
    const work = celebrants.filter((c) => c.celebrations.some((x) => x.type === 'work_anniversary')).length;
    const marriage = celebrants.filter((c) => c.celebrations.some((x) => x.type === 'marriage_anniversary')).length;

    for (const admin of admins) {
      await sendNotification(admin._id, {
        title: "📅 Today's Celebrations Summary",
        body: `🎂 ${bday} birthday(s) | 🏆 ${work} work anniversary(s) | 💖 ${marriage} marriage anniversary(s)`,
        data: {
          type: 'celebration',
          action: 'daily_summary',
          birthdayCount: String(bday),
          workAnniversaryCount: String(work),
          marriageAnniversaryCount: String(marriage),
          total: String(celebrants.length),
        },
      });
    }
  } catch (err) {
    console.error('❌ Admin summary failed:', err.message);
  }
}

// ────────────────────────────────────────────────────────────────
// MASTER — Push + Email + Admin Summary
// ────────────────────────────────────────────────────────────────
async function sendAllCelebrations() {
  try {
    await updateCronRun('sendAllCelebrations');

    const celebrants = await getTodaysCelebrations();
    if (!celebrants.length) {
      return { success: true, count: 0, message: 'No celebrations today' };
    }

    const push = await sendCelebrationPushNotifications(celebrants);
    const email = await sendCelebrationEmails(celebrants);
    await sendCelebrationSummaryToAdmin(celebrants);

    return {
      success: true,
      count: celebrants.length,
      push,
      email,
      message: `Celebrations processed for ${celebrants.length} employee(s)`,
    };
  } catch (error) {
    console.error('❌ sendAllCelebrations failed:', error);
    return { success: false, error: error.message };
  }
}

// ────────────────────────────────────────────────────────────────
// Scheduler (single source of truth)
// ────────────────────────────────────────────────────────────────
function scheduleCelebrationNotifications() {
  const job = cron.schedule(
    '0 9 * * *',                      // 9:00 AM IST daily
    sendAllCelebrations,
    { scheduled: true, timezone: TIMEZONE }
  );

  const reminderJob = cron.schedule(
    '0 15 * * *',                     // 3:00 PM IST — optional reminder
    async () => {
      // future: wish reminders
    },
    { scheduled: true, timezone: TIMEZONE }
  );

  return { job, reminderJob };
}

module.exports = {
  getTodaysCelebrations,
  sendCelebrationPushNotifications,
  sendCelebrationEmails,
  sendCelebrationSummaryToAdmin,
  sendAllCelebrations,
  scheduleCelebrationNotifications,
};
// utils/cronJobs.js
const cron = require('node-cron');
const moment = require('moment-timezone');
const User = require('../models/User');
const Leave = require('../models/Leave');
const Attendance = require('../models/Attendance');

const { updateCronRun, getLastCronRun } = require('./cronLogger');

// ─── Schedulers (import only master functions) ───
const { sendAllCelebrations } = require('./celebrationScheduler');
const {
  sendHolidayGreetings,
  sendUpcomingHolidayReminders,
  sendMonthlyHolidaySummary,
} = require('./holidayScheduler');

const { sendReminders } = require('../utils/attendanceNotifications');
const { ADMIN_ROLES } = require('../constants/roles');
const { syncYearEndCasualReset } = require('../services/leaveService');

// ───────────────────────────────────────────────
// Helpers
// ───────────────────────────────────────────────

/**
 * Safely add exactly 1 month to a date.
 */
function addOneMonth(date) {
  const d = new Date(date);
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + 1);
  const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, lastDay));
  return d;
}

/**
 * Check if employee is on approved leave today
 */
async function isEmployeeOnLeave(employeeId) {
  const today = moment().tz('Asia/Kolkata').startOf('day').toDate();
  const leave = await Leave.findOne({
    employee: employeeId,
    startDate: { $lte: today },
    endDate: { $gte: today },
    status: 'approved',
  });
  return !!leave;
}

// ───────────────────────────────────────────────
// Attendance reminder helpers
// ───────────────────────────────────────────────

async function getActiveNonAdminEmployees() {
  return User.find({
    isActive: true,
    role: { $nin: ADMIN_ROLES },
  }).select('_id weekendType').lean();
}

function isEmployeeWeekendToday(emp, nowIST = moment().tz('Asia/Kolkata')) {
  const day = nowIST.day(); // 0 = Sunday, 6 = Saturday
  const weekendType = emp?.weekendType || 'sunday';
  if (weekendType === 'none') return false;
  if (weekendType === 'sunday') return day === 0;
  if (weekendType === 'saturday_sunday') return day === 0 || day === 6;
  return false;
}

async function getEmployeesForMorningPunchIn() {
  const nowIST = moment().tz('Asia/Kolkata');
  const today = nowIST.clone().startOf('day').toDate();
  const employees = await getActiveNonAdminEmployees();
  const toNotify = [];

  for (const emp of employees) {
    if (isEmployeeWeekendToday(emp, nowIST)) continue;
    if (await isEmployeeOnLeave(emp._id)) continue;
    const att = await Attendance.findOne({ employee: emp._id, date: today }).lean();
    if (!att || !att.checkIn?.time) toNotify.push(emp._id);
  }
  return toNotify;
}

async function getEmployeesForEveningPunchOut() {
  const nowIST = moment().tz('Asia/Kolkata');
  const today = nowIST.clone().startOf('day').toDate();
  const employees = await getActiveNonAdminEmployees();
  const toNotify = [];

  for (const emp of employees) {
    if (isEmployeeWeekendToday(emp, nowIST)) continue;
    if (await isEmployeeOnLeave(emp._id)) continue;
    const att = await Attendance.findOne({ employee: emp._id, date: today }).lean();
    const hasOpenPunch = Boolean(att?.checkIn?.time && !att?.checkOut?.time);
    const hasOpenEvening = Boolean(att?.eveningCheckIn?.time && !att?.eveningCheckOut?.time);
    if (hasOpenPunch || hasOpenEvening) {
      toNotify.push(emp._id);
    }
  }
  return toNotify;
}

// ───────────────────────────────────────────────
// Task Definitions
// ───────────────────────────────────────────────
const cronTasks = {
  /**
   * Year-end lapse on Jan 1 (00:01 AM IST): reset unused casual leaves to 0
   * so Dec 31 balances do not carry forward into the new year.
   */
  resetYearEndCasualLeaves: async (nowOverride = null) => {
    try {
      await updateCronRun('resetYearEndCasualLeaves');
      const now = nowOverride ? new Date(nowOverride) : new Date();
      const employees = await User.find({
        isActive: true,
        status: 'active',
        role: { $nin: ADMIN_ROLES },
      });

      let resetCount = 0;
      for (const emp of employees) {
        const didReset = await syncYearEndCasualReset(emp, { force: true, now });
        if (didReset) resetCount++;
      }
      return { success: true, resetCount };
    } catch (error) {
      console.error('❌ Error resetting year-end casual leaves:', error);
      return { success: false, error: error.message };
    }
  },

  /**
   * Auto-complete 6-month probation and credit 2 casual leaves every 1 month after
   * (respecting year-end lapse on Dec 31).
   */
  creditProbationCompletionLeave: async (nowOverride = null) => {
    try {
      await updateCronRun('creditProbationCompletionLeave');
      const now = nowOverride ? new Date(nowOverride) : new Date();
      const currentYear = moment(now).tz('Asia/Kolkata').year();

      // 1. Notify HR for upcoming probation completion (<= 7 days) and move expired probations to Pending Review
      const sevenDaysFromNow = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
      const upcomingOrDueUsers = await User.find({
        isActive: true,
        status: 'active',
        role: { $nin: ADMIN_ROLES },
        isProbationCompleted: false,
        probationEndDate: { $lte: sevenDaysFromNow },
      });

      const Notification = require('../models/Notification');
      const { sendFcmToUsers } = require('../firebase/notificationService');

      // Cache HR recipients per org so we notify cleanly without N+1 queries
      const hrCache = new Map();
      const getOrgHrIds = async (orgId) => {
        const key = String(orgId || 'global');
        if (hrCache.has(key)) return hrCache.get(key);
        const hrs = await User.find({
          ...(orgId ? { organization: orgId } : {}),
          role: { $in: ['hr_admin', 'hr', 'superadmin'] },
          isActive: true,
        }).select('_id').lean();
        const ids = hrs.map((h) => String(h._id));
        hrCache.set(key, ids);
        return ids;
      };

      let movedToReview = 0;
      for (const emp of upcomingOrDueUsers) {
        const isDue = emp.probationEndDate && new Date(emp.probationEndDate) <= now;
        const stageNeeded = isDue ? 'ended' : 'upcoming';
        let dirty = false;

        if (isDue && emp.probationStatus === 'In Probation') {
          emp.probationStatus = 'Pending Review';
          movedToReview++;
          dirty = true;
        }

        if (emp.probationNotifiedStage !== stageNeeded) {
          emp.probationNotifiedStage = stageNeeded;
          dirty = true;

          const hrIds = await getOrgHrIds(emp.organization);
          if (hrIds.length > 0) {
            const empName = `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || emp.employeeId;
            const title = isDue ? 'Probation Review Required' : 'Probation Ending Soon';
            const body = isDue
              ? `${empName} (${emp.employeeId}) has completed their probation period and is awaiting HR confirmation.`
              : `${empName} (${emp.employeeId}) probation ends on ${moment(emp.probationEndDate).tz('Asia/Kolkata').format('DD MMM YYYY')}.`;

            for (const hrId of hrIds) {
              Notification.create({
                user: hrId,
                organization: emp.organization,
                type: 'general',
                title,
                message: body,
                metadata: { category: 'probation', employeeId: String(emp._id), stage: stageNeeded },
              }).catch(() => {});
            }
            sendFcmToUsers({
              userIds: hrIds,
              title,
              body,
              type: 'general',
              data: { type: 'probation', employeeId: String(emp._id), stage: stageNeeded },
            }).catch(() => {});
          }
        }

        if (dirty) {
          await emp.save({ validateBeforeSave: false });
        }
      }

      // 2. Credit 2 casual leaves for every completed month post-probation
      const oneMonthAgo = new Date(now);
      oneMonthAgo.setMonth(oneMonthAgo.getMonth() - 1);

      const employees = await User.find({
        isActive: true,
        status: 'active',
        role: { $nin: ADMIN_ROLES },
        isProbationCompleted: true,
        probationEndDate: { $lte: oneMonthAgo },
      });

      let credited = 0;
      let skipped = 0;

      for (const emp of employees) {
        await syncYearEndCasualReset(emp, { now });

        let lastCredit = emp.leaveCreditedAt || emp.probationEndDate;
        if (!lastCredit) {
          console.warn(`⚠️ Skipping ${emp.employeeId}: no probationEndDate`);
          skipped++;
          continue;
        }

        let nextCreditDue = addOneMonth(lastCredit);
        if (now < nextCreditDue) continue;

        let changed = false;
        let guard = 0;
        while (nextCreditDue <= now && guard < 24) {
          guard++;
          const creditYear = moment(nextCreditDue).tz('Asia/Kolkata').year();
          if (creditYear === currentYear) {
            if (!emp.leaveBalance) emp.leaveBalance = { casual: 0, combo: 0 };
            emp.leaveBalance.casual = (emp.leaveBalance.casual || 0) + 2;
            emp.leaveCreditType = 'monthly-accrual';
            if (!Array.isArray(emp.leaveHistory)) emp.leaveHistory = [];
            emp.leaveHistory.push({
              action: 'credit',
              leaveType: 'casual',
              amount: 2,
              balanceAfter: { ...(emp.leaveBalance.toObject?.() ?? emp.leaveBalance) },
              reason: 'Monthly accrual — 2 casual leaves credited',
              performedAt: nextCreditDue,
            });
            credited++;
          }
          emp.leaveCreditedAt = nextCreditDue;
          lastCredit = nextCreditDue;
          nextCreditDue = addOneMonth(lastCredit);
          changed = true;
        }

        if (changed) {
          await emp.save({ validateBeforeSave: false });
        }
      }

      return { success: true, credited, skipped, movedToReview };
    } catch (error) {
      console.error('❌ Error crediting monthly casual leave:', error);
      return { success: false, error: error.message };
    }
  },

  /**
   * Monthly attendance report (placeholder)
   */
  generateMonthlyReport: async () => {
    try {
      await updateCronRun('generateMonthlyReport');
      return { success: true };
    } catch (error) {
      console.error('❌ Error generating monthly report:', error);
      return { success: false, error: error.message };
    }
  },

  // ─── Attendance reminders ───

  notifyMorningPunchIn: async () => {
    try {
      await updateCronRun('notifyMorningPunchIn');
      const ids = await getEmployeesForMorningPunchIn();
      if (ids.length === 0) return { success: true, count: 0 };
      const r = await sendReminders('morning_in', ids);
      return { success: true, count: ids.length, ...r };
    } catch (error) {
      console.error('❌ Error sending morning punch-in reminders:', error);
      return { success: false, error: error.message };
    }
  },

  notifyEveningPunchOut: async () => {
    try {
      await updateCronRun('notifyEveningPunchOut');
      const ids = await getEmployeesForEveningPunchOut();
      if (ids.length === 0) return { success: true, count: 0 };
      const r = await sendReminders('evening_out', ids);
      return { success: true, count: ids.length, ...r };
    } catch (error) {
      console.error('❌ Error sending evening punch-out reminders:', error);
      return { success: false, error: error.message };
    }
  },

  autoCheckoutEmployees: async () => {
    try {
      await updateCronRun('autoCheckoutEmployees');
      const { markMissedCheckouts } = require('../controllers/attendanceController');
      return await markMissedCheckouts();
    } catch (error) {
      console.error('❌ Error running missed punch-out detection:', error);
      return { success: false, error: error.message };
    }
  },

  /**
   * Smart Leave Reconciliation (runs after HR approval deadline in Asia/Kolkata):
   * Resolves expired pending leaves without marking Absent prematurely before the deadline.
   */
  reconcilePendingLeaves: async () => {
    try {
      await updateCronRun('reconcilePendingLeaves');
      const Leave = require('../models/Leave');
      const leaveService = require('../services/leaveService');
      const { sendRoleBasedNotification } = require('../firebase/notificationService');

      const now = new Date();
      const expiredLeaves = await Leave.find({
        status: 'pending',
        approvalDeadline: { $ne: null, $lte: now },
      });

      let reconciled = 0;
      for (const leave of expiredLeaves) {
        const punched = await Attendance.findOne({
          employee: leave.employee,
          date: { $gte: leave.startDate, $lte: leave.endDate },
          'checkIn.time': { $ne: null },
        }).lean();

        const reason = punched
          ? 'Auto-rejected after HR approval deadline: employee punched in for work.'
          : 'Auto-rejected after HR approval deadline passed without approval; attendance reverted to absent.';

        leave.status = 'rejected';
        leave.rejectionReason = reason;
        leave.reconciledAt = now;
        leave.reconciledAction = punched ? 'auto_rejected_attended' : 'auto_rejected_deadline_expired';
        leave.auditLogs = leave.auditLogs || [];
        leave.auditLogs.push({
          action: 'reconciled_after_deadline',
          performedByName: 'System Reconciliation',
          previousStatus: 'pending',
          newStatus: 'rejected',
          remarks: reason,
          details: `Approval deadline (${leave.approvalDeadline.toISOString()}) passed.`,
        });
        await leave.save();

        await leaveService.releaseRestrictedHolidayUsage({
          userId: leave.employee,
          leaveId: leave._id,
        });
        await leaveService.revertPendingAttendanceForLeave(leave);

        sendRoleBasedNotification({
          title: 'Pending Leave Expired After Deadline',
          message: `Your pending ${leave.leaveType} leave request was auto-closed after the HR approval deadline. ${reason}`,
          type: 'leave',
          targetUsers: [leave.employee],
          meta: { leaveId: leave._id },
          createdBy: leave.employee,
        }).catch(() => {});

        reconciled++;
      }

      return { success: true, reconciled };
    } catch (error) {
      console.error('❌ Error reconciling pending leaves:', error);
      return { success: false, error: error.message };
    }
  },

  // ─── Celebrations (push + email + admin summary — all in one) ───

  sendCelebrationNotifications: async () => {
    try {
      await updateCronRun('sendCelebrationNotifications');
      return await sendAllCelebrations();
    } catch (error) {
      console.error('❌ Error in celebration notifications cron:', error);
      return { success: false, error: error.message };
    }
  },

  // ─── Holidays ───

  sendHolidayGreetings: async () => {
    try {
      await updateCronRun('sendHolidayGreetings');
      return await sendHolidayGreetings();
    } catch (error) {
      console.error('❌ Error in holiday greetings cron:', error);
      return { success: false, error: error.message };
    }
  },

  sendUpcomingHolidayReminders: async () => {
    try {
      await updateCronRun('sendUpcomingHolidayReminders');
      return await sendUpcomingHolidayReminders();
    } catch (error) {
      console.error('❌ Error in upcoming holiday reminders cron:', error);
      return { success: false, error: error.message };
    }
  },

  sendMonthlyHolidaySummary: async () => {
    try {
      await updateCronRun('sendMonthlyHolidaySummary');
      return await sendMonthlyHolidaySummary();
    } catch (error) {
      console.error('❌ Error in monthly holiday summary cron:', error);
      return { success: false, error: error.message };
    }
  },
};

// ───────────────────────────────────────────────
// Cron Schedules (all in IST)
// ───────────────────────────────────────────────

/* 📅 YEAR-END CASUAL LEAVE LAPSE — Jan 1, 12:01 AM IST */
exports.resetYearEndCasualLeaves = cron.schedule(
  '1 0 1 1 *',
  () => cronTasks.resetYearEndCasualLeaves(),
  { scheduled: false, timezone: 'Asia/Kolkata' }
);

/* 📅 MONTHLY CASUAL LEAVE ACCRUAL — 12:05 AM IST daily */
exports.creditProbationCompletionLeave = cron.schedule(
  '5 0 * * *',
  () => cronTasks.creditProbationCompletionLeave(),
  { scheduled: false, timezone: 'Asia/Kolkata' }
);

/* 📊 MONTHLY ATTENDANCE REPORT — 1st of month, 1:00 AM IST */
exports.generateMonthlyReport = cron.schedule(
  '0 1 1 * *',
  cronTasks.generateMonthlyReport,
  { scheduled: false, timezone: 'Asia/Kolkata' }
);

/* ⏰ MORNING PUNCH-IN REMINDER — 9:50 AM IST */
exports.notifyMorningPunchIn = cron.schedule(
  '50 9 * * *',
  cronTasks.notifyMorningPunchIn,
  { scheduled: false, timezone: 'Asia/Kolkata' }
);

/* ⏰ EVENING PUNCH-OUT REMINDER — 5:55 PM IST */
exports.notifyEveningPunchOut = cron.schedule(
  '55 17 * * *',
  cronTasks.notifyEveningPunchOut,
  { scheduled: false, timezone: 'Asia/Kolkata' }
);

/* ⚠️ MISSED PUNCH-OUT DETECTION & REGULARIZATION REMINDER — 11:50 PM IST */
exports.autoCheckoutEmployees = cron.schedule(
  '50 23 * * *',
  cronTasks.autoCheckoutEmployees,
  { scheduled: false, timezone: 'Asia/Kolkata' }
);

/* 🎉 CELEBRATION NOTIFICATIONS (push + email + admin summary) — 9:00 AM IST */
exports.sendCelebrationNotifications = cron.schedule(
  '0 9 * * *',
  cronTasks.sendCelebrationNotifications,
  { scheduled: false, timezone: 'Asia/Kolkata' }
);

/* 🎊 HOLIDAY GREETINGS (push + email) — 8:00 AM IST */
exports.sendHolidayGreetings = cron.schedule(
  '6 13 * * *',
  cronTasks.sendHolidayGreetings,
  { scheduled: false, timezone: 'Asia/Kolkata' }
);

/* 📅 UPCOMING HOLIDAY REMINDERS — 10:00 AM IST */
exports.sendUpcomingHolidayReminders = cron.schedule(
  '0 10 * * *',
  cronTasks.sendUpcomingHolidayReminders,
  { scheduled: false, timezone: 'Asia/Kolkata' }
);

/* 📊 MONTHLY HOLIDAY SUMMARY (to HR/Admin) — 1st of month, 9:00 AM IST */
exports.sendMonthlyHolidaySummary = cron.schedule(
  '0 9 1 * *',
  cronTasks.sendMonthlyHolidaySummary,
  { scheduled: false, timezone: 'Asia/Kolkata' }
);

/* 🔄 SMART LEAVE DEADLINE RECONCILIATION — 7:00 PM IST (after 6:30 PM approval deadline) */
exports.reconcilePendingLeaves = cron.schedule(
  '0 19 * * *',
  cronTasks.reconcilePendingLeaves,
  { scheduled: false, timezone: 'Asia/Kolkata' }
);

// ───────────────────────────────────────────────
// Lifecycle
// ───────────────────────────────────────────────
exports.startCronJobs = async () => {
  try {
    const jobs = [
      exports.resetYearEndCasualLeaves,
      exports.creditProbationCompletionLeave,
      exports.generateMonthlyReport,
      exports.notifyMorningPunchIn,
      exports.notifyEveningPunchOut,
      exports.autoCheckoutEmployees,
      exports.sendCelebrationNotifications,
      exports.sendHolidayGreetings,
      exports.sendUpcomingHolidayReminders,
      exports.sendMonthlyHolidaySummary,
      exports.reconcilePendingLeaves,
    ];

    jobs.forEach((job) => job.start());
    console.log(`✅ Cron jobs started (${jobs.length} active)`);
  } catch (error) {
    console.error('❌ Failed to start cron jobs:', error);
  }
};

exports.stopCronJobs = () => {
  const jobs = [
    exports.resetYearEndCasualLeaves,
    exports.creditProbationCompletionLeave,
    exports.generateMonthlyReport,
    exports.notifyMorningPunchIn,
    exports.notifyEveningPunchOut,
    exports.autoCheckoutEmployees,
    exports.sendCelebrationNotifications,
    exports.sendHolidayGreetings,
    exports.sendUpcomingHolidayReminders,
    exports.sendMonthlyHolidaySummary,
    exports.reconcilePendingLeaves,
  ];
  jobs.forEach((job) => job.stop());
  console.log('🛑 Cron jobs stopped');
};

exports.getCronStatus = () => {
  const jobs = [
    { name: 'resetYearEndCasualLeaves', task: exports.resetYearEndCasualLeaves },
    { name: 'creditProbationCompletionLeave', task: exports.creditProbationCompletionLeave },
    { name: 'generateMonthlyReport', task: exports.generateMonthlyReport },
    { name: 'notifyMorningPunchIn', task: exports.notifyMorningPunchIn },
    { name: 'notifyEveningPunchOut', task: exports.notifyEveningPunchOut },
    { name: 'reconcilePendingLeaves', task: exports.reconcilePendingLeaves },
    { name: 'autoCheckoutEmployees', task: exports.autoCheckoutEmployees },
    { name: 'sendCelebrationNotifications', task: exports.sendCelebrationNotifications },
    { name: 'sendHolidayGreetings', task: exports.sendHolidayGreetings },
    { name: 'sendUpcomingHolidayReminders', task: exports.sendUpcomingHolidayReminders },
    { name: 'sendMonthlyHolidaySummary', task: exports.sendMonthlyHolidaySummary },
  ];

  return jobs.map((job) => ({
    name: job.name,
    isRunning: job.task.getStatus() === 'started',
    nextRun: job.task.nextDate(),
  }));
};

exports.cronTasks = cronTasks;
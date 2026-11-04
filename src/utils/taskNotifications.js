// utils/taskNotifications.js
const { sendNotification } = require('../firebase/notificationService');

// ─────────────────────────────────────────────────────────────
// Internal helper — fire-and-forget wrapper so a notification
// failure never breaks the calling request.
// ─────────────────────────────────────────────────────────────
const safeNotify = async (userId, payload, label) => {
  try {
    if (!userId) return;
    await sendNotification(userId, payload);
  } catch (err) {
    console.error(`❌ notify${label} failed:`, err?.message || err);
  }
};

const idOf = (ref) => (ref?._id ? ref._id.toString() : ref?.toString());

// ─────────────────────────────────────────────────────────────
// Task notifications (existing)
// ─────────────────────────────────────────────────────────────
async function notifyTaskAssigned(assigneeId, task) {
  return safeNotify(
    assigneeId,
    {
      title: '📝 New Task Assigned',
      body: `You have been assigned a new task: "${task.title}"`,
      data: {
        type: 'task',
        action: 'assigned',
        taskId: task._id.toString(),
        category: task.category || 'general',
      },
    },
    'TaskAssigned'
  );
}

async function notifyTaskUpdated(assigneeId, task) {
  return safeNotify(
    assigneeId,
    {
      title: '✏️ Task Updated',
      body: `Task "${task.title}" has been updated.`,
      data: {
        type: 'task',
        action: 'updated',
        taskId: task._id.toString(),
      },
    },
    'TaskUpdated'
  );
}

async function notifyTaskCompleted(assigneeId, task) {
  return safeNotify(
    assigneeId,
    {
      title: '✅ Task Completed',
      body: `Task "${task.title}" has been marked as completed.`,
      data: {
        type: 'task',
        action: 'completed',
        taskId: task._id.toString(),
      },
    },
    'TaskCompleted'
  );
}

/**
 * Standardized signature: (userId, task)
 * `userId` here is the person who *commented* (used to skip self-comments).
 */
async function notifyTaskComment(userId, task) {
  const assigneeId = idOf(task.assignee);
  const commenterId = idOf(userId);
  if (!assigneeId) return;
  if (assigneeId === commenterId) return; // no self-ping

  return safeNotify(
    assigneeId,
    {
      title: '💬 New Comment on Task',
      body: `Someone commented on task "${task.title}"`,
      data: {
        type: 'task',
        action: 'commented',
        taskId: task._id.toString(),
        commenterId,
      },
    },
    'TaskComment'
  );
}

// ─────────────────────────────────────────────────────────────
// Onboarding notifications (new)
// ─────────────────────────────────────────────────────────────

/**
 * Notify a specific onboarding milestone — called from the controller
 * whenever a checklist item flips to completed.
 *
 * @param {string|ObjectId} employeeId  - the new hire
 * @param {string} milestoneKey         - stable checklist key (e.g. 'task-orientation')
 * @param {string} milestoneLabel       - human-friendly label
 * @param {object} onboarding           - the Onboarding doc (for _id + employee)
 * @param {object} [opts]
 * @param {string} [opts.actorId]       - who completed it (for the "by" line)
 * @param {number} [opts.progress]      - 0–100, current progress
 * @param {boolean} [opts.selfCompleted]- true if employee did it themselves
 */
async function notifyOnboardingMilestone(
  employeeId,
  milestoneKey,
  milestoneLabel,
  onboarding,
  opts = {}
) {
  const isSelf = !!opts.selfCompleted;
  return safeNotify(
    employeeId,
    {
      title: isSelf ? '🎉 Milestone Completed' : '📋 Onboarding Step Done',
      body: isSelf
        ? `Nice! "${milestoneLabel}" is done.`
        : `HR completed "${milestoneLabel}" for you.`,
      data: {
        type: 'onboarding',
        action: 'milestone',
        onboardingId: onboarding._id.toString(),
        milestoneKey,
        progress: String(opts.progress ?? ''),
      },
    },
    'OnboardingMilestone'
  );
}

/**
 * Notify a user that a document has been uploaded / verified.
 * Useful when HR uploads on behalf of the employee, or when HR
 * verifies an employee-uploaded document.
 *
 * @param {string|ObjectId} recipientId
 * @param {object} onboarding
 * @param {object} doc              - the document subdoc
 * @param {'uploaded'|'verified'} event
 * @param {object} [opts]
 * @param {boolean} [opts.selfAction]- true if recipient did the action
 */
async function notifyOnboardingDocument(
  recipientId,
  onboarding,
  doc,
  event,
  opts = {}
) {
  if (opts.selfAction) return; // don't ping yourself

  const eventCopy = {
    uploaded: {
      title: '📎 Document Uploaded',
      body: `"${doc.type}" was uploaded to your onboarding.`,
    },
    verified: {
      title: '✅ Document Verified',
      body: `Your "${doc.type}" has been verified by HR.`,
    },
  }[event] || { title: '📎 Onboarding Update', body: 'Onboarding document updated.' };

  return safeNotify(
    recipientId,
    {
      title: eventCopy.title,
      body: eventCopy.body,
      data: {
        type: 'onboarding',
        action: `document-${event}`,
        onboardingId: onboarding._id.toString(),
        documentId: doc._id.toString(),
        documentType: doc.type,
      },
    },
    'OnboardingDocument'
  );
}

/**
 * Notify the employee that their onboarding is fully complete.
 * Called from `Onboarding.recomputeStatus()` → controller when
 * status transitions to 'completed'.
 */
async function notifyOnboardingCompleted(employeeId, onboarding) {
  return safeNotify(
    employeeId,
    {
      title: '🏁 Onboarding Complete',
      body: 'Welcome aboard! All your onboarding steps are done. 🎉',
      data: {
        type: 'onboarding',
        action: 'completed',
        onboardingId: onboarding._id.toString(),
        completedAt: (onboarding.completedAt || new Date()).toISOString(),
      },
    },
    'OnboardingCompleted'
  );
}

/**
 * Notify the employee that onboarding was cancelled.
 */
async function notifyOnboardingCancelled(employeeId, onboarding) {
  return safeNotify(
    employeeId,
    {
      title: '⚠️ Onboarding Cancelled',
      body: 'Your onboarding process has been cancelled. Contact HR if this was unexpected.',
      data: {
        type: 'onboarding',
        action: 'cancelled',
        onboardingId: onboarding._id.toString(),
      },
    },
    'OnboardingCancelled'
  );
}

module.exports = {
  // tasks
  notifyTaskAssigned,
  notifyTaskUpdated,
  notifyTaskCompleted,
  notifyTaskComment,
  // onboarding
  notifyOnboardingMilestone,
  notifyOnboardingDocument,
  notifyOnboardingCompleted,
  notifyOnboardingCancelled,
};
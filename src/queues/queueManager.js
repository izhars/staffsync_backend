// src/queues/queueManager.js
const { Queue, Worker } = require('bullmq');
const { getRedisConfig, isRedisAvailable } = require('../config/redis');

let emailQueue = null;
let notificationQueue = null;
let emailWorker = null;
let notificationWorker = null;
let isInitialized = false;

// Job processors
const processEmailJob = async (job) => {
  const { to, subject, html, text, from } = job.data;
  const emailService = require('../services/emailService');
  // Send via existing emailService transporter
  const transporter = emailService.getTransporter ? emailService.getTransporter() : null;
  if (!transporter) {
    console.warn('[Queue:Email] Email transporter not configured');
    return;
  }

  await transporter.sendMail({
    from: from || emailService.getFromAddress?.() || process.env.EMAIL_FROM,
    to,
    subject,
    html,
    text,
  });
  console.log(`[Queue:Email] Successfully delivered email to ${to}`);
};

const processNotificationJob = async (job) => {
  const { userId, payload } = job.data;
  const notificationService = require('../firebase/notificationService');
  if (notificationService?.sendNotification) {
    await notificationService.sendNotification(userId, payload);
  }
};

const initQueues = () => {
  if (isInitialized) return;

  const redisConfig = getRedisConfig();

  if (isRedisAvailable()) {
    try {
      const connection = typeof redisConfig === 'string'
        ? { url: redisConfig }
        : {
            host: redisConfig.host,
            port: redisConfig.port,
            password: redisConfig.password,
            maxRetriesPerRequest: null, // Required by BullMQ
          };

      // 1. Email Queue & Worker
      emailQueue = new Queue('email-queue', {
        connection,
        defaultJobOptions: {
          attempts: 3,
          backoff: { type: 'exponential', delay: 2000 },
          removeOnComplete: 100,
          removeOnFail: 500,
        },
      });

      emailWorker = new Worker('email-queue', processEmailJob, { connection });
      emailWorker.on('failed', (job, err) => {
        console.error(`[Queue:Email] Job ${job?.id} failed:`, err.message);
      });

      // 2. Notification Queue & Worker
      notificationQueue = new Queue('notification-queue', {
        connection,
        defaultJobOptions: {
          attempts: 3,
          backoff: { type: 'exponential', delay: 1000 },
          removeOnComplete: 100,
          removeOnFail: 500,
        },
      });

      notificationWorker = new Worker('notification-queue', processNotificationJob, { connection });
      notificationWorker.on('failed', (job, err) => {
        console.error(`[Queue:Notification] Job ${job?.id} failed:`, err.message);
      });

      console.log('✅ BullMQ distributed worker queues initialized with Redis backend');
    } catch (err) {
      console.warn('⚠️ BullMQ Redis initialization failed, using in-process async queue dispatcher:', err.message);
    }
  }

  isInitialized = true;
};

/**
 * Dispatch an email job asynchronously.
 * Uses BullMQ when Redis is available, or asynchronous background promise when offline.
 */
const addEmailJob = async (data, options = {}) => {
  if (emailQueue && isRedisAvailable()) {
    try {
      return await emailQueue.add('send-email', data, options);
    } catch (err) {
      console.warn('[Queue] Enqueue email failed, dispatching in-process:', err.message);
    }
  }

  // Graceful in-process background execution
  setImmediate(async () => {
    try {
      await processEmailJob({ data });
    } catch (err) {
      console.error('[InProcess:Email] Failed to process email:', err.message);
    }
  });

  return { id: `in-proc-${Date.now()}`, data };
};

/**
 * Dispatch a notification job asynchronously.
 */
const addNotificationJob = async (data, options = {}) => {
  if (notificationQueue && isRedisAvailable()) {
    try {
      return await notificationQueue.add('send-notification', data, options);
    } catch (err) {
      console.warn('[Queue] Enqueue notification failed, dispatching in-process:', err.message);
    }
  }

  setImmediate(async () => {
    try {
      await processNotificationJob({ data });
    } catch (err) {
      console.error('[InProcess:Notification] Failed to process notification:', err.message);
    }
  });

  return { id: `in-proc-${Date.now()}`, data };
};

module.exports = {
  initQueues,
  addEmailJob,
  addNotificationJob,
};

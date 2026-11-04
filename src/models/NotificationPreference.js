// models/NotificationPreference.js  — single source of truth for push preferences
const mongoose = require('mongoose');

const CATEGORY_KEYS = [
  'attendance', 'leave', 'payroll', 'announcements', 'tasks', 'expenses', 'assets',
  'celebrations', 'security', 'messages', 'calls', 'employeeInteractions',
  'scheduleUpdates', 'onboarding',
];

// notification `type` -> preference category. Types not listed are always delivered.
const TYPE_TO_CATEGORY = Object.freeze({
  incoming_call: 'calls',
  call_accepted: 'calls',
  call_declined: 'calls',
  call_ended: 'calls',
  call_missed: 'calls',
  call_action_complete: 'calls',
  call: 'calls',
  message: 'messages',
  employee_interaction: 'employeeInteractions',
  schedule_update: 'scheduleUpdates',
  attendance: 'attendance',
  leave: 'leave',
  leave_update: 'leave',
  expense: 'expenses',
  payroll: 'payroll',
  task: 'tasks',
  asset: 'assets',
  announcement: 'announcements',
  celebration: 'celebrations',
  security: 'security',
  onboarding: 'onboarding',
});

const defaultCategories = () =>
  CATEGORY_KEYS.reduce((acc, key) => ({ ...acc, [key]: true }), {});

const categoriesFor = (categories) => {
  const stored = categories instanceof Map ? Object.fromEntries(categories) : categories || {};
  return { ...defaultCategories(), ...stored };
};

const isInQuietHours = (quietHours, now = new Date()) => {
  if (!quietHours || !quietHours.enabled) return false;

  const toMinutes = (hhmm) => {
    const [h, m] = String(hhmm).split(':').map(Number);
    return h * 60 + m;
  };

  let current;
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: quietHours.timezone || 'UTC',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(now);
    const get = (t) => Number(parts.find((p) => p.type === t)?.value ?? 0);
    current = (get('hour') % 24) * 60 + get('minute');
  } catch {
    current = now.getUTCHours() * 60 + now.getUTCMinutes();
  }

  const start = toMinutes(quietHours.start || '22:00');
  const end = toMinutes(quietHours.end || '07:00');
  if (start === end) return false;
  return start < end ? current >= start && current < end : current >= start || current < end;
};

/** Returns a block reason string, or null if push is allowed. */
const blockReason = (preference, type, { urgent = false, now = new Date() } = {}) => {
  if (!preference) return null;
  if (preference.pushEnabled === false) return 'push_disabled';

  const category = TYPE_TO_CATEGORY[type];
  if (category && categoriesFor(preference.categories)[category] === false) {
    return `${category}_disabled`;
  }
  if (!urgent && isInQuietHours(preference.quietHours, now)) return 'quiet_hours';
  return null;
};

const hhmm = (label) => ({
  type: String,
  match: [/^([01]\d|2[0-3]):[0-5]\d$/, `${label} must be HH:mm`],
});

const quietHoursSchema = new mongoose.Schema(
  {
    enabled: { type: Boolean, default: false },
    start: { ...hhmm('start'), default: '22:00' },
    end: { ...hhmm('end'), default: '07:00' },
    timezone: { type: String, default: 'Asia/Kolkata' },
  },
  { _id: false }
);

const securitySchema = new mongoose.Schema(
  {
    twoFactorEnabled: { type: Boolean, default: false }, // default OFF
    twoFactorMethod: { type: String, enum: ['email'], default: 'email' },
    twoFactorEnabledAt: { type: Date, default: null },
    twoFactorLastVerifiedAt: { type: Date, default: null },
  },
  { _id: false }
);

const schema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true, // unique already creates the index
    },
    pushEnabled: { type: Boolean, default: true },
    categories: { type: Map, of: Boolean, default: defaultCategories },
    quietHours: { type: quietHoursSchema, default: () => ({}) },
    security: { type: securitySchema, default: () => ({}) },
  },
  { timestamps: true }
);

schema.methods.getCategories = function () {
  return categoriesFor(this.categories);
};

schema.statics.getOrCreateForUser = async function (userId) {
  const existing = await this.findOne({ user: userId });
  if (existing) return existing;
  try {
    return await this.create({ user: userId });
  } catch (err) {
    if (err?.code !== 11000) throw err; // lost the race; return the winner
    return this.findOne({ user: userId });
  }
};

schema.statics.isTwoFactorEnabled = async function (userId) {
  const pref = await this.findOne({ user: userId }).select('security').lean();
  return !!pref?.security?.twoFactorEnabled;
};

module.exports = mongoose.model('NotificationPreference', schema);
Object.assign(module.exports, {
  CATEGORY_KEYS,
  TYPE_TO_CATEGORY,
  defaultCategories,
  categoriesFor,
  isInQuietHours,
  blockReason,
});
// models/NotificationPreference.js  — single source of truth for push preferences
const mongoose = require('mongoose');

const CATEGORY_KEYS = [
  'attendance', 'leave', 'payroll', 'announcements', 'tasks', 'expenses', 'assets',
  'celebrations', 'security', 'messages', 'calls', 'employeeInteractions',
  'scheduleUpdates', 'onboarding', 'tickets', 'polls',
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
  calls: 'calls',

  message: 'messages',
  messages: 'messages',
  chat: 'messages',
  chat_message: 'messages',
  new_message: 'messages',

  employee_interaction: 'employeeInteractions',
  employee_interactions: 'employeeInteractions',
  employeeinteraction: 'employeeInteractions',
  employeeinteractions: 'employeeInteractions',

  schedule_update: 'scheduleUpdates',
  schedule_updates: 'scheduleUpdates',
  scheduleupdate: 'scheduleUpdates',
  scheduleupdates: 'scheduleUpdates',

  attendance: 'attendance',

  leave: 'leave',
  leave_update: 'leave',
  leaves: 'leave',

  expense: 'expenses',
  expenses: 'expenses',

  payroll: 'payroll',

  task: 'tasks',
  tasks: 'tasks',

  asset: 'assets',
  assets: 'assets',

  announcement: 'announcements',
  announcements: 'announcements',

  celebration: 'celebrations',
  celebrations: 'celebrations',
  birthday: 'celebrations',
  work_anniversary: 'celebrations',
  marriage_anniversary: 'celebrations',

  holiday: 'announcements',
  holidays: 'announcements',

  security: 'security',
  onboarding: 'onboarding',

  ticket: 'tickets',
  tickets: 'tickets',

  poll: 'polls',
  polls: 'polls',
});

const resolveCategory = (type) => {
  if (!type) return null;
  const key = String(type).trim().toLowerCase();
  if (TYPE_TO_CATEGORY[key]) return TYPE_TO_CATEGORY[key];
  const matchedKey = CATEGORY_KEYS.find((k) => k.toLowerCase() === key);
  return matchedKey || null;
};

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

  const category = resolveCategory(type);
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
    organization: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      index: true,
    },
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
  resolveCategory,
});
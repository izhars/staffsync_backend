// src/config/cors.js
const PRIVATE_LAN_ORIGIN_RE =
  /^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(:\d+)?$/i;

const EXACT_PRODUCTION_ORIGINS = [
  'https://staffsync-pwa.amplify.app',
];

const extraOrigins = String(process.env.CORS_ORIGINS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const allowedOrigins = [
  'http://localhost:3000',
  'http://localhost:3001',
  'http://localhost:3002',
  'http://localhost:3005',
  'http://localhost:5173', // Vite
  'http://localhost:8080',
  ...EXACT_PRODUCTION_ORIGINS,
  process.env.CLIENT_URL,
  process.env.FRONTEND_URL,
  ...extraOrigins,
].filter(Boolean);

const isAllowedOrigin = (origin) => {
  if (!origin) return true;
  if (allowedOrigins.includes(origin)) return true;
  if (PRIVATE_LAN_ORIGIN_RE.test(origin)) return true;
  return false;
};

const corsOptions = {
  origin: (origin, callback) => {
    if (isAllowedOrigin(origin)) return callback(null, true);
    const err = new Error('Not allowed by CORS');
    err.statusCode = 403;
    err.status = 'fail';
    callback(err);
  },
  credentials: true,
  allowedHeaders: [
    'Content-Type',
    'Authorization',
    'X-Requested-With',
    'X-CSRF-Token',
    'x-organization-code',
    'device-id',
    'Idempotency-Key',
  ],
};

module.exports = { corsOptions, allowedOrigins, isAllowedOrigin };
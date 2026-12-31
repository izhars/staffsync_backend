// src/config/cors.js
const PRIVATE_LAN_ORIGIN_RE =
  /^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(:\d+)?$/i;

const TRYCLOUDFLARE_RE = /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/i;
const AMPLIFY_RE = /^https:\/\/([a-z0-9-]+\.)*(amplifyapp\.com|amplify\.app)$/i;

const extraOrigins = String(process.env.CORS_ORIGINS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const allowedOrigins = [
  'http://localhost:3000',
  'http://localhost:3001',
  'http://localhost:3002',
  'http://localhost:5173', // Vite
  'http://localhost:8080',
  process.env.CLIENT_URL,
  process.env.FRONTEND_URL,
  ...extraOrigins,
].filter(Boolean);

const isAllowedOrigin = (origin) => {
  if (!origin) return true;
  if (allowedOrigins.includes(origin)) return true;
  if (PRIVATE_LAN_ORIGIN_RE.test(origin)) return true;
  if (TRYCLOUDFLARE_RE.test(origin)) return true;
  if (AMPLIFY_RE.test(origin)) return true;
  return false;
};

const corsOptions = {
  origin: (origin, callback) => {
    if (isAllowedOrigin(origin)) return callback(null, true);
    callback(new Error('Not allowed by CORS'));
  },
  credentials: true,
};

module.exports = { corsOptions, allowedOrigins, isAllowedOrigin };
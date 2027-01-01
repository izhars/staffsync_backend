// src/middleware/csrf.js
const crypto = require('crypto');
const { parseCookies } = require('../utils/authCookies');

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const CSRF_EXEMPT_PREFIXES = [
  '/auth/login',
  '/auth/register',
  '/auth/forgot-password',
  '/auth/reset-password',
  '/auth/2fa',
  '/auth/refresh-token',
];

function csrfProtection(req, res, next) {
  if (SAFE_METHODS.has(req.method)) return next();

  const reqPath = req.path || '';
  if (CSRF_EXEMPT_PREFIXES.some((p) => reqPath.startsWith(p))) {
    return next();
  }

  // Only enforce CSRF when request relies on HttpOnly cookie auth (not Bearer header)
  const hasBearer =
    req.headers.authorization && req.headers.authorization.startsWith('Bearer ');
  if (hasBearer) return next();

  const cookies = parseCookies(req);
  if (!cookies.staffsync_token) return next();

  const cookieToken = cookies.staffsync_csrf;
  const headerToken = req.headers['x-csrf-token'];

  if (
    !cookieToken ||
    !headerToken ||
    typeof headerToken !== 'string' ||
    cookieToken.length !== headerToken.length
  ) {
    return res.status(403).json({
      success: false,
      code: 'CSRF_TOKEN_INVALID',
      message: 'Missing or invalid CSRF token',
    });
  }

  const a = Buffer.from(cookieToken, 'utf8');
  const b = Buffer.from(headerToken, 'utf8');
  if (!crypto.timingSafeEqual(a, b)) {
    return res.status(403).json({
      success: false,
      code: 'CSRF_TOKEN_INVALID',
      message: 'Invalid CSRF token',
    });
  }

  return next();
}

module.exports = csrfProtection;

// src/utils/authCookies.js
const crypto = require('crypto');

function parseCookies(req) {
  const header = req?.headers?.cookie;
  if (!header) return {};
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) {
      try {
        out[k] = decodeURIComponent(v);
      } catch {
        out[k] = v;
      }
    }
  }
  return out;
}

function isHttpsRequest(req) {
  return Boolean(
    req?.secure ||
      String(req?.headers?.['x-forwarded-proto'] || '')
        .toLowerCase()
        .includes('https')
  );
}

function setAuthCookies(res, req, { accessToken, refreshToken } = {}) {
  const secure = isHttpsRequest(req);
  const csrfToken = crypto.randomBytes(32).toString('hex');

  if (accessToken) {
    res.cookie('staffsync_token', accessToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure,
      path: '/',
      maxAge: 24 * 60 * 60 * 1000,
    });
  }

  if (refreshToken) {
    res.cookie('staffsync_refresh', refreshToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure,
      path: '/api/auth',
      maxAge: 30 * 24 * 60 * 60 * 1000,
    });
  }

  res.cookie('staffsync_csrf', csrfToken, {
    httpOnly: false,
    sameSite: 'lax',
    secure,
    path: '/',
    maxAge: 30 * 24 * 60 * 60 * 1000,
  });

  return csrfToken;
}

function clearAuthCookies(res, req) {
  const secure = isHttpsRequest(req);
  res.clearCookie('staffsync_token', { httpOnly: true, sameSite: 'lax', secure, path: '/' });
  res.clearCookie('staffsync_refresh', { httpOnly: true, sameSite: 'lax', secure, path: '/api/auth' });
  res.clearCookie('staffsync_csrf', { httpOnly: false, sameSite: 'lax', secure, path: '/' });
}

module.exports = { parseCookies, setAuthCookies, clearAuthCookies };

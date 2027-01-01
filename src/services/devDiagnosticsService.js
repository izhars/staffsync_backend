// src/services/devDiagnosticsService.js
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const User = require('../models/User');
const Session = require('../models/Session');
// Removed eager Supabase import; loaded lazily only if DB_PROVIDER=supabase

const pkg = (() => {
  try {
    return require(path.join(__dirname, '..', '..', 'package.json'));
  } catch {
    return { name: 'staffsync', version: '1.0.0' };
  }
})();

// ────────────────────────────────────────────────────────────────
// In-Memory Telemetry Store (bounded buffers — zero leak)
// ────────────────────────────────────────────────────────────────
const MAX_RECENT_ERRORS = 200;
const MAX_ROUTE_METRICS = 500;

const state = {
  startedAt: new Date().toISOString(),
  totalRequests: 0,
  failedRequests: 0,
  routeMetrics: new Map(), // key: "METHOD /path" -> { count, errorCount, totalDurationMs, lastStatus, lastTested }
  recentErrors: [], // newest first
  errorFrequency: new Map(), // key: "METHOD|endpoint|statusCode|message" -> count
  lastDbCheck: {
    status: 'unknown',
    latencyMs: null,
    checkedAt: null,
    errors: [],
  },
};

const normalizeMetricPath = (rawUrl = '/') => {
  const clean = String(rawUrl).split('?')[0];
  // Normalize 24-char ObjectIds and UUIDs into :id placeholders for stable grouping
  return clean
    .replace(/\/[0-9a-fA-F]{24}(?=\/|$)/g, '/:id')
    .replace(/\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?=\/|$)/gi, '/:uuid');
};

const recordRequestTelemetry = ({ method, url, statusCode, durationMs }) => {
  if (!url || String(url).startsWith('/api/dev')) {
    // Track overall counts cleanly; avoid self-telemetry skewing avg response time on diagnostic polling
    state.totalRequests += 1;
    if (statusCode >= 400) state.failedRequests += 1;
    return;
  }

  state.totalRequests += 1;
  if (statusCode >= 400) state.failedRequests += 1;

  const normPath = normalizeMetricPath(url);
  const key = `${String(method).toUpperCase()} ${normPath}`;

  if (!state.routeMetrics.has(key) && state.routeMetrics.size >= MAX_ROUTE_METRICS) {
    const firstKey = state.routeMetrics.keys().next().value;
    if (firstKey) state.routeMetrics.delete(firstKey);
  }

  const prev = state.routeMetrics.get(key) || {
    method: String(method).toUpperCase(),
    path: normPath,
    count: 0,
    errorCount: 0,
    totalDurationMs: 0,
    lastStatus: null,
    lastTested: null,
  };

  prev.count += 1;
  if (statusCode >= 400) prev.errorCount += 1;
  prev.totalDurationMs += Number(durationMs) || 0;
  prev.lastStatus = statusCode;
  prev.lastTested = new Date().toISOString();

  state.routeMetrics.set(key, prev);
};

const recordServerError = ({ err, req, statusCode, message }) => {
  const method = req?.method || 'UNKNOWN';
  const endpoint = (req?.originalUrl || req?.url || '/unknown').split('?')[0];
  const code = Number(statusCode) || 500;
  const errMsg = String(message || err?.message || 'Unknown server error');
  const freqKey = `${method}|${endpoint}|${code}|${errMsg}`;

  const nextFreq = (state.errorFrequency.get(freqKey) || 0) + 1;
  state.errorFrequency.set(freqKey, nextFreq);

  const isDev = process.env.NODE_ENV === 'development';
  const entry = {
    id: req?.id || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    requestId: req?.id || null,
    method,
    endpoint,
    statusCode: code,
    message: errMsg,
    errorCode: err?.code || null,
    timestamp: new Date().toISOString(),
    frequency: nextFreq,
    stack: isDev ? (err?.stack || null) : undefined,
  };

  state.recentErrors.unshift(entry);
  if (state.recentErrors.length > MAX_RECENT_ERRORS) {
    state.recentErrors.length = MAX_RECENT_ERRORS;
  }
};

const clearDiagnosticsLogs = () => {
  const clearedErrors = state.recentErrors.length;
  state.recentErrors = [];
  state.errorFrequency.clear();
  state.lastDbCheck.errors = [];
  return { clearedErrors };
};

// ────────────────────────────────────────────────────────────────
// A. System Health
// ────────────────────────────────────────────────────────────────
const sampleCpuUsagePercent = () =>
  new Promise((resolve) => {
    const snap = () => {
      const cpus = os.cpus() || [];
      let idle = 0;
      let total = 0;
      for (const cpu of cpus) {
        for (const type of Object.keys(cpu.times)) {
          total += cpu.times[type];
        }
        idle += cpu.times.idle;
      }
      return { idle, total, cores: cpus.length };
    };

    const start = snap();
    setTimeout(() => {
      const end = snap();
      const idleDiff = end.idle - start.idle;
      const totalDiff = end.total - start.total;
      const usage = totalDiff > 0 ? Math.round(((1 - idleDiff / totalDiff) * 100) * 10) / 10 : 0;
      resolve({ percent: Math.max(0, Math.min(100, usage)), cores: end.cores });
    }, 100);
  });

const getSystemHealth = async () => {
  const mem = process.memoryUsage();
  const totalSysMem = os.totalmem();
  const freeSysMem = os.freemem();
  const usedSysMem = totalSysMem - freeSysMem;
  const cpu = await sampleCpuUsagePercent();

  const metricsValues = Array.from(state.routeMetrics.values());
  const totalTrackedHits = metricsValues.reduce((s, m) => s + m.count, 0);
  const totalTrackedMs = metricsValues.reduce((s, m) => s + m.totalDurationMs, 0);
  const avgResponseTimeMs =
    totalTrackedHits > 0 ? Math.round((totalTrackedMs / totalTrackedHits) * 10) / 10 : 0;

  return {
    status: 'healthy',
    uptimeSeconds: Math.floor(process.uptime()),
    startedAt: state.startedAt,
    timestamp: new Date().toISOString(),
    environment: process.env.NODE_ENV || 'development',
    nodeVersion: process.version,
    platform: `${os.type()} ${os.release()} (${os.arch()})`,
    appVersion: pkg.version || '1.0.0',
    appName: pkg.name || 'staffsync',
    cpu: {
      usagePercent: cpu.percent,
      cores: cpu.cores,
      loadAverage: os.loadavg(),
    },
    memory: {
      heapUsedBytes: mem.heapUsed,
      heapTotalBytes: mem.heapTotal,
      rssBytes: mem.rss,
      externalBytes: mem.external,
      heapUsedMb: Math.round((mem.heapUsed / (1024 * 1024)) * 10) / 10,
      heapTotalMb: Math.round((mem.heapTotal / (1024 * 1024)) * 10) / 10,
      rssMb: Math.round((mem.rss / (1024 * 1024)) * 10) / 10,
      systemTotalMb: Math.round(totalSysMem / (1024 * 1024)),
      systemFreeMb: Math.round(freeSysMem / (1024 * 1024)),
      systemUsedMb: Math.round(usedSysMem / (1024 * 1024)),
      systemUsedPercent: Math.round((usedSysMem / totalSysMem) * 1000) / 10,
    },
    telemetry: {
      totalRequests: state.totalRequests,
      failedRequests: state.failedRequests,
      avgResponseTimeMs,
      recentErrorCount: state.recentErrors.length,
    },
  };
};

// ────────────────────────────────────────────────────────────────
// B. Database Diagnostics
// ────────────────────────────────────────────────────────────────
const getDatabaseDiagnostics = async () => {
  const provider = (process.env.DB_PROVIDER || 'mongodb').toLowerCase();
  const start = Date.now();
  const checkedAt = new Date().toISOString();

  if (provider === 'supabase') {
    try {
      const { getSupabaseClient, SUPABASE_BUCKET } = require('../config/supabase');
      const client = getSupabaseClient();
      const { error: dbErr } = await client.from('users').select('id').limit(1);
      if (dbErr) throw new Error(dbErr.message);

      const { data: buckets, error: stErr } = await client.storage.listBuckets();
      if (stErr) throw new Error(`Storage error: ${stErr.message}`);

      const latencyMs = Date.now() - start;
      state.lastDbCheck = {
        status: 'connected',
        latencyMs,
        checkedAt,
        errors: state.lastDbCheck.errors,
      };

      return {
        provider: 'Supabase PostgreSQL',
        status: 'connected',
        connectionState: 'active',
        databaseName: 'Supabase PostgreSQL (public schema)',
        storageBucket: SUPABASE_BUCKET,
        storageBucketsCount: Array.isArray(buckets) ? buckets.length : 0,
        latencyMs,
        lastSuccessfulCheck: checkedAt,
        errors: state.lastDbCheck.errors,
      };
    } catch (err) {
      const latencyMs = Date.now() - start;
      state.lastDbCheck.errors = [
        { message: err.message, timestamp: checkedAt },
        ...state.lastDbCheck.errors.slice(0, 19),
      ];
      return {
        provider: 'Supabase PostgreSQL',
        status: 'error',
        connectionState: 'error',
        databaseName: 'Supabase PostgreSQL',
        latencyMs,
        lastSuccessfulCheck: state.lastDbCheck.checkedAt,
        errors: state.lastDbCheck.errors,
      };
    }
  }

  // MongoDB fallback
  const readyStates = { 0: 'disconnected', 1: 'connected', 2: 'connecting', 3: 'disconnecting' };
  const readyState = mongoose.connection.readyState;
  try {
    if (readyState !== 1) throw new Error(`MongoDB state is ${readyStates[readyState] || readyState}`);
    await mongoose.connection.db.admin().ping();
    const latencyMs = Date.now() - start;
    state.lastDbCheck = {
      status: 'connected',
      latencyMs,
      checkedAt,
      errors: state.lastDbCheck.errors,
    };
    return {
      provider: 'MongoDB',
      status: 'connected',
      connectionState: readyStates[readyState] || 'connected',
      databaseName: mongoose.connection.name || 'mongodb',
      latencyMs,
      lastSuccessfulCheck: checkedAt,
      errors: state.lastDbCheck.errors,
    };
  } catch (err) {
    const latencyMs = Date.now() - start;
    state.lastDbCheck.errors = [
      { message: err.message, timestamp: checkedAt },
      ...state.lastDbCheck.errors.slice(0, 19),
    ];
    return {
      provider: 'MongoDB',
      status: 'error',
      connectionState: readyStates[readyState] || 'disconnected',
      databaseName: mongoose.connection.name || 'mongodb',
      latencyMs,
      lastSuccessfulCheck: state.lastDbCheck.checkedAt,
      errors: state.lastDbCheck.errors,
    };
  }
};

// ────────────────────────────────────────────────────────────────
// C. Express Route Introspection (API Registry)
// ────────────────────────────────────────────────────────────────
const cleanRegexPath = (regexp) => {
  if (!regexp || !regexp.source) return '';
  let src = regexp.source
    .replace('\\/?(?=\\/|$)', '')
    .replace('^\\/', '/')
    .replace('^', '')
    .replace('\\/?$', '')
    .replace('$', '')
    .replace(/\\\//g, '/');
  if (src === '/' || src === '') return '';
  if (!src.startsWith('/')) src = '/' + src;
  return src;
};

const describeMiddlewareStack = (stack = []) =>
  stack
    .map((layer) => layer.name)
    .filter((n) => n && n !== '<anonymous>' && n !== 'bound dispatch');

const extractRegisteredRoutes = (app) => {
  const routes = [];
  const seen = new Set();

  const walk = (stack, prefix = '', inheritedMiddleware = []) => {
    if (!Array.isArray(stack)) return;

    const routerMiddlewares = [...inheritedMiddleware];
    for (const layer of stack) {
      if (layer.route) {
        const routePaths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
        const STANDARD_HTTP_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD']);
        const methods = layer.route.methods?._all
          ? []
          : Object.keys(layer.route.methods || {})
              .filter((m) => layer.route.methods[m] && STANDARD_HTTP_METHODS.has(m.toUpperCase()))
              .map((m) => m.toUpperCase());

        const routeMw = describeMiddlewareStack(layer.route.stack || []);
        const combinedMw = Array.from(new Set([...routerMiddlewares, ...routeMw]));
        const authRequired = combinedMw.some((m) =>
          ['protect', 'authorize', 'hrAdminAndAbove', 'managerAndAbove', 'superAdminOnly', 'platformSuperAdminOnly'].includes(m)
        );

        for (const p of routePaths) {
          if (p === '*') continue;
          const fullPath = (prefix + (p === '/' ? '' : p)).replace(/\/+/g, '/') || '/';
          for (const method of methods) {
            const key = `${method} ${fullPath}`;
            if (seen.has(key)) continue;
            seen.add(key);

            const metric = state.routeMetrics.get(key) || state.routeMetrics.get(`${method} ${normalizeMetricPath(fullPath)}`);
            const avgResponseTimeMs =
              metric && metric.count > 0
                ? Math.round((metric.totalDurationMs / metric.count) * 10) / 10
                : null;

            routes.push({
              method,
              path: fullPath,
              authRequired,
              middleware: combinedMw,
              requestCount: metric?.count || 0,
              errorCount: metric?.errorCount || 0,
              lastStatus: metric?.lastStatus || null,
              status:
                metric?.lastStatus == null
                  ? 'untested'
                  : metric.lastStatus >= 500
                  ? 'failing'
                  : metric.lastStatus >= 400
                  ? 'warning'
                  : 'ok',
              avgResponseTimeMs,
              lastTested: metric?.lastTested || null,
            });
          }
        }
      } else if (layer.name === 'router' && layer.handle?.stack) {
        const sub = cleanRegexPath(layer.regexp);
        walk(layer.handle.stack, prefix + sub, routerMiddlewares);
      } else if (layer.name && !['expressInit', 'query'].includes(layer.name)) {
        if (!routerMiddlewares.includes(layer.name)) {
          routerMiddlewares.push(layer.name);
        }
      }
    }
  };

  if (app?._router?.stack) {
    walk(app._router.stack, '', []);
  }

  return routes.sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method));
};

// ────────────────────────────────────────────────────────────────
// D. Allowlisted API Tester (SSRF-safe)
// ────────────────────────────────────────────────────────────────
const ALLOWED_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
const BLOCKED_TEST_PREFIXES = ['/api/dev/api-test'];
const STRIPPED_HEADERS = new Set(['host', 'connection', 'content-length', 'transfer-encoding', 'cookie']);

const matchRoutePattern = (pattern, actualPath) => {
  const pParts = pattern.split('/').filter(Boolean);
  const aParts = actualPath.split('/').filter(Boolean);
  if (pParts.length !== aParts.length) return false;
  return pParts.every((seg, idx) => seg.startsWith(':') || seg === aParts[idx]);
};

const executeAllowlistedApiTest = async (req, { method, path: rawPath, query, headers, body }) => {
  const upperMethod = String(method || 'GET').toUpperCase();
  if (!ALLOWED_METHODS.includes(upperMethod)) {
    throw Object.assign(new Error(`Invalid HTTP method: ${upperMethod}`), { statusCode: 400 });
  }

  // Strictly block mutations in non-development environments
  if (process.env.NODE_ENV !== 'development' && upperMethod !== 'GET') {
    throw Object.assign(
      new Error('Mutating requests in API Explorer are restricted to development mode'),
      { statusCode: 403 }
    );
  }

  const candidatePath = String(rawPath || '').trim();
  if (
    !candidatePath.startsWith('/api/') ||
    candidatePath.includes('://') ||
    candidatePath.startsWith('//') ||
    candidatePath.includes('..') ||
    candidatePath.includes('@') ||
    candidatePath.includes('\\')
  ) {
    throw Object.assign(
      new Error('Only relative registered /api/... endpoints are allowed'),
      { statusCode: 400 }
    );
  }

  const cleanPath = candidatePath.split('?')[0];
  if (BLOCKED_TEST_PREFIXES.some((p) => cleanPath.startsWith(p))) {
    throw Object.assign(new Error('Recursive invocation of /api/dev/api-test is not permitted'), {
      statusCode: 400,
    });
  }

  const registered = extractRegisteredRoutes(req.app);
  const isRegistered = registered.some(
    (r) => r.method === upperMethod && matchRoutePattern(r.path, cleanPath)
  );
  if (!isRegistered) {
    throw Object.assign(
      new Error(`Endpoint "${upperMethod} ${cleanPath}" is not in the registered API allowlist`),
      { statusCode: 403 }
    );
  }

  // Build query string safely
  const searchParams = new URLSearchParams();
  if (query && typeof query === 'object' && !Array.isArray(query)) {
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && v !== '') {
        searchParams.append(String(k), String(v));
      }
    }
  }
  const qs = searchParams.toString();

  // Strictly loop back only to this running Express server's local port
  const localPort = req.socket?.localPort || process.env.PORT || 7000;
  const targetUrl = `http://127.0.0.1:${localPort}${cleanPath}${qs ? `?${qs}` : ''}`;

  const safeHeaders = {
    Accept: 'application/json',
  };
  if (req.headers.authorization) {
    safeHeaders.Authorization = req.headers.authorization;
  }
  if (req.headers['x-organization-code']) {
    safeHeaders['x-organization-code'] = req.headers['x-organization-code'];
  }
  if (headers && typeof headers === 'object' && !Array.isArray(headers)) {
    for (const [k, v] of Object.entries(headers)) {
      const lk = String(k).toLowerCase().trim();
      if (!lk || STRIPPED_HEADERS.has(lk)) continue;
      safeHeaders[k] = String(v);
    }
  }

  const fetchOpts = {
    method: upperMethod,
    headers: safeHeaders,
  };

  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(upperMethod) && body !== undefined && body !== null) {
    safeHeaders['Content-Type'] = safeHeaders['Content-Type'] || 'application/json';
    fetchOpts.body = typeof body === 'string' ? body : JSON.stringify(body);
  }

  const startedAt = Date.now();
  const response = await fetch(targetUrl, fetchOpts);
  const executionTimeMs = Date.now() - startedAt;

  const respHeaders = {};
  response.headers.forEach((val, key) => {
    respHeaders[key] = val;
  });

  const text = await response.text();
  let parsedBody = text;
  try {
    parsedBody = text ? JSON.parse(text) : null;
  } catch {
    // non-JSON response kept as text
  }

  // Update registry telemetry for this tested endpoint
  recordRequestTelemetry({
    method: upperMethod,
    url: cleanPath,
    statusCode: response.status,
    durationMs: executionTimeMs,
  });

  return {
    request: {
      method: upperMethod,
      path: cleanPath,
      query: Object.fromEntries(searchParams.entries()),
    },
    status: response.status,
    statusText: response.statusText,
    executionTimeMs,
    headers: respHeaders,
    body: parsedBody,
  };
};

// ────────────────────────────────────────────────────────────────
// E. Recent Errors
// ────────────────────────────────────────────────────────────────
const getRecentErrors = ({ search, method, statusCode, limit = 100 } = {}) => {
  const isDev = process.env.NODE_ENV === 'development';
  let list = state.recentErrors;

  if (method) {
    const m = String(method).toUpperCase();
    list = list.filter((e) => e.method === m);
  }
  if (statusCode) {
    const code = Number(statusCode);
    if (!Number.isNaN(code)) list = list.filter((e) => e.statusCode === code);
  }
  if (search && String(search).trim()) {
    const q = String(search).toLowerCase();
    list = list.filter(
      (e) =>
        e.message.toLowerCase().includes(q) ||
        e.endpoint.toLowerCase().includes(q) ||
        String(e.requestId || '').toLowerCase().includes(q)
    );
  }

  return list.slice(0, Math.min(200, Number(limit) || 100)).map((e) => ({
    ...e,
    stack: isDev ? e.stack : undefined,
  }));
};

// ────────────────────────────────────────────────────────────────
// F. Authentication Diagnostics (Redacted — NEVER leaks tokens/secrets)
// ────────────────────────────────────────────────────────────────
const getAuthDiagnostics = async (req) => {
  let tokenValid = false;
  let expiresAt = null;
  let issuedAt = null;
  let sessionId = null;

  const authHeader = req.headers.authorization || '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;

  if (bearerToken && process.env.JWT_SECRET) {
    try {
      const decoded = jwt.verify(bearerToken, process.env.JWT_SECRET);
      tokenValid = true;
      if (decoded.exp) expiresAt = new Date(decoded.exp * 1000).toISOString();
      if (decoded.iat) issuedAt = new Date(decoded.iat * 1000).toISOString();
      sessionId = decoded.sessionId || null;
    } catch {
      tokenValid = false;
    }
  }

  let sessionStatus = 'stateless_or_missing';
  let sessionExpiresAt = null;
  if (sessionId && req.user?._id) {
    const session = await Session.findOne({ user: req.user._id, sessionId }).lean();
    if (!session) {
      sessionStatus = 'not_found';
    } else if (session.revokedAt) {
      sessionStatus = 'revoked';
    } else if (session.expiresAt && new Date(session.expiresAt) <= new Date()) {
      sessionStatus = 'expired';
      sessionExpiresAt = session.expiresAt;
    } else {
      sessionStatus = 'active';
      sessionExpiresAt = session.expiresAt || null;
    }
  }

  return {
    authenticated: Boolean(req.user),
    tokenPresent: Boolean(bearerToken),
    tokenValid,
    tokenIssuedAt: issuedAt,
    tokenExpiresAt: expiresAt,
    user: req.user
      ? {
          id: String(req.user._id),
          employeeId: req.user.employeeId,
          email: req.user.email,
          fullName: `${req.user.firstName || ''} ${req.user.lastName || ''}`.trim(),
          role: req.user.role,
          isActive: Boolean(req.user.isActive),
        }
      : null,
    session: {
      status: sessionStatus,
      expiresAt: sessionExpiresAt,
      sessionMode: (process.env.SESSION_MODE || 'single').toLowerCase(),
    },
    middleware: {
      protect: 'active',
      roleAuthorization: 'active',
      devEnvironmentGate: process.env.NODE_ENV === 'development' ? 'development' : 'restricted',
    },
    checkedAt: new Date().toISOString(),
  };
};

// ────────────────────────────────────────────────────────────────
// G. Environment Configuration Checker (NEVER exposes actual values)
// ────────────────────────────────────────────────────────────────
const CONFIG_SCHEMA = [
  { key: 'NODE_ENV', classification: 'required', description: 'Runtime environment (development/staging/production)' },
  { key: 'PORT', classification: 'required', description: 'HTTP server listen port' },
  { key: 'DB_PROVIDER', classification: 'required', description: 'Active database provider (supabase/mongodb)' },
  {
    key: 'JWT_SECRET',
    classification: 'required',
    description: 'JWT signing secret',
    validate: (val) => (val.length >= 16 ? 'Valid secret length' : 'Warning: secret shorter than 16 characters'),
  },
  { key: 'JWT_EXPIRE', classification: 'optional', description: 'Access token TTL' },
  { key: 'SUPABASE_URL', classification: 'required', description: 'Supabase project URL' },
  { key: 'SUPABASE_SERVICE_ROLE_KEY', classification: 'required', description: 'Supabase server secret key' },
  { key: 'SUPABASE_STORAGE_BUCKET', classification: 'required', description: 'Supabase Storage bucket name' },
  { key: 'MONGODB_URI', classification: 'optional', description: 'MongoDB fallback/source URI' },
  { key: 'FRONTEND_URL', classification: 'optional', description: 'Web dashboard origin for CORS & links' },
  { key: 'EMAIL_HOST', classification: 'optional', description: 'SMTP host for transactional emails' },
  { key: 'EMAIL_USER', classification: 'optional', description: 'SMTP username' },
  { key: 'EMAIL_PASS', classification: 'optional', description: 'SMTP password' },
  { key: 'REDIS_URL', classification: 'optional', description: 'Redis connection URL (in-memory fallback if absent)' },
  { key: 'FIREBASE_ADMINSDK', classification: 'optional', description: 'Firebase service account JSON for push notifications' },
  {
    key: 'DEV_DIAGNOSTICS_PASSWORD',
    classification: 'optional',
    description: 'Single-password developer diagnostics shortcut (development mode only)',
    validate: (val) => (val.length >= 8 ? 'Valid passphrase length' : 'Warning: passphrase shorter than 8 characters'),
  },
];

// ────────────────────────────────────────────────────────────────
// H. Development-Only Password Unlock (Timing-Safe + Real Session)
// ────────────────────────────────────────────────────────────────
const sha256 = (val) => crypto.createHash('sha256').update(String(val)).digest();

const unlockDiagnosticsWithPassword = async ({ password, deviceId, ip, userAgent }) => {
  const env = (process.env.NODE_ENV || 'development').toLowerCase();
  if (env !== 'development') {
    throw Object.assign(
      new Error('Single-password developer unlock is disabled outside development environments'),
      { statusCode: 403, code: 'DEV_UNLOCK_DISABLED' }
    );
  }

  const expectedPassword = process.env.DEV_DIAGNOSTICS_PASSWORD;
  if (!expectedPassword || String(expectedPassword).trim().length < 8) {
    throw Object.assign(
      new Error('DEV_DIAGNOSTICS_PASSWORD is not configured on the backend (.env)'),
      { statusCode: 503, code: 'DEV_PASSWORD_NOT_CONFIGURED' }
    );
  }

  if (!password || typeof password !== 'string') {
    throw Object.assign(new Error('Developer password is required'), {
      statusCode: 400,
      code: 'MISSING_DEV_PASSWORD',
    });
  }

  const isMatch = crypto.timingSafeEqual(sha256(password), sha256(expectedPassword));
  if (!isMatch) {
    throw Object.assign(new Error('Invalid developer diagnostics password'), {
      statusCode: 401,
      code: 'INVALID_DEV_PASSWORD',
    });
  }

  if (!process.env.JWT_SECRET) {
    throw Object.assign(new Error('JWT_SECRET is not configured'), { statusCode: 500 });
  }

  const activeUsers = await User.find({ isActive: true });
  const priorityRoles = ['platform_superadmin', 'platform_admin', 'superadmin'];
  let devUser = null;
  for (const r of priorityRoles) {
    devUser = activeUsers.find((u) => String(u.role || '').toLowerCase() === r);
    if (devUser) break;
  }

  if (!devUser) {
    throw Object.assign(
      new Error('No active platform_superadmin or superadmin account found for diagnostics session'),
      { statusCode: 404, code: 'DEV_USER_NOT_FOUND' }
    );
  }

  const now = new Date();
  const sessionId = crypto.randomUUID();
  const expiresAt = new Date(now.getTime() + 2 * 60 * 60 * 1000);
  const effectiveDeviceId = deviceId || 'web_dev_diagnostics';

  devUser.currentSessionId = sessionId;
  devUser.lastActive = now;
  await User.findByIdAndUpdate(devUser._id, {
    currentSessionId: sessionId,
    lastActive: now,
  });

  await Session.create({
    user: devUser._id,
    sessionId,
    deviceId: effectiveDeviceId,
    userAgent: String(userAgent || '').slice(0, 500),
    ip: ip || null,
    platform: 'web',
    deviceLabel: 'Developer Diagnostics Shortcut',
    expiresAt,
    lastActiveAt: now,
  });

  const orgId = devUser.organization?._id || devUser.organization || null;
  const token = jwt.sign(
    {
      id: String(devUser._id),
      role: devUser.role,
      employeeId: devUser.employeeId,
      sessionId,
      organizationId: orgId ? String(orgId) : null,
    },
    process.env.JWT_SECRET,
    { expiresIn: '2h' }
  );

  const normalizedRole = String(devUser.role || '').toLowerCase();
  const redirectPath =
    normalizedRole === 'platform_superadmin' || normalizedRole === 'platform_admin'
      ? '/platform/diagnostics'
      : '/admin/diagnostics';

  return {
    token,
    redirectPath,
    user: {
      _id: devUser._id,
      id: String(devUser._id),
      employeeId: devUser.employeeId,
      firstName: devUser.firstName,
      lastName: devUser.lastName,
      email: devUser.email,
      role: devUser.role,
    },
  };
};

const getConfigDiagnostics = () => {
  const items = CONFIG_SCHEMA.map((spec) => {
    const raw = process.env[spec.key];
    const configured = Boolean(raw && String(raw).trim() !== '');
    let message = configured ? 'Configured cleanly' : spec.classification === 'required' ? 'Missing required configuration' : 'Not configured (optional)';
    if (configured && typeof spec.validate === 'function') {
      message = spec.validate(String(raw));
    }
    return {
      key: spec.key,
      classification: spec.classification,
      description: spec.description,
      configured,
      status: configured ? 'configured' : 'missing',
      message,
    };
  });

  const missingRequired = items.filter((i) => i.classification === 'required' && !i.configured).length;
  const missingOptional = items.filter((i) => i.classification === 'optional' && !i.configured).length;

  return {
    totalChecked: items.length,
    configuredCount: items.filter((i) => i.configured).length,
    missingRequiredCount: missingRequired,
    missingOptionalCount: missingOptional,
    items,
    checkedAt: new Date().toISOString(),
  };
};

module.exports = {
  recordRequestTelemetry,
  recordServerError,
  clearDiagnosticsLogs,
  getSystemHealth,
  getDatabaseDiagnostics,
  extractRegisteredRoutes,
  executeAllowlistedApiTest,
  getRecentErrors,
  getAuthDiagnostics,
  getConfigDiagnostics,
  unlockDiagnosticsWithPassword,
};

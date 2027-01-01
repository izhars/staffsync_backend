// src/controllers/devDiagnosticsController.js
const asyncHandler = require('../utils/asyncHandler');
const AppError = require('../utils/appError');
const devDiagnosticsService = require('../services/devDiagnosticsService');

// GET /api/dev/health
exports.getSystemHealth = asyncHandler(async (req, res) => {
  const health = await devDiagnosticsService.getSystemHealth();
  res.status(200).json({ success: true, data: health });
});

// GET /api/dev/database
exports.getDatabaseDiagnostics = asyncHandler(async (req, res) => {
  const dbStats = await devDiagnosticsService.getDatabaseDiagnostics();
  res.status(200).json({ success: true, data: dbStats });
});

// GET /api/dev/apis
exports.getRegisteredApis = asyncHandler(async (req, res) => {
  const routes = devDiagnosticsService.extractRegisteredRoutes(req.app);
  const { method, status, search } = req.query;

  let filtered = routes;
  if (method) {
    const m = String(method).toUpperCase();
    filtered = filtered.filter((r) => r.method === m);
  }
  if (status) {
    const s = String(status).toLowerCase();
    filtered = filtered.filter((r) => r.status === s);
  }
  if (search && String(search).trim()) {
    const q = String(search).toLowerCase();
    filtered = filtered.filter(
      (r) =>
        r.path.toLowerCase().includes(q) ||
        r.method.toLowerCase().includes(q) ||
        r.middleware.some((mw) => mw.toLowerCase().includes(q))
    );
  }

  res.status(200).json({
    success: true,
    totalCount: routes.length,
    filteredCount: filtered.length,
    data: filtered,
  });
});

// POST /api/dev/api-test
exports.testEndpoint = asyncHandler(async (req, res) => {
  const { method, path, query, headers, body } = req.body || {};

  if (!path || typeof path !== 'string') {
    throw new AppError('Valid relative endpoint path is required (e.g. /api/health)', 400, {
      code: 'INVALID_ENDPOINT_PATH',
    });
  }
  if (query !== undefined && query !== null && (typeof query !== 'object' || Array.isArray(query))) {
    throw new AppError('Query parameters must be a JSON object', 400, {
      code: 'INVALID_QUERY_PARAMS',
    });
  }
  if (headers !== undefined && headers !== null && (typeof headers !== 'object' || Array.isArray(headers))) {
    throw new AppError('Headers must be a JSON object', 400, {
      code: 'INVALID_HEADERS',
    });
  }

  try {
    const result = await devDiagnosticsService.executeAllowlistedApiTest(req, {
      method,
      path,
      query,
      headers,
      body,
    });
    res.status(200).json({ success: true, data: result });
  } catch (err) {
    throw new AppError(err.message || 'API test execution failed', err.statusCode || 400, {
      code: 'API_TEST_FAILED',
    });
  }
});

// GET /api/dev/errors
exports.getRecentErrors = asyncHandler(async (req, res) => {
  const { search, method, statusCode, limit } = req.query;
  const errors = devDiagnosticsService.getRecentErrors({ search, method, statusCode, limit });
  res.status(200).json({
    success: true,
    count: errors.length,
    data: errors,
  });
});

// DELETE /api/dev/errors
exports.clearDiagnosticErrors = asyncHandler(async (req, res) => {
  if ((process.env.NODE_ENV || 'development') !== 'development') {
    throw new AppError('Clearing diagnostic logs is restricted to development mode', 403, {
      code: 'CLEAR_LOGS_FORBIDDEN',
    });
  }
  const result = devDiagnosticsService.clearDiagnosticsLogs();
  res.status(200).json({
    success: true,
    message: `Cleared ${result.clearedErrors} diagnostic error log(s)`,
    data: result,
  });
});

// GET /api/dev/auth
exports.getAuthDiagnostics = asyncHandler(async (req, res) => {
  const authInfo = await devDiagnosticsService.getAuthDiagnostics(req);
  res.status(200).json({ success: true, data: authInfo });
});

// GET /api/dev/config
exports.getConfigDiagnostics = asyncHandler(async (req, res) => {
  const configInfo = devDiagnosticsService.getConfigDiagnostics();
  res.status(200).json({ success: true, data: configInfo });
});

const { setAuthCookies } = require('../utils/authCookies');

// POST /api/dev/unlock (development-only single-password shortcut)
exports.unlockDiagnostics = asyncHandler(async (req, res) => {
  const { password, deviceId } = req.body || {};
  try {
    const result = await devDiagnosticsService.unlockDiagnosticsWithPassword({
      password,
      deviceId,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
    if (result?.token) {
      setAuthCookies(res, req, { accessToken: result.token });
    }
    res.status(200).json({ success: true, data: result });
  } catch (err) {
    throw new AppError(err.message || 'Developer unlock failed', err.statusCode || 401, {
      code: err.code || 'DEV_UNLOCK_FAILED',
    });
  }
});

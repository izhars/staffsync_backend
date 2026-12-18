// src/middleware/devDiagnosticsGuard.js
const { ACCESS_ROLES, normalizeRoleName } = require('../constants/roles');
const AppError = require('../utils/appError');

const DEV_ALLOWED_ROLES = [
  ACCESS_ROLES.PLATFORM_SUPERADMIN,
  ACCESS_ROLES.PLATFORM_ADMIN,
  // ACCESS_ROLES.SUPER_ADMIN,
];

/**
 * Environment gate: Developer Diagnostics routes are enabled in development
 * environments by default. In non-development environments they return 404
 * unless explicitly enabled via ENABLE_DEV_DIAGNOSTICS=true.
 */
exports.devEnvironmentGate = (req, res, next) => {
  const env = (process.env.NODE_ENV || 'development').toLowerCase();
  const explicitOptIn = String(process.env.ENABLE_DEV_DIAGNOSTICS || '').toLowerCase() === 'true';

  if (env !== 'development' && !explicitOptIn) {
    return next(
      new AppError('Developer diagnostics are disabled in this environment', 404, {
        code: 'DEV_DIAGNOSTICS_DISABLED',
      })
    );
  }
  next();
};

/**
 * Strict role gate: Only authorized developer / superadmin roles may access.
 * Blocks employees, team leads, managers, HR admins, and finance users.
 */
exports.devRoleGate = (req, res, next) => {
  const env = (process.env.NODE_ENV || 'development').toLowerCase();
  const role = normalizeRoleName(req.user?.role);

  // If explicitly enabled in production/staging, further restrict to platform_superadmin only
  if (env !== 'development') {
    if (role !== ACCESS_ROLES.PLATFORM_SUPERADMIN && role !== ACCESS_ROLES.PLATFORM_ADMIN) {
      return next(
        new AppError('Forbidden: Platform superadmin clearance required for non-dev diagnostics', 403, {
          code: 'DEV_DIAGNOSTICS_FORBIDDEN',
        })
      );
    }
    return next();
  }

  if (!DEV_ALLOWED_ROLES.includes(role)) {
    return next(
      new AppError(`Role '${req.user?.role || 'unknown'}' is not authorized to access Developer Diagnostics`, 403, {
        code: 'DEV_DIAGNOSTICS_FORBIDDEN',
      })
    );
  }
  next();
};

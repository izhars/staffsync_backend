// middleware/auth.js
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Token = require('../models/Token');
const Session = require('../models/Session');
const { ACCESS_ROLES, ROLE_RANK, isFinance  } = require('../constants/roles');
const { hasManagerAccess, hasManagerPermission } = require('../constants/managerPermissions');

// ── Session policy ──────────────────────────────────────────────
// Default is SINGLE-device login. Set SESSION_MODE=multi to allow
// multiple concurrent devices (up to MAX_SESSIONS).
const SESSION_MODE = (process.env.SESSION_MODE || 'single').toLowerCase();
const IS_SINGLE_DEVICE = SESSION_MODE === 'single';

const normalizeRoleName = (role) => {
  const roleName = String(role || '').trim().toLowerCase();
  const legacyAliases = {
    admin: ACCESS_ROLES.HR_ADMIN,
    hr: ACCESS_ROLES.HR_ADMIN,
    superadmin: ACCESS_ROLES.SUPER_ADMIN,
    teamlead: ACCESS_ROLES.TEAM_LEAD,
    team_lead: ACCESS_ROLES.TEAM_LEAD,
  };
  return legacyAliases[roleName] || roleName;
};

const SLIDING_UPDATE_MS = 60 * 1000; // throttle lastActiveAt writes

// ────────────────────────────────────────────────────────────────
// PROTECT: verify JWT + verify active session + device binding
// ────────────────────────────────────────────────────────────────
exports.protect = async (req, res, next) => {
  let token;

  if (req.headers.authorization && req.headers.authorization.startsWith('Bearer')) {
    token = req.headers.authorization.split(' ')[1];
  } else if (req.headers.cookie) {
    const match = /(?:^|;\s*)staffsync_token=([^;]+)/.exec(req.headers.cookie);
    if (match) token = decodeURIComponent(match[1]);
  }

  if (!token) {
    return res.status(401).json({
      success: false,
      message: 'Not authorized to access this route (no token provided)',
    });
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    if (decoded.type === 'refresh') {
      return res.status(401).json({
        success: false,
        code: 'INVALID_TOKEN_TYPE',
        message: 'Refresh token cannot be used as an access token. Use /api/auth/refresh-token.',
      });
    }

    const [user, session] = await Promise.all([
      User.findById(decoded.id).select('-password'),
      decoded.sessionId
        ? Session.findOne({ user: decoded.id, sessionId: decoded.sessionId })
        : Promise.resolve(null),
    ]);
    if (!user) {
      return res.status(401).json({ success: false, message: 'User not found' });
    }

    if (!user.isActive) {
      return res.status(403).json({
        success: false,
        message: 'Account is deactivated. Please contact HR.',
      });
    }

    // Resolve Organization + Plan via short-TTL cache (30s) to avoid 2 extra DB round-trips per request
    const needsOrgLookup =
      user.organization &&
      (typeof user.organization === 'string' ||
        Boolean(user.organization._bsontype) ||
        user.organization.isActive === undefined);

    if (needsOrgLookup) {
      const orgKey = String(user.organization._id || user.organization);
      if (!global.__orgPlanCache) global.__orgPlanCache = new Map();
      const cached = global.__orgPlanCache.get(orgKey);
      if (cached && Date.now() - cached.ts < 30_000) {
        user.organization = cached.org;
      } else {
        const Organization = require('../models/Organization');
        const orgDoc = await Organization.findById(orgKey).populate('plan');
        if (orgDoc) {
          global.__orgPlanCache.set(orgKey, { org: orgDoc, ts: Date.now() });
          user.organization = orgDoc;
        }
      }
    }

    // Check organization active state if user belongs to an organization
    if (user.organization && user.role !== ACCESS_ROLES.PLATFORM_ADMIN && user.role !== ACCESS_ROLES.PLATFORM_SUPERADMIN) {
      if (!user.organization.isActive || user.organization.status === 'suspended') {
        return res.status(403).json({
          success: false,
          code: 'ORGANIZATION_INACTIVE',
          message: 'Your organization account is inactive or suspended. Please contact support.',
        });
      }
    }

    // ── SESSION CHECK ─────────────────────────────────────────
    if (decoded.sessionId) {

      if (!session || session.revokedAt || session.expiresAt <= new Date()) {
        return res.status(401).json({
          success: false,
          code: 'SESSION_REVOKED',
          message:
            'Your session has ended (logged out, password changed, or device reset). Please log in again.',
        });
      }

      // ── DEVICE BINDING (single-device mode only) ────────────
      // The incoming request must originate from the same device
      // that created this session. Prevents JWT replay from another
      // device even while the token is still technically valid.
      if (IS_SINGLE_DEVICE) {
        const incomingDeviceId =
          req.headers['device-id'] || req.body?.deviceId || null;

        if (
          session.deviceId &&
          session.deviceId !== 'unknown' &&
          incomingDeviceId &&
          session.deviceId !== incomingDeviceId
        ) {
          return res.status(401).json({
            success: false,
            code: 'DEVICE_MISMATCH',
            message:
              'This session is bound to a different device. Please contact HR to reset your device.',
          });
        }

        // Also enforce user.currentSessionId === decoded.sessionId (except HR/Superadmin web+mobile coexistence)
        const canCoexistWebMobile = [
          ACCESS_ROLES.HR_ADMIN,
          ACCESS_ROLES.SUPER_ADMIN,
          ACCESS_ROLES.PLATFORM_SUPERADMIN,
          ACCESS_ROLES.PLATFORM_ADMIN,
        ].includes(user.role);

        if (
          !canCoexistWebMobile &&
          session.deviceId &&
          session.deviceId !== 'unknown' &&
          (session.platform === 'android' || session.platform === 'ios') &&
          !incomingDeviceId
        ) {
          return res.status(401).json({
            success: false,
            code: 'DEVICE_MISMATCH',
            message: 'Device identifier header is required for this session.',
          });
        }

        if (
          !canCoexistWebMobile &&
          user.currentSessionId &&
          user.currentSessionId !== decoded.sessionId
        ) {
          return res.status(401).json({
            success: false,
            code: 'SESSION_REPLACED',
            message:
              'You have been logged out because your account was accessed from another device.',
          });
        }
      }

      // Sliding activity — throttled.
      if (Date.now() - new Date(session.lastActiveAt).getTime() > SLIDING_UPDATE_MS) {
        session.lastActiveAt = new Date();
        session.save().catch(() => {});
      }

      req.session = session;
      req.sessionId = decoded.sessionId;
    } else {
      // Legacy token — no sessionId. In single-device mode we
      // reject these outright so every client must re-login and
      // receive a proper session-scoped token.
      if (IS_SINGLE_DEVICE) {
        return res.status(401).json({
          success: false,
          code: 'SESSION_REQUIRED',
          message: 'Please log in again to continue.',
        });
      }
      req.session = null;
      req.sessionId = null;
    }

    // Persist last seen token (existing behavior)
    const issuedAt = new Date(decoded.iat * 1000);
    const expiresAt = new Date(decoded.exp * 1000);

    let tokenType = 'employee';
    if (
      [
        ACCESS_ROLES.MANAGER,
        ACCESS_ROLES.TEAM_LEAD,
        ACCESS_ROLES.HR_ADMIN,
        ACCESS_ROLES.SUPER_ADMIN,
      ].includes(user.role)
    ) {
      tokenType = user.role;
    }

    const orgId = user.organization?._id || user.organization || null;

    // Persist active token (throttled to once every 5 minutes per user to eliminate write amplification)
    if (!global.__tokenSyncCache) global.__tokenSyncCache = new Map();
    const lastSync = global.__tokenSyncCache.get(String(user._id));
    if (!lastSync || (Date.now() - lastSync) > 5 * 60 * 1000) {
      global.__tokenSyncCache.set(String(user._id), Date.now());
      Token.findOneAndUpdate(
        { user: user._id },
        { organization: orgId, token, role: user.role, tokenType, issuedAt, expiresAt },
        { upsert: true }
      ).catch(() => {});
    }

    req.user = user;
    if (user.organization) {
      req.organizationId = user.organization._id;
      req.organization = user.organization;
    }

    next();
  } catch (error) {
    if (error.name === 'TokenExpiredError') {
      return res.status(401).json({
        success: false,
        code: 'TOKEN_EXPIRED',
        message: 'Session expired. Please log in again.',
      });
    }
    console.error('❌ JWT verification failed:', error.message);
    return res.status(401).json({
      success: false,
      message: 'Not authorized to access this route (invalid token)',
    });
  }
};

// 🧩 Role Authorization
exports.authorize = (...roles) => {
  const allowedRoles = roles.map(normalizeRoleName);
  return (req, res, next) => {
    const userRole = normalizeRoleName(req.user?.role);
    if (!allowedRoles.includes(userRole)) {
      return res.status(403).json({
        success: false,
        message: `User role '${req.user?.role || 'unknown'}' is not authorized to access this route`,
      });
    }
    next();
  };
};

exports.platformSuperAdminOnly = exports.authorize(ACCESS_ROLES.PLATFORM_SUPERADMIN, ACCESS_ROLES.PLATFORM_ADMIN);
exports.platformAdminOnly = exports.platformSuperAdminOnly;
exports.superAdminOnly = exports.authorize(ACCESS_ROLES.PLATFORM_ADMIN, ACCESS_ROLES.SUPER_ADMIN);
exports.hrAdminAndAbove = exports.authorize(ACCESS_ROLES.PLATFORM_ADMIN, ACCESS_ROLES.SUPER_ADMIN, ACCESS_ROLES.HR_ADMIN);
exports.hrAndAbove = exports.hrAdminAndAbove;
exports.managerAndAbove = (req, res, next) => {
  const userRole = normalizeRoleName(req.user?.role);
  const legacyAllowed = [
    ACCESS_ROLES.PLATFORM_SUPERADMIN,
    ACCESS_ROLES.PLATFORM_ADMIN,
    ACCESS_ROLES.SUPER_ADMIN,
    ACCESS_ROLES.HR_ADMIN,
    ACCESS_ROLES.MANAGER,
  ];
  if (legacyAllowed.includes(userRole) || hasManagerAccess(req.user)) {
    return next();
  }
  return res.status(403).json({
    success: false,
    message: 'Manager access or HR/Admin role is required to access this route',
  });
};

exports.requireManagerPermission = (permission) => (req, res, next) => {
  if (hasManagerPermission(req.user, permission)) {
    return next();
  }
  return res.status(403).json({
    success: false,
    code: 'MISSING_MANAGER_PERMISSION',
    message: permission
      ? `Manager permission '${permission}' is required`
      : 'Manager access is required',
  });
};
exports.teamLeadAndAbove = exports.authorize(
  ACCESS_ROLES.SUPER_ADMIN,
  ACCESS_ROLES.HR_ADMIN,
  ACCESS_ROLES.MANAGER,
  ACCESS_ROLES.TEAM_LEAD
);

exports.minRole = (minRole) => (req, res, next) => {
  const userRank = ROLE_RANK[req.user.role] ?? 0;
  const requiredRank = ROLE_RANK[minRole] ?? 0;
  if (userRank < requiredRank) {
    return res.status(403).json({ success: false, message: 'Insufficient privileges' });
  }
  next();
};

exports.sameDepartmentOrAdmin = (getTargetDepartmentId) => async (req, res, next) => {
  if ([ACCESS_ROLES.SUPER_ADMIN, ACCESS_ROLES.HR_ADMIN].includes(req.user.role)) {
    return next();
  }
  if (req.user.role !== ACCESS_ROLES.MANAGER) {
    return res.status(403).json({ success: false, message: 'Not authorized' });
  }
  try {
    const targetDeptId = await getTargetDepartmentId(req);
    if (!targetDeptId || String(targetDeptId) !== String(req.user.department)) {
      return res.status(403).json({
        success: false,
        message: 'Managers can only manage users within their own department',
      });
    }
    next();
  } catch (err) {
    next(err);
  }
};


exports.financeAndAbove = exports.authorize(
  ACCESS_ROLES.SUPER_ADMIN,
  ACCESS_ROLES.HR_ADMIN,
  ACCESS_ROLES.FINANCE
);

// Strictly Finance & Super Admin for financial disbursement / execution
exports.financeOnly = exports.authorize(
  ACCESS_ROLES.SUPER_ADMIN,
  ACCESS_ROLES.FINANCE
);

// Allows any of the listed roles + Finance (for read-only views)
exports.authorizeOrFinance = (...roles) => {
  const allowed = new Set([...roles.map(normalizeRoleName), ACCESS_ROLES.FINANCE]);
  return (req, res, next) => {
    const role = normalizeRoleName(req.user?.role);
    if (!allowed.has(role)) {
      return res.status(403).json({
        success: false,
        message: `User role '${req.user?.role || 'unknown'}' is not authorized to access this route`,
      });
    }
    next();
  };
};

// For GET read-only routes: HR + Finance + listed roles.
// For mutating methods: only the listed roles (Finance excluded).
exports.authorizeRead = (...roles) => (req, res, next) => {
  if (req.method === 'GET') {
    return exports.authorizeOrFinance(...roles)(req, res, next);
  }
  return exports.authorize(...roles)(req, res, next);
};

// Finance-only (excludes HR) — for payment execution.
exports.financeOnly = exports.authorize(
  ACCESS_ROLES.SUPER_ADMIN,
  ACCESS_ROLES.FINANCE
);
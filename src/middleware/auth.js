// middleware/auth.js
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Token = require('../models/Token');
const Session = require('../models/Session');
const { ACCESS_ROLES, ROLE_RANK, isFinance  } = require('../constants/roles');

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
  }

  if (!token) {
    return res.status(401).json({
      success: false,
      message: 'Not authorized to access this route (no token provided)',
    });
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    const user = await User.findById(decoded.id).select('-password');
    if (!user) {
      return res.status(401).json({ success: false, message: 'User not found' });
    }

    if (!user.isActive) {
      return res.status(403).json({
        success: false,
        message: 'Account is deactivated. Please contact HR.',
      });
    }

    // ── SESSION CHECK ─────────────────────────────────────────
    if (decoded.sessionId) {
      const session = await Session.findOne({
        user: user._id,
        sessionId: decoded.sessionId,
      });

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

        // Also enforce user.currentSessionId === decoded.sessionId
        if (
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

    await Token.findOneAndUpdate(
      { user: user._id },
      { token, role: user.role, tokenType, issuedAt, expiresAt },
      { upsert: true, new: true }
    );

    req.user = user;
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

exports.superAdminOnly = exports.authorize(ACCESS_ROLES.SUPER_ADMIN);
exports.hrAdminAndAbove = exports.authorize(ACCESS_ROLES.SUPER_ADMIN, ACCESS_ROLES.HR_ADMIN);
exports.hrAndAbove = exports.hrAdminAndAbove;
exports.managerAndAbove = exports.authorize(
  ACCESS_ROLES.SUPER_ADMIN,
  ACCESS_ROLES.HR_ADMIN,
  ACCESS_ROLES.MANAGER
);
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
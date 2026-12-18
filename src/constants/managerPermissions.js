// constants/managerPermissions.js
const { ACCESS_ROLES, normalizeRoleName } = require('./roles');

const MANAGER_PERMISSIONS = [
  'view_team',
  'view_team_attendance',
  'approve_leave',
  'approve_combo_off',
  'approve_regularization',
  'view_team_reports',
  'manage_team_tasks',
];

const MANAGER_PERMISSION_LABELS = {
  view_team: 'View My Team',
  view_team_attendance: 'View Team Attendance',
  approve_leave: 'Approve / Reject Leave',
  approve_combo_off: 'Approve / Reject Combo Off',
  approve_regularization: 'Approve / Reject Regularization',
  view_team_reports: 'View Team Reports',
  manage_team_tasks: 'Manage Team Tasks',
};

const SYSTEM_ADMIN_ROLES = new Set([
  ACCESS_ROLES.PLATFORM_SUPERADMIN,
  ACCESS_ROLES.PLATFORM_ADMIN,
  ACCESS_ROLES.SUPER_ADMIN,
  ACCESS_ROLES.HR_ADMIN,
]);

const isSystemAdmin = (userOrRole) => {
  const rawRole = typeof userOrRole === 'string' ? userOrRole : userOrRole?.role;
  return SYSTEM_ADMIN_ROLES.has(normalizeRoleName(rawRole));
};

const hasManagerAccess = (user) => {
  if (!user) return false;
  if (isSystemAdmin(user)) return true;
  return Boolean(user.managerAccess?.enabled);
};

const hasManagerPermission = (user, permission) => {
  if (!user) return false;
  if (isSystemAdmin(user)) return true;
  if (!user.managerAccess?.enabled) return false;
  if (!permission) return true;
  const perms = Array.isArray(user.managerAccess.permissions)
    ? user.managerAccess.permissions
    : [];
  return perms.includes(permission);
};

module.exports = {
  MANAGER_PERMISSIONS,
  MANAGER_PERMISSION_LABELS,
  SYSTEM_ADMIN_ROLES,
  isSystemAdmin,
  hasManagerAccess,
  hasManagerPermission,
};

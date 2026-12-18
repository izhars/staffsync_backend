// utils/leavePermissions.js
const User = require('../models/User');
const { ACCESS_ROLES } = require('../constants/roles');
const { isSystemAdmin, hasManagerAccess, hasManagerPermission } = require('../constants/managerPermissions');

const normalizeRole = (role) =>
  String(role || '').trim().toLowerCase();

const canActOnLeave = async (currentUser, leaveEmployeeId) => {
  if (!currentUser || !leaveEmployeeId) return false;

  const role = normalizeRole(currentUser.role);
  const userId = String(currentUser.id || currentUser._id || '');

  if (!userId) return false;

  // Global platform superadmin check
  if (['platform_superadmin', 'platform_admin'].includes(role)) {
    return true;
  }

  // Find employee and verify organization match
  const employee = await User.findById(leaveEmployeeId).select('organization manager reportingManager');
  if (!employee) return false;

  const currentOrg = currentUser.organization?._id?.toString() || currentUser.organization?.toString();
  const employeeOrg = employee.organization?._id?.toString() || employee.organization?.toString();

  // Multi-tenant check: current user and employee must belong to same organization
  if (currentOrg && employeeOrg && currentOrg !== employeeOrg) {
    return false;
  }

  // HR Admin + Super Admin of the same organization
  if (
    role === ACCESS_ROLES.HR_ADMIN ||
    role === ACCESS_ROLES.SUPER_ADMIN
  ) {
    return true;
  }

  // Managers must not approve their own requests
  if (userId === String(leaveEmployeeId) && !isSystemAdmin(currentUser)) {
    return false;
  }

  // Manager with approve_leave permission: only direct reports within same organization
  if (hasManagerPermission(currentUser, 'approve_leave')) {
    const managerRef = employee.manager || employee.reportingManager;
    return String(managerRef) === userId;
  }

  return false;
};

const canViewLeave = async (currentUser, leave) => {
  if (!currentUser || !leave) return false;

  const role = normalizeRole(currentUser.role);
  const userId = String(currentUser.id || currentUser._id || '');
  const ownerId = String(leave.employee?._id || leave.employee || '');

  if (!userId || !ownerId) return false;

  // Platform admin check
  if (['platform_superadmin', 'platform_admin'].includes(role)) {
    return true;
  }

  // Verify organization match
  const currentOrg = currentUser.organization?._id?.toString() || currentUser.organization?.toString();
  const leaveOrg = leave.organization?._id?.toString() || leave.organization?.toString();
  if (currentOrg && leaveOrg && currentOrg !== leaveOrg) {
    return false;
  }

  // Self
  if (userId === ownerId) return true;

  // HR / Super Admin see everything within their own organization
  if (
    role === ACCESS_ROLES.HR_ADMIN ||
    role === ACCESS_ROLES.SUPER_ADMIN
  ) {
    return true;
  }

  // Managers see their direct reports
  if (hasManagerAccess(currentUser) || role === ACCESS_ROLES.MANAGER) {
    return isDirectReport(userId, ownerId);
  }

  return false;
};

const isDirectReport = async (managerId, employeeId) => {
  const employee = await User.findById(employeeId)
    .select('manager reportingManager');
  if (!employee) return false;

  const managerRef = employee.manager || employee.reportingManager;
  if (!managerRef) return false;

  return String(managerRef) === String(managerId);
};

module.exports = {
  canActOnLeave,
  canViewLeave,
  isDirectReport,
  normalizeRole,
};

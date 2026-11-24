// constants/roles.js
const ACCESS_ROLES = {
  SUPER_ADMIN: 'superadmin',
  HR_ADMIN:    'hr_admin',
  FINANCE:     'finance',      // NEW
  MANAGER:     'manager',
  TEAM_LEAD:   'team_lead',
  EMPLOYEE:    'employee',
};

const NOTIFICATION_ROLES = {
  ALL:         'all',
  SUPER_ADMIN: ACCESS_ROLES.SUPER_ADMIN,
  HR_ADMIN:    ACCESS_ROLES.HR_ADMIN,
  FINANCE:     ACCESS_ROLES.FINANCE,   // NEW
  MANAGER:     ACCESS_ROLES.MANAGER,
  TEAM_LEAD:   ACCESS_ROLES.TEAM_LEAD,
  EMPLOYEE:    ACCESS_ROLES.EMPLOYEE,
};

const ROLE_CREATION_MATRIX = {
  superadmin: ['hr_admin', 'finance', 'manager', 'team_lead', 'employee'],
  hr_admin:   ['manager', 'team_lead', 'employee'],
  finance:    [],
  manager:    ['team_lead', 'employee'],
  team_lead:  [],
  employee:   [],
};

const NOTIFICATION_TARGET_MATRIX = {
  superadmin: ['all', 'superadmin', 'hr_admin', 'finance', 'manager', 'team_lead', 'employee'],
  hr_admin:   ['all', 'hr_admin', 'finance', 'manager', 'team_lead', 'employee'],
  finance:    ['all', 'finance', 'hr_admin', 'manager', 'team_lead', 'employee'],
  manager:    ['all', 'manager', 'team_lead', 'employee'],
  team_lead:  ['all', 'team_lead', 'employee'],
  employee:   ['employee'],
};

// Numeric authority (higher = more authority).
const ROLE_RANK = {
  superadmin: 100,
  hr_admin:   80,
  finance:    70,      // NEW — below HR (HR owns salary structure/approval)
  manager:    60,
  team_lead:  40,
  employee:   20,
};

const ROLE_LABELS = {
  superadmin: 'Super Admin',
  hr_admin:   'HR Admin',
  finance:    'Finance Manager',
  manager:    'Manager',
  team_lead:  'Team Lead',
  employee:   'Employee',
};

const NON_ADMIN_ROLES = [
  ACCESS_ROLES.HR_ADMIN,
  ACCESS_ROLES.FINANCE,        // NEW
  ACCESS_ROLES.MANAGER,
  ACCESS_ROLES.TEAM_LEAD,
  ACCESS_ROLES.EMPLOYEE,
];

const ADMIN_ROLES = [ACCESS_ROLES.SUPER_ADMIN, ACCESS_ROLES.HR_ADMIN, ACCESS_ROLES.FINANCE];  // NEW

const LEGACY_ROLE_ALIASES = {
  admin:       ACCESS_ROLES.HR_ADMIN,
  hr:          ACCESS_ROLES.HR_ADMIN,
  hr_admin:    ACCESS_ROLES.HR_ADMIN,
  superadmin:  ACCESS_ROLES.SUPER_ADMIN,
  super_admin: ACCESS_ROLES.SUPER_ADMIN,
  finance:         ACCESS_ROLES.FINANCE,
  finance_manager: ACCESS_ROLES.FINANCE,
  financemanager:  ACCESS_ROLES.FINANCE,
  accounts:        ACCESS_ROLES.FINANCE,
  teamlead:    ACCESS_ROLES.TEAM_LEAD,
  team_lead:   ACCESS_ROLES.TEAM_LEAD,
  manager:     ACCESS_ROLES.MANAGER,
  employee:    ACCESS_ROLES.EMPLOYEE,
};

const normalizeRoleName = (role) => {
  const key = String(role || '')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '_'); // "HR Admin" -> "hr_admin", "hr-admin" -> "hr_admin"
  return LEGACY_ROLE_ALIASES[key] || key;
};

const hasRankAtLeast = (role, minRole) => {
  const userRank = ROLE_RANK[normalizeRoleName(role)] ?? -1;
  const minRank  = ROLE_RANK[normalizeRoleName(minRole)] ?? Infinity;
  return userRank >= minRank;
};

const isSuperAdmin  = (role) => normalizeRoleName(role) === ACCESS_ROLES.SUPER_ADMIN;
const isHrAdmin     = (role) => normalizeRoleName(role) === ACCESS_ROLES.HR_ADMIN;
const isFinance     = (role) => normalizeRoleName(role) === ACCESS_ROLES.FINANCE;
const isManager     = (role) => normalizeRoleName(role) === ACCESS_ROLES.MANAGER;
const isTeamLead    = (role) => normalizeRoleName(role) === ACCESS_ROLES.TEAM_LEAD;
const isEmployee    = (role) => normalizeRoleName(role) === ACCESS_ROLES.EMPLOYEE;

const isHrAdminOrAbove  = (role) => hasRankAtLeast(role, ACCESS_ROLES.HR_ADMIN);
const isFinanceOrAbove  = (role) => hasRankAtLeast(role, ACCESS_ROLES.FINANCE);
const isManagerOrAbove  = (role) => hasRankAtLeast(role, ACCESS_ROLES.MANAGER);
const isTeamLeadOrAbove = (role) => hasRankAtLeast(role, ACCESS_ROLES.TEAM_LEAD);

module.exports = {
  ACCESS_ROLES,
  NOTIFICATION_ROLES,
  ROLE_CREATION_MATRIX,
  NOTIFICATION_TARGET_MATRIX,
  ROLE_RANK,
  ROLE_LABELS,
  NON_ADMIN_ROLES,
  ADMIN_ROLES,
  LEGACY_ROLE_ALIASES,
  normalizeRoleName,
  hasRankAtLeast,
  isSuperAdmin,
  isHrAdmin,
  isFinance,
  isManager,
  isTeamLead,
  isEmployee,
  isHrAdminOrAbove,
  isFinanceOrAbove,
  isManagerOrAbove,
  isTeamLeadOrAbove,
};
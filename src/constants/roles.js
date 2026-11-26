// constants/roles.js
const ACCESS_ROLES = {
  PLATFORM_SUPERADMIN: 'platform_superadmin', // SaaS Platform Super Admin
  PLATFORM_ADMIN:      'platform_superadmin', // alias for backward-compatibility
  SUPER_ADMIN:         'superadmin',          // Tenant Super Admin (Company Owner)
  HR_ADMIN:            'hr_admin',
  FINANCE:             'finance',
  MANAGER:             'manager',
  TEAM_LEAD:           'team_lead',
  EMPLOYEE:            'employee',
};

const NOTIFICATION_ROLES = {
  ALL:                 'all',
  PLATFORM_SUPERADMIN: ACCESS_ROLES.PLATFORM_SUPERADMIN,
  PLATFORM_ADMIN:      ACCESS_ROLES.PLATFORM_SUPERADMIN,
  SUPER_ADMIN:         ACCESS_ROLES.SUPER_ADMIN,
  HR_ADMIN:            ACCESS_ROLES.HR_ADMIN,
  FINANCE:             ACCESS_ROLES.FINANCE,
  MANAGER:             ACCESS_ROLES.MANAGER,
  TEAM_LEAD:           ACCESS_ROLES.TEAM_LEAD,
  EMPLOYEE:            ACCESS_ROLES.EMPLOYEE,
};

const ROLE_CREATION_MATRIX = {
  platform_superadmin: ['superadmin', 'hr_admin', 'finance', 'manager', 'team_lead', 'employee'],
  platform_admin:      ['superadmin', 'hr_admin', 'finance', 'manager', 'team_lead', 'employee'],
  superadmin:          ['hr_admin', 'finance', 'manager', 'team_lead', 'employee'],
  hr_admin:            ['manager', 'team_lead', 'employee'],
  finance:             [],
  manager:             ['team_lead', 'employee'],
  team_lead:           [],
  employee:            [],
};

const NOTIFICATION_TARGET_MATRIX = {
  platform_superadmin: ['all', 'platform_superadmin', 'superadmin', 'hr_admin', 'finance', 'manager', 'team_lead', 'employee'],
  platform_admin:      ['all', 'platform_superadmin', 'superadmin', 'hr_admin', 'finance', 'manager', 'team_lead', 'employee'],
  superadmin:          ['all', 'superadmin', 'hr_admin', 'finance', 'manager', 'team_lead', 'employee'],
  hr_admin:            ['all', 'hr_admin', 'finance', 'manager', 'team_lead', 'employee'],
  finance:             ['all', 'finance', 'hr_admin', 'manager', 'team_lead', 'employee'],
  manager:             ['all', 'manager', 'team_lead', 'employee'],
  team_lead:           ['all', 'team_lead', 'employee'],
  employee:            ['employee'],
};

// Numeric authority (higher = more authority).
const ROLE_RANK = {
  platform_superadmin: 1000,
  platform_admin:      1000,
  superadmin:          100,
  hr_admin:            80,
  finance:             70,
  manager:             60,
  team_lead:           40,
  employee:            20,
};

const ROLE_LABELS = {
  platform_superadmin: 'Platform Super Admin',
  platform_admin:      'Platform Super Admin',
  superadmin:          'Super Admin',
  hr_admin:            'HR Admin',
  finance:             'Finance Manager',
  manager:             'Manager',
  team_lead:           'Team Lead',
  employee:            'Employee',
};

const NON_ADMIN_ROLES = [
  ACCESS_ROLES.HR_ADMIN,
  ACCESS_ROLES.FINANCE,        // NEW
  ACCESS_ROLES.MANAGER,
  ACCESS_ROLES.TEAM_LEAD,
  ACCESS_ROLES.EMPLOYEE,
];

const ADMIN_ROLES = [
  ACCESS_ROLES.PLATFORM_SUPERADMIN,
  ACCESS_ROLES.SUPER_ADMIN,
  ACCESS_ROLES.HR_ADMIN,
  ACCESS_ROLES.FINANCE,
];

const LEGACY_ROLE_ALIASES = {
  platform_superadmin: ACCESS_ROLES.PLATFORM_SUPERADMIN,
  platformsuperadmin:  ACCESS_ROLES.PLATFORM_SUPERADMIN,
  platform_admin:      ACCESS_ROLES.PLATFORM_SUPERADMIN,
  platformadmin:       ACCESS_ROLES.PLATFORM_SUPERADMIN,
  saas_admin:          ACCESS_ROLES.PLATFORM_SUPERADMIN,
  admin:               ACCESS_ROLES.HR_ADMIN,
  hr:                  ACCESS_ROLES.HR_ADMIN,
  hr_admin:            ACCESS_ROLES.HR_ADMIN,
  superadmin:          ACCESS_ROLES.SUPER_ADMIN,
  super_admin:         ACCESS_ROLES.SUPER_ADMIN,
  finance:             ACCESS_ROLES.FINANCE,
  finance_manager:     ACCESS_ROLES.FINANCE,
  financemanager:      ACCESS_ROLES.FINANCE,
  accounts:            ACCESS_ROLES.FINANCE,
  teamlead:            ACCESS_ROLES.TEAM_LEAD,
  team_lead:           ACCESS_ROLES.TEAM_LEAD,
  manager:             ACCESS_ROLES.MANAGER,
  employee:            ACCESS_ROLES.EMPLOYEE,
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

const isPlatformSuperAdmin = (role) => normalizeRoleName(role) === ACCESS_ROLES.PLATFORM_SUPERADMIN;
const isSuperAdmin         = (role) => normalizeRoleName(role) === ACCESS_ROLES.SUPER_ADMIN;
const isHrAdmin            = (role) => normalizeRoleName(role) === ACCESS_ROLES.HR_ADMIN;
const isFinance            = (role) => normalizeRoleName(role) === ACCESS_ROLES.FINANCE;
const isManager            = (role) => normalizeRoleName(role) === ACCESS_ROLES.MANAGER;
const isTeamLead           = (role) => normalizeRoleName(role) === ACCESS_ROLES.TEAM_LEAD;
const isEmployee           = (role) => normalizeRoleName(role) === ACCESS_ROLES.EMPLOYEE;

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
  isPlatformSuperAdmin,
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
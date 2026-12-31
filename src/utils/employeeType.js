// utils/employeeType.js
// Configurable prefix-based Employee Type resolution:
//   SCAIPLH... -> 'office' (Office Employee)
//   SCAIPLS... -> 'site'   (Site Employee)

const EMPLOYEE_TYPE_PREFIXES = {
  office: (process.env.OFFICE_ID_PREFIX || 'SCAIPLH').toUpperCase(),
  site: (process.env.SITE_ID_PREFIX || 'SCAIPLS').toUpperCase(),
};

/**
 * Resolve employeeType ('office' | 'site') from an employeeId string or user object.
 */
function resolveEmployeeType(userOrId) {
  if (!userOrId) return 'office';

  if (typeof userOrId === 'object' && userOrId.employeeType) {
    const t = String(userOrId.employeeType).toLowerCase().trim();
    if (t === 'site' || t === 'office') return t;
  }

  const rawId =
    typeof userOrId === 'string'
      ? userOrId
      : userOrId.employeeId || '';
  const normalizedId = String(rawId).trim().toUpperCase();

  if (normalizedId.startsWith(EMPLOYEE_TYPE_PREFIXES.site)) {
    return 'site';
  }
  if (normalizedId.startsWith(EMPLOYEE_TYPE_PREFIXES.office)) {
    return 'office';
  }

  return 'office';
}

function isSiteEmployee(userOrId) {
  return resolveEmployeeType(userOrId) === 'site';
}

function isOfficeEmployee(userOrId) {
  return resolveEmployeeType(userOrId) === 'office';
}

module.exports = {
  EMPLOYEE_TYPE_PREFIXES,
  resolveEmployeeType,
  isSiteEmployee,
  isOfficeEmployee,
};

// utils/reportingHierarchy.js
const User = require('../models/User');

/**
 * Checks whether assigning `candidateManagerId` as `employeeId`'s reportingManager
 * would create self-reporting or a circular reporting chain (unlimited depth).
 */
async function wouldCreateReportingCycle(employeeId, candidateManagerId, tenantFilter = {}) {
  if (!employeeId || !candidateManagerId) return false;
  const targetId = String(employeeId);
  let cursorId = String(candidateManagerId);

  if (targetId === cursorId) return true;

  const visited = new Set([targetId]);
  while (cursorId) {
    if (visited.has(cursorId)) {
      return true;
    }
    visited.add(cursorId);

    const node = await User.findOne({ _id: cursorId, ...tenantFilter })
      .select('reportingManager')
      .lean();
    if (!node || !node.reportingManager) break;

    const nextId = String(node.reportingManager);
    if (nextId === targetId) return true;
    cursorId = nextId;
  }

  return false;
}

/**
 * Returns ObjectIds of active direct reports for a manager within the tenant.
 */
async function getDirectReportIds(managerId, tenantFilter = {}) {
  if (!managerId) return [];
  const reports = await User.find({
    ...tenantFilter,
    isActive: true,
    reportingManager: managerId,
    _id: { $ne: managerId },
  })
    .select('_id')
    .lean();
  return reports.map((u) => u._id);
}

module.exports = {
  wouldCreateReportingCycle,
  getDirectReportIds,
};

// routes/departments.js
const express = require('express');
const router = express.Router();
const { protect, authorize } = require('../middleware/auth');
const { ACCESS_ROLES } = require('../constants/roles');
const {
  getAllDepartments,
  getDepartment,
  createDepartment,
  updateDepartment,
  deleteDepartment,
  toggleDepartmentStatus,
  getDepartmentStatsOverview,
  transferDepartmentEmployees,
} = require('../controllers/departmentController');

router.use(protect);

router
  .route('/')
  .get(getAllDepartments)
  .post(authorize(ACCESS_ROLES.HR_ADMIN, ACCESS_ROLES.SUPER_ADMIN), createDepartment);

// Stats overview (must be before /:id)
router.get(
  '/stats/overview',
  authorize(ACCESS_ROLES.HR_ADMIN, ACCESS_ROLES.SUPER_ADMIN),
  getDepartmentStatsOverview
);

// Bulk transfer employees
router.post(
  '/:id/transfer-employees',
  authorize(ACCESS_ROLES.HR_ADMIN, ACCESS_ROLES.SUPER_ADMIN),
  transferDepartmentEmployees
);

// Toggle status (support both PATCH and PUT for robustness)
router.patch(
  '/:id/toggle-status',
  authorize(ACCESS_ROLES.HR_ADMIN, ACCESS_ROLES.SUPER_ADMIN),
  toggleDepartmentStatus
);
router.put(
  '/:id/toggle-status',
  authorize(ACCESS_ROLES.HR_ADMIN, ACCESS_ROLES.SUPER_ADMIN),
  toggleDepartmentStatus
);

router
  .route('/:id')
  .get(getDepartment)
  .put(authorize(ACCESS_ROLES.HR_ADMIN, ACCESS_ROLES.SUPER_ADMIN), updateDepartment)
  .delete(authorize(ACCESS_ROLES.SUPER_ADMIN), deleteDepartment);

module.exports = router;

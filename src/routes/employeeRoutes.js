const express = require('express');
const router = express.Router();
const { protect, managerAndAbove, hrAdminAndAbove, superAdminOnly } = require('../middleware/auth');
const { upload } = require('../middleware/upload');
const { getAllHRs, getEmployeeList, getAllEmployees, createEmployee, getEmployee, updateEmployee, deleteEmployee, uploadDocument, updateProfilePicture, toggleHRAvailability, getAvailabilityStatus, getProbationEmployees, confirmProbation, extendProbation, markProbationPendingReview, updateManagerAccess } = require('../controllers/employeeController');

router.use(protect);

router.get('/hr', getAllHRs);
router.get('/last-seen', getEmployeeList);
router.get('/probation', hrAdminAndAbove, getProbationEmployees);
router.post('/:id/probation/confirm', hrAdminAndAbove, confirmProbation);
router.post('/:id/probation/extend', hrAdminAndAbove, extendProbation);
router.post('/:id/probation/pending-review', hrAdminAndAbove, markProbationPendingReview);
router.get('/', getAllEmployees);
router.post('/', hrAdminAndAbove, createEmployee);
router.get('/:id', getEmployee);
router.put('/:id', hrAdminAndAbove, updateEmployee);
router.patch('/:id/manager-access', hrAdminAndAbove, updateManagerAccess);
router.delete('/:id', superAdminOnly, deleteEmployee);
router.post('/:id/documents', hrAdminAndAbove, upload.single('document'), uploadDocument);
router.put('/:id/profile-picture', upload.single('profilePicture'), updateProfilePicture);
router.put('/:id/availability', hrAdminAndAbove, toggleHRAvailability);
router.get('/:id/availability-status', managerAndAbove, getAvailabilityStatus);

module.exports = router;
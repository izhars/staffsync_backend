const express = require('express');
const router = express.Router();
const { protect, authorize } = require('../middleware/auth');
const { ACCESS_ROLES } = require('../constants/roles');
const validateObjectId = require('../middleware/validateObjectId');
const validateHolidayInput = require('../middleware/validateHolidayInput');
const { bulkUpload, holidayUpload } = require('../middleware/upload');
const { addHoliday, getHolidays, deleteHoliday, updateHoliday, getHolidayById, getHolidaysByYear, getTodayHoliday, getUpcomingHolidays, getHolidaysByType, getHolidaysByCategory,
   getRestrictedHolidaySummary, bulkImportHolidays, exportHolidays, getHolidayStats, permanentDeleteHoliday, uploadHolidayImage, deleteHolidayImage, updateHolidayImage, getHolidayImage } = require('../controllers/holidayController');

router.use(protect);

router.get('/', getHolidays);
router.get('/today', getTodayHoliday);
router.get('/year/:year', getHolidaysByYear);
router.get('/upcoming', getUpcomingHolidays);
router.get('/type/:type', getHolidaysByType);
router.get('/category/:category', getHolidaysByCategory);
router.get('/restricted/summary', getRestrictedHolidaySummary);
router.get('/:id', validateObjectId, getHolidayById);

router.get('/:id/image', validateObjectId, getHolidayImage);
router.post('/:id/image', authorize(ACCESS_ROLES.HR_ADMIN, ACCESS_ROLES.SUPER_ADMIN, ACCESS_ROLES.PLATFORM_SUPERADMIN), validateObjectId, holidayUpload.single('image'), uploadHolidayImage);
router.put('/:id/image', authorize(ACCESS_ROLES.HR_ADMIN, ACCESS_ROLES.SUPER_ADMIN, ACCESS_ROLES.PLATFORM_SUPERADMIN), validateObjectId, holidayUpload.single('image'), updateHolidayImage);
router.delete('/:id/image', authorize(ACCESS_ROLES.HR_ADMIN, ACCESS_ROLES.SUPER_ADMIN, ACCESS_ROLES.PLATFORM_SUPERADMIN), validateObjectId, deleteHolidayImage);

router.post('/', authorize(ACCESS_ROLES.HR_ADMIN, ACCESS_ROLES.SUPER_ADMIN, ACCESS_ROLES.PLATFORM_SUPERADMIN), validateHolidayInput, addHoliday);
router.put('/:id', authorize(ACCESS_ROLES.HR_ADMIN, ACCESS_ROLES.SUPER_ADMIN, ACCESS_ROLES.PLATFORM_SUPERADMIN), validateObjectId, validateHolidayInput, updateHoliday);
router.delete('/:id', authorize(ACCESS_ROLES.HR_ADMIN, ACCESS_ROLES.SUPER_ADMIN, ACCESS_ROLES.PLATFORM_SUPERADMIN), validateObjectId, deleteHoliday);

router.post('/bulk-import', authorize(ACCESS_ROLES.HR_ADMIN, ACCESS_ROLES.SUPER_ADMIN, ACCESS_ROLES.PLATFORM_SUPERADMIN), bulkUpload.single('file'), bulkImportHolidays);

router.get('/export', authorize(ACCESS_ROLES.HR_ADMIN, ACCESS_ROLES.SUPER_ADMIN, ACCESS_ROLES.PLATFORM_SUPERADMIN), exportHolidays);
router.get('/stats', authorize(ACCESS_ROLES.HR_ADMIN, ACCESS_ROLES.SUPER_ADMIN, ACCESS_ROLES.PLATFORM_SUPERADMIN), getHolidayStats);

module.exports = router;
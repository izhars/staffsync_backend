const express = require('express');
const router = express.Router();
const { apkUpload } = require('../middleware/upload');
const { protect, hrAndAbove } = require('../middleware/auth');
const ctrl = require('../controllers/apkController');

// Public routes (no auth)
router.get('/latest', ctrl.getLatestVersion);
router.get('/download', ctrl.downloadLatest);
router.get('/file/:filename', ctrl.serveApkFile);

// Protected routes
router.use(protect);
router.use(hrAndAbove); // NOTE: comments say SUPER_ADMIN only; swap for your super-admin guard if needed

router.post('/upload', apkUpload.single('apk'), ctrl.uploadApk);
router.patch('/publish/:id', ctrl.publishApk);
router.patch('/:id/url', ctrl.updateApkUrl);
router.get('/', ctrl.listVersions);
router.delete('/:id', ctrl.deleteVersion);

module.exports = router;
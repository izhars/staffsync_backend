// routes/policyRoutes.js
const express = require('express');
const multer = require('multer');
const router = express.Router();

const { protect, hrAndAbove } = require('../middleware/auth');
const policyController = require('../controllers/policyController');

// Multer memory storage for PDF/DOC documents
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 30 * 1024 * 1024 }, // 30MB
});

// All policy routes require authentication
router.use(protect);

// ── Overview Stats (HR & Admin) ──
router.get('/stats/overview', hrAndAbove, policyController.getPolicyStatsOverview);

// ── Document Upload (HR & Admin) ──
router.post('/upload-document', hrAndAbove, upload.single('document'), policyController.uploadPolicyDocument);

// ── Policy CRUD ──
router.route('/')
  .get(policyController.getPolicies)
  .post(hrAndAbove, policyController.createPolicy);

router.route('/:id')
  .get(policyController.getPolicyById)
  .put(hrAndAbove, policyController.updatePolicy)
  .delete(hrAndAbove, policyController.deletePolicy);

// ── Versioning & Status ──
router.post('/:id/new-version', hrAndAbove, policyController.publishNewVersion);
router.patch('/:id/status', hrAndAbove, policyController.updatePolicyStatus);

// ── Employee Acknowledgement ──
router.post('/:id/acknowledge', policyController.acknowledgePolicy);

// ── HR Acknowledgement Tracking & Compliance Report ──
router.get('/:id/acknowledgements', hrAndAbove, policyController.getPolicyAcknowledgements);

module.exports = router;

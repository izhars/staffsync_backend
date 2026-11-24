// routes/onboardingRoutes.js
const express = require('express');
const router = express.Router();

const {
  protect,
  hrAdminAndAbove,
} = require('../middleware/auth');

const { onboardingUpload } = require('../middleware/upload');

const {
  initiateOnboarding,
  getOnboardings,
  getMyOnboarding,
  getOnboarding,
  uploadDocument,
  deleteDocument,
  updateChecklistItem,
  verifyDocument,
  cancelOnboarding,
} = require('../controllers/onboardingController');

router.use(protect);

// ── Collection ─────────────────────────────
router.get('/', getOnboardings);
router.post('/', hrAdminAndAbove, initiateOnboarding);
router.post('/:userId', hrAdminAndAbove, initiateOnboarding);

// ── Self ───────────────────────────────────
router.get('/me', getMyOnboarding);

// ── Documents (before /:id catch-all) ──────
router.post(
  '/:id/documents',
  onboardingUpload.single('file'),   // form field: "file"
  uploadDocument
);
router.delete('/:id/documents/:docId', deleteDocument);
router.post('/:id/verify-document/:docId', hrAdminAndAbove, verifyDocument);

// ── Checklist ──────────────────────────────
router.patch('/:id/checklist/:key', updateChecklistItem);

// ── Lifecycle ──────────────────────────────
router.post('/:id/cancel', hrAdminAndAbove, cancelOnboarding);

// ── Single ─────────────────────────────────
router.get('/:id', getOnboarding);

module.exports = router;
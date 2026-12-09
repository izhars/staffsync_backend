// routes/preOnboardingRoutes.js
const express = require('express');
const router = express.Router();

const { protect, hrAdminAndAbove } = require('../middleware/auth');
const { onboardingUpload } = require('../middleware/upload');

const {
  createCandidate,
  listCandidates,
  getCandidate,
  regenerateInviteLink,
  reviewDocument,
  createEmployeeFromCandidate,
  deleteCandidate,
  getCandidatePortal,
  updateCandidatePersonalDetails,
  uploadCandidateDocument,
  submitCandidateApplication,
} = require('../controllers/preOnboardingController');

// ── Public Token-Authenticated Candidate Portal ─────────────────
router.get('/portal/:token', getCandidatePortal);
router.put('/portal/:token/details', updateCandidatePersonalDetails);
router.post(
  '/portal/:token/documents',
  onboardingUpload.single('file'),
  uploadCandidateDocument
);
router.post('/portal/:token/submit', submitCandidateApplication);

// ── Protected HR Admin Routes ───────────────────────────────────
router.use(protect, hrAdminAndAbove);

router.get('/', listCandidates);
router.post('/', createCandidate);
router.get('/:id', getCandidate);
router.post('/:id/regenerate-link', regenerateInviteLink);
router.post('/:id/documents/:docId/review', reviewDocument);
router.post('/:id/create-employee', createEmployeeFromCandidate);
router.delete('/:id', deleteCandidate);

module.exports = router;

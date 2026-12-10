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
  generateOfferLetter,
  sendOfferLetterEmail,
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
router.get('/:id/offer-letter', generateOfferLetter);
router.post('/:id/offer-letter/send', sendOfferLetterEmail);
router.delete('/:id', deleteCandidate);

module.exports = router;

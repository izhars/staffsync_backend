// routes/recruitmentRoutes.js
const express = require('express');
const router = express.Router();
const { protect, hrAdminAndAbove, managerAndAbove } = require('../middleware/auth');
const { resumeUpload } = require('../middleware/upload');
const ctrl = require('../controllers/recruitmentController');

// ── Public Career Portal Routes (No Auth) ───────────────────────
router.get('/public/job/:jobId', ctrl.getPublicJobById);
router.post(
  '/public/job/:jobId/apply',
  resumeUpload.single('resume'),
  ctrl.submitPublicApplicationByJobId
);
router.get('/public/:orgCode/jobs', ctrl.getPublicJobOpenings);
router.post(
  '/public/:orgCode/jobs/:jobId/apply',
  resumeUpload.single('resume'),
  ctrl.submitPublicApplication
);

// ── Protected Routes ────────────────────────────────────────────
router.use(protect);

// Stats & Helpers
router.get('/stats', managerAndAbove, ctrl.getRecruitmentStats);
router.get('/next-employee-id', hrAdminAndAbove, ctrl.getNextEmployeeId);

// Job Openings
router.get('/jobs', managerAndAbove, ctrl.getJobOpenings);
router.get('/jobs/:id', managerAndAbove, ctrl.getJobOpeningById);
router.post('/jobs', hrAdminAndAbove, ctrl.createJobOpening);
router.put('/jobs/:id', hrAdminAndAbove, ctrl.updateJobOpening);
router.patch('/jobs/:id/status', hrAdminAndAbove, ctrl.updateJobStatus);
router.delete('/jobs/:id', hrAdminAndAbove, ctrl.deleteJobOpening);

// Candidate Applications & Resume Uploads
router.get('/applications', managerAndAbove, ctrl.getApplications);
router.get('/applications/:id', managerAndAbove, ctrl.getApplicationById);
router.post(
  '/applications',
  managerAndAbove,
  resumeUpload.single('resume'),
  ctrl.createApplication
);
router.post(
  '/applications/:id/resume',
  managerAndAbove,
  resumeUpload.single('resume'),
  ctrl.uploadCandidateResume
);
router.patch('/applications/:id/stage', managerAndAbove, ctrl.updateApplicationStage);
router.post('/applications/:id/notes', managerAndAbove, ctrl.addApplicationNote);
router.delete('/applications/:id', hrAdminAndAbove, ctrl.deleteApplication);

// Convert Candidate to Employee
router.post('/applications/:id/convert', hrAdminAndAbove, ctrl.convertCandidateToEmployee);

// Interviews & Feedback (any authenticated interviewer or manager+ can view/submit feedback for assigned interviews)
router.get('/interviews', ctrl.getInterviews);
router.post('/interviews', managerAndAbove, ctrl.scheduleInterview);
router.patch('/interviews/:id', managerAndAbove, ctrl.updateInterview);
router.post('/interviews/:id/feedback', ctrl.submitInterviewFeedback);

module.exports = router;

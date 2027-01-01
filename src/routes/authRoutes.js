// routes/auth.js
const express = require('express');
const router = express.Router();
const { profileUpload } = require('../middleware/upload');

const {
  register,
  login,
  logout,
  getMe,
  updateProfile,
  getMyProfileRequests,
  getProfileUpdateRequests,
  reviewProfileUpdateRequest,
  toggleWebLoginAccess,
  changePassword,
  forgotPassword,
  resetPassword,
  getManagers,
  assignManager,
  resetDevice,
  setVerification,
  checkVerification,
  updateProfilePicture,
  getUsers,
  updateFcmToken,
  // ── sessions ──
  getSessions,
  revokeSession,
  revokeAllOtherSessions,
  getUserSessions,
  adminRevokeSession,
  verifyTwoFactorLogin,
  resendTwoFactorCode,
  refreshToken,
  getPrivacyNotice,
  recordDpdpConsent,
  withdrawBiometricConsent,
} = require('../controllers/authController');

const { protect, hrAndAbove } = require('../middleware/auth');
const { registerValidator, loginValidator } = require('../validators/authValidator');
const { loginLimiter, loginAccountLimiter, forgotPasswordLimiter, registerLimiter } = require('../middleware/rateLimit');

// ── Public ──────────────────────────────────────────────────────
router.post('/login', loginValidator, loginLimiter, loginAccountLimiter, login);
router.get('/privacy-notice', getPrivacyNotice);
router.post('/refresh-token', refreshToken);
router.post('/forgot-password', forgotPasswordLimiter, forgotPassword);
router.post('/2fa/verify-login', loginLimiter, verifyTwoFactorLogin);   // ← NEW
router.post('/2fa/resend', loginLimiter, resendTwoFactorCode);           // ← NEW

// Accept both PUT and POST — client-side method confusion se bachne ke liye
router.put('/reset-password/:token', resetPassword);
router.post('/reset-password/:token', resetPassword);

// ── Protected (HR Admin / Superadmin) ───────────────────────────
router.post('/register', protect, hrAndAbove, registerValidator, registerLimiter, register);
router.put('/reset-device/:userId', protect, hrAndAbove, resetDevice);
router.put('/verify/:userId', protect, hrAndAbove, setVerification);
router.put('/users/:userId/web-access', protect, hrAndAbove, toggleWebLoginAccess);
router.get('/managers', protect, hrAndAbove, getManagers);
router.patch('/assign-manager/:userId', protect, hrAndAbove, assignManager);
router.get('/users', protect, hrAndAbove, getUsers);
router.get('/profile-requests', protect, hrAndAbove, getProfileUpdateRequests);
router.put('/profile-requests/:id/review', protect, hrAndAbove, reviewProfileUpdateRequest);

// ── Admin session management (HR Admin / Superadmin) ────────────
router.get('/users/:userId/sessions', protect, hrAndAbove, getUserSessions);
router.delete('/users/:userId/sessions/:sessionId', protect, hrAndAbove, adminRevokeSession);

// ── Authenticated user routes ───────────────────────────────────
router.use(protect);

router.post('/logout', logout);
router.post('/dpdp-consent', recordDpdpConsent);
router.delete('/biometric-data', withdrawBiometricConsent);
router.get('/me', getMe);
router.put('/update-profile', updateProfile);
router.get('/profile-requests/my', getMyProfileRequests);
router.put('/change-password', changePassword);
router.get('/check-verification', checkVerification);
router.put('/profile-picture', profileUpload.single('file'), updateProfilePicture);
// Register/refresh this device's push token (call after login and whenever
// FCM rotates the token).
router.put('/fcm-token', updateFcmToken);

// ── My active sessions (devices) ────────────────────────────────
router.get('/sessions', getSessions);
router.delete('/sessions', revokeAllOtherSessions);      // revoke all *other* devices
router.delete('/sessions/:sessionId', revokeSession);    // revoke one device

module.exports = router;
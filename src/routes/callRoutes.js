// routes/callRoutes.js
const express = require('express');
const router = express.Router();

const {
  startCall,
  acceptCall,
  declineCall,
  endCall,
  getCallById,
  getCallByRoomId,
  updateCallStatus,
  notifyCallEvent,
  getOngoingCalls,
  getCallHistory
} = require('../controllers/callController');

const { protect } = require('../middleware/auth');

router.use(protect);

// ─────────────────────────────────────────────
// Static routes
// ─────────────────────────────────────────────
router.post('/start', startCall);
router.post('/accept', acceptCall);
router.post('/decline', declineCall);
router.post('/end', endCall);
router.get('/history', getCallHistory);
// ─────────────────────────────────────────────
// Parameterized routes — MUST come after static
// ─────────────────────────────────────────────
router.get('/room/:roomId', getCallByRoomId);
router.get('/ongoing/:userId', getOngoingCalls);
router.put('/:callId/status', updateCallStatus);
router.post('/:callId/notify', notifyCallEvent);
router.get('/:callId', getCallById);

module.exports = router;
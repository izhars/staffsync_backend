// src/routes/ticketRoutes.js
const express = require('express');
const router = express.Router();
const { protect, hrAndAbove } = require('../middleware/auth');
const {
  createTicket,
  getTickets,
  getMyTickets,
  getTicketById,
  addReply,
  assignTicket,
  updateTicketStatus,
  updateTicketPriority,
  getTicketStats,
  deleteTicket,
  getUserTickets
} = require('../controllers/ticketController');

// Creation and Listing
router.post('/', protect, createTicket);
router.get('/', protect, getTickets);
router.get('/my-tickets', protect, getMyTickets);
router.get('/stats', protect, getTicketStats);

// Backward compatibility for GET /:userId
router.get('/user/:userId', protect, getUserTickets);

// Specific ticket operations
router.get('/:id', protect, getTicketById);
router.post('/:id/replies', protect, addReply);
router.patch('/:id/assign', protect, hrAndAbove, assignTicket);
router.patch('/:id/status', protect, updateTicketStatus);
router.patch('/:id/priority', protect, hrAndAbove, updateTicketPriority);
router.delete('/:id', protect, hrAndAbove, deleteTicket);

module.exports = router;

// src/controllers/ticketController.js
const Ticket = require('../models/Ticket');
const User = require('../models/User');
const { ACCESS_ROLES, normalizeRoleName } = require('../constants/roles');
const { notifyUser, notifyUsers } = require('../utils/notify');
const AppError = require('../utils/appError');
const { getTenantFilter, getTenantId } = require('../utils/tenantFilter');

const ADMIN_ROLES = [ACCESS_ROLES.SUPER_ADMIN, ACCESS_ROLES.HR_ADMIN];

const isAdminRole = (role) => {
  const norm = normalizeRoleName(role);
  return ADMIN_ROLES.includes(norm);
};

// ── CREATE TICKET ──────────────────────────────────────────────
exports.createTicket = async (req, res, next) => {
  try {
    const { subject, category, priority = 'Medium', description, message, attachments = [] } = req.body;
    const desc = description || message;
    const tenantFilter = getTenantFilter(req);
    const orgId = getTenantId(req);

    if (!subject || !subject.trim()) {
      return res.status(400).json({ success: false, message: 'Subject is required' });
    }
    if (!category) {
      return res.status(400).json({ success: false, message: 'Category is required' });
    }
    if (!desc || !desc.trim()) {
      return res.status(400).json({ success: false, message: 'Description is required' });
    }

    const validCategories = Ticket.TICKET_CATEGORIES || ['Attendance', 'Payroll', 'Leave', 'Technical', 'HR', 'Other'];
    if (!validCategories.includes(category)) {
      return res.status(400).json({
        success: false,
        message: `Invalid category. Must be one of: ${validCategories.join(', ')}`
      });
    }

    const validPriorities = Ticket.TICKET_PRIORITIES || ['Low', 'Medium', 'High', 'Urgent'];
    if (priority && !validPriorities.includes(priority)) {
      return res.status(400).json({
        success: false,
        message: `Invalid priority. Must be one of: ${validPriorities.join(', ')}`
      });
    }

    const formattedAttachments = (attachments || []).map(att => {
      if (typeof att === 'string') return { url: att };
      return {
        url: att.url,
        filename: att.filename || att.originalName || att.name,
        originalName: att.originalName || att.filename || att.name,
        mimeType: att.mimeType || att.type,
        size: att.size,
        publicId: att.publicId
      };
    }).filter(att => att && att.url);

    const ticket = new Ticket({
      organization: orgId || null,
      user: req.user._id,
      subject: subject.trim(),
      category,
      priority,
      status: 'Open',
      description: desc.trim(),
      attachments: formattedAttachments,
      statusHistory: [
        {
          status: 'Open',
          changedBy: req.user._id,
          notes: 'Ticket raised',
          changedAt: new Date()
        }
      ]
    });

    await ticket.save();
    await ticket.populate('user', 'firstName lastName employeeId email department profilePicture');

    // Send notifications to Super Admin & HR Admin within same tenant
    try {
      const targetRoles = [ACCESS_ROLES.SUPER_ADMIN, ACCESS_ROLES.HR_ADMIN];
      if (category === 'Payroll') targetRoles.push(ACCESS_ROLES.FINANCE);

      const staffUsers = await User.find({
        ...tenantFilter,
        role: { $in: targetRoles },
        isActive: true,
        _id: { $ne: req.user._id }
      }).select('_id');

      const staffIds = staffUsers.map(u => u._id);
      if (staffIds.length > 0) {
        notifyUsers(staffIds, {
          title: `🎫 New Ticket: ${ticket.ticketId}`,
          body: `${req.user.firstName} ${req.user.lastName} raised [${category}]: ${ticket.subject}`,
          type: 'ticket',
          data: {
            ticketId: ticket._id.toString(),
            ticketCode: ticket.ticketId,
            category: ticket.category,
            priority: ticket.priority
          }
        }).catch(err => console.error('[ticket-notif] Error sending new ticket push:', err));
      }
    } catch (notifErr) {
      console.warn('[ticket-notif] Failed to dispatch new ticket notification:', notifErr.message);
    }

    res.status(201).json({
      success: true,
      message: 'Ticket created successfully',
      ticket,
      data: ticket
    });
  } catch (err) {
    console.error('createTicket error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
};

// ── GET TICKETS (LISTING WITH FILTERING & ROLE ENFORCEMENT) ────
exports.getTickets = async (req, res, next) => {
  try {
    const {
      page = 1,
      limit = 20,
      status,
      category,
      priority,
      assignedTo,
      search,
      myTickets,
      sortBy = 'updatedAt',
      sortOrder = 'desc'
    } = req.query;

    const isAdmin = isAdminRole(req.user?.role);
    const filter = { ...getTenantFilter(req) };

    // Enforce role-based access
    if (!isAdmin || myTickets === 'true') {
      filter.user = req.user._id;
    }

    if (status && status !== 'all') {
      filter.status = status;
    }
    if (category && category !== 'all') {
      filter.category = category;
    }
    if (priority && priority !== 'all') {
      filter.priority = priority;
    }
    if (assignedTo && assignedTo !== 'all') {
      filter.assignedTo = assignedTo;
    }

    if (search && search.trim()) {
      const regex = new RegExp(search.trim(), 'i');
      filter.$or = [
        { ticketId: regex },
        { subject: regex },
        { description: regex }
      ];
    }

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
    const skip = (pageNum - 1) * limitNum;

    const sortObj = { [sortBy]: sortOrder === 'asc' ? 1 : -1 };

    const total = await Ticket.countDocuments(filter);
    const tickets = await Ticket.find(filter)
      .sort(sortObj)
      .skip(skip)
      .limit(limitNum)
      .populate('user', 'firstName lastName employeeId email department profilePicture')
      .populate('assignedTo', 'firstName lastName employeeId email role profilePicture')
      .populate('assignedBy', 'firstName lastName')
      .lean();

    // If not admin, sanitize replies to remove internal private notes
    const sanitizedTickets = tickets.map(t => {
      if (!isAdmin) {
        t.replies = (t.replies || []).filter(r => !r.isPrivateNote);
      }
      return t;
    });

    res.json({
      success: true,
      data: sanitizedTickets,
      tickets: sanitizedTickets,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        pages: Math.ceil(total / limitNum)
      }
    });
  } catch (err) {
    console.error('getTickets error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
};

// ── GET MY TICKETS (CONVENIENCE ROUTE) ─────────────────────────
exports.getMyTickets = async (req, res, next) => {
  req.query.myTickets = 'true';
  return exports.getTickets(req, res, next);
};

// ── GET TICKET BY ID / DETAILS ────────────────────────────────
exports.getTicketById = async (req, res, next) => {
  try {
    const { id } = req.params;
    const tenantFilter = getTenantFilter(req);
    let ticket;

    // Support lookup by Mongo ObjectId or human-readable ticketId
    if (id.startsWith('TIC-')) {
      ticket = await Ticket.findOne({ ticketId: id.toUpperCase(), ...tenantFilter });
    } else {
      ticket = await Ticket.findOne({ _id: id, ...tenantFilter });
    }

    if (!ticket) {
      return res.status(404).json({ success: false, message: 'Ticket not found' });
    }

    const isAdmin = isAdminRole(req.user?.role);
    const isOwner = ticket.user.toString() === req.user._id.toString();

    // Visibility check
    if (!isAdmin && !isOwner) {
      return res.status(403).json({
        success: false,
        message: 'You are not authorized to view this ticket'
      });
    }

    await ticket.populate([
      { path: 'user', select: 'firstName lastName employeeId email department profilePicture' },
      { path: 'assignedTo', select: 'firstName lastName employeeId email role profilePicture' },
      { path: 'assignedBy', select: 'firstName lastName' },
      { path: 'replies.sender', select: 'firstName lastName employeeId email role profilePicture' },
      { path: 'statusHistory.changedBy', select: 'firstName lastName' }
    ]);

    const ticketObj = ticket.toObject();

    // Hide internal notes from non-admin users
    if (!isAdmin) {
      ticketObj.replies = (ticketObj.replies || []).filter(r => !r.isPrivateNote);
    }

    res.json({
      success: true,
      data: ticketObj,
      ticket: ticketObj
    });
  } catch (err) {
    console.error('getTicketById error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
};

// ── ADD REPLY OR PRIVATE NOTE ─────────────────────────────────
exports.addReply = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { message, attachments = [], isPrivateNote = false } = req.body;
    const tenantFilter = getTenantFilter(req);

    if (!message || !message.trim()) {
      return res.status(400).json({ success: false, message: 'Reply message cannot be empty' });
    }

    const ticket = await Ticket.findOne({ _id: id, ...tenantFilter });
    if (!ticket) {
      return res.status(404).json({ success: false, message: 'Ticket not found' });
    }

    const isAdmin = isAdminRole(req.user?.role);
    const isOwner = ticket.user.toString() === req.user._id.toString();

    if (!isAdmin && !isOwner) {
      return res.status(403).json({
        success: false,
        message: 'You are not authorized to reply to this ticket'
      });
    }

    // Only Admin/HR can create private internal notes
    const effectivePrivateNote = isAdmin ? Boolean(isPrivateNote) : false;

    const formattedAttachments = (attachments || []).map(att => {
      if (typeof att === 'string') return { url: att };
      return {
        url: att.url,
        filename: att.filename || att.originalName || att.name,
        originalName: att.originalName || att.filename || att.name,
        mimeType: att.mimeType || att.type,
        size: att.size,
        publicId: att.publicId
      };
    }).filter(att => att && att.url);

    ticket.replies.push({
      sender: req.user._id,
      message: message.trim(),
      attachments: formattedAttachments,
      isPrivateNote: effectivePrivateNote,
      createdAt: new Date()
    });

    // If employee replies and ticket was Resolved/Closed, auto-reopen
    if (isOwner && !isAdmin) {
      if (['Resolved', 'Closed'].includes(ticket.status)) {
        ticket.status = 'Reopened';
        ticket.reopenedAt = new Date();
        ticket.statusHistory.push({
          status: 'Reopened',
          changedBy: req.user._id,
          notes: 'Customer replied after resolution',
          changedAt: new Date()
        });
      } else if (ticket.status === 'Waiting') {
        ticket.status = 'In Progress';
        ticket.statusHistory.push({
          status: 'In Progress',
          changedBy: req.user._id,
          notes: 'Customer replied with additional information',
          changedAt: new Date()
        });
      }
    } else if (isAdmin && !effectivePrivateNote) {
      // If admin replied publicly and ticket was Open, move to In Progress or Waiting
      if (ticket.status === 'Open') {
        ticket.status = 'In Progress';
      }
    }

    await ticket.save();

    await ticket.populate([
      { path: 'user', select: 'firstName lastName employeeId email department profilePicture' },
      { path: 'assignedTo', select: 'firstName lastName employeeId email role profilePicture' },
      { path: 'assignedBy', select: 'firstName lastName' },
      { path: 'replies.sender', select: 'firstName lastName employeeId email role profilePicture' },
      { path: 'statusHistory.changedBy', select: 'firstName lastName' }
    ]);

    // Send Notification
    try {
      if (isOwner && !isAdmin) {
        // Employee replied -> notify assignee or HR/Admin
        const recipients = [];
        if (ticket.assignedTo && ticket.assignedTo._id.toString() !== req.user._id.toString()) {
          recipients.push(ticket.assignedTo._id);
        } else {
          const staff = await User.find({
            ...tenantFilter,
            role: { $in: [ACCESS_ROLES.SUPER_ADMIN, ACCESS_ROLES.HR_ADMIN] },
            isActive: true
          }).select('_id');
          recipients.push(...staff.map(u => u._id));
        }

        if (recipients.length > 0) {
          notifyUsers(recipients, {
            title: `💬 Reply on #${ticket.ticketId}`,
            body: `${req.user.firstName}: ${message.trim().slice(0, 100)}`,
            type: 'ticket',
            data: { ticketId: ticket._id.toString(), ticketCode: ticket.ticketId }
          }).catch(() => {});
        }
      } else if (isAdmin && !effectivePrivateNote) {
        // Admin replied publicly -> notify employee
        if (ticket.user && ticket.user._id.toString() !== req.user._id.toString()) {
          notifyUser(ticket.user._id, {
            title: `💬 New Reply on #${ticket.ticketId}`,
            body: `Support: ${message.trim().slice(0, 100)}`,
            type: 'ticket',
            data: { ticketId: ticket._id.toString(), ticketCode: ticket.ticketId }
          }).catch(() => {});
        }
      }
    } catch (notifErr) {
      console.warn('[ticket-reply] Failed to dispatch reply push:', notifErr.message);
    }

    const ticketObj = ticket.toObject();
    if (!isAdmin) {
      ticketObj.replies = (ticketObj.replies || []).filter(r => !r.isPrivateNote);
    }

    res.json({
      success: true,
      message: effectivePrivateNote ? 'Private note added successfully' : 'Reply sent successfully',
      data: ticketObj,
      ticket: ticketObj
    });
  } catch (err) {
    console.error('addReply error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
};

// ── ASSIGN TICKET ─────────────────────────────────────────────
exports.assignTicket = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { assignedTo } = req.body;
    const tenantFilter = getTenantFilter(req);

    const ticket = await Ticket.findOne({ _id: id, ...tenantFilter });
    if (!ticket) {
      return res.status(404).json({ success: false, message: 'Ticket not found' });
    }

    let assignedUser = null;
    if (assignedTo) {
      assignedUser = await User.findOne({ _id: assignedTo, ...tenantFilter }).select('firstName lastName email role');
      if (!assignedUser) {
        return res.status(404).json({ success: false, message: 'Assignee user not found' });
      }
      ticket.assignedTo = assignedUser._id;
      ticket.assignedBy = req.user._id;
      ticket.assignedAt = new Date();
    } else {
      // Unassign
      ticket.assignedTo = null;
      ticket.assignedBy = null;
      ticket.assignedAt = null;
    }

    await ticket.save();
    await ticket.populate([
      { path: 'user', select: 'firstName lastName employeeId email department profilePicture' },
      { path: 'assignedTo', select: 'firstName lastName employeeId email role profilePicture' },
      { path: 'assignedBy', select: 'firstName lastName' },
      { path: 'replies.sender', select: 'firstName lastName employeeId email role profilePicture' }
    ]);

    // Notify assigned staff
    if (assignedUser && assignedUser._id.toString() !== req.user._id.toString()) {
      notifyUser(assignedUser._id, {
        title: `📋 Ticket #${ticket.ticketId} Assigned to You`,
        body: `${ticket.subject} (Priority: ${ticket.priority})`,
        type: 'ticket',
        data: { ticketId: ticket._id.toString(), ticketCode: ticket.ticketId }
      }).catch(() => {});
    }

    res.json({
      success: true,
      message: assignedUser ? `Assigned to ${assignedUser.firstName} ${assignedUser.lastName}` : 'Ticket unassigned',
      data: ticket,
      ticket
    });
  } catch (err) {
    console.error('assignTicket error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
};

// ── UPDATE STATUS ─────────────────────────────────────────────
exports.updateTicketStatus = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { status, notes } = req.body;
    const tenantFilter = getTenantFilter(req);

    const validStatuses = Ticket.TICKET_STATUSES || ['Open', 'In Progress', 'Waiting', 'Resolved', 'Closed', 'Reopened'];
    if (!status || !validStatuses.includes(status)) {
      return res.status(400).json({
        success: false,
        message: `Invalid status. Must be one of: ${validStatuses.join(', ')}`
      });
    }

    const ticket = await Ticket.findOne({ _id: id, ...tenantFilter });
    if (!ticket) {
      return res.status(404).json({ success: false, message: 'Ticket not found' });
    }

    const isAdmin = isAdminRole(req.user?.role);
    const isOwner = ticket.user.toString() === req.user._id.toString();

    // Permissions: Admins can change to any status. Owner can Reopen or Close.
    if (!isAdmin) {
      if (!isOwner) {
        return res.status(403).json({ success: false, message: 'Not authorized to update this ticket' });
      }
      if (!['Reopened', 'Closed'].includes(status)) {
        return res.status(403).json({
          success: false,
          message: 'Employees can only Reopen or Close their own tickets'
        });
      }
    }

    const prevStatus = ticket.status;
    ticket.status = status;

    if (status === 'Resolved') ticket.resolvedAt = new Date();
    if (status === 'Closed') ticket.closedAt = new Date();
    if (status === 'Reopened') ticket.reopenedAt = new Date();

    ticket.statusHistory.push({
      status,
      changedBy: req.user._id,
      notes: notes || `Status changed from ${prevStatus} to ${status}`,
      changedAt: new Date()
    });

    await ticket.save();
    await ticket.populate([
      { path: 'user', select: 'firstName lastName employeeId email department profilePicture' },
      { path: 'assignedTo', select: 'firstName lastName employeeId email role profilePicture' },
      { path: 'assignedBy', select: 'firstName lastName' },
      { path: 'replies.sender', select: 'firstName lastName employeeId email role profilePicture' }
    ]);

    // Send notifications
    try {
      if (isAdmin && ticket.user && ticket.user._id.toString() !== req.user._id.toString()) {
        notifyUser(ticket.user._id, {
          title: `🔄 Ticket #${ticket.ticketId} ${status}`,
          body: `Status changed to "${status}".${notes ? ` Note: ${notes}` : ''}`,
          type: 'ticket',
          data: { ticketId: ticket._id.toString(), ticketCode: ticket.ticketId, status }
        }).catch(() => {});
      } else if (isOwner && !isAdmin) {
        const notifyTarget = ticket.assignedTo?._id;
        if (notifyTarget) {
          notifyUser(notifyTarget, {
            title: `🔄 Ticket #${ticket.ticketId} ${status}`,
            body: `${req.user.firstName} marked ticket as ${status}`,
            type: 'ticket',
            data: { ticketId: ticket._id.toString(), ticketCode: ticket.ticketId, status }
          }).catch(() => {});
        }
      }
    } catch (notifErr) {
      console.warn('[ticket-status] Failed to dispatch status push:', notifErr.message);
    }

    res.json({
      success: true,
      message: `Status updated to ${status}`,
      data: ticket,
      ticket
    });
  } catch (err) {
    console.error('updateTicketStatus error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
};

// ── UPDATE PRIORITY ───────────────────────────────────────────
exports.updateTicketPriority = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { priority } = req.body;
    const tenantFilter = getTenantFilter(req);

    const validPriorities = Ticket.TICKET_PRIORITIES || ['Low', 'Medium', 'High', 'Urgent'];
    if (!priority || !validPriorities.includes(priority)) {
      return res.status(400).json({
        success: false,
        message: `Invalid priority. Must be one of: ${validPriorities.join(', ')}`
      });
    }

    const ticket = await Ticket.findOne({ _id: id, ...tenantFilter });
    if (!ticket) {
      return res.status(404).json({ success: false, message: 'Ticket not found' });
    }

    ticket.priority = priority;
    await ticket.save();

    res.json({
      success: true,
      message: `Priority updated to ${priority}`,
      data: ticket,
      ticket
    });
  } catch (err) {
    console.error('updateTicketPriority error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
};

// ── TICKET STATISTICS ─────────────────────────────────────────
exports.getTicketStats = async (req, res, next) => {
  try {
    const isAdmin = isAdminRole(req.user?.role);
    const match = { ...getTenantFilter(req) };

    if (!isAdmin) {
      match.user = req.user._id;
    }

    const [total, byStatusAgg, byPriorityAgg, byCategoryAgg] = await Promise.all([
      Ticket.countDocuments(match),
      Ticket.aggregate([
        { $match: match },
        { $group: { _id: '$status', count: { $sum: 1 } } }
      ]),
      Ticket.aggregate([
        { $match: match },
        { $group: { _id: '$priority', count: { $sum: 1 } } }
      ]),
      Ticket.aggregate([
        { $match: match },
        { $group: { _id: '$category', count: { $sum: 1 } } }
      ])
    ]);

    const byStatus = {
      Open: 0,
      'In Progress': 0,
      Waiting: 0,
      Resolved: 0,
      Closed: 0,
      Reopened: 0
    };
    byStatusAgg.forEach(item => {
      if (item._id && byStatus[item._id] !== undefined) {
        byStatus[item._id] = item.count;
      }
    });

    const byPriority = {
      Low: 0,
      Medium: 0,
      High: 0,
      Urgent: 0
    };
    byPriorityAgg.forEach(item => {
      if (item._id && byPriority[item._id] !== undefined) {
        byPriority[item._id] = item.count;
      }
    });

    const byCategory = {};
    (Ticket.TICKET_CATEGORIES || []).forEach(c => { byCategory[c] = 0; });
    byCategoryAgg.forEach(item => {
      if (item._id) {
        byCategory[item._id] = item.count;
      }
    });

    res.json({
      success: true,
      data: {
        total,
        byStatus,
        byPriority,
        byCategory
      }
    });
  } catch (err) {
    console.error('getTicketStats error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
};

// ── DELETE TICKET (ADMIN ONLY) ────────────────────────────────
exports.deleteTicket = async (req, res, next) => {
  try {
    const { id } = req.params;
    const tenantFilter = getTenantFilter(req);
    const ticket = await Ticket.findOneAndDelete({ _id: id, ...tenantFilter });
    if (!ticket) {
      return res.status(404).json({ success: false, message: 'Ticket not found' });
    }
    res.json({ success: true, message: 'Ticket deleted successfully' });
  } catch (err) {
    console.error('deleteTicket error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
};

// ── BACKWARD COMPATIBILITY: GET USER TICKETS ─────────────────
exports.getUserTickets = async (req, res, next) => {
  const { userId } = req.params;
  const isAdmin = isAdminRole(req.user?.role);
  if (!isAdmin && req.user._id.toString() !== userId) {
    return res.status(403).json({ success: false, message: 'Not authorized' });
  }
  req.query.myTickets = 'true';
  return exports.getTickets(req, res, next);
};

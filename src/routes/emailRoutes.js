// routes/emailRoutes.js
const express = require('express');
const router = express.Router();
const emailService = require('../services/emailService');
const User = require('../models/User');
const Department = require('../models/Department');
const { protect, authorize } = require('../middleware/auth');
const { ACCESS_ROLES } = require('../constants/roles');
const { getTenantFilter } = require('../utils/tenantFilter');

// Get selectable email recipients (employees with valid email + departments)
router.get('/recipients', protect, authorize(ACCESS_ROLES.HR_ADMIN, ACCESS_ROLES.SUPER_ADMIN), async (req, res) => {
  try {
    const tenantFilter = getTenantFilter(req);
    const [users, departments] = await Promise.all([
      User.find({
        ...tenantFilter,
        isDeleted: { $ne: true },
        isActive: true,
      })
        .select('firstName lastName fullName employeeId email employeeType department')
        .populate('department', 'name')
        .lean(),
      Department.find({ ...tenantFilter }).select('name').lean(),
    ]);

    const employees = users
      .filter((u) => u.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(u.email).trim()))
      .map((u) => ({
        _id: u._id,
        employeeId: u.employeeId || '',
        name: u.fullName || `${u.firstName || ''} ${u.lastName || ''}`.trim() || u.employeeId,
        email: String(u.email).trim(),
        employeeType: u.employeeType || 'office',
        departmentId: u.department?._id ? String(u.department._id) : u.department ? String(u.department) : '',
        departmentName: u.department?.name || '',
      }));

    res.json({
      success: true,
      employees,
      departments: departments.map((d) => ({ _id: String(d._id), name: d.name })),
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Verify email configuration (Super Admin only)
router.get('/verify', protect, authorize(ACCESS_ROLES.SUPER_ADMIN), async (req, res) => {
  try {
    await emailService.verifyEmailConfig();
    res.json({
      success: true,
      message: 'Email service is configured correctly'
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

// Get email service stats (Super Admin only)
router.get('/stats', protect, authorize(ACCESS_ROLES.SUPER_ADMIN), async (req, res) => {
  try {
    const stats = await emailService.getEmailStats();
    res.json({
      success: true,
      data: stats
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

// Send test email (Super Admin only)
router.post('/test', protect, authorize(ACCESS_ROLES.SUPER_ADMIN), async (req, res) => {
  try {
    const { email } = req.body;

    if (!email) {
      return res.status(400).json({
        success: false,
        error: 'Email is required'
      });
    }

    await emailService.clearTemplateCache();
    const result = await emailService.sendTestEmail(email);

    res.json({
      success: true,
      message: 'Test email sent successfully',
      messageId: result.messageId
    });
  } catch (error) {
    console.error('🔥 Test email error:', error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

// Send announcement email (Admin/HR only)
router.post('/announcement', protect, authorize(ACCESS_ROLES.HR_ADMIN, ACCESS_ROLES.SUPER_ADMIN), async (req, res) => {
  try {
    const { recipients, title, message, priority } = req.body;

    if (!recipients || !recipients.length || !title || !message) {
      return res.status(400).json({
        success: false,
        error: 'Recipients, title, and message are required'
      });
    }

    const announcement = {
      title,
      message,
      priority: priority || 'normal',
      author: `${req.user.firstName} ${req.user.lastName}`,
      date: new Date()
    };

    const result = await emailService.sendAnnouncementEmail(
      recipients,
      announcement
    );

    res.json({
      success: true,
      message: 'Announcement emails sent',
      stats: result
    });
  } catch (error) {
    console.error('Announcement email error:', error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

// Send bulk email (Admin only)
router.post('/bulk', protect, authorize(ACCESS_ROLES.HR_ADMIN, ACCESS_ROLES.SUPER_ADMIN), async (req, res) => {
  try {
    const { emails, subject, html, options } = req.body;

    if (!emails || !emails.length || !subject || !html) {
      return res.status(400).json({
        success: false,
        error: 'Emails, subject, and html content are required'
      });
    }

    const result = await emailService.sendBulkEmail(
      emails,
      subject,
      html,
      options
    );

    res.json({
      success: true,
      message: 'Bulk email sent',
      stats: result
    });
  } catch (error) {
    console.error('Bulk email error:', error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

// Clear template cache (Super Admin only)
router.post('/clear-cache', protect, authorize(ACCESS_ROLES.SUPER_ADMIN), async (req, res) => {
  try {
    emailService.clearTemplateCache();
    res.json({
      success: true,
      message: 'Template cache cleared successfully'
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

// Send custom email (Admin/HR only)
router.post('/send', protect, authorize(ACCESS_ROLES.HR_ADMIN, ACCESS_ROLES.SUPER_ADMIN), async (req, res) => {
  try {
    const { to, subject, html, text, attachments } = req.body;

    if (!to || !subject || (!html && !text)) {
      return res.status(400).json({
        success: false,
        error: 'To, subject, and content (html or text) are required'
      });
    }

    const result = await emailService.sendEmail({
      to,
      subject,
      html,
      text,
      attachments
    });

    res.json({
      success: true,
      message: 'Email sent successfully',
      messageId: result.messageId
    });
  } catch (error) {
    console.error('Send email error:', error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

module.exports = router;
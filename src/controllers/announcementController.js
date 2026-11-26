const Announcement = require('../models/Announcement');
const User = require('../models/User');
const AppError = require('../utils/appError');
const asyncHandler = require('../utils/asyncHandler');
const notificationService = require('../firebase/notificationService');
const { getTenantFilter, getTenantId } = require('../utils/tenantFilter');

// Resolve the audience of an announcement to a list of user IDs.
async function resolveAnnouncementAudience({ targetAudience = {} } = {}) {
  const { type, employees = [], departments = [] } = targetAudience;

  if (type === 'all') {
    const users = await User.find({ isActive: true }).select('_id').lean();
    return users.map((u) => u._id);
  }

  if (type === 'employees') {
    if (!employees.length) return [];
    const users = await User.find({ _id: { $in: employees }, isActive: true })
      .select('_id')
      .lean();
    return users.map((u) => u._id);
  }

  if (type === 'departments') {
    if (!departments.length) return [];
    const users = await User.find({ department: { $in: departments }, isActive: true })
      .select('_id')
      .lean();
    return users.map((u) => u._id);
  }

  return [];
}

// Persist + socket + push to the whole audience in one bulk pass.
async function notifyAnnouncementToAudience(announcement) {
  const userIds = await resolveAnnouncementAudience(announcement);
  if (!userIds.length) {
    return { count: 0, recipientIds: [], socket: null, fcm: null };
  }

  return notificationService.createNotificationDirect(
    {
      userIds,
      roles: [],
      title: `📢 ${announcement.title}`,
      message: announcement.description,
      type: 'announcement',
      link: `/announcements/${announcement._id}`,
      meta: {
        type: 'announcement',
        announcementId: announcement._id.toString(),
        priority: announcement.priority,
      },
    },
    announcement.createdBy || null,
    { urgent: announcement.priority === 'urgent' } // optional
  );
}

// @desc    Get all announcements
// @route   GET /api/announcements
// @access  Private
exports.getAllAnnouncements = asyncHandler(async (req, res) => {
  const { type, priority } = req.query;
  const tenantFilter = getTenantFilter(req);

  const query = { ...tenantFilter, isActive: true };

  if (type) query.type = type;
  if (priority) query.priority = priority;

  query.$or = [
    { 'targetAudience.type': 'all' },
    { 'targetAudience.employees': req.user.id },
    { 'targetAudience.departments': req.user.department }
  ];

  const announcements = await Announcement.find(query)
    .populate('createdBy', 'firstName lastName email profilePicture')
    .sort({ priority: -1, publishDate: -1 });

  res.status(200).json({
    success: true,
    count: announcements.length,
    announcements
  });
});

// @desc    Get single announcement
// @route   GET /api/announcements/:id
// @access  Private
exports.getAnnouncement = asyncHandler(async (req, res) => {
  const tenantFilter = getTenantFilter(req);
  const announcement = await Announcement.findOne({ _id: req.params.id, ...tenantFilter })
    .populate('createdBy', 'firstName lastName email profilePicture')
    .populate('targetAudience.departments', 'name')
    .populate('targetAudience.employees', 'firstName lastName email');

  if (!announcement) {
    throw new AppError('Announcement not found', 404, {
      code: 'ANNOUNCEMENT_NOT_FOUND',
    });
  }

  const hasRead = announcement.readBy.some(
    r => r.user.toString() === req.user.id
  );

  if (!hasRead) {
    announcement.readBy.push({ user: req.user.id });
    await announcement.save();
  }

  res.status(200).json({ success: true, announcement });
});

// @desc    Create announcement
// @route   POST /api/announcements
// @access  Private (HR, Admin)
exports.createAnnouncement = asyncHandler(async (req, res) => {
  const orgId = getTenantId(req);
  const announcement = await Announcement.create({
    ...req.body,
    createdBy: req.user.id,
    ...(orgId ? { organization: orgId } : {}),
  });
  await announcement.populate('createdBy', 'firstName lastName email');

  // Persist first, then fan out; never fail the request on push errors.
  let notificationReport = null;
  try {
    notificationReport = await notifyAnnouncementToAudience(announcement);
  } catch (err) {
    console.error(
      `[announcement] fan-out failed for ${announcement._id}:`,
      err.message
    );
  }

  res.status(201).json({
    success: true,
    message: 'Announcement created successfully',
    announcement,
    notifications: notificationReport
      ? {
          count: notificationReport.recipientIds.length,
          push: notificationReport.fcm
            ? {
                attempted: notificationReport.fcm.attempted,
                success: notificationReport.fcm.success,
                failure: notificationReport.fcm.failure,
              }
            : null,
        }
      : null,
  });
});

// @desc    Update announcement
// @route   PUT /api/announcements/:id
// @access  Private (HR, Admin)
exports.updateAnnouncement = asyncHandler(async (req, res) => {
  const tenantFilter = getTenantFilter(req);
  let announcement = await Announcement.findOne({ _id: req.params.id, ...tenantFilter });
  if (!announcement) {
    throw new AppError('Announcement not found', 404, {
      code: 'ANNOUNCEMENT_NOT_FOUND',
    });
  }

  announcement = await Announcement.findOneAndUpdate(
    { _id: req.params.id, ...tenantFilter },
    req.body,
    { new: true, runValidators: true }
  ).populate('createdBy');

  res.status(200).json({
    success: true,
    message: 'Announcement updated successfully',
    announcement
  });
});

// @desc    Delete announcement
// @route   DELETE /api/announcements/:id
// @access  Private (HR, Admin)
exports.deleteAnnouncement = asyncHandler(async (req, res) => {
  const tenantFilter = getTenantFilter(req);
  const announcement = await Announcement.findOne({ _id: req.params.id, ...tenantFilter });
  if (!announcement) {
    throw new AppError('Announcement not found', 404, {
      code: 'ANNOUNCEMENT_NOT_FOUND',
    });
  }

  // Soft delete
  announcement.isActive = false;
  await announcement.save();

  res.status(200).json({
    success: true,
    message: 'Announcement deleted successfully'
  });
});
// controllers/aboutController.js
const About = require('../models/About');
const TeamMember = require('../models/TeamMember');
const cloudinary = require('../config/cloudinary');
const fs = require('fs').promises; // To delete temp files
const AppError = require('../utils/appError');
const asyncHandler = require('../utils/asyncHandler');
const { getTenantFilter, getTenantId } = require('../utils/tenantFilter');

// ======================
// PUBLIC / USER
// ======================
exports.getAboutInfo = asyncHandler(async (req, res) => {
  const tenantFilter = getTenantFilter(req);
  const [about, team] = await Promise.all([
    About.findOne(tenantFilter),
    TeamMember.find({ isActive: true, ...tenantFilter }).sort({ order: 1, createdAt: -1 })
  ]);

  if (!about) {
    return res.status(200).json({
      success: true,
      data: {
        companyName: 'Your Company',
        description: '',
        slogan: '',
        mission: '',
        vision: '',
        values: [],
        stats: [],
        timeline: [],
        achievements: [],
        team: team || []
      }
    });
  }

  res.status(200).json({
    success: true,
    data: {
      ...about.toObject(),
      team: team || []
    }
  });
});

// ======================
// ADMIN: MAIN CONTENT
// ======================
exports.createOrUpdateAbout = asyncHandler(async (req, res) => {
  const tenantFilter = getTenantFilter(req);
  const orgId = getTenantId(req);

  const updatedAbout = await About.findOneAndUpdate(
    tenantFilter,
    { ...req.body, organization: orgId, updatedAt: Date.now() },
    {
      new: true,
      upsert: true,
      runValidators: true,
      setDefaultsOnInsert: true
    }
  );

  res.status(200).json({
    success: true,
    data: updatedAbout
  });
});

// ======================
// TIMELINE CRUD
// ======================
exports.addTimelineItem = asyncHandler(async (req, res) => {
  const tenantFilter = getTenantFilter(req);
  const about = await About.findOne(tenantFilter);
  if (!about) {
    throw new AppError('Create main about content first', 400, {
      code: 'ABOUT_NOT_INITIALIZED',
    });
  }

  about.timeline.push(req.body);
  await about.save();

  const newItem = about.timeline[about.timeline.length - 1];

  res.status(201).json({
    success: true,
    data: newItem
  });
});

exports.updateTimelineItem = asyncHandler(async (req, res) => {
  const tenantFilter = getTenantFilter(req);
  const about = await About.findOne(tenantFilter);
  if (!about) {
    throw new AppError('About content not found', 404, {
      code: 'ABOUT_NOT_FOUND',
    });
  }

  const item = about.timeline.id(req.params.id);
  if (!item) {
    throw new AppError('Timeline item not found', 404, {
      code: 'TIMELINE_ITEM_NOT_FOUND',
    });
  }

  Object.assign(item, req.body);
  await about.save();

  res.status(200).json({
    success: true,
    data: item
  });
});

exports.deleteTimelineItem = asyncHandler(async (req, res) => {
  const tenantFilter = getTenantFilter(req);
  const about = await About.findOne(tenantFilter);
  if (!about) {
    throw new AppError('About content not found', 404, {
      code: 'ABOUT_NOT_FOUND',
    });
  }

  const item = about.timeline.id(req.params.id);
  if (!item) {
    throw new AppError('Timeline item not found', 404, {
      code: 'TIMELINE_ITEM_NOT_FOUND',
    });
  }

  item.remove();
  await about.save();

  res.status(200).json({
    success: true,
    message: 'Timeline item deleted successfully'
  });
});

// ======================
// STATS CRUD
// ======================
exports.addStatItem = asyncHandler(async (req, res) => {
  const tenantFilter = getTenantFilter(req);
  const about = await About.findOne(tenantFilter);
  if (!about) {
    throw new AppError('Create main about content first', 400, {
      code: 'ABOUT_NOT_INITIALIZED',
    });
  }

  about.stats.push(req.body);
  await about.save();

  const newStat = about.stats[about.stats.length - 1];

  res.status(201).json({
    success: true,
    data: newStat
  });
});

exports.updateStatItem = asyncHandler(async (req, res) => {
  const tenantFilter = getTenantFilter(req);
  const about = await About.findOne(tenantFilter);
  if (!about) {
    throw new AppError('About content not found', 404, {
      code: 'ABOUT_NOT_FOUND',
    });
  }

  const stat = about.stats.id(req.params.id);
  if (!stat) {
    throw new AppError('Stat item not found', 404, {
      code: 'STAT_ITEM_NOT_FOUND',
    });
  }

  Object.assign(stat, req.body);
  await about.save();

  res.status(200).json({
    success: true,
    data: stat
  });
});

exports.deleteStatItem = asyncHandler(async (req, res) => {
  const tenantFilter = getTenantFilter(req);
  const about = await About.findOne(tenantFilter);
  if (!about) {
    throw new AppError('About content not found', 404, {
      code: 'ABOUT_NOT_FOUND',
    });
  }

  const stat = about.stats.id(req.params.id);
  if (!stat) {
    throw new AppError('Stat item not found', 404, {
      code: 'STAT_ITEM_NOT_FOUND',
    });
  }

  stat.remove();
  await about.save();

  res.status(200).json({
    success: true,
    message: 'Stat item deleted successfully'
  });
});

// ======================
// TEAM MEMBERS
// ======================
exports.addTeamMember = asyncHandler(async (req, res) => {
  const orgId = getTenantId(req);
  let imageUrl = req.body.imageUrl || null;

  if (req.file) {
    const result = await cloudinary.uploader.upload(req.file.path, {
      folder: 'team',
      width: 400,
      height: 400,
      crop: 'fill',
      gravity: 'face'
    });
    imageUrl = result.secure_url;

    await fs.unlink(req.file.path).catch(() => {});
  }

  const member = await TeamMember.create({
    ...req.body,
    organization: orgId,
    imageUrl
  });

  res.status(201).json({
    success: true,
    data: member
  });
});

exports.updateTeamMember = asyncHandler(async (req, res) => {
  const tenantFilter = getTenantFilter(req);
  const updates = { ...req.body };

  if (req.file) {
    const result = await cloudinary.uploader.upload(req.file.path, {
      folder: 'team',
      width: 400,
      height: 400,
      crop: 'fill',
      gravity: 'face'
    });
    updates.imageUrl = result.secure_url;
    await fs.unlink(req.file.path).catch(() => {});
  }

  const member = await TeamMember.findOneAndUpdate(
    { _id: req.params.id, ...tenantFilter },
    updates,
    { new: true, runValidators: true }
  );

  if (!member) {
    throw new AppError('Team member not found', 404, {
      code: 'TEAM_MEMBER_NOT_FOUND',
    });
  }

  res.status(200).json({
    success: true,
    data: member
  });
});

exports.deleteTeamMember = asyncHandler(async (req, res) => {
  const tenantFilter = getTenantFilter(req);
  const member = await TeamMember.findOne({ _id: req.params.id, ...tenantFilter });
  if (!member) {
    throw new AppError('Team member not found', 404, {
      code: 'TEAM_MEMBER_NOT_FOUND',
    });
  }

  if (member.imageUrl && member.imageUrl.includes('cloudinary')) {
    const publicId = member.imageUrl.split('/').slice(-2).join('/').split('.')[0];
    await cloudinary.uploader.destroy(publicId).catch(() => {});
  }

  await member.deleteOne();

  res.status(200).json({
    success: true,
    message: 'Team member deleted successfully'
  });
});

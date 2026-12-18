const HelpTopic = require('../models/HelpTopic');
const mongoose = require('mongoose');
const { getTenantFilter, getTenantId } = require('../utils/tenantFilter');

// Helper: Normalize string
const normalize = (str) => str?.trim();

// GET /api/help - Get all topics (paginated)
exports.getAllTopics = async (req, res) => {
  try {
    const tenantFilter = getTenantFilter(req);
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit) || 10));
    const skip = (page - 1) * limit;

    const [topics, total] = await Promise.all([
      HelpTopic.find(tenantFilter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      HelpTopic.countDocuments(tenantFilter)
    ]);

    res.status(200).json({
      success: true,
      data: topics,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit),
        hasNext: page < Math.ceil(total / limit),
        hasPrev: page > 1
      }
    });
  } catch (err) {
    if (err?.message && err.message.includes('public.helptopics')) {
      const page = Math.max(1, parseInt(req.query.page) || 1);
      const limit = Math.min(50, Math.max(1, parseInt(req.query.limit) || 10));
      return res.status(200).json({
        success: true,
        data: [],
        pagination: {
          page,
          limit,
          total: 0,
          pages: 0,
          hasNext: false,
          hasPrev: false
        },
        warning: 'Help topics table is not yet created in Supabase.'
      });
    }
    res.status(500).json({
      success: false,
      error: process.env.NODE_ENV === 'production' ? 'Server error' : err.message
    });
  }
};

// GET /api/help/:id - Get single topic
exports.getTopicById = async (req, res) => {
  try {
    const { id } = req.params;
    const tenantFilter = getTenantFilter(req);

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, error: 'Invalid topic ID' });
    }

    const topic = await HelpTopic.findOne({ _id: id, ...tenantFilter });
    if (!topic) {
      return res.status(404).json({ success: false, error: 'Topic not found' });
    }

    res.status(200).json({ success: true, data: topic });
  } catch (err) {
    res.status(500).json({
      success: false,
      error: process.env.NODE_ENV === 'production' ? 'Server error' : err.message
    });
  }
};

// POST /api/help - Create new topic
exports.addTopic = async (req, res) => {
  try {
    const { title, icon, description } = req.body;
    const tenantFilter = getTenantFilter(req);
    const orgId = getTenantId(req);

    if (!title || typeof title !== 'string') {
      return res.status(400).json({ success: false, error: 'Title is required and must be a string' });
    }

    const normalizedTitle = normalize(title);
    if (!normalizedTitle) {
      return res.status(400).json({ success: false, error: 'Title cannot be empty' });
    }

    // Check duplicate within tenant
    const exists = await HelpTopic.findOne({ title: normalizedTitle, ...tenantFilter });
    if (exists) {
      return res.status(400).json({ success: false, error: 'A topic with this title already exists' });
    }

    const topic = new HelpTopic({
      title: normalizedTitle,
      icon: normalize(icon),
      description: normalize(description),
      organization: orgId,
    });

    await topic.save();

    res.status(201).json({
      success: true,
      message: 'Help topic created successfully',
      data: topic
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      error: process.env.NODE_ENV === 'production' ? 'Server error' : err.message
    });
  }
};

// PUT /api/help/:id - Update topic
exports.updateTopic = async (req, res) => {
  try {
    const { id } = req.params;
    const { title, icon, description } = req.body;
    const tenantFilter = getTenantFilter(req);

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, error: 'Invalid topic ID' });
    }

    const topic = await HelpTopic.findOne({ _id: id, ...tenantFilter });
    if (!topic) {
      return res.status(404).json({ success: false, error: 'Topic not found' });
    }

    if (title !== undefined) {
      const normalizedTitle = normalize(title);
      if (!normalizedTitle) {
        return res.status(400).json({ success: false, error: 'Title cannot be empty' });
      }

      if (normalizedTitle !== topic.title) {
        const exists = await HelpTopic.findOne({
          title: normalizedTitle,
          _id: { $ne: id },
          ...tenantFilter,
        });
        if (exists) {
          return res.status(400).json({ success: false, error: 'A topic with this title already exists' });
        }
      }
      topic.title = normalizedTitle;
    }

    if (icon !== undefined) topic.icon = normalize(icon);
    if (description !== undefined) topic.description = normalize(description);

    await topic.save();

    res.status(200).json({
      success: true,
      message: 'Help topic updated successfully',
      data: topic
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      error: process.env.NODE_ENV === 'production' ? 'Server error' : err.message
    });
  }
};

// DELETE /api/help/:id - Delete topic
exports.deleteTopic = async (req, res) => {
  try {
    const { id } = req.params;
    const tenantFilter = getTenantFilter(req);

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, error: 'Invalid topic ID' });
    }

    const topic = await HelpTopic.findOneAndDelete({ _id: id, ...tenantFilter });
    if (!topic) {
      return res.status(404).json({ success: false, error: 'Topic not found' });
    }

    res.status(200).json({
      success: true,
      message: 'Help topic deleted successfully'
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      error: process.env.NODE_ENV === 'production' ? 'Server error' : err.message
    });
  }
};

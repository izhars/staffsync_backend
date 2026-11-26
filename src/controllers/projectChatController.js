// controllers/projectChatController.js
const Project = require('../models/Project');
const ProjectMessage = require('../models/ProjectMessage');
const { getIo } = require('../socket');
const { uploadToCloudinary } = require('../middleware/upload');
const { getTenantFilter, getTenantId } = require('../utils/tenantFilter');

// Helper to verify user access to project
const checkUserProjectAccess = (project, user) => {
  const adminRoles = ['admin', 'superadmin', 'hr_admin', 'hr'];
  if (adminRoles.includes(user.role)) return true;
  if (project.manager && project.manager.toString() === user.id) return true;
  return project.teamMembers?.some(
    m => m.isActive && m.employee && m.employee.toString() === user.id
  );
};

// -------------------- GET PROJECT MESSAGES --------------------
exports.getProjectMessages = async (req, res, next) => {
  try {
    const { id: projectId } = req.params;
    const { limit = 100, before } = req.query;
    const tenantFilter = getTenantFilter(req);

    const project = await Project.findOne({ _id: projectId, ...tenantFilter }).select('name manager teamMembers');
    if (!project) {
      return res.status(404).json({ message: 'Project not found' });
    }

    if (!checkUserProjectAccess(project, req.user)) {
      return res.status(403).json({ message: 'You do not have access to this project chat' });
    }

    const query = { project: projectId, ...tenantFilter };
    if (before) {
      query.createdAt = { $lt: new Date(before) };
    }

    const messages = await ProjectMessage.find(query)
      .sort({ createdAt: 1 })
      .limit(parseInt(limit))
      .populate('sender', 'firstName lastName email profilePicture role employeeId');

    res.status(200).json({
      message: 'Project messages fetched successfully',
      data: messages
    });
  } catch (error) {
    next(error);
  }
};

// -------------------- SEND PROJECT MESSAGE --------------------
exports.sendProjectMessage = async (req, res, next) => {
  try {
    const { id: projectId } = req.params;
    const { text, attachments } = req.body;
    const tenantFilter = getTenantFilter(req);
    const orgId = getTenantId(req);

    if ((!text || !text.trim()) && (!attachments || attachments.length === 0)) {
      return res.status(400).json({ message: 'Message content or attachment is required' });
    }

    const project = await Project.findOne({ _id: projectId, ...tenantFilter })
      .select('name manager teamMembers')
      .populate('manager', 'firstName lastName');

    if (!project) {
      return res.status(404).json({ message: 'Project not found' });
    }

    if (!checkUserProjectAccess(project, req.user)) {
      return res.status(403).json({ message: 'You are not a member of this project' });
    }

    const message = await ProjectMessage.create({
      project: projectId,
      organization: orgId,
      sender: req.user.id,
      text: text?.trim() || '',
      attachments: Array.isArray(attachments) ? attachments : []
    });

    const populatedMessage = await ProjectMessage.findById(message._id)
      .populate('sender', 'firstName lastName email profilePicture role employeeId');

    // Emit Socket.IO event
    try {
      const io = getIo();
      if (io) {
        io.to(`project_${projectId}`).emit('project_message', {
          projectId,
          message: populatedMessage
        });
      }
    } catch (socketErr) {
      console.warn('Socket emit error for project message:', socketErr.message);
    }

    res.status(201).json({
      message: 'Message sent successfully',
      data: populatedMessage
    });
  } catch (error) {
    next(error);
  }
};

// -------------------- UPLOAD CHAT ATTACHMENT --------------------
exports.uploadChatAttachment = async (req, res, next) => {
  try {
    const { id: projectId } = req.params;
    const tenantFilter = getTenantFilter(req);

    const project = await Project.findOne({ _id: projectId, ...tenantFilter }).select('_id');
    if (!project) {
      return res.status(404).json({ message: 'Project not found' });
    }

    if (!req.file) {
      return res.status(400).json({ message: 'No file uploaded' });
    }

    const uploadResult = await uploadToCloudinary(req.file.buffer, 'document', {
      folder: `projects/${projectId}/attachments`
    });

    res.status(200).json({
      message: 'Attachment uploaded successfully',
      data: {
        url: uploadResult.secure_url || uploadResult.url,
        fileName: req.file.originalname,
        fileType: req.file.mimetype,
        fileSize: req.file.size
      }
    });
  } catch (error) {
    next(error);
  }
};

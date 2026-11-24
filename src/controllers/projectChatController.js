// controllers/projectChatController.js
const Project = require('../models/Project');
const ProjectMessage = require('../models/ProjectMessage');
const { notifyUsers } = require('../utils/notify');
const { getIo } = require('../socket');
const { uploadToCloudinary } = require('../middleware/upload');

// Helper to verify user access to project
const checkUserProjectAccess = (project, user) => {
  const adminRoles = ['admin', 'superadmin', 'hr_admin', 'hr'];
  if (adminRoles.includes(user.role)) return true;
  if (project.manager && project.manager.toString() === user.id) return true;
  return project.teamMembers.some(
    m => m.isActive && m.employee && m.employee.toString() === user.id
  );
};

// -------------------- GET PROJECT MESSAGES --------------------
exports.getProjectMessages = async (req, res, next) => {
  try {
    const { id: projectId } = req.params;
    const { limit = 100, before } = req.query;

    const project = await Project.findById(projectId).select('name manager teamMembers');
    if (!project) {
      return res.status(404).json({ message: 'Project not found' });
    }

    if (!checkUserProjectAccess(project, req.user)) {
      return res.status(403).json({ message: 'You do not have access to this project chat' });
    }

    const query = { project: projectId };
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

    if ((!text || !text.trim()) && (!attachments || attachments.length === 0)) {
      return res.status(400).json({ message: 'Message content or attachment is required' });
    }

    const project = await Project.findById(projectId)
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
        // Emit to specific project room and broadcast to listeners
        io.to(`project_${projectId}`).emit('project_message', {
          projectId,
          message: populatedMessage
        });
        io.emit('project_message', {
          projectId,
          message: populatedMessage
        });
      }
    } catch (socketErr) {
      console.warn('Socket emit error for project message:', socketErr.message);
    }

    // Push Notification to all other project members
    try {
      const recipientIds = new Set();
      if (project.manager && project.manager.toString() !== req.user.id) {
        recipientIds.add(project.manager.toString());
      }
      project.teamMembers.forEach(m => {
        if (m.isActive && m.employee && m.employee.toString() !== req.user.id) {
          recipientIds.add(m.employee.toString());
        }
      });

      const recipientArray = Array.from(recipientIds);
      if (recipientArray.length > 0) {
        const senderName = `${req.user.firstName || 'Team Member'} ${req.user.lastName || ''}`.trim();
        const snippet = text?.trim() || (attachments?.length ? 'Sent an attachment' : 'New message');

        notifyUsers(recipientArray, {
          title: `Project: ${project.name}`,
          body: `${senderName}: ${snippet.length > 100 ? snippet.substring(0, 100) + '...' : snippet}`,
          type: 'project_chat',
          data: {
            projectId: project._id.toString(),
            projectName: project.name,
            messageId: message._id.toString()
          }
        }).catch(err => console.error('Push notification error:', err.message));
      }
    } catch (notifErr) {
      console.error('Failed to notify project members:', notifErr.message);
    }

    res.status(201).json({
      message: 'Message sent successfully',
      data: populatedMessage
    });
  } catch (error) {
    next(error);
  }
};

// -------------------- UPLOAD ATTACHMENT --------------------
exports.uploadChatAttachment = async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({ message: 'No file provided' });
    }

    const { id: projectId } = req.params;
    const project = await Project.findById(projectId).select('_id');
    if (!project) {
      return res.status(404).json({ message: 'Project not found' });
    }

    const result = await uploadToCloudinary(req.file.buffer, 'chat', {
      folder: `projects/${projectId}/chat`,
      resource_type: 'auto'
    });

    const isImage = req.file.mimetype.startsWith('image/');
    const isPdf = req.file.mimetype.includes('pdf');

    res.status(200).json({
      message: 'File uploaded successfully',
      data: {
        url: result.secure_url,
        name: req.file.originalname,
        type: isImage ? 'image' : (isPdf ? 'pdf' : 'file'),
        size: req.file.size
      }
    });
  } catch (error) {
    next(error);
  }
};

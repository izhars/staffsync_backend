// controllers/onboardingController.js
const mongoose = require('mongoose');
const Onboarding = require('../models/Onboarding');
const Task = require('../models/Task');
const User = require('../models/User');
const { getTenantFilter, getTenantId } = require('../utils/tenantFilter');
const { ACCESS_ROLES } = require('../constants/roles');
const {
  ONBOARDING_TASKS,
  ONBOARDING_DOCUMENTS,
  DOC_TYPE_TO_CHECKLIST_KEY,
} = require('../constants/onboardingTemplate');
const {
  notifyTaskAssigned,
  notifyTaskCompleted,
  notifyOnboardingMilestone,
  notifyOnboardingDocument,
  notifyOnboardingCompleted,
  notifyOnboardingCancelled,
} = require('../utils/taskNotifications');
const {
  uploadOnboardingDocument,
  deleteFromCloudinary,
} = require('../middleware/upload');

// ===========================================
// Helpers
// ===========================================

// Checklist items an employee may tick on their own record.
// Everything else (HR/manager tasks, document items) is restricted.
const EMPLOYEE_TICKABLE = ['task-profile-complete'];

const normalizeRoleName = (role) => {
  const roleName = String(role || '').trim().toLowerCase();
  const legacyAliases = {
    admin: ACCESS_ROLES.HR_ADMIN,
    hr: ACCESS_ROLES.HR_ADMIN,
    superadmin: ACCESS_ROLES.SUPER_ADMIN,
    teamlead: ACCESS_ROLES.TEAM_LEAD,
    team_lead: ACCESS_ROLES.TEAM_LEAD,
  };
  return legacyAliases[roleName] || roleName;
};

const isAdmin = (user) => {
  const role = normalizeRoleName(user?.role);
  return role === ACCESS_ROLES.SUPER_ADMIN || role === ACCESS_ROLES.HR_ADMIN;
};

const isManager = (user) =>
  normalizeRoleName(user?.role) === ACCESS_ROLES.MANAGER;

/**
 * Can the requester view/manage this onboarding record?
 *  - admin/HR : always
 *  - manager  : only for direct reports
 *  - employee : only their own
 */
const canAccessOnboarding = async (requester, employeeId) => {
  if (!requester || !employeeId) return false;

  const employee = await User.findById(employeeId).select(
    '_id reportingManager organization'
  );
  if (!employee) return false;

  const reqOrg = (requester.organization?._id || requester.organization || '').toString();
  const empOrg = (employee.organization?._id || employee.organization || '').toString();
  if (reqOrg && empOrg && reqOrg !== empOrg) return false;

  const reqId = requester._id.toString();
  const empId = employee._id.toString();
  const role = normalizeRoleName(requester.role);

  if (role === ACCESS_ROLES.SUPER_ADMIN || role === ACCESS_ROLES.HR_ADMIN)
    return true;
  if (
    role === ACCESS_ROLES.MANAGER &&
    employee.reportingManager?.toString() === reqId
  )
    return true;
  if (reqId === empId) return true;

  return false;
};

const addDays = (date, days) =>
  new Date(date.getTime() + days * 24 * 60 * 60 * 1000);

const buildChecklist = () => {
  const items = [];
  for (const t of ONBOARDING_TASKS) {
    items.push({
      key: `task-${t.key}`,
      label: t.title,
      category: 'task',
      required: true,
      completed: false,
    });
  }
  for (const d of ONBOARDING_DOCUMENTS) {
    items.push({
      key: d.key,
      label: d.label,
      category: 'document',
      required: d.required,
      completed: false,
    });
  }
  return items;
};

const resolveAssignee = (assignTo, employee, initiatedBy) => {
  if (assignTo === 'employee') return employee._id;
  if (assignTo === 'manager' && employee.reportingManager)
    return employee.reportingManager;
  return initiatedBy._id; // 'hr' / fallback
};

/**
 * Fire-and-forget promise so we never block the response on FCM.
 */
const fireAndForget = (promise, label) => {
  if (!promise || typeof promise.catch !== 'function') return;
  promise.catch((err) =>
    console.error(`❌ ${label} failed:`, err?.message || err)
  );
};

// ===========================================
// POST /api/onboarding/:userId  — initiate
// ===========================================
exports.initiateOnboarding = async (req, res) => {
  try {
    const rawUserId = req.params.userId || req.body.userId || req.body.employeeId;
    const tenantFilter = getTenantFilter(req);
    const orgId = getTenantId(req);

    if (!rawUserId) {
      return res.status(400).json({ success: false, message: 'User ID or Employee ID is required' });
    }

    let employee;
    if (mongoose.Types.ObjectId.isValid(rawUserId)) {
      employee = await User.findOne({ _id: rawUserId, ...tenantFilter }).select(
        '_id firstName lastName employeeId dateOfJoining reportingManager role'
      );
    } else {
      employee = await User.findOne({ employeeId: String(rawUserId).trim(), ...tenantFilter }).select(
        '_id firstName lastName employeeId dateOfJoining reportingManager role'
      );
    }

    if (!employee) {
      return res.status(404).json({ success: false, message: 'User not found in your organization' });
    }

    const existing = await Onboarding.findOne({
      employee: employee._id,
      ...tenantFilter,
    });
    if (existing) {
      if (existing.status !== 'cancelled') {
        return res.json({
          success: true,
          message: 'Onboarding already exists for this employee',
          data: existing,
        });
      }
      // If previous onboarding was cancelled, remove it so unique constraint is satisfied
      await Onboarding.deleteOne({ _id: existing._id });
    }

    const startDate = req.body.startDate
      ? new Date(req.body.startDate)
      : employee.dateOfJoining
      ? new Date(employee.dateOfJoining)
      : new Date();

    const targetCompletionDate = req.body.targetCompletionDate
      ? new Date(req.body.targetCompletionDate)
      : addDays(startDate, 30);

    const onboarding = await Onboarding.create({
      employee: employee._id,
      initiatedBy: req.user._id,
      organization: orgId,
      status: 'pending',
      startDate,
      targetCompletionDate,
      checklist: buildChecklist(),
      metadata: { template: 'default-v1' },
    });

    const taskDocs = ONBOARDING_TASKS.map((t) => ({
      organization: orgId || null,
      title: t.title,
      description: t.description,
      category: t.category,
      assignee: resolveAssignee(t.assignTo, employee, req.user),
      assigner: req.user._id,
      dueDate: addDays(startDate, t.dueInDays ?? 3),
    }));

    const createdTasks = await Task.insertMany(taskDocs);

    const taskByTitle = new Map(createdTasks.map((t) => [t.title, t._id]));
    for (const item of onboarding.checklist) {
      if (item.category !== 'task') continue;
      const template = ONBOARDING_TASKS.find(
        (t) => `task-${t.key}` === item.key
      );
      if (template) item.taskId = taskByTitle.get(template.title) || null;
    }
    onboarding.taskIds = createdTasks.map((t) => t._id);

    onboarding.recomputeStatus();
    await onboarding.save();

    const populatedTasks = await Task.find({
      _id: { $in: createdTasks.map((t) => t._id) },
    })
      .populate('assignee', 'firstName lastName email employeeId')
      .populate('assigner', 'firstName lastName email');

    await Promise.all(
      populatedTasks.map((task) =>
        notifyTaskAssigned(task.assignee?._id || task.assignee, task).catch((e) =>
          console.error('❌ onboarding notify failed:', e.message)
        )
      )
    );

    await onboarding.populate({
      path: 'employee',
      select: 'firstName lastName employeeId email',
      options: { virtuals: false },
    });
    await onboarding.populate({
      path: 'initiatedBy',
      select: 'firstName lastName email',
      options: { virtuals: false },
    });

    const pickUser = (u) =>
      u && {
        _id: u._id,
        firstName: u.firstName,
        lastName: u.lastName,
        email: u.email,
        employeeId: u.employeeId,
      };

    const data = onboarding.toObject({ virtuals: true });
    data.employee = pickUser(onboarding.employee);
    data.initiatedBy = pickUser(onboarding.initiatedBy);

    res.status(201).json({
      success: true,
      message: 'Onboarding initiated',
      data,
      tasksCreated: populatedTasks.length,
    });
  } catch (err) {
    console.error('❌ initiateOnboarding error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
};

// ===========================================
// GET /api/onboarding           — list
// ===========================================
exports.getOnboardings = async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const { status, employee } = req.query;

    const tenantFilter = getTenantFilter(req);
    const query = { ...tenantFilter };
    if (status) query.status = status;

    if (!isAdmin(req.user)) {
      if (isManager(req.user)) {
        const reports = await User.find({
          reportingManager: req.user._id,
          ...tenantFilter,
        })
          .select('_id')
          .lean();
        const ids = [...reports.map((u) => u._id), req.user._id];
        query.employee = { $in: ids };
      } else {
        query.employee = req.user._id;
      }
    }

    if (employee) {
      if (!isAdmin(req.user) && query.employee && query.employee.$in) {
        const allowed = query.employee.$in.some(
          (id) => id.toString() === employee
        );
        if (!allowed) {
          return res
            .status(403)
            .json({ success: false, message: 'Not authorized' });
        }
      }
      query.employee = employee;
    }

    const [items, total] = await Promise.all([
      Onboarding.find(query)
        .populate(
          'employee',
          'firstName lastName employeeId email department designation'
        )
        .populate('initiatedBy', 'firstName lastName email')
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean({ virtuals: true }),
      Onboarding.countDocuments(query),
    ]);

    res.json({
      success: true,
      data: items,
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    });
  } catch (err) {
    console.error('❌ getOnboardings error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
};

// ===========================================
// GET /api/onboarding/me        — my onboarding
// ===========================================
exports.getMyOnboarding = async (req, res) => {
  try {
    const onboarding = await Onboarding.findOne({
      employee: req.user._id,
      status: { $ne: 'cancelled' },
    })
      .populate('employee', 'firstName lastName employeeId email')
      .populate('initiatedBy', 'firstName lastName email')
      .populate('checklist.completedBy', 'firstName lastName')
      .populate('documents.uploadedBy', 'firstName lastName')
      .populate('documents.verifiedBy', 'firstName lastName')
      .lean({ virtuals: true });

    if (!onboarding) {
      return res.status(404).json({
        success: false,
        message: 'No onboarding record found',
      });
    }
    res.json({ success: true, data: onboarding });
  } catch (err) {
    console.error('❌ getMyOnboarding error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
};

// ===========================================
// GET /api/onboarding/:id
// ===========================================
exports.getOnboarding = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res
        .status(400)
        .json({ success: false, message: 'Invalid onboarding id' });
    }

    const tenantFilter = getTenantFilter(req);
    const onboarding = await Onboarding.findOne({ _id: req.params.id, ...tenantFilter })
      .populate(
        'employee',
        'firstName lastName employeeId email department designation reportingManager dateOfJoining'
      )
      .populate('initiatedBy', 'firstName lastName email')
      .populate('completedBy', 'firstName lastName email')
      .populate('checklist.completedBy', 'firstName lastName')
      .populate('documents.uploadedBy', 'firstName lastName')
      .populate('documents.verifiedBy', 'firstName lastName')
      .populate({
        path: 'taskIds',
        select: 'title status category dueDate completedAt assignee',
        populate: { path: 'assignee', select: 'firstName lastName' },
      })
      .lean({ virtuals: true });

    if (!onboarding) {
      return res
        .status(404)
        .json({ success: false, message: 'Onboarding not found' });
    }

    const allowed = await canAccessOnboarding(
      req.user,
      onboarding.employee?._id || onboarding.employee
    );
    if (!allowed) {
      return res.status(403).json({ success: false, message: 'Not authorized' });
    }

    res.json({ success: true, data: onboarding });
  } catch (err) {
    console.error('❌ getOnboarding error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
};

// ===========================================
// POST /api/onboarding/:id/documents  — upload
// ===========================================
exports.uploadDocument = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res
        .status(400)
        .json({ success: false, message: 'Invalid onboarding id' });
    }
    if (!req.file) {
      return res
        .status(400)
        .json({ success: false, message: 'No file provided' });
    }

    const { type, notes } = req.body;

    const validDocTypes = [
      'offer-letter',
      'aadhar',
      'aadhar-front',
      'aadhar-back',
      'pan',
      'passport',
      'resume',
      'experience',
      'photo-id',
      'bank-proof',
      'marriage-certificate',
      'education',
      'other',
    ];
    if (!type || !validDocTypes.includes(type)) {
      return res.status(400).json({
        success: false,
        message: `Invalid document type. Allowed: ${validDocTypes.join(', ')}`,
      });
    }

    const tenantFilter = getTenantFilter(req);
    const onboarding = await Onboarding.findOne({ _id: req.params.id, ...tenantFilter });
    if (!onboarding) {
      return res
        .status(404)
        .json({ success: false, message: 'Onboarding not found' });
    }

    const allowed = await canAccessOnboarding(req.user, onboarding.employee);
    if (!allowed) {
      return res.status(403).json({ success: false, message: 'Not authorized' });
    }

    // Upload to Cloudinary
    const result = await uploadOnboardingDocument(req.file.buffer, {
      folder: `onboarding_documents/${onboarding.employee}`,
    });

    // Replace existing doc of same type (keep one active per type)
    const existingIdx = onboarding.documents.findIndex((d) => d.type === type);
    if (existingIdx !== -1) {
      const old = onboarding.documents[existingIdx];
      if (old.publicId) {
        fireAndForget(
          deleteFromCloudinary(old.publicId, {
            resource_type: old.resourceType || 'auto',
          }),
          'Cloudinary delete'
        );
      }
      onboarding.documents.splice(existingIdx, 1);
    }

    const newDoc = {
      type,
      fileName: req.file.originalname,
      fileUrl: result.url,
      publicId: result.publicId,
      fileSize: result.bytes,
      mimeType: req.file.mimetype,
      resourceType: result.resourceType, // requires `resourceType` in documentSchema
      uploadedBy: req.user._id,
      notes: notes || undefined,
    };
    onboarding.documents.push(newDoc);

    // Snapshot the subdoc after push (Mongoose assigns _id)
    const savedDoc = onboarding.documents[onboarding.documents.length - 1];

    // Auto-complete matching checklist item
    const checklistKey = DOC_TYPE_TO_CHECKLIST_KEY[type];
    let justFlippedChecklistItem = null;
    if (checklistKey) {
      const item = onboarding.checklist.find((c) => c.key === checklistKey);
      if (item && !item.completed) {
        item.completed = true;
        item.completedAt = new Date();
        item.completedBy = req.user._id;
        justFlippedChecklistItem = item;
      }
    }
    // If combined aadhar uploaded, also complete doc-aadhar-back
    if (type === 'aadhar') {
      const backItem = onboarding.checklist.find((c) => c.key === 'doc-aadhar-back');
      if (backItem && !backItem.completed) {
        backItem.completed = true;
        backItem.completedAt = new Date();
        backItem.completedBy = req.user._id;
      }
    }

    const beforeStatus = onboarding.status;
    onboarding.recomputeStatus();
    const justCompleted =
      beforeStatus !== 'completed' && onboarding.status === 'completed';

    await onboarding.save();
    await onboarding.populate('employee', 'firstName lastName employeeId email');
    await onboarding.populate('documents.uploadedBy', 'firstName lastName');

    const isSelf =
      onboarding.employee._id.toString() === req.user._id.toString();

    fireAndForget(
      notifyOnboardingDocument(
        onboarding.employee._id,
        onboarding,
        savedDoc,
        'uploaded',
        { selfAction: isSelf }
      ),
      'notifyOnboardingDocument(uploaded)'
    );

    if (justFlippedChecklistItem) {
      fireAndForget(
        notifyOnboardingMilestone(
          onboarding.employee._id,
          justFlippedChecklistItem.key,
          justFlippedChecklistItem.label,
          onboarding,
          { progress: onboarding.progress, selfCompleted: isSelf }
        ),
        'notifyOnboardingMilestone(doc)'
      );
    }

    if (justCompleted) {
      fireAndForget(
        notifyOnboardingCompleted(onboarding.employee._id, onboarding),
        'notifyOnboardingCompleted(doc)'
      );
    }

    res.status(201).json({
      success: true,
      message: 'Document uploaded',
      data: onboarding,
    });
  } catch (err) {
    console.error('❌ uploadDocument error:', err);
    res.status(400).json({ success: false, message: err.message });
  }
};

// ===========================================
// DELETE /api/onboarding/:id/documents/:docId
// ===========================================
exports.deleteDocument = async (req, res) => {
  try {
    const { id, docId } = req.params;
    if (
      !mongoose.Types.ObjectId.isValid(id) ||
      !mongoose.Types.ObjectId.isValid(docId)
    ) {
      return res.status(400).json({ success: false, message: 'Invalid id' });
    }

    const tenantFilter = getTenantFilter(req);
    const onboarding = await Onboarding.findOne({ _id: id, ...tenantFilter });
    if (!onboarding) {
      return res
        .status(404)
        .json({ success: false, message: 'Onboarding not found' });
    }

    const allowed = await canAccessOnboarding(req.user, onboarding.employee);
    if (!allowed) {
      return res.status(403).json({ success: false, message: 'Not authorized' });
    }

    const doc = onboarding.documents.id(docId);
    if (!doc) {
      return res
        .status(404)
        .json({ success: false, message: 'Document not found' });
    }

    // Verified documents can only be removed by HR/admin
    if (doc.verified && !isAdmin(req.user)) {
      return res.status(403).json({
        success: false,
        message: 'Verified documents cannot be deleted',
      });
    }

    // Best-effort Cloudinary delete
    if (doc.publicId) {
      fireAndForget(
        deleteFromCloudinary(doc.publicId, {
          resource_type: doc.resourceType || 'auto',
        }),
        'Cloudinary delete'
      );
    }

    // If this was the last doc satisfying its checklist item, un-complete it
    const checklistKey = DOC_TYPE_TO_CHECKLIST_KEY[doc.type];
    if (checklistKey) {
      const remainingSameType = onboarding.documents.filter(
        (d) => (d.type === doc.type || (doc.type === 'aadhar' && (d.type === 'aadhar-front' || d.type === 'aadhar-back'))) && d._id.toString() !== docId
      );
      if (remainingSameType.length === 0) {
        const item = onboarding.checklist.find((c) => c.key === checklistKey);
        if (item) {
          item.completed = false;
          item.completedAt = null;
          item.completedBy = null;
        }
        if (doc.type === 'aadhar') {
          const backItem = onboarding.checklist.find((c) => c.key === 'doc-aadhar-back');
          if (backItem) {
            backItem.completed = false;
            backItem.completedAt = null;
            backItem.completedBy = null;
          }
        }
      }
    }

    doc.deleteOne();
    onboarding.recomputeStatus();
    await onboarding.save();

    res.json({ success: true, message: 'Document deleted', data: onboarding });
  } catch (err) {
    console.error('❌ deleteDocument error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
};

// ===========================================
// PATCH /api/onboarding/:id/checklist/:key  — manual tick
// ===========================================
exports.updateChecklistItem = async (req, res) => {
  try {
    const { id, key } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res
        .status(400)
        .json({ success: false, message: 'Invalid onboarding id' });
    }

    const { completed, notes } = req.body;
    if (typeof completed !== 'boolean') {
      return res
        .status(400)
        .json({ success: false, message: 'completed must be boolean' });
    }

    const tenantFilter = getTenantFilter(req);
    const onboarding = await Onboarding.findOne({ _id: id, ...tenantFilter });
    if (!onboarding) {
      return res
        .status(404)
        .json({ success: false, message: 'Onboarding not found' });
    }

    const allowed = await canAccessOnboarding(req.user, onboarding.employee);
    if (!allowed) {
      return res.status(403).json({ success: false, message: 'Not authorized' });
    }

    const item = onboarding.checklist.find((c) => c.key === key);
    if (!item) {
      return res
        .status(404)
        .json({ success: false, message: 'Checklist item not found' });
    }

    // Employees may only tick their own self-service items
    if (
      !isAdmin(req.user) &&
      !isManager(req.user) &&
      !EMPLOYEE_TICKABLE.includes(item.key)
    ) {
      return res
        .status(403)
        .json({ success: false, message: 'Not allowed to update this item' });
    }

    // Document items are driven by uploads; only allow un-checking there
    if (item.category === 'document' && completed) {
      const hasDoc = onboarding.documents.some(
        (d) => DOC_TYPE_TO_CHECKLIST_KEY[d.type] === key
      );
      if (!hasDoc) {
        return res.status(400).json({
          success: false,
          message: 'Upload the document first to complete this item',
        });
      }
    }

    // Capture state BEFORE mutating
    const prevCompleted = item.completed;
    const beforeStatus = onboarding.status;

    item.completed = completed;
    item.completedAt = completed ? new Date() : null;
    item.completedBy = completed ? req.user._id : null;
    if (notes !== undefined) item.notes = notes;

    // Keep linked task in sync both ways
    if (item.taskId && completed !== prevCompleted) {
      try {
        const task = await Task.findById(item.taskId);
        if (task) {
          if (completed && task.status !== 'completed') {
            task.status = 'completed';
            task.completedAt = new Date();
            await task.save();
            fireAndForget(
              notifyTaskCompleted(task.assignee, task),
              'notifyTaskCompleted(sync)'
            );
          } else if (!completed && task.status === 'completed') {
            task.status = 'open';
            task.completedAt = null;
            await task.save();
          }
        }
      } catch (taskErr) {
        console.error('❌ checklist → task sync failed:', taskErr.message);
      }
    }

    onboarding.recomputeStatus();
    await onboarding.save();
    await onboarding.populate('employee', 'firstName lastName employeeId email');

    const justFlippedOn = completed && !prevCompleted;
    const justFlippedOff = !completed && prevCompleted;
    const justCompleted =
      beforeStatus !== 'completed' && onboarding.status === 'completed';

    const isSelf =
      onboarding.employee._id.toString() === req.user._id.toString();

    if (justFlippedOn) {
      fireAndForget(
        notifyOnboardingMilestone(
          onboarding.employee._id,
          item.key,
          item.label,
          onboarding,
          { progress: onboarding.progress, selfCompleted: isSelf }
        ),
        'notifyOnboardingMilestone(checklist)'
      );
    }

    if (justCompleted) {
      fireAndForget(
        notifyOnboardingCompleted(onboarding.employee._id, onboarding),
        'notifyOnboardingCompleted(checklist)'
      );
    }

    if (justFlippedOff) {
      console.log(
        `↩️ Onboarding checklist item "${item.key}" re-opened for ${onboarding._id}`
      );
    }

    res.json({ success: true, data: onboarding });
  } catch (err) {
    console.error('❌ updateChecklistItem error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
};

// ===========================================
// POST /api/onboarding/:id/verify-document/:docId
// ===========================================
exports.verifyDocument = async (req, res) => {
  try {
    const { id, docId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id) || !mongoose.Types.ObjectId.isValid(docId)) {
      return res.status(400).json({ success: false, message: 'Invalid id' });
    }

    const tenantFilter = getTenantFilter(req);
    const onboarding = await Onboarding.findOne({ _id: id, ...tenantFilter });
    if (!onboarding) {
      return res.status(404).json({ success: false, message: 'Onboarding not found' });
    }
    if (!isAdmin(req.user)) {
      return res.status(403).json({ success: false, message: 'Only HR/admin can verify documents' });
    }

    const doc = onboarding.documents.id(docId);
    if (!doc) {
      return res.status(404).json({ success: false, message: 'Document not found' });
    }
    if (doc.verified) {
      return res.json({ success: true, message: 'Document already verified', data: onboarding });
    }

    doc.verified = true;
    doc.verifiedBy = req.user._id;
    doc.verifiedAt = new Date();

    // Flip the matching checklist item so progress moves
    const checklistKey = DOC_TYPE_TO_CHECKLIST_KEY[doc.type];
    let justFlippedChecklistItem = null;
    if (checklistKey) {
      const item = onboarding.checklist.find((c) => c.key === checklistKey);
      if (item && !item.completed) {
        item.completed = true;
        item.completedAt = new Date();
        item.completedBy = req.user._id;
        justFlippedChecklistItem = item;
      }
    }
    if (doc.type === 'aadhar') {
      const backItem = onboarding.checklist.find((c) => c.key === 'doc-aadhar-back');
      if (backItem && !backItem.completed) {
        backItem.completed = true;
        backItem.completedAt = new Date();
        backItem.completedBy = req.user._id;
      }
    }

    const beforeStatus = onboarding.status;
    onboarding.recomputeStatus();
    const justCompleted = beforeStatus !== 'completed' && onboarding.status === 'completed';

    await onboarding.save();
    await onboarding.populate('employee', 'firstName lastName employeeId email');

    const recipient = doc.uploadedBy || onboarding.employee;
    fireAndForget(
      notifyOnboardingDocument(recipient, onboarding, doc, 'verified', { selfAction: false }),
      'notifyOnboardingDocument(verified)'
    );

    if (justFlippedChecklistItem) {
      fireAndForget(
        notifyOnboardingMilestone(
          onboarding.employee._id,
          justFlippedChecklistItem.key,
          justFlippedChecklistItem.label,
          onboarding,
          { progress: onboarding.progress, selfCompleted: false }
        ),
        'notifyOnboardingMilestone(verify)'
      );
    }
    if (justCompleted) {
      fireAndForget(
        notifyOnboardingCompleted(onboarding.employee._id, onboarding),
        'notifyOnboardingCompleted(verify)'
      );
    }

    res.json({ success: true, message: 'Document verified', data: onboarding });
  } catch (err) {
    console.error('❌ verifyDocument error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
};

// ===========================================
// POST /api/onboarding/:id/cancel
// ===========================================
exports.cancelOnboarding = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res
        .status(400)
        .json({ success: false, message: 'Invalid onboarding id' });
    }

    const tenantFilter = getTenantFilter(req);
    const onboarding = await Onboarding.findOne({ _id: id, ...tenantFilter });
    if (!onboarding) {
      return res
        .status(404)
        .json({ success: false, message: 'Onboarding not found' });
    }

    if (!isAdmin(req.user)) {
      return res.status(403).json({ success: false, message: 'Not authorized' });
    }

    if (onboarding.status === 'cancelled') {
      return res.json({
        success: true,
        message: 'Onboarding already cancelled',
        data: onboarding,
      });
    }

    onboarding.status = 'cancelled';
    await onboarding.save();

    fireAndForget(
      notifyOnboardingCancelled(onboarding.employee, onboarding),
      'notifyOnboardingCancelled'
    );

    res.json({ success: true, message: 'Onboarding cancelled', data: onboarding });
  } catch (err) {
    console.error('❌ cancelOnboarding error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
};
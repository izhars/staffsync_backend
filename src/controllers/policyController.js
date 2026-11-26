// controllers/policyController.js
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const CompanyPolicy = require('../models/CompanyPolicy');
const PolicyAcknowledgement = require('../models/PolicyAcknowledgement');
const User = require('../models/User');
const Department = require('../models/Department');
const notificationService = require('../firebase/notificationService');
const { uploadToCloudinary } = require('../middleware/upload');
const { ACCESS_ROLES, normalizeRoleName } = require('../constants/roles');
const { getTenantFilter, getTenantId } = require('../utils/tenantFilter');

// Helper to check if actor is HR Admin or Super Admin
const isHrOrSuperAdmin = (user) => {
  const role = normalizeRoleName(user?.role);
  return role === ACCESS_ROLES.SUPER_ADMIN || role === ACCESS_ROLES.HR_ADMIN;
};

// Resolve list of user IDs who should receive/acknowledge this policy
async function resolvePolicyAudience(policy) {
  const query = { isActive: true };
  if (policy.organization) {
    query.organization = policy.organization;
  }
  if (!policy.visibility?.all) {
    const conditions = [];
    if (policy.visibility?.departments?.length) {
      conditions.push({ department: { $in: policy.visibility.departments } });
    }
    if (policy.visibility?.roles?.length) {
      conditions.push({ role: { $in: policy.visibility.roles } });
    }
    if (conditions.length) {
      query.$or = conditions;
    }
  }
  const users = await User.find(query).select('_id').lean();
  return users.map((u) => u._id);
}

// ─────────────────────────────────────────────────────────────
// 1. GET /api/policies
// ─────────────────────────────────────────────────────────────
exports.getPolicies = async (req, res) => {
  try {
    const isAdmin = isHrOrSuperAdmin(req.user);
    const { category, status, search, mandatory, department, role } = req.query;
    const tenantFilter = getTenantFilter(req);

    const filter = { ...tenantFilter, deleted: false };

    // Status filter: employees only see published
    if (!isAdmin) {
      filter.status = 'published';
      const userDept = req.user.department;
      const userRole = normalizeRoleName(req.user.role);

      filter.$or = [
        { 'visibility.all': true },
        { 'visibility.departments': userDept },
        { 'visibility.roles': userRole },
      ];
    } else {
      if (status && status !== 'all') {
        filter.status = status;
      }
      if (department) {
        filter['visibility.departments'] = department;
      }
      if (role) {
        filter['visibility.roles'] = role;
      }
    }

    if (category && category !== 'all') {
      filter.category = category;
    }

    if (mandatory !== undefined && mandatory !== '') {
      filter.isMandatory = mandatory === 'true';
    }

    if (search && search.trim()) {
      filter.$and = filter.$and || [];
      filter.$and.push({
        $or: [
          { title: { $regex: search.trim(), $options: 'i' } },
          { description: { $regex: search.trim(), $options: 'i' } },
        ],
      });
    }

    const policies = await CompanyPolicy.find(filter)
      .populate('createdBy', 'firstName lastName profilePicture')
      .populate('updatedBy', 'firstName lastName profilePicture')
      .populate('visibility.departments', 'name')
      .sort({ isMandatory: -1, createdAt: -1 })
      .lean();

    const policyIds = policies.map((p) => p._id);
    const userAcks = await PolicyAcknowledgement.find({
      ...tenantFilter,
      policy: { $in: policyIds },
      user: req.user._id,
    }).lean();

    const userAckMap = new Map();
    userAcks.forEach((a) => {
      userAckMap.set(a.policy.toString(), a);
    });

    let ackCountsMap = new Map();
    if (isAdmin) {
      const ackCounts = await PolicyAcknowledgement.aggregate([
        { $match: { ...tenantFilter, policy: { $in: policyIds } } },
        { $group: { _id: { policy: '$policy', version: '$policyVersion' }, count: { $sum: 1 } } },
      ]);
      ackCounts.forEach((ac) => {
        const key = `${ac._id.policy.toString()}_${ac._id.version}`;
        ackCountsMap.set(key, ac.count);
      });
    }

    const targetUserCount = isAdmin
      ? await User.countDocuments({ ...tenantFilter, isActive: true })
      : 0;

    const data = policies.map((policy) => {
      const userAck = userAckMap.get(policy._id.toString());
      const isAcknowledged = !!(userAck && userAck.policyVersion === policy.version);

      let ackStats = null;
      if (isAdmin) {
        const key = `${policy._id.toString()}_${policy.version}`;
        const acknowledgedCount = ackCountsMap.get(key) || 0;
        const complianceRate =
          targetUserCount > 0 ? Math.round((acknowledgedCount / targetUserCount) * 100) : 0;
        ackStats = {
          acknowledgedCount,
          targetCount: targetUserCount,
          complianceRate,
        };
      }

      return {
        ...policy,
        isAcknowledged,
        userAcknowledgement: userAck || null,
        ackStats,
      };
    });

    return res.json({
      success: true,
      count: data.length,
      data,
    });
  } catch (error) {
    console.error('getPolicies error:', error);
    return res.status(500).json({ success: false, message: error.message || 'Server error' });
  }
};

// ─────────────────────────────────────────────────────────────
// 2. GET /api/policies/:id
// ─────────────────────────────────────────────────────────────
exports.getPolicyById = async (req, res) => {
  try {
    const tenantFilter = getTenantFilter(req);
    const policy = await CompanyPolicy.findOne({
      _id: req.params.id,
      deleted: false,
      ...tenantFilter,
    })
      .populate('createdBy', 'firstName lastName profilePicture')
      .populate('updatedBy', 'firstName lastName profilePicture')
      .populate('visibility.departments', 'name')
      .populate('versionHistory.publishedBy', 'firstName lastName')
      .lean();

    if (!policy) {
      return res.status(404).json({ success: false, message: 'Policy not found' });
    }

    const userAck = await PolicyAcknowledgement.findOne({
      policy: policy._id,
      user: req.user._id,
      ...tenantFilter,
    }).lean();

    return res.json({
      success: true,
      data: {
        ...policy,
        isAcknowledged: !!(userAck && userAck.policyVersion === policy.version),
        userAcknowledgement: userAck || null,
      },
    });
  } catch (error) {
    console.error('getPolicyById error:', error);
    return res.status(500).json({ success: false, message: error.message || 'Server error' });
  }
};

// ─────────────────────────────────────────────────────────────
// 3. POST /api/policies (Create)
// ─────────────────────────────────────────────────────────────
exports.createPolicy = async (req, res) => {
  try {
    if (!isHrOrSuperAdmin(req.user)) {
      return res.status(403).json({
        success: false,
        message: 'Only HR Admin or Super Admin can create company policies',
      });
    }

    const {
      title,
      description,
      category,
      documentUrl,
      documentPublicId,
      documentName,
      fileSize,
      mimeType,
      version,
      effectiveDate,
      isMandatory,
      status = 'published',
      visibility,
    } = req.body;

    if (!title || !title.trim()) {
      return res.status(400).json({ success: false, message: 'Policy title is required' });
    }

    if (!category) {
      return res.status(400).json({ success: false, message: 'Policy category is required' });
    }

    if (!documentUrl) {
      return res.status(400).json({ success: false, message: 'Policy document file is required' });
    }

    const orgId = getTenantId(req);

    const policy = new CompanyPolicy({
      organization: orgId || null,
      title: title.trim(),
      description: (description || '').trim(),
      category,
      documentUrl,
      documentPublicId: documentPublicId || '',
      documentName: documentName || '',
      fileSize: Number(fileSize) || 0,
      mimeType: mimeType || 'application/pdf',
      version: (version || '1.0').trim(),
      effectiveDate: effectiveDate ? new Date(effectiveDate) : new Date(),
      isMandatory: Boolean(isMandatory),
      status: ['draft', 'published', 'archived'].includes(status) ? status : 'published',
      visibility: {
        all: visibility?.all ?? true,
        departments: Array.isArray(visibility?.departments) ? visibility.departments : [],
        roles: Array.isArray(visibility?.roles) ? visibility.roles : [],
      },
      createdBy: req.user._id,
      publishedAt: status === 'published' ? new Date() : null,
    });

    await policy.save();

    // Notify target audience if published immediately
    if (policy.status === 'published') {
      try {
        const userIds = await resolvePolicyAudience(policy);
        if (userIds.length > 0) {
          const catLabel = policy.category.replace(/_/g, ' ').toUpperCase();
          await notificationService.createNotificationDirect({
            userIds,
            roles: [],
            title: `📜 New Company Policy: ${policy.title}`,
            message: policy.isMandatory
              ? `Mandatory [${catLabel}] policy published. Please review and acknowledge.`
              : `New [${catLabel}] policy published for your review.`,
            type: 'policy',
            link: `/policies/${policy._id}`,
            meta: {
              policyId: policy._id.toString(),
              category: policy.category,
              version: policy.version,
              isMandatory: policy.isMandatory,
            },
          });
        }
      } catch (notifErr) {
        console.error('[CREATE_POLICY] Notification error:', notifErr.message);
      }
    }

    return res.status(201).json({
      success: true,
      message: 'Policy created successfully',
      data: policy,
    });
  } catch (error) {
    console.error('createPolicy error:', error);
    return res.status(500).json({ success: false, message: error.message || 'Server error' });
  }
};

// ─────────────────────────────────────────────────────────────
// 4. PUT /api/policies/:id (Update metadata)
// ─────────────────────────────────────────────────────────────
exports.updatePolicy = async (req, res) => {
  try {
    if (!isHrOrSuperAdmin(req.user)) {
      return res.status(403).json({ success: false, message: 'Only HR or Super Admin can edit policies' });
    }

    const tenantFilter = getTenantFilter(req);
    const policy = await CompanyPolicy.findOne({ _id: req.params.id, deleted: false, ...tenantFilter });
    if (!policy) {
      return res.status(404).json({ success: false, message: 'Policy not found' });
    }

    const {
      title,
      description,
      category,
      documentUrl,
      documentPublicId,
      documentName,
      fileSize,
      mimeType,
      effectiveDate,
      isMandatory,
      status,
      visibility,
    } = req.body;

    if (title !== undefined) policy.title = title.trim();
    if (description !== undefined) policy.description = description.trim();
    if (category !== undefined) policy.category = category;
    if (documentUrl !== undefined) policy.documentUrl = documentUrl;
    if (documentPublicId !== undefined) policy.documentPublicId = documentPublicId;
    if (documentName !== undefined) policy.documentName = documentName;
    if (fileSize !== undefined) policy.fileSize = Number(fileSize);
    if (mimeType !== undefined) policy.mimeType = mimeType;
    if (effectiveDate !== undefined) policy.effectiveDate = new Date(effectiveDate);
    if (isMandatory !== undefined) policy.isMandatory = Boolean(isMandatory);
    if (status !== undefined) policy.status = status;
    if (visibility !== undefined) {
      policy.visibility = {
        all: visibility?.all ?? true,
        departments: Array.isArray(visibility?.departments) ? visibility.departments : [],
        roles: Array.isArray(visibility?.roles) ? visibility.roles : [],
      };
    }

    policy.updatedBy = req.user._id;
    await policy.save();

    return res.json({
      success: true,
      message: 'Policy updated successfully',
      data: policy,
    });
  } catch (error) {
    console.error('updatePolicy error:', error);
    return res.status(500).json({ success: false, message: error.message || 'Server error' });
  }
};

// ─────────────────────────────────────────────────────────────
// 5. POST /api/policies/:id/new-version (Versioning)
// ─────────────────────────────────────────────────────────────
exports.publishNewVersion = async (req, res) => {
  try {
    if (!isHrOrSuperAdmin(req.user)) {
      return res.status(403).json({ success: false, message: 'Only HR or Super Admin can publish new policy versions' });
    }

    const tenantFilter = getTenantFilter(req);
    const policy = await CompanyPolicy.findOne({ _id: req.params.id, deleted: false, ...tenantFilter });
    if (!policy) {
      return res.status(404).json({ success: false, message: 'Policy not found' });
    }

    const {
      newVersion,
      documentUrl,
      documentPublicId,
      documentName,
      fileSize,
      mimeType,
      summaryOfChanges,
      effectiveDate,
      notifyEmployees = true,
    } = req.body;

    if (!newVersion || !newVersion.trim()) {
      return res.status(400).json({ success: false, message: 'New version string is required' });
    }

    if (!documentUrl) {
      return res.status(400).json({ success: false, message: 'New version document URL is required' });
    }

    // Archive current version into history
    policy.versionHistory.push({
      version: policy.version,
      documentUrl: policy.documentUrl,
      documentPublicId: policy.documentPublicId || '',
      documentName: policy.documentName || '',
      fileSize: policy.fileSize || 0,
      mimeType: policy.mimeType || 'application/pdf',
      summaryOfChanges: summaryOfChanges || '',
      effectiveDate: policy.effectiveDate,
      publishedAt: policy.publishedAt || new Date(),
      publishedBy: req.user._id,
    });

    // Update to new version
    policy.version = newVersion.trim();
    policy.documentUrl = documentUrl;
    policy.documentPublicId = documentPublicId || '';
    policy.documentName = documentName || '';
    policy.fileSize = Number(fileSize) || 0;
    policy.mimeType = mimeType || 'application/pdf';
    policy.effectiveDate = effectiveDate ? new Date(effectiveDate) : new Date();
    policy.publishedAt = new Date();
    policy.updatedBy = req.user._id;
    policy.status = 'published';

    await policy.save();

    if (notifyEmployees) {
      try {
        const userIds = await resolvePolicyAudience(policy);
        if (userIds.length > 0) {
          await notificationService.createNotificationDirect({
            userIds,
            roles: [],
            title: `🔄 Policy Updated: ${policy.title} (v${policy.version})`,
            message: `A new version of '${policy.title}' has been published. Please review the updated policy.`,
            type: 'policy',
            link: `/policies/${policy._id}`,
            meta: {
              policyId: policy._id.toString(),
              category: policy.category,
              version: policy.version,
              isMandatory: policy.isMandatory,
            },
          });
        }
      } catch (notifErr) {
        console.error('[PUBLISH_VERSION] Notification error:', notifErr.message);
      }
    }

    return res.json({
      success: true,
      message: `Version ${newVersion} published successfully`,
      data: policy,
    });
  } catch (error) {
    console.error('publishNewVersion error:', error);
    return res.status(500).json({ success: false, message: error.message || 'Server error' });
  }
};

// ─────────────────────────────────────────────────────────────
// 6. PATCH /api/policies/:id/status (Archive / Publish / Draft)
// ─────────────────────────────────────────────────────────────
exports.updatePolicyStatus = async (req, res) => {
  try {
    if (!isHrOrSuperAdmin(req.user)) {
      return res.status(403).json({ success: false, message: 'Unauthorized' });
    }

    const { status } = req.body;
    if (!['draft', 'published', 'archived'].includes(status)) {
      return res.status(400).json({ success: false, message: 'Invalid status' });
    }

    const tenantFilter = getTenantFilter(req);
    const policy = await CompanyPolicy.findOne({ _id: req.params.id, deleted: false, ...tenantFilter });
    if (!policy) {
      return res.status(404).json({ success: false, message: 'Policy not found' });
    }

    policy.status = status;
    if (status === 'published' && !policy.publishedAt) {
      policy.publishedAt = new Date();
    }
    policy.updatedBy = req.user._id;
    await policy.save();

    return res.json({
      success: true,
      message: `Policy status changed to ${status}`,
      data: policy,
    });
  } catch (error) {
    console.error('updatePolicyStatus error:', error);
    return res.status(500).json({ success: false, message: error.message || 'Server error' });
  }
};

// ─────────────────────────────────────────────────────────────
// 7. DELETE /api/policies/:id (Soft Delete)
// ─────────────────────────────────────────────────────────────
exports.deletePolicy = async (req, res) => {
  try {
    if (!isHrOrSuperAdmin(req.user)) {
      return res.status(403).json({ success: false, message: 'Only HR or Super Admin can delete policies' });
    }

    const tenantFilter = getTenantFilter(req);
    const policy = await CompanyPolicy.findOne({ _id: req.params.id, deleted: false, ...tenantFilter });
    if (!policy) {
      return res.status(404).json({ success: false, message: 'Policy not found' });
    }

    policy.deleted = true;
    policy.deletedAt = new Date();
    policy.deletedBy = req.user._id;
    await policy.save();

    return res.json({
      success: true,
      message: 'Policy deleted successfully',
    });
  } catch (error) {
    console.error('deletePolicy error:', error);
    return res.status(500).json({ success: false, message: error.message || 'Server error' });
  }
};

// ─────────────────────────────────────────────────────────────
// 8. POST /api/policies/:id/acknowledge (Employee Acknowledgement)
// ─────────────────────────────────────────────────────────────
exports.acknowledgePolicy = async (req, res) => {
  try {
    const tenantFilter = getTenantFilter(req);
    const policy = await CompanyPolicy.findOne({ _id: req.params.id, deleted: false, ...tenantFilter });
    if (!policy) {
      return res.status(404).json({ success: false, message: 'Policy not found' });
    }

    if (policy.status !== 'published') {
      return res.status(400).json({ success: false, message: 'Only published policies can be acknowledged' });
    }

    const { comments = '' } = req.body;
    const ipAddress = req.headers['x-forwarded-for'] || req.socket?.remoteAddress || req.ip || '';
    const userAgent = req.headers['user-agent'] || '';
    const orgId = getTenantId(req);

    const ack = await PolicyAcknowledgement.findOneAndUpdate(
      {
        policy: policy._id,
        user: req.user._id,
        policyVersion: policy.version,
      },
      {
        $set: {
          organization: orgId || null,
          employeeId: req.user.employeeId || req.user.empId || '',
          acknowledgedAt: new Date(),
          ipAddress: String(ipAddress),
          userAgent: String(userAgent),
          comments: comments.trim(),
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    return res.json({
      success: true,
      message: `You have successfully acknowledged '${policy.title}' (v${policy.version})`,
      data: ack,
    });
  } catch (error) {
    console.error('acknowledgePolicy error:', error);
    return res.status(500).json({ success: false, message: error.message || 'Server error' });
  }
};

// ─────────────────────────────────────────────────────────────
// 9. GET /api/policies/:id/acknowledgements (HR Report)
// ─────────────────────────────────────────────────────────────
exports.getPolicyAcknowledgements = async (req, res) => {
  try {
    if (!isHrOrSuperAdmin(req.user)) {
      return res.status(403).json({ success: false, message: 'Unauthorized' });
    }

    const tenantFilter = getTenantFilter(req);
    const policy = await CompanyPolicy.findOne({ _id: req.params.id, deleted: false, ...tenantFilter })
      .populate('visibility.departments', 'name')
      .lean();

    if (!policy) {
      return res.status(404).json({ success: false, message: 'Policy not found' });
    }

    const { version, search } = req.query;
    const targetVersion = version || policy.version;

    // 1. Resolve Target Audience within tenant
    const userQuery = { isActive: true, ...tenantFilter };
    if (!policy.visibility?.all) {
      const orClauses = [];
      if (policy.visibility?.departments?.length) {
        orClauses.push({ department: { $in: policy.visibility.departments } });
      }
      if (policy.visibility?.roles?.length) {
        orClauses.push({ role: { $in: policy.visibility.roles } });
      }
      if (orClauses.length) userQuery.$or = orClauses;
    }

    const targetUsers = await User.find(userQuery)
      .select('firstName lastName email employeeId empId role department profilePicture')
      .populate('department', 'name')
      .lean();

    // 2. Fetch all acknowledgements for target version within tenant
    const acks = await PolicyAcknowledgement.find({
      policy: policy._id,
      policyVersion: targetVersion,
      ...tenantFilter,
    }).lean();

    const ackUserMap = new Map();
    acks.forEach((a) => {
      ackUserMap.set(a.user.toString(), a);
    });

    const acknowledgedList = [];
    const pendingList = [];

    targetUsers.forEach((u) => {
      const ack = ackUserMap.get(u._id.toString());
      const employeeObj = {
        _id: u._id,
        name: `${u.firstName || ''} ${u.lastName || ''}`.trim() || 'Employee',
        email: u.email,
        employeeId: u.employeeId || u.empId || '—',
        role: u.role,
        department: u.department?.name || 'General',
        profilePicture: u.profilePicture || null,
        acknowledged: !!ack,
        acknowledgedAt: ack ? ack.acknowledgedAt : null,
        ipAddress: ack ? ack.ipAddress : null,
        policyVersion: ack ? ack.policyVersion : targetVersion,
        comments: ack ? ack.comments : '',
      };

      if (ack) {
        acknowledgedList.push(employeeObj);
      } else {
        pendingList.push(employeeObj);
      }
    });

    let filteredAck = acknowledgedList;
    let filteredPending = pendingList;

    if (search && search.trim()) {
      const q = search.trim().toLowerCase();
      filteredAck = filteredAck.filter(
        (e) =>
          e.name.toLowerCase().includes(q) ||
          e.email.toLowerCase().includes(q) ||
          e.employeeId.toLowerCase().includes(q)
      );
      filteredPending = filteredPending.filter(
        (e) =>
          e.name.toLowerCase().includes(q) ||
          e.email.toLowerCase().includes(q) ||
          e.employeeId.toLowerCase().includes(q)
      );
    }

    const totalTarget = targetUsers.length;
    const acknowledgedCount = acknowledgedList.length;
    const pendingCount = pendingList.length;
    const complianceRate = totalTarget > 0 ? Math.round((acknowledgedCount / totalTarget) * 100) : 0;

    return res.json({
      success: true,
      data: {
        policy: {
          _id: policy._id,
          title: policy.title,
          category: policy.category,
          version: policy.version,
          targetVersion,
          isMandatory: policy.isMandatory,
          effectiveDate: policy.effectiveDate,
        },
        stats: {
          totalTarget,
          acknowledgedCount,
          pendingCount,
          complianceRate,
        },
        acknowledged: filteredAck,
        pending: filteredPending,
      },
    });
  } catch (error) {
    console.error('getPolicyAcknowledgements error:', error);
    return res.status(500).json({ success: false, message: error.message || 'Server error' });
  }
};

// ─────────────────────────────────────────────────────────────
// 10. GET /api/policies/stats/overview (HR Dashboard Compliance)
// ─────────────────────────────────────────────────────────────
exports.getPolicyStatsOverview = async (req, res) => {
  try {
    if (!isHrOrSuperAdmin(req.user)) {
      return res.status(403).json({ success: false, message: 'Unauthorized' });
    }

    const tenantFilter = getTenantFilter(req);

    const [totalPolicies, publishedPolicies, mandatoryPolicies, categoryBreakdown, totalAcks] =
      await Promise.all([
        CompanyPolicy.countDocuments({ ...tenantFilter, deleted: false }),
        CompanyPolicy.countDocuments({ ...tenantFilter, deleted: false, status: 'published' }),
        CompanyPolicy.countDocuments({ ...tenantFilter, deleted: false, status: 'published', isMandatory: true }),
        CompanyPolicy.aggregate([
          { $match: { ...tenantFilter, deleted: false, status: 'published' } },
          { $group: { _id: '$category', count: { $sum: 1 } } },
        ]),
        PolicyAcknowledgement.countDocuments(tenantFilter),
      ]);

    const activeUsers = await User.countDocuments({ ...tenantFilter, isActive: true });
    const expectedMandatoryAcks = activeUsers * mandatoryPolicies;
    const overallComplianceRate =
      expectedMandatoryAcks > 0 ? Math.min(100, Math.round((totalAcks / expectedMandatoryAcks) * 100)) : 100;

    return res.json({
      success: true,
      data: {
        totalPolicies,
        publishedPolicies,
        mandatoryPolicies,
        totalAcknowledgements: totalAcks,
        totalActiveEmployees: activeUsers,
        overallComplianceRate,
        categories: categoryBreakdown.reduce((acc, curr) => {
          acc[curr._id] = curr.count;
          return acc;
        }, {}),
      },
    });
  } catch (error) {
    console.error('getPolicyStatsOverview error:', error);
    return res.status(500).json({ success: false, message: error.message || 'Server error' });
  }
};

// ─────────────────────────────────────────────────────────────
// 11. POST /api/policies/upload-document (PDF / Document Upload)
// ─────────────────────────────────────────────────────────────
exports.uploadPolicyDocument = async (req, res) => {
  try {
    if (!isHrOrSuperAdmin(req.user)) {
      return res.status(403).json({ success: false, message: 'Unauthorized' });
    }

    if (!req.file) {
      return res.status(400).json({ success: false, message: 'No document file provided' });
    }

    try {
      const uploadResult = await uploadToCloudinary(req.file.buffer, 'policy', {
        folder: 'company_policies',
        resource_type: 'auto',
      });

      return res.json({
        success: true,
        message: 'Document uploaded successfully',
        data: {
          documentUrl: uploadResult.url,
          documentPublicId: uploadResult.publicId,
          documentName: req.file.originalname,
          fileSize: req.file.size,
          mimeType: req.file.mimetype,
        },
      });
    } catch (cloudErr) {
      console.warn('Cloudinary policy upload failed, saving to local uploads:', cloudErr.message);

      const uploadDir = path.join(__dirname, '../../uploads/policies');
      if (!fs.existsSync(uploadDir)) {
        fs.mkdirSync(uploadDir, { recursive: true });
      }

      const safeName = `${Date.now()}_${req.file.originalname.replace(/[^a-zA-Z0-9.-]/g, '_')}`;
      const filePath = path.join(uploadDir, safeName);
      fs.writeFileSync(filePath, req.file.buffer);

      const documentUrl = `/uploads/policies/${safeName}`;

      return res.json({
        success: true,
        message: 'Document uploaded to local storage successfully',
        data: {
          documentUrl,
          documentPublicId: '',
          documentName: req.file.originalname,
          fileSize: req.file.size,
          mimeType: req.file.mimetype,
        },
      });
    }
  } catch (error) {
    console.error('uploadPolicyDocument error:', error);
    return res.status(500).json({ success: false, message: error.message || 'Server error' });
  }
};

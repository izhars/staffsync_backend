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

// Helper to check if actor is HR Admin or Super Admin
const isHrOrSuperAdmin = (user) => {
  const role = normalizeRoleName(user?.role);
  return role === ACCESS_ROLES.SUPER_ADMIN || role === ACCESS_ROLES.HR_ADMIN;
};

// Resolve list of user IDs who should receive/acknowledge this policy
async function resolvePolicyAudience(policy) {
  const query = { isActive: true };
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

    const filter = { deleted: false };

    // Status filter: employees only see published
    if (!isAdmin) {
      filter.status = 'published';
      // Visibility check for employee: either visibility.all is true OR matches department/role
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

    // Check acknowledgements for current user & compute metrics for admin
    const policyIds = policies.map((p) => p._id);
    const userAcks = await PolicyAcknowledgement.find({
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
        { $match: { policy: { $in: policyIds } } },
        { $group: { _id: { policy: '$policy', version: '$policyVersion' }, count: { $sum: 1 } } },
      ]);
      ackCounts.forEach((ac) => {
        const key = `${ac._id.policy.toString()}_${ac._id.version}`;
        ackCountsMap.set(key, ac.count);
      });
    }

    const totalActiveUsers = await User.countDocuments({ isActive: true });

    const enrichedPolicies = policies.map((p) => {
      const userAck = userAckMap.get(p._id.toString());
      const isCurrentVersionAck = userAck && userAck.policyVersion === p.version;

      let targetCount = totalActiveUsers;
      if (!p.visibility?.all) {
        // Will be accurately fetched in detail if needed, but provide an estimate
        targetCount = totalActiveUsers;
      }

      const ackKey = `${p._id.toString()}_${p.version}`;
      const ackCount = ackCountsMap.get(ackKey) || 0;
      const complianceRate = targetCount > 0 ? Math.min(100, Math.round((ackCount / targetCount) * 100)) : 0;

      return {
        ...p,
        isAcknowledged: !!isCurrentVersionAck,
        userAcknowledgement: userAck || null,
        acknowledgementStats: isAdmin
          ? {
              acknowledgedCount: ackCount,
              targetCount,
              complianceRate,
            }
          : undefined,
      };
    });

    return res.json({
      success: true,
      count: enrichedPolicies.length,
      data: enrichedPolicies,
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
    const policy = await CompanyPolicy.findOne({
      _id: req.params.id,
      deleted: false,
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
    console.log(`[${new Date().toISOString()}] [CREATE_POLICY] Request received`, {
      userId: req.user?._id,
      role: req.user?.role,
    });

    if (!isHrOrSuperAdmin(req.user)) {
      console.warn(`[${new Date().toISOString()}] [CREATE_POLICY] Unauthorized access`, {
        userId: req.user?._id,
        role: req.user?.role,
      });

      return res.status(403).json({
        success: false,
        message: 'Only HR or Super Admin can create policies',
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
      version = '1.0',
      effectiveDate = new Date(),
      isMandatory = true,
      status = 'published',
      visibility = { all: true, departments: [], roles: [] },
    } = req.body;

    if (!title || !category) {
      console.warn(`[${new Date().toISOString()}] [CREATE_POLICY] Validation failed`, {
        userId: req.user?._id,
        hasTitle: !!title,
        hasCategory: !!category,
      });

      return res.status(400).json({
        success: false,
        message: 'Title and category are required',
      });
    }

    console.log(`[${new Date().toISOString()}] [CREATE_POLICY] Creating policy`, {
      title,
      category,
      status,
      isMandatory,
    });

    const policy = new CompanyPolicy({
      title: title.trim(),
      description: (description || '').trim(),
      category,
      documentUrl: documentUrl || '',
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

    console.log(`[${new Date().toISOString()}] [CREATE_POLICY] Policy saved successfully`, {
      policyId: policy._id,
      title: policy.title,
      category: policy.category,
      status: policy.status,
      createdBy: req.user._id,
    });

    // Notify target audience if published immediately
    if (policy.status === 'published') {
      try {
        console.log(`[${new Date().toISOString()}] [CREATE_POLICY] Resolving notification audience`, {
          policyId: policy._id,
        });

        const userIds = await resolvePolicyAudience(policy);

        console.log(`[${new Date().toISOString()}] [CREATE_POLICY] Audience resolved`, {
          policyId: policy._id,
          recipientCount: userIds.length,
        });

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

          console.log(`[${new Date().toISOString()}] [CREATE_POLICY] Notifications sent successfully`, {
            policyId: policy._id,
            recipientCount: userIds.length,
          });
        } else {
          console.log(`[${new Date().toISOString()}] [CREATE_POLICY] No notification recipients found`, {
            policyId: policy._id,
          });
        }
      } catch (notifErr) {
        console.error(`[${new Date().toISOString()}] [CREATE_POLICY] Notification error`, {
          policyId: policy._id,
          error: notifErr.message,
          stack: notifErr.stack,
        });
      }
    } else {
      console.log(`[${new Date().toISOString()}] [CREATE_POLICY] Notification skipped - policy is not published`, {
        policyId: policy._id,
        status: policy.status,
      });
    }

    console.log(`[${new Date().toISOString()}] [CREATE_POLICY] Request completed successfully`, {
      policyId: policy._id,
    });

    return res.status(201).json({
      success: true,
      message: 'Policy created successfully',
      data: policy,
    });
  } catch (error) {
    console.error(`[${new Date().toISOString()}] [CREATE_POLICY] Server error`, {
      userId: req.user?._id,
      error: error.message,
      stack: error.stack,
    });

    return res.status(500).json({
      success: false,
      message: error.message || 'Server error',
    });
  }
};


// ─────────────────────────────────────────────────────────────
// 4. PUT /api/policies/:id (Update)
// ─────────────────────────────────────────────────────────────
exports.updatePolicy = async (req, res) => {
  try {
    if (!isHrOrSuperAdmin(req.user)) {
      return res.status(403).json({ success: false, message: 'Only HR or Super Admin can edit policies' });
    }

    const policy = await CompanyPolicy.findOne({ _id: req.params.id, deleted: false });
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

    const policy = await CompanyPolicy.findOne({ _id: req.params.id, deleted: false });
    if (!policy) {
      return res.status(404).json({ success: false, message: 'Policy not found' });
    }

    const {
      newVersion,
      summaryOfChanges,
      documentUrl,
      documentPublicId,
      documentName,
      fileSize,
      mimeType,
      effectiveDate = new Date(),
      notifyAudience = true,
    } = req.body;

    if (!newVersion) {
      return res.status(400).json({ success: false, message: 'New version number is required (e.g. 1.1 or 2.0)' });
    }

    // 1. Archive current version to versionHistory
    policy.versionHistory.push({
      version: policy.version,
      documentUrl: policy.documentUrl,
      documentPublicId: policy.documentPublicId,
      documentName: policy.documentName,
      fileSize: policy.fileSize,
      mimeType: policy.mimeType,
      summaryOfChanges: summaryOfChanges || 'Previous active version',
      effectiveDate: policy.effectiveDate,
      publishedAt: policy.publishedAt || policy.updatedAt || new Date(),
      publishedBy: policy.updatedBy || policy.createdBy,
    });

    // 2. Set new active version details
    policy.version = newVersion.trim();
    if (documentUrl) policy.documentUrl = documentUrl;
    if (documentPublicId) policy.documentPublicId = documentPublicId;
    if (documentName) policy.documentName = documentName;
    if (fileSize) policy.fileSize = Number(fileSize);
    if (mimeType) policy.mimeType = mimeType;
    policy.effectiveDate = new Date(effectiveDate);
    policy.publishedAt = new Date();
    policy.status = 'published';
    policy.updatedBy = req.user._id;

    await policy.save();

    // 3. Notify employees about the new version and required acknowledgement
    if (notifyAudience) {
      try {
        const userIds = await resolvePolicyAudience(policy);
        if (userIds.length > 0) {
          await notificationService.createNotificationDirect({
            userIds,
            roles: [],
            title: `📜 Policy Updated: ${policy.title} (v${policy.version})`,
            message: `Version ${policy.version} is now effective. Please review the updated policy and acknowledge.`,
            type: 'policy',
            link: `/policies/${policy._id}`,
            meta: {
              policyId: policy._id.toString(),
              category: policy.category,
              version: policy.version,
              isMandatory: policy.isMandatory,
              isUpdate: true,
            },
          });
        }
      } catch (notifErr) {
        console.warn('Policy version notification error:', notifErr.message);
      }
    }

    return res.json({
      success: true,
      message: `Policy updated to version ${policy.version} successfully`,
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

    const policy = await CompanyPolicy.findOne({ _id: req.params.id, deleted: false });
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

    const policy = await CompanyPolicy.findOne({ _id: req.params.id, deleted: false });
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
    const policy = await CompanyPolicy.findOne({ _id: req.params.id, deleted: false });
    if (!policy) {
      return res.status(404).json({ success: false, message: 'Policy not found' });
    }

    if (policy.status !== 'published') {
      return res.status(400).json({ success: false, message: 'Only published policies can be acknowledged' });
    }

    const { comments = '' } = req.body;
    const ipAddress = req.headers['x-forwarded-for'] || req.socket?.remoteAddress || req.ip || '';
    const userAgent = req.headers['user-agent'] || '';

    // Upsert acknowledgement for this policy, user, and current version
    const ack = await PolicyAcknowledgement.findOneAndUpdate(
      {
        policy: policy._id,
        user: req.user._id,
        policyVersion: policy.version,
      },
      {
        $set: {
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

    const policy = await CompanyPolicy.findOne({ _id: req.params.id, deleted: false })
      .populate('visibility.departments', 'name')
      .lean();

    if (!policy) {
      return res.status(404).json({ success: false, message: 'Policy not found' });
    }

    const { version, search } = req.query;
    const targetVersion = version || policy.version;

    // 1. Resolve Target Audience
    const userQuery = { isActive: true };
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

    // 2. Fetch all acknowledgements for target version
    const acks = await PolicyAcknowledgement.find({
      policy: policy._id,
      policyVersion: targetVersion,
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

    const [totalPolicies, publishedPolicies, mandatoryPolicies, categoryBreakdown, totalAcks] =
      await Promise.all([
        CompanyPolicy.countDocuments({ deleted: false }),
        CompanyPolicy.countDocuments({ deleted: false, status: 'published' }),
        CompanyPolicy.countDocuments({ deleted: false, status: 'published', isMandatory: true }),
        CompanyPolicy.aggregate([
          { $match: { deleted: false, status: 'published' } },
          { $group: { _id: '$category', count: { $sum: 1 } } },
        ]),
        PolicyAcknowledgement.countDocuments(),
      ]);

    const activeUsers = await User.countDocuments({ isActive: true });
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

    // Try Cloudinary first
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

      // Local storage fallback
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

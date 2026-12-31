// controllers/faceController.js
const mongoose = require('mongoose');
const FaceEmbedding = require('../models/FaceEmbedding');
const User = require('../models/User');
const Department = require('../models/Department');
const Attendance = require('../models/Attendance');
const notificationService = require('../firebase/notificationService');
const { verifyFaceMatch, verifyEmployeeFace, l2Normalize, DEFAULT_FACE_THRESHOLD, cosineSimilarity, evaluateThresholdMetrics } = require('../utils/faceMatch');
const { getISTMidnight } = require('../utils/dateUtils');
const { getTenantFilter, getTenantId } = require('../utils/tenantFilter');

// ─────────────────────────────────────────────────────────────
// SHARED HELPERS (validation only — no authorization logic)
// ─────────────────────────────────────────────────────────────

const validateEmbedding = (embedding) => {
  if (!Array.isArray(embedding) || embedding.length < 128) {
    return { ok: false, reason: 'INVALID_EMBEDDING',
             message: 'Invalid embedding. Must be an array of at least 128 floats.' };
  }
  const badIndex = embedding.findIndex(
    (v) => typeof v !== 'number' || !Number.isFinite(v)
  );
  if (badIndex !== -1) {
    return { ok: false, reason: 'INVALID_EMBEDDING_VALUES',
             message: `Embedding value at index ${badIndex} is not a finite number.` };
  }
  return { ok: true };
};

const resolveEmployeeUser = async (idOrCode, tenantFilter = {}) => {
  if (!idOrCode) return null;
  if (mongoose.Types.ObjectId.isValid(idOrCode)) {
    return await User.findOne({ _id: idOrCode, ...tenantFilter }).select('_id firstName lastName email employeeId');
  }
  return await User.findOne({ employeeId: idOrCode, ...tenantFilter }).select('_id firstName lastName email employeeId');
};

// ─────────────────────────────────────────────────────────────
// EMPLOYEE SELF-SERVICE
// ─────────────────────────────────────────────────────────────

/**
 * POST /api/face/register
 * Any authenticated user. Registers/updates their OWN face.
 * Blocks re-enrollment while an active record exists.
 * Admin re-enrollment goes through /admin/re-enroll/:employeeId instead.
 */
exports.registerFace = async (req, res) => {
  const requestId = `FACE-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const logPrefix = `[registerFace][${requestId}]`;

  try {
    const {
      embedding,
      embeddings,
      model = 'mobilefacenet',
      livenessPassed = false,
      referenceImageUrl,
      enrolledFrom = 'mobile',
    } = req.body;

    const check = validateEmbedding(embedding);
    if (!check.ok) {
      console.warn(`${logPrefix} ❌ ${check.reason}`);
      return res.status(400).json({ success: false, ...check });
    }

    // Optional multi-sample gallery validation and normalization
    let normalizedGallery = undefined;
    if (Array.isArray(embeddings) && embeddings.length > 0) {
      normalizedGallery = [];
      for (const sample of embeddings) {
        const c = validateEmbedding(sample);
        if (c.ok) {
          normalizedGallery.push(l2Normalize(sample));
        }
      }
      if (normalizedGallery.length === 0) normalizedGallery = undefined;
    }

    if (!livenessPassed) {
      console.warn(`${logPrefix} ❌ LIVENESS_FAILED`);
      return res.status(400).json({
        success: false,
        reason: 'LIVENESS_FAILED',
        message: 'Liveness check failed. A live face is required.',
      });
    }

    // Self-service: never overwrite an active enrollment.
    const existing = await FaceEmbedding.findOne({ employee: req.user.id });
    if (existing && existing.isActive) {
      console.warn(`${logPrefix} ❌ ALREADY_ENROLLED`, { userId: req.user.id });
      return res.status(409).json({
        success: false,
        reason: 'ALREADY_ENROLLED',
        message: 'Face already registered. Contact HR to re-enroll.',
        data: {
          model: existing.model,
          enrolledAt: existing.enrolledAt,
          livenessPassed: existing.livenessPassed,
        },
      });
    }

    const normalized = l2Normalize(embedding);
    const orgId = getTenantId(req);
    const record = await FaceEmbedding.findOneAndUpdate(
      { employee: req.user.id },
      {
        employee: req.user.id,
        embedding: normalized,
        ...(normalizedGallery ? { embeddings: normalizedGallery } : {}),
        model,
        livenessPassed,
        enrolledAt: new Date(),
        enrolledFrom,
        referenceImageUrl,
        isActive: true,
        organization: orgId,
        updatedAt: new Date(),
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    return res.status(200).json({
      success: true,
      message: 'Face registered successfully',
      data: {
        employeeId: req.user.id,
        model: record.model,
        enrolledAt: record.enrolledAt,
        embeddingSize: record.embedding.length,
      },
    });
  } catch (err) {
    console.error(`${logPrefix} ❌ SERVER_ERROR:`, err);
    return res.status(500).json({
      success: false, reason: 'SERVER_ERROR',
      message: err.message, requestId,
    });
  }
};

/**
 * GET /api/face/status
 * Any authenticated user. Reports whether the caller has an active enrollment.
 * Includes sync metadata: hasRecord, registered, isActive, status, canEnroll.
 */
exports.getFaceStatus = async (req, res) => {
  const logPrefix = `[getFaceStatus][user=${req.user?.id}]`;
  try {
    const [record, callerUser] = await Promise.all([
      FaceEmbedding.findOne({
        employee: req.user.id,
      }).select('model enrolledAt enrolledFrom livenessPassed isActive updatedAt'),
      User.findById(req.user.id).select('faceBypassUntil faceBypassReason').lean(),
    ]);

    const isEnrolledAndActive = !!(record && record.isActive);
    const hasRecord = !!record;
    const faceBypassActive = Boolean(
      callerUser?.faceBypassUntil && new Date(callerUser.faceBypassUntil) > new Date()
    );

    return res.json({
      success: true,
      registered: isEnrolledAndActive,
      hasRecord,
      isActive: isEnrolledAndActive,
      status: !record ? 'not_enrolled' : (record.isActive ? 'active' : 'inactive'),
      canEnroll: !record || !record.isActive,
      faceBypassActive,
      faceBypassUntil: faceBypassActive ? callerUser.faceBypassUntil : null,
      faceBypassReason: faceBypassActive ? callerUser.faceBypassReason : null,
      data: record
        ? {
            model: record.model,
            enrolledAt: record.enrolledAt,
            enrolledFrom: record.enrolledFrom,
            livenessPassed: record.livenessPassed,
            isActive: record.isActive,
            updatedAt: record.updatedAt,
          }
        : null,
    });
  } catch (err) {
    console.error(`${logPrefix} ❌ Error:`, err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * POST /api/face/verify
 * Any authenticated user. Verifies the caller's own face against their
 * stored embedding, then reports their attendance state.
 * Does NOT itself create a punch.
 */
exports.verifyFace = async (req, res) => {
  const requestId = `VERIFY-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const logPrefix = `[verifyFace][${requestId}]`;

  try {
    const { embedding, action = 'check-in' } = req.body;

    if (!Array.isArray(embedding) || embedding.length < 128) {
      console.warn(`${logPrefix} ❌ Invalid embedding payload`);
      return res.status(400).json({
        success: false, message: 'Invalid embedding payload.',
      });
    }

    const orgId = getTenantId(req);
    const record = await FaceEmbedding.findOne({
      employee: req.user.id,
      isActive: true,
      ...(orgId ? { organization: orgId } : {}),
    });

    if (!record) {
      console.warn(`${logPrefix} ❌ NOT_ENROLLED`);
      return res.status(404).json({
        success: false, reason: 'NOT_ENROLLED',
        message: 'No face registered. Please enroll first.',
      });
    }

    const threshold = DEFAULT_FACE_THRESHOLD;
    const matchResult = await verifyEmployeeFace(
      FaceEmbedding,
      req.user.id,
      embedding,
      threshold,
      record,
      orgId
    );

    if (!matchResult.ok) {
      console.warn(`${logPrefix} ❌ ${matchResult.reason}`, {
        similarity: matchResult.similarity,
        threshold: matchResult.threshold,
      });
      return res.status(matchResult.status).json({
        success: false,
        reason: matchResult.reason,
        message: matchResult.message,
        similarity: matchResult.similarity,
        threshold: matchResult.threshold,
      });
    }

    const { similarity, margin, lowConfidenceWarning } = matchResult;

    const today = getISTMidnight();
    const attendance = await Attendance.findOne({
      employee: req.user.id,
      date: today,
      ...(orgId ? { organization: orgId } : {}),
    });

    if (action === 'check-out' && !attendance?.checkIn?.time) {
      console.warn(`${logPrefix} ❌ NO_CHECK_IN`);
      return res.status(400).json({
        success: false, reason: 'NO_CHECK_IN',
        message: 'Please check in first.',
      });
    }

    return res.json({
      success: true,
      message: 'Face verified',
      similarity,
      threshold,
      margin,
      lowConfidenceWarning,
      action,
      attendanceState: {
        hasCheckedIn: !!attendance?.checkIn?.time,
        hasCheckedOut: !!attendance?.checkOut?.time,
      },
    });
  } catch (err) {
    console.error(`${logPrefix} ❌ SERVER_ERROR:`, err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * DELETE /api/face/enrollments
 * Any authenticated user. Deactivates the CALLER'S OWN enrollment.
 * Route has no role middleware → the only thing a caller can touch is self.
 */
exports.deleteOwnFace = async (req, res) => {
  try {
    const result = await FaceEmbedding.findOneAndUpdate(
      { employee: req.user.id },
      { isActive: false, updatedAt: new Date() },
      { new: true }
    );

    if (!result) {
      return res.status(404).json({ success: false, message: 'No enrollment found' });
    }
    return res.json({ success: true, message: 'Face enrollment removed' });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * POST /api/face/compare
 * Any authenticated user. Debug utility — compares two embeddings directly.
 */
exports.compareEmbeddings = async (req, res) => {
  try {
    const { embeddingA, embeddingB, threshold = DEFAULT_FACE_THRESHOLD } = req.body;

    if (
      !Array.isArray(embeddingA) || !Array.isArray(embeddingB) ||
      embeddingA.length < 128 || embeddingB.length < 128
    ) {
      return res.status(400).json({
        success: false,
        message: 'Both embeddings must be arrays of at least 128 numbers.',
      });
    }
    if (embeddingA.length !== embeddingB.length) {
      return res.status(400).json({
        success: false, message: 'Embeddings must be the same length.',
      });
    }

    const result = verifyFaceMatch(embeddingA, embeddingB, threshold);

    return res.json({
      success: true,
      data: {
        matched: result.matched,
        similarity: result.similarity,
        distance: result.distance,
        threshold: result.threshold,
      },
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────────────────────
// HR / ADMIN — the routes that reach these are gated by
// `hrAdminAndAbove`. They trust `req.params.employeeId` blindly.
// ─────────────────────────────────────────────────────────────

/**
 * DELETE /api/face/enrollments/:employeeId
 * HR/Admin. Deactivates employee's enrollment (allows re-enrollment in mobile app).
 */
exports.deleteFace = async (req, res) => {
  try {
    const { employeeId } = req.params;
    const tenantFilter = getTenantFilter(req);

    const empUser = await resolveEmployeeUser(employeeId, tenantFilter);
    if (!empUser) {
      return res.status(404).json({ success: false, message: 'No enrollment found' });
    }

    const rawResult = await FaceEmbedding.findOneAndUpdate(
      { employee: empUser._id, ...tenantFilter },
      { isActive: false, updatedAt: new Date() },
      { new: true }
    );

    if (!rawResult) {
      return res.status(404).json({ success: false, message: 'No enrollment found' });
    }

    const result = typeof rawResult.toObject === 'function' ? rawResult.toObject() : { ...rawResult };
    result.employee = {
      _id: empUser._id,
      firstName: empUser.firstName,
      lastName: empUser.lastName,
      email: empUser.email,
    };

    // Send push notification to employee letting them know they can re-enroll
    try {
      await notificationService.sendNotification(empUser._id, {
        title: '🔄 Face Re-enrollment Requested',
        body: 'HR has reset your face biometric enrollment. Please open the SCAIL HRMS app to register your face.',
        type: 'system',
        data: {
          action: 'face_re_enroll',
        },
      });
    } catch (notifyErr) {
      console.warn('Failed to send re-enroll notification:', notifyErr.message);
    }

    return res.json({
      success: true,
      message: 'Face enrollment reset. Employee can now re-enroll in the app.',
      data: result,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * DELETE /api/face/admin/enrollments/:employeeId/purge
 * HR/Admin. Permanently deletes employee's enrollment record from database.
 */
exports.purgeFace = async (req, res) => {
  try {
    const { employeeId } = req.params;
    const tenantFilter = getTenantFilter(req);

    const empUser = await resolveEmployeeUser(employeeId, tenantFilter);
    if (!empUser) {
      return res.status(404).json({ success: false, message: 'No enrollment found to delete.' });
    }

    const result = await FaceEmbedding.findOneAndDelete({ employee: empUser._id, ...tenantFilter });
    if (!result) {
      return res.status(404).json({ success: false, message: 'No enrollment found to delete.' });
    }
    return res.json({
      success: true,
      message: 'Face biometric record permanently deleted.',
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * GET /api/face/admin/enrollments
 * HR/Admin. Paginated list with filters. Never returns raw embeddings.
 * Query: ?page=1&limit=20&isActive=true&model=mobilefacenet&search=john
 */
exports.listEnrollments = async (req, res) => {
  const logPrefix = '[listEnrollments]';
  try {
    const { page = 1, limit = 20, isActive, model, search } = req.query;
    const tenantFilter = getTenantFilter(req);

    const filter = { ...tenantFilter };
    if (isActive !== undefined && isActive !== 'all') {
      filter.isActive = isActive === 'true';
    }
    if (model && model !== 'all') {
      filter.model = model;
    }

    if (search && search.trim()) {
      const { buildPhoneConditions } = require('../utils/phoneSearch');
      const term = search.trim();
      const users = await User.find({
        ...tenantFilter,
        $or: [
          { firstName: { $regex: term, $options: 'i' } },
          { lastName:  { $regex: term, $options: 'i' } },
          { email:     { $regex: term, $options: 'i' } },
          { employeeId:{ $regex: term, $options: 'i' } },
          { phone:     { $regex: term, $options: 'i' } },
          ...buildPhoneConditions(term),
        ],
      }).select('_id');
      filter.employee = { $in: users.map((u) => u._id) };
    }

    const skip = (parseInt(page) - 1) * parseInt(limit);
    const [records, total] = await Promise.all([
      FaceEmbedding.find(filter)
        .populate({
          path: 'employee',
          select: 'firstName lastName email role department employeeId profilePicture faceBypassUntil faceBypassReason',
          populate: { path: 'department', select: 'name' },
        })
        .sort({ enrolledAt: -1 })
        .skip(skip)
        .limit(parseInt(limit))
        .select('-embedding')
        .lean(),
      FaceEmbedding.countDocuments(filter),
    ]);

    const enrichedRecords = records.map((r) => {
      const emp = r.employee;
      const fullName = emp
        ? `${emp.firstName || ''} ${emp.lastName || ''}`.trim()
        : 'Unknown';
      return {
        ...r,
        employee: emp
          ? {
              ...emp,
              name: fullName,
              fullName,
              displayName: fullName || emp.email || 'Unknown',
            }
          : null,
      };
    });

    return res.json({
      success: true,
      data: enrichedRecords,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        pages: Math.ceil(total / parseInt(limit)),
      },
    });
  } catch (err) {
    console.error(`${logPrefix} ❌ Error:`, err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * GET /api/face/admin/enrollments/:employeeId
 * HR/Admin. Single enrollment detail (no raw embedding).
 */
exports.getEnrollmentByEmployee = async (req, res) => {
  try {
    const { employeeId } = req.params;
    const tenantFilter = getTenantFilter(req);

    const empUser = await resolveEmployeeUser(employeeId, tenantFilter);
    if (!empUser) {
      return res.status(404).json({
        success: false, reason: 'NOT_FOUND',
        message: 'No enrollment found for this employee.',
      });
    }

    const record = await FaceEmbedding.findOne({
      employee: empUser._id,
      ...tenantFilter,
    })
      .populate({
        path: 'employee',
        select: 'firstName lastName email role department employeeId profilePicture',
        populate: { path: 'department', select: 'name' },
      })
      .select('-embedding')
      .lean();

    if (!record) {
      return res.status(404).json({
        success: false, reason: 'NOT_FOUND',
        message: 'No enrollment found for this employee.',
      });
    }

    const emp = record.employee;
    const fullName = emp
      ? `${emp.firstName || ''} ${emp.lastName || ''}`.trim()
      : 'Unknown';

    return res.json({
      success: true,
      data: {
        ...record,
        employee: emp ? { ...emp, name: fullName, fullName } : null,
      },
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * POST /api/face/admin/enroll/:employeeId
 * HR/Admin. Enrolls a face on behalf of an employee.
 * Unlike self-service `registerFace`, this NEVER 409s — it overwrites.
 */
exports.adminEnrollFace = async (req, res) => {
  const logPrefix = '[adminEnrollFace]';
  try {
    const { employeeId } = req.params;
    const tenantFilter = getTenantFilter(req);
    const orgId = getTenantId(req);
    const {
      embedding,
      model = 'mobilefacenet',
      livenessPassed = false,
      referenceImageUrl,
    } = req.body;

    const employee = await resolveEmployeeUser(employeeId, tenantFilter);
    if (!employee) {
      return res.status(404).json({
        success: false, reason: 'EMPLOYEE_NOT_FOUND',
        message: 'Employee does not exist in your organization.',
      });
    }

    const check = validateEmbedding(embedding);
    if (!check.ok) {
      return res.status(400).json({ success: false, ...check });
    }

    const normalized = l2Normalize(embedding);
    const record = await FaceEmbedding.findOneAndUpdate(
      { employee: employee._id, ...tenantFilter },
      {
        employee: employee._id,
        embedding: normalized,
        model,
        livenessPassed,
        enrolledAt: new Date(),
        enrolledFrom: 'admin-enroll',
        referenceImageUrl,
        organization: orgId,
        isActive: true,
        updatedAt: new Date(),
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    const empName = `${employee.firstName || ''} ${employee.lastName || ''}`.trim() || employee.email;

    return res.status(200).json({
      success: true,
      message: `Face enrolled for ${empName}`,
      data: {
        employeeId,
        model: record.model,
        enrolledAt: record.enrolledAt,
        embeddingSize: record.embedding.length,
      },
    });
  } catch (err) {
    console.error(`${logPrefix} ❌ Error:`, err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * PATCH /api/face/admin/enrollments/:employeeId/toggle
 * HR/Admin. Activate/deactivate without deleting.
 * Body: { isActive: true|false }
 */
exports.toggleEnrollment = async (req, res) => {
  try {
    const { isActive } = req.body;
    const { employeeId } = req.params;
    const tenantFilter = getTenantFilter(req);
    if (typeof isActive !== 'boolean') {
      return res.status(400).json({
        success: false, message: 'isActive must be a boolean.',
      });
    }

    const empUser = await resolveEmployeeUser(employeeId, tenantFilter);
    if (!empUser) {
      return res.status(404).json({ success: false, message: 'No enrollment found.' });
    }

    const rawRecord = await FaceEmbedding.findOneAndUpdate(
      { employee: empUser._id, ...tenantFilter },
      { isActive, updatedAt: new Date() },
      { new: true }
    );

    if (!rawRecord) {
      return res.status(404).json({ success: false, message: 'No enrollment found.' });
    }

    const record = typeof rawRecord.toObject === 'function' ? rawRecord.toObject() : { ...rawRecord };
    delete record.embedding;
    record.employee = {
      _id: empUser._id,
      firstName: empUser.firstName,
      lastName: empUser.lastName,
      email: empUser.email,
      employeeId: empUser.employeeId,
    };

    // Send push notification to employee
    try {
      await notificationService.sendNotification(employeeId, {
        title: isActive ? '✅ Face Biometric Activated' : '⚠️ Face Biometric Deactivated',
        body: isActive
          ? 'Your face recognition enrollment is now active. You can punch in using face verification.'
          : 'Your face recognition enrollment was deactivated by HR. Contact your admin for details.',
        type: 'system',
        data: {
          action: 'face_status_change',
          isActive: String(isActive),
        },
      });
    } catch (notifyErr) {
      console.warn('Failed to send face status notification:', notifyErr.message);
    }

    return res.json({
      success: true,
      message: `Enrollment ${isActive ? 'activated' : 'deactivated'} successfully.`,
      data: record,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * GET /api/face/admin/stats
 * HR/Admin. Enrollment dashboard numbers.
 */
exports.getEnrollmentStats = async (req, res) => {
  try {
    const tenantFilter = getTenantFilter(req);
    const [
      totalEmployees,
      totalEnrolled,
      activeEnrolled,
      inactiveEnrolled,
      byModel,
      recentEnrollments,
    ] = await Promise.all([
      User.countDocuments({ isActive: true, ...tenantFilter }),
      FaceEmbedding.countDocuments(tenantFilter),
      FaceEmbedding.countDocuments({ isActive: true, ...tenantFilter }),
      FaceEmbedding.countDocuments({ isActive: false, ...tenantFilter }),
      FaceEmbedding.aggregate([
        ...(Object.keys(tenantFilter).length ? [{ $match: tenantFilter }] : []),
        { $group: { _id: '$model', count: { $sum: 1 } } }
      ]),
      FaceEmbedding.countDocuments({
        ...tenantFilter,
        enrolledAt: { $gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) },
      }),
    ]);

    const enrolledIds = await FaceEmbedding.distinct('employee', { isActive: true, ...tenantFilter });
    const notEnrolled = await User.countDocuments({
      isActive: true,
      ...tenantFilter,
      _id: { $nin: enrolledIds },
    });

    const enrollmentRate = totalEmployees > 0
      ? ((activeEnrolled / totalEmployees) * 100).toFixed(1) + '%'
      : '0%';

    return res.json({
      success: true,
      data: {
        totalEmployees,
        totalEnrolled,
        activeEnrolled,
        inactiveEnrolled,
        notEnrolled,
        enrollmentRate,
        byModel: byModel.reduce((acc, m) => ({ ...acc, [m._id || 'unknown']: m.count }), {}),
        recentEnrollments7d: recentEnrollments,
      },
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * GET /api/face/admin/not-enrolled
 * HR/Admin. Paginated list of users who have no active enrollment.
 */
exports.listNotEnrolled = async (req, res) => {
  try {
    const { page = 1, limit = 50, search = '' } = req.query;
    const tenantFilter = getTenantFilter(req);

    const enrolledIds = await FaceEmbedding.distinct('employee', { isActive: true, ...tenantFilter });
    const filter = {
      isActive: true,
      ...tenantFilter,
      _id: { $nin: enrolledIds },
    };

    if (search && search.trim()) {
      const { buildPhoneConditions } = require('../utils/phoneSearch');
      const term = search.trim();
      filter.$or = [
        { firstName: { $regex: term, $options: 'i' } },
        { lastName:  { $regex: term, $options: 'i' } },
        { email:     { $regex: term, $options: 'i' } },
        { employeeId:{ $regex: term, $options: 'i' } },
        { phone:     { $regex: term, $options: 'i' } },
        ...buildPhoneConditions(term),
      ];
    }

    const skip = (parseInt(page) - 1) * parseInt(limit);
    const [users, total] = await Promise.all([
      User.find(filter)
        .populate('department', 'name')
        .select('firstName lastName email role department employeeId profilePicture createdAt faceBypassUntil faceBypassReason')
        .sort({ firstName: 1, lastName: 1 })
        .skip(skip)
        .limit(parseInt(limit))
        .lean(),
      User.countDocuments(filter),
    ]);

    const enriched = users.map((u) => {
      const fullName = `${u.firstName || ''} ${u.lastName || ''}`.trim();
      return {
        ...u,
        name: fullName,
        fullName,
        displayName: fullName || u.email || 'Unknown',
      };
    });

    return res.json({
      success: true,
      data: enriched,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        pages: Math.ceil(total / parseInt(limit)),
      },
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * POST /api/face/admin/remind/:employeeId
 * HR/Admin. Send enrollment reminder notification to an employee.
 */
exports.sendEnrollmentReminder = async (req, res) => {
  try {
    const { employeeId } = req.params;
    const tenantFilter = getTenantFilter(req);
    const user = await User.findOne({ _id: employeeId, ...tenantFilter });
    if (!user) {
      return res.status(404).json({ success: false, message: 'Employee not found' });
    }

    await notificationService.sendNotification(employeeId, {
      title: '📸 Face Recognition Enrollment Reminder',
      body: 'Please complete your face recognition enrollment in the SCAIL HRMS app for biometric attendance punch-in.',
      type: 'system',
      data: {
        action: 'open_face_enrollment',
      },
    });

    return res.json({
      success: true,
      message: `Enrollment reminder sent to ${user.firstName} ${user.lastName}`,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * POST /api/face/admin/remind-all
 * HR/Admin. Send enrollment reminder to all not-enrolled active employees.
 */
exports.sendBulkEnrollmentReminder = async (req, res) => {
  try {
    const tenantFilter = getTenantFilter(req);
    const enrolledIds = await FaceEmbedding.distinct('employee', { isActive: true, ...tenantFilter });
    const notEnrolledUsers = await User.find({
      isActive: true,
      ...tenantFilter,
      _id: { $nin: enrolledIds },
    }).select('_id firstName lastName');

    let count = 0;
    for (const u of notEnrolledUsers) {
      try {
        await notificationService.sendNotification(u._id, {
          title: '📸 Face Recognition Enrollment Required',
          body: 'Face biometric verification is required for attendance. Please complete your face enrollment in the SCAIL HRMS app.',
          type: 'system',
          data: { action: 'open_face_enrollment' },
        });
        count++;
      } catch (e) {
        // continue for other users
      }
    }

    return res.json({
      success: true,
      message: `Sent enrollment reminders to ${count} employee(s).`,
      count,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * POST /api/face/admin/verify-against/:employeeId
 * HR/Admin. Test a live embedding against a specific employee's stored one.
 * Body: { embedding: [Number] }
 */
exports.adminVerifyAgainstEmployee = async (req, res) => {
  const logPrefix = '[adminVerifyAgainstEmployee]';
  try {
    const { embedding } = req.body;
    const { employeeId } = req.params;
    const tenantFilter = getTenantFilter(req);

    if (!Array.isArray(embedding) || embedding.length < 128) {
      return res.status(400).json({
        success: false, reason: 'INVALID_EMBEDDING', message: 'Invalid embedding.',
      });
    }

    const empUser = await resolveEmployeeUser(employeeId, tenantFilter);
    if (!empUser) {
      return res.status(404).json({
        success: false, reason: 'NOT_ENROLLED',
        message: 'Employee has no active enrollment.',
      });
    }

    const record = await FaceEmbedding.findOne({
      employee: empUser._id, isActive: true, ...tenantFilter,
    });

    if (!record) {
      return res.status(404).json({
        success: false, reason: 'NOT_ENROLLED',
        message: 'Employee has no active enrollment.',
      });
    }

    const liveNorm = l2Normalize(embedding);
    let bestSimilarity = cosineSimilarity(liveNorm, l2Normalize(record.embedding));
    if (Array.isArray(record.embeddings) && record.embeddings.length > 0) {
      for (const v of record.embeddings) {
        if (Array.isArray(v) && v.length >= 128) {
          const sim = cosineSimilarity(liveNorm, l2Normalize(v));
          if (sim > bestSimilarity) bestSimilarity = sim;
        }
      }
    }

    const similarity = parseFloat(bestSimilarity.toFixed(4));
    const threshold = DEFAULT_FACE_THRESHOLD;
    const matched = similarity >= threshold;

    return res.json({
      success: true,
      data: {
        employeeId,
        matched,
        similarity,
        threshold,
      },
    });
  } catch (err) {
    console.error(`${logPrefix} ❌ Error:`, err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * GET /api/face/admin/export
 * HR/Admin. Export enrollment metadata (no raw embeddings).
 * Query: ?format=json|csv
 */
exports.exportEnrollments = async (req, res) => {
  try {
    const { format = 'json' } = req.query;
    const tenantFilter = getTenantFilter(req);

    const records = await FaceEmbedding.find({ isActive: true, ...tenantFilter })
      .populate('employee', 'name email role department employeeId')
      .select('-embedding')
      .lean();

    if (format === 'csv') {
      const headers = [
        'employeeId', 'name', 'email', 'role', 'department',
        'model', 'enrolledAt', 'enrolledFrom', 'livenessPassed',
      ];
      const rows = records.map((r) => [
        r.employee?.employeeId || '',
        r.employee?.name       || '',
        r.employee?.email      || '',
        r.employee?.role       || '',
        r.employee?.department || '',
        r.model,
        r.enrolledAt?.toISOString() || '',
        r.enrolledFrom || '',
        r.livenessPassed,
      ]);

      const csv = [headers, ...rows]
        .map((row) => row.map((v) => `"${v}"`).join(','))
        .join('\n');

      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', 'attachment; filename=face-enrollments.csv');
      return res.send(csv);
    }

    return res.json({
      success: true,
      exportedAt: new Date().toISOString(),
      count: records.length,
      data: records,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * DELETE /api/face/admin/enrollments/bulk
 * HR/Admin. Deactivates many enrollments at once.
 * Body: { employeeIds: [String] }
 */
exports.bulkDeleteEnrollments = async (req, res) => {
  try {
    const { employeeIds } = req.body;
    const tenantFilter = getTenantFilter(req);

    if (!Array.isArray(employeeIds) || employeeIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'employeeIds must be a non-empty array.',
      });
    }

    const result = await FaceEmbedding.updateMany(
      { employee: { $in: employeeIds }, ...tenantFilter },
      { isActive: false, updatedAt: new Date() }
    );

    return res.json({
      success: true,
      message: `${result.modifiedCount} enrollment(s) deactivated.`,
      data: { matched: result.matchedCount, modified: result.modifiedCount },
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * Shared helper to enable or revoke a temporary location-only face bypass.
 */
async function applyFaceBypass({
  empUser,
  approvedById,
  enabled = true,
  durationHours = 24,
  until = null,
  reason = '',
  defaultReason = 'Temporary face bypass approved',
  maxHours = 24 * 30,
  notifyUser = false,
}) {
  let bypassUntil = null;
  let bypassReason = null;
  let approvedBy = null;

  if (enabled) {
    if (until) {
      const parsedUntil = new Date(until);
      if (Number.isNaN(parsedUntil.getTime()) || parsedUntil <= new Date()) {
        return {
          ok: false,
          status: 400,
          message: 'Bypass expiry date must be in the future',
        };
      }
      bypassUntil = parsedUntil;
    } else {
      const hours = Math.min(maxHours, Math.max(1, Number(durationHours) || 24));
      bypassUntil = new Date(Date.now() + hours * 3600000);
    }
    bypassReason = String(reason || '').trim() || defaultReason;
    approvedBy = approvedById;
  }

  await User.findByIdAndUpdate(empUser._id, {
    faceBypassUntil: bypassUntil,
    faceBypassReason: bypassReason,
    faceBypassApprovedBy: approvedBy,
  });

  if (enabled && notifyUser) {
    try {
      await notificationService.sendNotification(empUser._id, {
        title: '📍 Temporary Face Bypass Approved',
        body: `You can punch in/out with GPS location only until ${bypassUntil.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}.`,
        type: 'attendance',
        data: { type: 'face_bypass', faceBypassUntil: bypassUntil.toISOString() },
      });
    } catch (notifErr) {
      console.warn('Face bypass notification skipped:', notifErr.message);
    }
  }

  const empName = `${empUser.firstName || ''} ${empUser.lastName || ''}`.trim() || empUser.email;
  return {
    ok: true,
    status: 200,
    message: enabled
      ? `Location-only punch enabled for ${empName}`
      : `Face verification restored for ${empName}`,
    data: {
      employeeId: String(empUser._id),
      faceBypassActive: Boolean(enabled),
      faceBypassUntil: bypassUntil,
      faceBypassReason: bypassReason,
    },
  };
}

/**
 * PATCH /api/face/bypass
 * Employee self-service. Enable or revoke a temporary location-only face bypass for req.user.
 */
exports.setOwnFaceBypass = async (req, res) => {
  try {
    const { enabled = true, durationHours = 24, until = null, reason = '' } = req.body || {};
    const empUser = await User.findById(req.user.id);
    if (!empUser) {
      return res.status(404).json({
        success: false,
        reason: 'EMPLOYEE_NOT_FOUND',
        message: 'Employee not found',
      });
    }

    const result = await applyFaceBypass({
      empUser,
      approvedById: req.user.id,
      enabled,
      durationHours,
      until,
      reason,
      defaultReason: 'Employee temporary location-only bypass',
      maxHours: 24 * 7,
      notifyUser: false,
    });

    if (!result.ok) {
      return res.status(result.status).json({ success: false, message: result.message });
    }
    return res.status(200).json({
      success: true,
      message: result.message,
      data: result.data,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * POST /api/face/evaluate
 * HR/Admin threshold calibration endpoint.
 * Evaluates GAR, FAR, FRR, TRR across candidate similarity thresholds
 * on validation pairs ({ probe, gallery, isSamePerson, condition }).
 */
exports.evaluateThreshold = async (req, res) => {
  try {
    const { pairs, thresholds } = req.body || {};
    if (!Array.isArray(pairs) || pairs.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'pairs array is required (each with probe, gallery, isSamePerson).',
      });
    }

    for (let i = 0; i < pairs.length; i += 1) {
      const p = pairs[i];
      const probeCheck = validateEmbedding(p?.probe);
      if (!probeCheck.ok) {
        return res.status(400).json({
          success: false,
          message: `pairs[${i}].probe invalid: ${probeCheck.message}`,
        });
      }
      const galleryCheck = validateEmbedding(p?.gallery);
      if (!galleryCheck.ok) {
        return res.status(400).json({
          success: false,
          message: `pairs[${i}].gallery invalid: ${galleryCheck.message}`,
        });
      }
    }

    const evaluation = evaluateThresholdMetrics(
      pairs,
      Array.isArray(thresholds) && thresholds.length > 0 ? thresholds : undefined
    );

    return res.status(200).json({
      success: true,
      currentDefaultThreshold: DEFAULT_FACE_THRESHOLD,
      data: evaluation,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * PATCH /api/face/admin/bypass/:employeeId
 * HR/Admin. Enable or revoke a temporary location-only face bypass for an employee.
 */
exports.setFaceBypass = async (req, res) => {
  try {
    const { employeeId } = req.params;
    const { enabled = true, durationHours = 24, until = null, reason = '' } = req.body || {};
    const tenantFilter = getTenantFilter(req);

    const empUser = await resolveEmployeeUser(employeeId, tenantFilter);
    if (!empUser) {
      return res.status(404).json({
        success: false,
        reason: 'EMPLOYEE_NOT_FOUND',
        message: 'Employee not found in your organization',
      });
    }

    const result = await applyFaceBypass({
      empUser,
      approvedById: req.user.id,
      enabled,
      durationHours,
      until,
      reason,
      defaultReason: 'Temporary HR face bypass approved',
      maxHours: 24 * 30,
      notifyUser: String(empUser._id) !== String(req.user.id),
    });

    if (!result.ok) {
      return res.status(result.status).json({ success: false, message: result.message });
    }
    return res.status(200).json({
      success: true,
      message: result.message,
      data: result.data,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * POST /api/face/evaluate
 * HR/Admin threshold calibration endpoint.
 * Evaluates GAR, FAR, FRR, TRR across candidate similarity thresholds
 * on validation pairs ({ probe, gallery, isSamePerson, condition }).
 */
exports.evaluateThreshold = async (req, res) => {
  try {
    const { pairs, thresholds } = req.body || {};
    if (!Array.isArray(pairs) || pairs.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'pairs array is required (each with probe, gallery, isSamePerson).',
      });
    }

    for (let i = 0; i < pairs.length; i += 1) {
      const p = pairs[i];
      const probeCheck = validateEmbedding(p?.probe);
      if (!probeCheck.ok) {
        return res.status(400).json({
          success: false,
          message: `pairs[${i}].probe invalid: ${probeCheck.message}`,
        });
      }
      const galleryCheck = validateEmbedding(p?.gallery);
      if (!galleryCheck.ok) {
        return res.status(400).json({
          success: false,
          message: `pairs[${i}].gallery invalid: ${galleryCheck.message}`,
        });
      }
    }

    const evaluation = evaluateThresholdMetrics(
      pairs,
      Array.isArray(thresholds) && thresholds.length > 0 ? thresholds : undefined
    );

    return res.status(200).json({
      success: true,
      currentDefaultThreshold: DEFAULT_FACE_THRESHOLD,
      data: evaluation,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};
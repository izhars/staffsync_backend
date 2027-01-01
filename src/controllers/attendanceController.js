const Attendance = require('../models/Attendance');
const AttendanceRegularization = require('../models/AttendanceRegularization');
const User = require('../models/User');
const Department = require('../models/Department');
const Holiday = require('../models/Holiday');
const Leave = require('../models/Leave');
const ComboOff = require('../models/ComboOff');
const Shift = require('../models/Shift');
const GeoFenceLocation = require('../models/GeoFenceLocation');
const moment = require('moment-timezone');
const RestrictedHolidayUsage = require('../models/RestrictedHolidayUsage');
const { isWithinAnyGeoFence } = require('../utils/geoFence');
const { isSiteEmployee } = require('../utils/employeeType');
const { ACCESS_ROLES, NON_ADMIN_ROLES } = require('../constants/roles');
const { getTenantFilter, getTenantId } = require('../utils/tenantFilter');
const { isSystemAdmin } = require('../constants/managerPermissions');
const { getDirectReportIds } = require('../utils/reportingHierarchy');
const { onPunchIn, onPunchOut } = require('../utils/attendanceNotifications');
const { sendNotification, sendRoleBasedNotification } = require('../firebase/notificationService');
const {
  evaluatePunchVerification,
  PRIVILEGED_ROLES,
} = require('../utils/punchVerification');
const FaceEmbedding = require('../models/FaceEmbedding');
const { verifyEmployeeFace, DEFAULT_FACE_THRESHOLD } = require('../utils/faceMatch');
const FACE_MATCH_THRESHOLD = DEFAULT_FACE_THRESHOLD;
const ExcelJS = require('exceljs');
const {
  TIMEZONE,
  getMonthStart,
  getMonthEnd,
  getISTDateString,
  getISTDate,
  nowIST,
  getISTMidnight,
  getISTStandardTime, // still used by updateAttendance until you migrate it
  getISTStandardCheckoutTime,
  formatISTTime,
  getCurrentWorkHours,
  getISTDay,
} = require('../utils/dateUtils');

const {
  TZ,
  resolveUserShift,
  snapshotShift,
  snapFromAttendance,
  resolveShiftDate,
  evaluateCheckIn,
  evaluateCheckOut,
} = require('../utils/shiftUtils');

// Shared policy gate for mobile face verification + Option 1 (failed-face GPS fallback)
// + Option 2 (HR temporary face bypass). Location / geo-fence checks remain enforced.
function resolveFacePunchPolicy({ req, user, verification, hasCoords, faceFallback, fallbackReason }) {
  const isWebPwa = String(req?.body?.platform || '').toLowerCase() === 'web';
  if (isWebPwa) {
    if (!hasCoords) {
      return {
        ok: false,
        status: 400,
        reason: 'NO_LOCATION',
        message: 'GPS location coordinates are required for web/PWA punch',
      };
    }
    return {
      ok: true,
      requiresFace: false,
      isFallbackPunch: false,
      fallbackReason: null,
      fallbackSource: 'web_pwa_gps',
    };
  }

  const isSite = isSiteEmployee(user);
  const needsMobileFace =
    verification.punchedFrom === 'mobile' &&
    isSite &&
    !PRIVILEGED_ROLES.includes(user.role);

  if (!needsMobileFace) {
    return { ok: true, requiresFace: false, isFallbackPunch: false, fallbackReason: null, fallbackSource: null };
  }

  const hasActiveHrBypass = Boolean(
    user.faceBypassUntil && new Date(user.faceBypassUntil) > new Date()
  );
  if (hasActiveHrBypass) {
    return {
      ok: true,
      requiresFace: false,
      isFallbackPunch: true,
      fallbackReason: user.faceBypassReason || 'HR temporary face bypass',
      fallbackSource: 'hr_bypass',
    };
  }

  if (faceFallback === true || faceFallback === 'true') {
    if (!hasCoords) {
      return {
        ok: false,
        status: 400,
        reason: 'NO_LOCATION',
        message: 'GPS location coordinates are required for location-only fallback punch',
      };
    }
    const cleanReason = typeof fallbackReason === 'string' ? fallbackReason.trim() : '';
    if (cleanReason.length < 3) {
      return {
        ok: false,
        status: 400,
        reason: 'FALLBACK_REASON_REQUIRED',
        message: 'Please provide a brief reason (min 3 characters) for location-only fallback punch',
      };
    }
    return {
      ok: true,
      requiresFace: false,
      isFallbackPunch: true,
      fallbackReason: cleanReason,
      fallbackSource: 'failed_face_fallback',
    };
  }

  return { ok: true, requiresFace: true, isFallbackPunch: false, fallbackReason: null, fallbackSource: null };
}

// ─────────────────────────────────────────────────────────────────────────────
// CHECK-IN
// ─────────────────────────────────────────────────────────────────────────────
exports.checkIn = async (req, res) => {
  try {
    const { latitude, longitude, address, deviceInfo, faceEmbedding, faceFallback, fallbackReason } = req.body;

    // ── 0. Fetch user with shift & organization in ONE query ────────────────
    const user = await User.findById(req.user.id)
      .select('weekendType department role organization shift employeeType employeeId faceBypassUntil faceBypassReason')
      .populate('shift')
      .lean();
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    // ── 0b. Resolve shift + shift date (overnight-aware) ──────────────
    const shiftDoc = user.shift?.isActive ? user.shift : await Shift.getDefaultShift();
    const snap = snapshotShift(shiftDoc);
    const checkInTime = getISTDate();
    const nowIST = moment(checkInTime).tz(TZ);
    const shiftDate = resolveShiftDate(snap, nowIST);

    // Normalize to IST midnight for date-based queries
    const todayStart = moment(shiftDate).tz(TZ).startOf('day').toDate();
    const tomorrowStart = moment(todayStart).tz(TZ).add(1, 'day').toDate();

    // Keep `today` as shiftDate for storage (so attendance.date aligns with shift)
    const today = shiftDate.toDate();

    const hasCoords =
      latitude !== undefined &&
      longitude !== undefined &&
      !isNaN(parseFloat(latitude)) &&
      !isNaN(parseFloat(longitude));

    // ── 1. Verification gate (role + network) ─────────────────────────
    const verification = evaluatePunchVerification({ req, user, hasCoords });

    if (!verification.allowed) {
      const msg =
        verification.reason === 'NO_LOCATION'
          ? 'Location coordinates are required for check-in'
          : verification.reason === 'NOT_ON_OFFICE_NETWORK'
            ? 'Desktop punch requires office network. Use mobile with GPS or connect to office Wi-Fi.'
            : 'Check-in not allowed';
      return res.status(403).json({
        success: false,
        reason: verification.reason,
        message: msg,
      });
    }

    const facePolicy = resolveFacePunchPolicy({
      req,
      user,
      verification,
      hasCoords,
      faceFallback,
      fallbackReason,
    });
    if (!facePolicy.ok) {
      return res.status(facePolicy.status).json({
        success: false,
        reason: facePolicy.reason,
        message: facePolicy.message,
      });
    }
    const requiresFace = facePolicy.requiresFace;

    if (facePolicy.fallbackSource === 'employee_fallback') {
      const maxFallbacks = parseInt(process.env.MAX_FACE_FALLBACK_PER_MONTH || '3', 10);
      const monthStart = moment(todayStart).tz(TZ).startOf('month').toDate();
      const usedFallbacks = await Attendance.countDocuments({
        employee: req.user.id,
        date: { $gte: monthStart, $lt: tomorrowStart },
        'checkIn.faceFallback': true,
      });
      if (usedFallbacks >= maxFallbacks) {
        return res.status(403).json({
          success: false,
          reason: 'FACE_FALLBACK_LIMIT_EXCEEDED',
          message: `Monthly face-fallback limit (${maxFallbacks}) reached. Please contact HR for temporary face bypass.`,
        });
      }
    }

    // ── 1b. Parallel pre-fetch for all independent database queries ───
    const tenantFilter = getTenantFilter(req);
    const orgId = user.organization || getTenantId(req);

    const [faceRecord, geoLocations, holiday, leave, existingAttendance] = await Promise.all([
      requiresFace ? FaceEmbedding.findOne({ employee: req.user.id, isActive: true }).lean() : Promise.resolve(null),
      hasCoords ? GeoFenceLocation.find({ isActive: true, ...(orgId ? { organization: orgId } : {}) }).lean() : Promise.resolve([]),
      Holiday.findOne({
        ...tenantFilter,
        date: { $gte: todayStart, $lt: tomorrowStart },
        isActive: true,
      }).lean(),
      Leave.findOne({
        employee: req.user.id,
        status: 'approved',
        startDate: { $lt: tomorrowStart },
        endDate: { $gte: todayStart },
      }).lean(),
      Attendance.findOne({
        employee: req.user.id,
        date: { $gte: todayStart, $lt: tomorrowStart },
      }),
    ]);

    let faceResult = null;
    if (requiresFace) {
      faceResult = await verifyEmployeeFace(
        FaceEmbedding,
        req.user.id,
        faceEmbedding,
        FACE_MATCH_THRESHOLD,
        faceRecord,
        getTenantId(req)
      );
      if (!faceResult.ok) {
        return res.status(faceResult.status).json({
          success: false,
          reason: faceResult.reason,
          message: faceResult.message,
          ...(faceResult.similarity !== undefined && { similarity: faceResult.similarity }),
        });
      }
    }

    // ── 2. Geo-fence (in-memory with pre-loaded locations) ─────────────
    let geoCheck = {
      allowed: true,
      reason: 'SKIPPED_NO_GPS',
      matchedLocation: null,
    };

    if (hasCoords) {
      geoCheck = await isWithinAnyGeoFence(
        parseFloat(latitude),
        parseFloat(longitude),
        req.user.id,
        user?.department,
        0,
        orgId,
        geoLocations
      );

      if (!geoCheck.allowed && PRIVILEGED_ROLES.includes(user.role)) {
        console.warn(
          `[GEO-FENCE] ⚠️ HR/Admin outside fence (${geoCheck.reason}). Allowing with bypass tag.`
        );
        verification.method = 'BYPASS_PRIVILEGED';
        verification.bypass = true;
        verification.reason = `HR/Admin outside fence: ${geoCheck.reason}`;
      } else if (!geoCheck.allowed) {
        return res.status(403).json({
          success: false,
          reason: geoCheck.reason,
          message: geoCheck.message,
          nearestLocation: geoCheck.nearestLocation,
          allLocations: geoCheck.allLocations,
          yourLocation: { latitude, longitude },
        });
      }
    }

    // ── 3. Weekend / Holiday check (against the shift date) ───────────
    const weekendType = user.weekendType || 'sunday';
    const day = getISTDay(today);
    const isWeekend =
      (weekendType === 'sunday' && day === 0) ||
      (weekendType === 'saturday_sunday' && (day === 0 || day === 6));

    const startOfDay = todayStart;
    const endOfDay = tomorrowStart;

    let comboOff = null;
    let isRestrictedHoliday = false;
    let restrictedHolidayQuota = null;

    if (isWeekend && !holiday) {
      // ── Plain weekend (no holiday) ──
      comboOff = await ComboOff.findOne({
        employee: req.user.id,
        date: { $gte: startOfDay, $lt: endOfDay },
        status: 'approved',
      });

      if (!comboOff) {
        return res.status(400).json({
          success: false,
          message: 'Cannot check in on your weekly off day without approved Combo Off',
        });
      }
    } else if (holiday) {
      if (holiday.category === 'Mandatory') {
        comboOff = await ComboOff.findOne({
          employee: req.user.id,
          date: { $gte: startOfDay, $lt: endOfDay },
          status: 'approved',
        });

        if (!comboOff) {
          return res.status(400).json({
            success: false,
            message: `Cannot check in on Mandatory holiday (${holiday.name}) without approved Combo Off`,
          });
        }
      } else if (holiday.category === 'Restricted') {
        isRestrictedHoliday = true;

        const currentYear = moment(today).tz(TZ).year();

        const quota =
          holiday.maxAllowed && holiday.maxAllowed > 0
            ? holiday.maxAllowed
            : 2;
        restrictedHolidayQuota = quota;

        const existingUsageForThisHoliday =
          await RestrictedHolidayUsage.findOne({
            employee: req.user.id,
            holiday: holiday._id,
          });

        if (existingUsageForThisHoliday) {
          return res.status(400).json({
            success: false,
            message: `You have already availed the restricted holiday: ${holiday.name}`,
          });
        }

        const usedCount = await RestrictedHolidayUsage.countDocuments({
          employee: req.user.id,
          year: currentYear,
        });

        if (usedCount >= quota) {
          return res.status(400).json({
            success: false,
            message: `You have exhausted your restricted holiday quota for ${currentYear} (${usedCount}/${quota} used). An employee can take only ${quota} restricted holidays per year (no carry-forward).`,
          });
        }

        if (
          holiday.applicableTo &&
          !holiday.applicableTo.includes('all') &&
          !holiday.applicableTo.includes(user.role)
        ) {
          return res.status(403).json({
            success: false,
            message: `You are not eligible for this restricted holiday`,
          });
        }
      }
    }

    // ── 4. Leave check (pre-fetched) ──────────────────────────────────
    if (leave) {
      if (leave.leaveDuration === 'full') {
        return res.status(400).json({
          success: false,
          message: `Cannot check in, you are on approved ${leave.leaveType} leave`,
          leave: {
            _id: leave._id,
            leaveType: leave.leaveType,
            startDate: leave.startDate,
            endDate: leave.endDate,
            leaveDuration: leave.leaveDuration,
          },
        });
      }

      // Half-day leave: only block the relevant half (boundary at 14:00 IST)
      const hourIST = nowIST.hour();
      const isFirstHalf = leave.halfDayType === 'first_half';
      const isSecondHalf = leave.halfDayType === 'second_half';

      if ((isFirstHalf && hourIST < 14) || (isSecondHalf && hourIST >= 14)) {
        return res.status(400).json({
          success: false,
          message: `Cannot check in during your ${isFirstHalf ? 'first' : 'second'} half-day leave`,
          leave: {
            _id: leave._id,
            leaveType: leave.leaveType,
            halfDayType: leave.halfDayType,
          },
        });
      }
    }

    // ── 5. Shift window (replaces hard-coded 6 PM cutoff) ─────────────
    const shiftEval = evaluateCheckIn(snap, shiftDate, nowIST);
    if (!shiftEval.allowed) {
      return res.status(400).json({
        success: false,
        reason: shiftEval.reason,
        message: `Check-in not allowed after shift end (${snap.endTime}) for ${snap.name}`,
      });
    }
    const { isLate, lateBy, isHalfDay } = shiftEval;

    // ── 6. Already checked in? (pre-fetched) ──────────────────────────
    if (existingAttendance?.checkIn?.time) {
      return res.status(400).json({
        success: false,
        message: 'Already checked in today',
        checkInTime: formatISTTime(existingAttendance.checkIn.time),
      });
    }

    // ── 7. Record check-in ────────────────────────────────────────────
    const punchPayload = {
      time: checkInTime,
      location: hasCoords
        ? {
          latitude,
          longitude,
          address,
          matchedLocationName: geoCheck.matchedLocation?.name,
          distanceFromOffice: geoCheck.matchedLocation?.distance,
        }
        : {
          address: address || 'Desktop / No GPS',
        },
      deviceInfo,
      punchedFrom: verification.punchedFrom,
      verificationMethod: requiresFace
        ? (hasCoords ? 'FACE_GPS' : 'FACE_ONLY')
        : facePolicy.isFallbackPunch
          ? 'GPS'
          : verification.method,
      isGpsBypassed: verification.bypass,
      bypassReason: verification.reason,
      clientIp: verification.clientIp,
      faceVerified: !!faceResult?.ok,
      faceSimilarity: faceResult?.similarity ?? null,
      faceThreshold: faceResult?.threshold ?? null,
      faceModel: faceResult?.model ?? null,
      faceLivenessPassed: requiresFace,
      isFallbackPunch: facePolicy.isFallbackPunch,
      fallbackReason: facePolicy.fallbackReason,
    };

    const status = isHalfDay ? 'half-day' : 'present';

    let attendance;
    try {
      if (existingAttendance) {
        if (!existingAttendance.organization) {
          existingAttendance.organization = getTenantId(req);
        }
        existingAttendance.checkIn = punchPayload;
        existingAttendance.status = status;
        existingAttendance.isLate = isLate;
        existingAttendance.lateBy = lateBy;
        existingAttendance.shift = shiftDoc?._id ?? null;
        existingAttendance.shiftSnapshot = snap;
        attendance = await existingAttendance.save();
      } else {
        attendance = await Attendance.create({
          organization: getTenantId(req),
          employee: req.user.id,
          date: todayStart,                 // store normalized start of IST day
          checkIn: punchPayload,
          status,
          isLate,
          lateBy,
          shift: shiftDoc?._id ?? null,
          shiftSnapshot: snap,
        });
      }
    } catch (saveErr) {
      if (saveErr.code === 11000) {
        // Race condition: another concurrent punch-in succeeded
        const existing = await Attendance.findOne({
          employee: req.user.id,
          date: { $gte: todayStart, $lt: tomorrowStart },
        });
        return res.status(400).json({
          success: false,
          message: 'Already checked in today',
          checkInTime: existing?.checkIn?.time ? formatISTTime(existing.checkIn.time) : null,
        });
      }
      throw saveErr;
    }

    // ── 8. Mark Combo Off as earned ───────────────────────────────────
    if (comboOff) {
      comboOff.status = 'earned';
      comboOff.earnedOn = new Date();
      await comboOff.save();
    }

    // ── 8b. Record restricted holiday usage ───────────────────────────
    if (isRestrictedHoliday && holiday) {
      try {
        await RestrictedHolidayUsage.create({
          employee: req.user.id,
          holiday: holiday._id,
          date: todayStart,
          year: moment(todayStart).tz(TZ).year(),
          action: 'punched_in',
        });
      } catch (err) {
        if (err.code !== 11000) {
          console.error('Failed to record restricted holiday usage:', err);
        }
      }
    }

    // ── 9. Response ───────────────────────────────────────────────────
    const responseExtras = {};
    if (isRestrictedHoliday && holiday) {
      const usedCount = await RestrictedHolidayUsage.countDocuments({
        employee: req.user.id,
        year: moment(todayStart).tz(TZ).year(),
      });
      responseExtras.restrictedHoliday = {
        holidayName: holiday.name,
        used: usedCount,
        quota: restrictedHolidayQuota,
        remaining: Math.max(0, restrictedHolidayQuota - usedCount),
      };
    }

    // ── 8c. Check pending leave conflict on punch-in ──────────────────
    try {
      const pendingLeavesToday = await Leave.find({
        employee: req.user.id,
        status: 'pending',
        startDate: { $lte: tomorrowStart },
        endDate: { $gte: todayStart },
      });
      for (const lv of pendingLeavesToday) {
        const conflictsWithPunch =
          lv.leaveDuration === 'full' ||
          (lv.leaveDuration === 'half' && lv.halfDayType === 'first_half');
        if (conflictsWithPunch) {
          lv.attendanceConflict = {
            hasConflict: true,
            reason: `Employee punched in at ${formatISTTime(checkInTime)} while ${lv.leaveDuration === 'half' ? 'First Half' : 'Full Day'} leave was pending`,
            detectedAt: new Date(),
            punchedInAt: checkInTime,
          };
          lv.auditLogs = lv.auditLogs || [];
          lv.auditLogs.push({
            action: 'attendance_conflict_detected',
            performedBy: req.user.id,
            previousStatus: lv.status,
            newStatus: lv.status,
            details: lv.attendanceConflict.reason,
          });
          await lv.save();
          sendRoleBasedNotification({
            title: 'Leave vs Attendance Conflict',
            message: `${req.user.firstName || ''} ${req.user.lastName || ''} punched in at ${formatISTTime(checkInTime)} while a ${lv.leaveDuration === 'half' ? 'First Half' : 'Full Day'} leave request is pending.`,
            type: 'leave',
            targetRoles: [ACCESS_ROLES.HR_ADMIN, ACCESS_ROLES.SUPER_ADMIN],
            targetUsers: req.user.reportingManager ? [req.user.reportingManager] : [],
            meta: { leaveId: lv._id, employeeId: req.user.id },
            createdBy: req.user.id,
          }).catch(() => {});
        }
      }
    } catch (conflictErr) {
      console.warn('⚠️ Pending leave conflict check failed:', conflictErr.message);
    }

    // ✅ Fire punch-in confirmation notification (fire-and-forget)
    onPunchIn(req.user.id, { time: checkInTime, session: snap?.name || 'work' });

    res.status(200).json({
      success: true,
      message: isLate
        ? `Checked in ${lateBy} minutes late`
        : 'Checked in successfully',
      checkInTime: formatISTTime(checkInTime),
      isLate,
      lateBy,
      isHalfDay,
      shift: {
        name: snap.name,
        code: snap.code,
        timing: `${snap.startTime} - ${snap.endTime}`,
      },
      verification: {
        method: requiresFace
          ? (hasCoords ? 'FACE_GPS' : 'FACE_ONLY')
          : facePolicy.isFallbackPunch
            ? 'GPS'
            : verification.method,
        bypassed: verification.bypass,
        punchedFrom: verification.punchedFrom,
      },
      face: requiresFace
        ? { verified: true, similarity: faceResult.similarity, threshold: faceResult.threshold }
        : {
            verified: false,
            fallbackUsed: facePolicy.isFallbackPunch,
            fallbackSource: facePolicy.fallbackSource,
            fallbackReason: facePolicy.fallbackReason,
          },
      ...responseExtras,
      attendance: {
        ...attendance.toObject(),
        checkInTimeFormatted: formatISTTime(attendance.checkIn.time),
      },
    });
  } catch (error) {
    console.error('Check-in error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};
// ─────────────────────────────────────────────────────────────────────────────
// CHECK-OUT
// ─────────────────────────────────────────────────────────────────────────────
exports.checkOut = async (req, res) => {
  try {
    const { latitude, longitude, address, deviceInfo, faceEmbedding, faceFallback, fallbackReason } = req.body;

    // ── 0. Fetch user with department, role, organization, shift in ONE query ─
    const user = await User.findById(req.user.id)
      .select('department role organization shift employeeType employeeId faceBypassUntil faceBypassReason')
      .populate('shift')
      .lean();
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    const hasCoords =
      latitude !== undefined &&
      longitude !== undefined &&
      !isNaN(parseFloat(latitude)) &&
      !isNaN(parseFloat(longitude));

    // ── 1. Verification gate ──────────────────────────────────────────
    const verification = evaluatePunchVerification({ req, user, hasCoords });

    if (!verification.allowed) {
      const msg =
        verification.reason === 'NO_LOCATION'
          ? 'Location coordinates are required for check-out'
          : verification.reason === 'NOT_ON_OFFICE_NETWORK'
            ? 'Desktop punch requires office network. Use mobile with GPS or connect to office Wi-Fi.'
            : 'Check-out not allowed';
      return res.status(403).json({
        success: false,
        reason: verification.reason,
        message: msg,
      });
    }

    const facePolicy = resolveFacePunchPolicy({
      req,
      user,
      verification,
      hasCoords,
      faceFallback,
      fallbackReason,
    });
    if (!facePolicy.ok) {
      return res.status(facePolicy.status).json({
        success: false,
        reason: facePolicy.reason,
        message: facePolicy.message,
      });
    }
    const requiresFace = facePolicy.requiresFace;

    // ── 1b. Dates & Parallel Pre-fetch ────────────────────────────────
    const nowIST = moment(getISTDate()).tz(TZ);
    const todayStart = nowIST.clone().startOf('day').toDate();
    const tomorrowStart = nowIST.clone().add(1, 'day').startOf('day').toDate();
    const yesterdayStart = nowIST.clone().subtract(1, 'day').startOf('day').toDate();
    const orgId = user.organization || getTenantId(req);

    if (facePolicy.fallbackSource === 'employee_fallback') {
      const maxFallbacks = parseInt(process.env.MAX_FACE_FALLBACK_PER_MONTH || '3', 10);
      const monthStart = moment(todayStart).tz(TZ).startOf('month').toDate();
      const usedFallbacks = await Attendance.countDocuments({
        employee: req.user.id,
        date: { $gte: monthStart, $lt: tomorrowStart },
        $or: [{ 'checkIn.faceFallback': true }, { 'checkOut.faceFallback': true }],
      });
      if (usedFallbacks >= maxFallbacks) {
        return res.status(403).json({
          success: false,
          reason: 'FACE_FALLBACK_LIMIT_EXCEEDED',
          message: `Monthly face-fallback limit (${maxFallbacks}) reached. Please contact HR for temporary face bypass.`,
        });
      }
    }

    const [faceRecord, geoLocations, todayAttendance, prevNightAttendance] = await Promise.all([
      requiresFace ? FaceEmbedding.findOne({ employee: req.user.id, isActive: true }).lean() : Promise.resolve(null),
      hasCoords ? GeoFenceLocation.find({ isActive: true, ...(orgId ? { organization: orgId } : {}) }).lean() : Promise.resolve([]),
      Attendance.findOne({
        employee: req.user.id,
        date: { $gte: todayStart, $lt: tomorrowStart },
      }),
      Attendance.findOne({
        employee: req.user.id,
        date: { $gte: yesterdayStart, $lt: todayStart },
        'checkIn.time': { $ne: null },
        'checkOut.time': null,
      }),
    ]);

    let faceResult = null;
    if (requiresFace) {
      faceResult = await verifyEmployeeFace(
        FaceEmbedding,
        req.user.id,
        faceEmbedding,
        FACE_MATCH_THRESHOLD,
        faceRecord,
        getTenantId(req)
      );
      if (!faceResult.ok) {
        return res.status(faceResult.status).json({
          success: false,
          reason: faceResult.reason,
          message: faceResult.message,
          ...(faceResult.similarity !== undefined && { similarity: faceResult.similarity }),
        });
      }
    }

    // ── 2. Geo-fence (in-memory with pre-loaded locations) ─────────────
    let geoCheck = {
      allowed: true,
      reason: 'SKIPPED_NO_GPS',
      matchedLocation: null,
    };

    if (hasCoords) {
      geoCheck = await isWithinAnyGeoFence(
        parseFloat(latitude),
        parseFloat(longitude),
        req.user.id,
        user?.department,
        0,
        orgId,
        geoLocations
      );

      if (!geoCheck.allowed && PRIVILEGED_ROLES.includes(user.role)) {
        console.warn(
          `[GEO-FENCE][CHECKOUT] ⚠️ HR/Admin outside fence. Allowing with bypass tag.`
        );
        verification.method = 'BYPASS_PRIVILEGED';
        verification.bypass = true;
        verification.reason = `HR/Admin outside fence: ${geoCheck.reason}`;
      } else if (!geoCheck.allowed) {
        return res.status(403).json({
          success: false,
          reason: geoCheck.reason,
          message: geoCheck.message,
          nearestLocation: geoCheck.nearestLocation,
          allLocations: geoCheck.allLocations,
          yourLocation: { latitude, longitude },
        });
      }
    }

    // ── 3. Resolve attendance (today, or yesterday's open night shift) ──
    let attendance = todayAttendance;

    if (!attendance?.checkIn?.time) {
      if (prevNightAttendance?.shiftSnapshot?.isNightShift) {
        attendance = prevNightAttendance;
      }
    }

    if (!attendance || !attendance.checkIn?.time) {
      return res
        .status(400)
        .json({ success: false, message: 'Please check in first' });
    }

    if (attendance.checkOut?.time) {
      return res
        .status(400)
        .json({ success: false, message: 'Already checked out today' });
    }

    // Normalize attendance day boundaries (IST)
    const dayStart = moment(attendance.date).tz(TZ).startOf('day').toDate();
    const dayEnd = moment(dayStart).tz(TZ).add(1, 'day').toDate();

    const snap = snapFromAttendance(attendance);

    let checkOutTime = getISTDate();
    const checkInIST = moment(attendance.checkIn.time).tz(TZ);
    const checkOutIST = moment(checkOutTime).tz(TZ);

    if (checkOutIST.isBefore(checkInIST)) {
      return res.status(400).json({
        success: false,
        message: 'Check-out time cannot be before check-in time',
      });
    }

    // ── 3b. Leave check (OPTIONAL — uncomment if policy requires) ─────
    // const leave = await Leave.findOne({
    //   employee: req.user.id,
    //   status: 'approved',
    //   leaveDuration: 'full',
    //   startDate: { $lt: dayEnd },
    //   endDate:   { $gte: dayStart },
    // });
    // if (leave) {
    //   return res.status(400).json({
    //     success: false,
    //     message: `Cannot check out, you are on approved ${leave.leaveType} leave`,
    //   });
    // }

    // ── 4. Missed-checkout cap + short attendance (shift based) ───────
    const out = evaluateCheckOut(snap, attendance.date, checkOutIST);
    checkOutTime = out.checkOutTime;
    const { missedCheckout, isShort, shortByMinutes } = out;
    const finalCheckoutIST = moment(checkOutTime).tz(TZ);

    // ── 5. Record checkout ────────────────────────────────────────────
    attendance.checkOut = {
      time: checkOutTime,
      location: hasCoords
        ? {
          latitude,
          longitude,
          address,
          matchedLocationName: geoCheck.matchedLocation?.name,
          distanceFromOffice: geoCheck.matchedLocation?.distance,
        }
        : {
          address: address || 'Desktop / No GPS',
        },
      deviceInfo,
      punchedFrom: verification.punchedFrom,
      verificationMethod: requiresFace
        ? (hasCoords ? 'FACE_GPS' : 'FACE_ONLY')
        : facePolicy.isFallbackPunch
          ? 'GPS'
          : verification.method,
      isGpsBypassed: verification.bypass,
      bypassReason: verification.reason,
      clientIp: verification.clientIp,
      faceVerified: !!faceResult?.ok,
      faceSimilarity: faceResult?.similarity ?? null,
      faceThreshold: faceResult?.threshold ?? null,
      faceModel: faceResult?.model ?? null,
      faceLivenessPassed: requiresFace,
      isFallbackPunch: facePolicy.isFallbackPunch,
      fallbackReason: facePolicy.fallbackReason,
    };

    const workHours = parseFloat(
      finalCheckoutIST.diff(checkInIST, 'minutes') / 60
    ).toFixed(2);

    attendance.workHours = parseFloat(workHours);
    attendance.isShortAttendance = isShort;
    attendance.shortByMinutes = shortByMinutes;
    if (missedCheckout) attendance.missedCheckout = true;

    await attendance.save();

    // ── 6. Restricted holiday context (informational only) ────────────
    let restrictedHolidayInfo = null;
    try {
      const holiday = await Holiday.findOne({
        ...getTenantFilter(req),
        date: { $gte: dayStart, $lt: dayEnd },
        isActive: true,
        category: 'Restricted',
      });

      if (holiday) {
        const currentYear = moment(attendance.date).tz(TZ).year();
        const quota =
          holiday.maxAllowed && holiday.maxAllowed > 0
            ? holiday.maxAllowed
            : 2;

        const usedCount = await RestrictedHolidayUsage.countDocuments({
          employee: req.user.id,
          year: currentYear,
        });

        restrictedHolidayInfo = {
          holidayName: holiday.name,
          used: usedCount,
          quota,
          remaining: Math.max(0, quota - usedCount),
        };
      }
    } catch (err) {
      console.error('Failed to fetch restricted holiday info:', err);
    }

    // ✅ Fire punch-out confirmation notification (fire-and-forget)
    onPunchOut(req.user.id, { time: checkOutTime, session: snap?.name || 'work' });

    res.status(200).json({
      success: true,
      message: missedCheckout
        ? `Checked out at ${finalCheckoutIST.format('HH:mm')} (auto). Work hours: ${workHours}`
        : isShort
          ? `Checked out – short by ${shortByMinutes} min. Work hours: ${workHours}`
          : `Checked out – full day. Work hours: ${workHours}`,
      checkOutTime: formatISTTime(checkOutTime),
      workHours,
      isShortAttendance: isShort,
      shortByMinutes,
      missedCheckout,
      shift: {
        name: snap.name,
        code: snap.code,
        timing: `${snap.startTime} - ${snap.endTime}`,
      },
      verification: {
        method: requiresFace
          ? (hasCoords ? 'FACE_GPS' : 'FACE_ONLY')
          : facePolicy.isFallbackPunch
            ? 'GPS'
            : verification.method,
        bypassed: verification.bypass,
        punchedFrom: verification.punchedFrom,
      },
      face: requiresFace
        ? { verified: true, similarity: faceResult.similarity, threshold: faceResult.threshold }
        : {
            verified: false,
            fallbackUsed: facePolicy.isFallbackPunch,
            fallbackSource: facePolicy.fallbackSource,
            fallbackReason: facePolicy.fallbackReason,
          },
      location: {
        matchedLocation: geoCheck.matchedLocation,
        distance: geoCheck.matchedLocation?.distance,
      },
      ...(restrictedHolidayInfo && { restrictedHoliday: restrictedHolidayInfo }),
      attendance: {
        ...attendance.toObject(),
        checkInTimeFormatted: formatISTTime(attendance.checkIn.time),
        checkOutTimeFormatted: formatISTTime(checkOutTime),
      },
    });
  } catch (error) {
    console.error('Check-out error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Mark missed checkouts & notify employees to raise regularization
// @access  Internal (cron job / manual trigger)
exports.markMissedCheckouts = async () => {
  const { notifyMissedCheckout } = require('../utils/attendanceNotifications');
  const today = getISTMidnight();
  const formattedDate = moment(today).tz(TIMEZONE).format('DD MMM YYYY');

  const todayRows = await Attendance.find({ date: today });
  const forgotCheckouts = todayRows.filter(
    (att) => att.checkIn?.time && !att.checkOut?.time
  );

  let flaggedCount = 0;
  let notifiedCount = 0;

  for (const attendance of forgotCheckouts) {
    let changed = false;
    if (!attendance.missedCheckout) {
      attendance.missedCheckout = true;
      if (!attendance.remarks) {
        attendance.remarks = 'Missed punch-out — regularization required';
      }
      changed = true;
      flaggedCount++;
    }

    if (!attendance.missedCheckoutNotifiedAt) {
      attendance.missedCheckoutNotifiedAt = new Date();
      changed = true;
      try {
        const empId = attendance.employee?._id || attendance.employee;
        if (empId) {
          await notifyMissedCheckout(empId, {
            date: formattedDate,
            checkInTime: attendance.checkIn.time,
          });
          notifiedCount++;
        }
      } catch (err) {
        console.warn('Missed checkout notification failed:', err.message);
      }
    }

    if (changed) {
      await attendance.save();
    }
  }

  return { success: true, totalChecked: todayRows.length, flaggedCount, notifiedCount };
};

// Helper (put near top of file, after imports)
function computeWorkHours(checkInTime, checkOutTime) {
  if (!checkInTime || !checkOutTime) return 0;
  const diffMs = new Date(checkOutTime) - new Date(checkInTime);
  return Number((diffMs / (1000 * 60 * 60)).toFixed(2));
}

// @desc    Get my attendance
// @route   GET /api/attendance/my-attendance
// @access  Private
exports.getMyAttendance = async (req, res) => {
  try {
    const { startDate, endDate, month, year } = req.query;

    const employeeId = req.user.id;

    const user = await User.findById(employeeId).select(
      'weekendType dateOfJoining createdAt'
    );

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'Employee not found',
      });
    }

    const weekendType = user.weekendType || 'sunday';

    // ── DOJ-safe logic ────────────────────────────────────────────────
    const doj = user.dateOfJoining
      ? moment(user.dateOfJoining).tz('Asia/Kolkata').startOf('day')
      : (user.createdAt ? moment(user.createdAt).tz('Asia/Kolkata').startOf('day') : moment(0));

    let start, end;

    if (startDate && endDate) {
      start = moment.tz(startDate, 'Asia/Kolkata').startOf('day');
      end = moment.tz(endDate, 'Asia/Kolkata').endOf('day');
    } else if (month && year) {
      start = moment
        .tz({ year: +year, month: +month - 1, day: 1 }, 'Asia/Kolkata')
        .startOf('day');
      end = moment(start).endOf('month');
    } else {
      start = moment.tz('Asia/Kolkata').startOf('month');
      end = moment(start).endOf('month');
    }

    start = moment.max(start, doj);

    if (start.isAfter(end, 'day')) {
      return res.status(200).json({
        success: true,
        count: 0,
        stats: {
          totalDays: 0,
          present: 0,
          absent: 0,
          halfDay: 0,
          onLeave: 0,
          holiday: 0,
          weeklyOff: 0,
          comboOff: 0,
          totalWorkHours: 0,
          lateCount: 0,
          workedOnHoliday: 0,
          workedOnWeeklyOff: 0,
          missedCheckouts: 0,
        },
        attendance: [],
      });
    }

    const startUTC = start.clone().utc().toDate();
    const endUTC = end.clone().utc().toDate();

    const [attendance, holidays, comboOffs, leaves] = await Promise.all([
      Attendance.find({
        employee: employeeId,
        date: { $gte: startUTC, $lte: endUTC },
      })
        .sort({ date: -1 })
        .lean(),

      Holiday.find({
        ...getTenantFilter(req),
        date: { $gte: startUTC, $lte: endUTC },
        isActive: true,
      }).lean(),

      ComboOff.find({
        employee: employeeId,
        date: { $gte: startUTC, $lte: endUTC },
        status: { $in: ['approved', 'used', 'earned'] },
      }).lean(),

      Leave.find({
        employee: employeeId,
        $or: [
          { startDate: { $lte: endUTC }, endDate: { $gte: startUTC } },
          { fromDate: { $lte: endUTC }, toDate: { $gte: startUTC } },
        ],
        status: 'approved',
      }).lean(),
    ]);

    const holidayMap = new Map(
      holidays.map((h) => [
        moment(h.date).tz('Asia/Kolkata').format('YYYY-MM-DD'),
        { name: h.name, type: h.type, category: h.category },
      ])
    );

    const attendanceMap = new Map(
      attendance.map((a) => [
        moment(a.date).tz('Asia/Kolkata').format('YYYY-MM-DD'),
        a,
      ])
    );

    const comboOffMap = new Map(
      comboOffs.map((c) => [
        moment(c.date).tz('Asia/Kolkata').format('YYYY-MM-DD'),
        c,
      ])
    );

    const leaveMap = new Map();
    leaves.forEach((l) => {
      const sDate = l.startDate || l.fromDate;
      const eDate = l.endDate || l.toDate;
      if (!sDate || !eDate) return;
      let d = moment(sDate).tz('Asia/Kolkata').startOf('day');
      const last = moment(eDate).tz('Asia/Kolkata').startOf('day');
      while (d.isSameOrBefore(last, 'day')) {
        leaveMap.set(d.format('YYYY-MM-DD'), l);
        d.add(1, 'day');
      }
    });

    const today = moment.tz('Asia/Kolkata').startOf('day');
    const totalDays = [];
    let current = start.clone();

    while (
      current.isSameOrBefore(end, 'day') &&
      current.isSameOrBefore(today, 'day')
    ) {
      if (current.isBefore(doj, 'day')) {
        current.add(1, 'day');
        continue;
      }

      const dateKey = current.format('YYYY-MM-DD');
      const day = getISTDay(current);

      const record = attendanceMap.get(dateKey);
      const holiday = holidayMap.get(dateKey);
      const comboOff = comboOffMap.get(dateKey);
      const leave = leaveMap.get(dateKey);

      let isWeekend = false;
      if (weekendType === 'sunday') {
        isWeekend = day === 0;
      } else if (weekendType === 'saturday_sunday') {
        isWeekend = day === 0 || day === 6;
      }

      const hasRealPunch = !!(record && record.checkIn?.time);
      const isRegularized = !!(
        record?.regularization?.isRegularized ||
        record?.checkIn?.verificationMethod === 'REGULARIZED'
      );

      if (comboOff) {
        totalDays.push({
          date: dateKey,
          status: 'combo-off',
          comboOffStatus: comboOff.status,
          remarks: comboOff.remarks || null,
          approvedBy: comboOff.approvedBy || null,
          workHours: 0,
          checkIn: { time: null },
          checkOut: { time: null },
          isLate: false,
        });
      } else if (leave && !isRegularized && !hasRealPunch) {
        totalDays.push({
          date: dateKey,
          status: 'on-leave',
          leaveType: leave.type || leave.leaveType,
          workHours: 0,
          checkIn: { time: null },
          checkOut: { time: null },
          isLate: false,
        });
      } else if (hasRealPunch) {
        const isToday = current.isSame(today, 'day');

        let workHours = record.workHours || 0;
        if (isToday) {
          workHours = getCurrentWorkHours(record);
        } else if (record.checkIn?.time && record.checkOut?.time) {
          workHours = computeWorkHours(
            record.checkIn.time,
            record.checkOut.time
          );
        }

        const missedCheckout =
          !isToday && !!record.checkIn?.time && !record.checkOut?.time;

        const {
          _id,
          employee,
          createdAt,
          updatedAt,
          __v,
          ...cleanRecord
        } = record;

        totalDays.push({
          ...cleanRecord,
          date: dateKey,
          status: record.status || 'present',
          workHours,
          missedCheckout,
          holidayName: holiday?.name || null,
          holidayType: holiday?.type || null,
          isRestrictedHoliday: holiday?.category === 'Restricted',
          isWeeklyOffWork: isWeekend || false,
          checkInTimeFormatted: record.checkIn?.time
            ? formatISTTime(record.checkIn.time)
            : null,
          checkOutTimeFormatted: record.checkOut?.time
            ? formatISTTime(record.checkOut.time)
            : null,
        });
      } else if (holiday) {
        totalDays.push({
          date: dateKey,
          status: 'holiday',
          holidayName: holiday.name,
          holidayType: holiday.type,
          holidayCategory: holiday.category,
          workHours: 0,
          checkIn: { time: null },
          checkOut: { time: null },
          isLate: false,
        });
      } else if (isWeekend) {
        totalDays.push({
          date: dateKey,
          status: 'weekly-off',
          workHours: 0,
          checkIn: { time: null },
          checkOut: { time: null },
          isLate: false,
        });
      } else {
        totalDays.push({
          date: dateKey,
          status: 'absent',
          workHours: 0,
          checkIn: { time: null },
          checkOut: { time: null },
          isLate: false,
        });
      }

      current.add(1, 'day');
    }

    const stats = {
      totalDays: totalDays.length,
      present: totalDays.filter((a) => a.status === 'present').length,
      absent: totalDays.filter((a) => a.status === 'absent').length,
      halfDay: totalDays.filter((a) => a.status === 'half-day').length,
      onLeave: totalDays.filter((a) => a.status === 'on-leave').length,
      holiday: totalDays.filter((a) => a.status === 'holiday').length,
      weeklyOff: totalDays.filter((a) => a.status === 'weekly-off').length,
      comboOff: totalDays.filter((a) => a.status === 'combo-off').length,

      totalWorkHours: Number(
        totalDays.reduce((s, a) => s + (a.workHours || 0), 0).toFixed(2)
      ),
      lateCount: totalDays.filter((a) => a.isLate).length,

      workedOnHoliday: totalDays.filter(
        (a) => a.status === 'present' && a.holidayName
      ).length,
      workedOnWeeklyOff: totalDays.filter(
        (a) => a.status === 'present' && a.isWeeklyOffWork
      ).length,
      missedCheckouts: totalDays.filter((a) => a.missedCheckout).length,
    };

    res.status(200).json({
      success: true,
      count: totalDays.length,
      stats,
      attendance: totalDays.reverse()
    });
  } catch (error) {
    console.error('Attendance fetch error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};


exports.getEmployeeAttendancWithCalender = async (req, res) => {
  try {
    const { startDate, endDate, month, year } = req.query;

    const employeeId = req.params.employeeId || req.query.employeeId;

    if (!employeeId) {
      return res.status(400).json({
        success: false,
        message: 'employeeId is required',
      });
    }

    const tenantFilter = getTenantFilter(req);
    const user = await User.findOne({ _id: employeeId, ...tenantFilter }).select(
      'name email employeeId department designation weekendType dateOfJoining createdAt'
    );

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'Employee not found',
      });
    }

    const weekendType = user.weekendType || 'sunday';
    const dojFromProfile = user.dateOfJoining
      ? moment(user.dateOfJoining).tz('Asia/Kolkata').startOf('day')
      : null;

    const firstRealPunch = await Attendance.findOne({
      employee: employeeId,
      'checkIn.time': { $ne: null },
    })
      .sort({ date: 1 })
      .select('date')
      .lean();

    const firstPunchMoment = firstRealPunch
      ? moment(firstRealPunch.date).tz('Asia/Kolkata').startOf('day')
      : null;

    let doj;
    if (dojFromProfile && firstPunchMoment) {
      doj = moment.max(dojFromProfile, firstPunchMoment);
    } else if (dojFromProfile) {
      doj = dojFromProfile;
    } else if (firstPunchMoment) {
      doj = firstPunchMoment;
    } else {
      doj = moment.tz('Asia/Kolkata').startOf('day');
    }

    let start, end;

    if (startDate && endDate) {
      start = moment.tz(startDate, 'Asia/Kolkata').startOf('day');
      end = moment.tz(endDate, 'Asia/Kolkata').endOf('day');
    } else if (month && year) {
      start = moment
        .tz({ year: +year, month: +month - 1, day: 1 }, 'Asia/Kolkata')
        .startOf('day');
      end = moment(start).endOf('month');
    } else {
      start = moment.tz('Asia/Kolkata').startOf('month');
      end = moment(start).endOf('month');
    }

    if (start.isAfter(end, 'day')) {
      return res.status(200).json({
        success: true,
        employee: {
          _id: user._id,
          name: user.name,
          email: user.email,
          employeeId: user.employeeId,
          department: user.department,
          designation: user.designation,
        },
        count: 0,
        stats: {
          totalDays: 0,
          present: 0,
          absent: 0,
          halfDay: 0,
          onLeave: 0,
          holiday: 0,
          weeklyOff: 0,
          comboOff: 0,
          totalWorkHours: 0,
          lateCount: 0,
          workedOnHoliday: 0,
          workedOnWeeklyOff: 0,
          missedCheckouts: 0,
        },
        attendance: [],
      });
    }

    const startUTC = start.clone().utc().toDate();
    const endUTC = end.clone().utc().toDate();

    const [attendance, holidays, comboOffs, leaves] = await Promise.all([
      Attendance.find({
        employee: employeeId,
        date: { $gte: startUTC, $lte: endUTC },
      })
        .sort({ date: -1 })
        .lean(),

      Holiday.find({
        ...tenantFilter,
        date: { $gte: startUTC, $lte: endUTC },
        isActive: true,
      })
        .select('name date type category description maxAllowed image')
        .lean(),

      ComboOff.find({
        employee: employeeId,
        date: { $gte: startUTC, $lte: endUTC },
        status: { $in: ['approved', 'used', 'earned'] },
      }).lean(),

      Leave.find({
        employee: employeeId,
        startDate: { $lte: endUTC },
        endDate: { $gte: startUTC },
        status: 'approved',
      }).lean(),
    ]);

    const holidayMap = new Map(
      holidays.map((h) => [
        moment(h.date).tz('Asia/Kolkata').format('YYYY-MM-DD'),
        {
          name: h.name,
          type: h.type,
          category: h.category,
          description: h.description,
          maxAllowed: h.maxAllowed,
          image: h.image,   // ← was missing
        },
      ])
    );

    const attendanceMap = new Map(
      attendance.map((a) => [
        moment(a.date).tz('Asia/Kolkata').format('YYYY-MM-DD'),
        a,
      ])
    );

    const comboOffMap = new Map(
      comboOffs.map((c) => [
        moment(c.date).tz('Asia/Kolkata').format('YYYY-MM-DD'),
        c,
      ])
    );

    const leaveMap = new Map();
    leaves.forEach((l) => {
      let d = moment(l.startDate).tz('Asia/Kolkata').startOf('day');
      const last = moment(l.endDate).tz('Asia/Kolkata').startOf('day');
      while (d.isSameOrBefore(last, 'day')) {
        leaveMap.set(d.format('YYYY-MM-DD'), l);
        d.add(1, 'day');
      }
    });

    const today = moment.tz('Asia/Kolkata').startOf('day');
    const totalDays = [];
    let current = start.clone();

    while (
      current.isSameOrBefore(end, 'day') &&
      current.isSameOrBefore(today, 'day')
    ) {
      const dateKey = current.format('YYYY-MM-DD');
      const day = getISTDay(current);

      const record = attendanceMap.get(dateKey);
      const holiday = holidayMap.get(dateKey);
      const comboOff = comboOffMap.get(dateKey);
      const leave = leaveMap.get(dateKey);

      const isPreDoj = current.isBefore(doj, 'day');

      // Skip days before DOJ, EXCEPT holidays (so pre-DOJ holidays are visible)
      if (isPreDoj && !holiday) {
        current.add(1, 'day');
        continue;
      }

      if (holiday) {
        const hasRealPunch = !!(record && record.checkIn?.time);
        const workedOnHoliday = hasRealPunch;

        totalDays.push({
          date: dateKey,
          status: 'holiday',
          isPreDoj,
          holidayName: holiday.name,
          holidayType: holiday.type,
          holidayCategory: holiday.category,
          holidayDescription: holiday.description || null,
          holidayMaxAllowed: holiday.maxAllowed ?? null,
          holidayImage: holiday.image || null,             // ✅ full image object
          holidayImageUrl: holiday.image?.url || null,     // ✅ convenient flat URL
          holidayImageThumbnail: holiday.image?.url
            ? holiday.image.url.replace(
              '/upload/',
              '/upload/w_200,h_200,c_fill,q_auto,f_auto/'
            )
            : null,
          workHours: hasRealPunch ? record.workHours || 0 : 0,
          checkIn: { time: record?.checkIn?.time || null },
          checkOut: { time: record?.checkOut?.time || null },
          isLate: record?.isLate || false,
          workedOnHoliday,
          checkInTimeFormatted: record?.checkIn?.time
            ? formatISTTime(record.checkIn.time)
            : null,
          checkOutTimeFormatted: record?.checkOut?.time
            ? formatISTTime(record.checkOut.time)
            : null,
        });

        current.add(1, 'day');
        continue;
      }

      let isWeekend = false;
      if (weekendType === 'sunday') {
        isWeekend = day === 0;
      } else if (weekendType === 'saturday_sunday') {
        isWeekend = day === 0 || day === 6;
      }

      const hasRealPunch = !!(record && record.checkIn?.time);
      const isRegularized = !!(
        record?.regularization?.isRegularized ||
        record?.checkIn?.verificationMethod === 'REGULARIZED'
      );

      if (comboOff) {
        totalDays.push({
          date: dateKey,
          status: 'combo-off',
          comboOffStatus: comboOff.status,
          remarks: comboOff.remarks || null,
          approvedBy: comboOff.approvedBy || null,
          workHours: 0,
          checkIn: { time: null },
          checkOut: { time: null },
          isLate: false,
        });
      } else if (leave && !isRegularized && !hasRealPunch) {
        totalDays.push({
          date: dateKey,
          status: 'on-leave',
          leaveType: leave.type || leave.leaveType,
          workHours: 0,
          checkIn: { time: null },
          checkOut: { time: null },
          isLate: false,
        });
      } else if (hasRealPunch) {
        const isToday = current.isSame(today, 'day');

        let workHours = record.workHours || 0;
        if (isToday) {
          workHours = getCurrentWorkHours(record);
        } else if (record.checkIn?.time && record.checkOut?.time) {
          workHours = computeWorkHours(
            record.checkIn.time,
            record.checkOut.time
          );
        }

        const missedCheckout =
          !isToday && !!record.checkIn?.time && !record.checkOut?.time;

        const {
          _id,
          employee,
          createdAt,
          updatedAt,
          __v,
          ...cleanRecord
        } = record;

        totalDays.push({
          ...cleanRecord,
          date: dateKey,
          status: record.status || 'present',
          workHours,
          missedCheckout,
          holidayName: null,
          holidayType: null,
          isRestrictedHoliday: false,
          isWeeklyOffWork: isWeekend || false,
          checkInTimeFormatted: record.checkIn?.time
            ? formatISTTime(record.checkIn.time)
            : null,
          checkOutTimeFormatted: record.checkOut?.time
            ? formatISTTime(record.checkOut.time)
            : null,
        });
      } else if (isWeekend) {
        totalDays.push({
          date: dateKey,
          status: 'weekly-off',
          workHours: 0,
          checkIn: { time: null },
          checkOut: { time: null },
          isLate: false,
        });
      } else {
        totalDays.push({
          date: dateKey,
          status: 'absent',
          workHours: 0,
          checkIn: { time: null },
          checkOut: { time: null },
          isLate: false,
        });
      }

      current.add(1, 'day');
    }

    const stats = {
      totalDays: totalDays.length,
      present: totalDays.filter((a) => a.status === 'present').length,
      absent: totalDays.filter((a) => a.status === 'absent').length,
      halfDay: totalDays.filter((a) => a.status === 'half-day').length,
      onLeave: totalDays.filter((a) => a.status === 'on-leave').length,

      // Count holidays, but exclude pre-DOJ holidays from the total.
      // If you want pre-DOJ holidays counted too, drop the `!a.isPreDoj` check.
      holiday: totalDays.filter(
        (a) => a.status === 'holiday' && !a.isPreDoj
      ).length,

      weeklyOff: totalDays.filter((a) => a.status === 'weekly-off').length,
      comboOff: totalDays.filter((a) => a.status === 'combo-off').length,

      totalWorkHours: Number(
        totalDays.reduce((s, a) => s + (a.workHours || 0), 0).toFixed(2)
      ),
      lateCount: totalDays.filter((a) => a.isLate).length,

      workedOnHoliday: totalDays.filter(
        (a) => a.status === 'holiday' && a.workedOnHoliday
      ).length,
      workedOnWeeklyOff: totalDays.filter(
        (a) => a.status === 'present' && a.isWeeklyOffWork
      ).length,
      missedCheckouts: totalDays.filter((a) => a.missedCheckout).length,
    };

    res.status(200).json({
      success: true,
      employee: {
        _id: user._id,
        name: user.name,
        email: user.email,
        employeeId: user.employeeId,
        department: user.department,
        designation: user.designation,
      },
      count: totalDays.length,
      stats,
      attendance: totalDays,
    });
  } catch (error) {
    console.error('HR attendance fetch error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};


// @desc    Get today's attendance
// @route   GET /api/attendance/today
// @access  Private
exports.getTodayAttendance = async (req, res) => {
  try {
    const today = getISTMidnight();
    const employeeId = req.user.id;

    // ── Find attendance record ─────────────────────────────────────────────
    const attendance = await Attendance.findOne({
      employee: employeeId,
      date: today,
    }).lean();

    // ── Check if Combo Off exists for today ────────────────────────────────
    const comboOff = await ComboOff.findOne({
      employee: employeeId,
      date: today,
      status: { $in: ['approved', 'used', 'earned'] },
    }).populate('approvedBy', 'name email'); // optional: show approver

    // ── If Combo Off is found, show it clearly ─────────────────────────────
    if (comboOff) {
      return res.status(200).json({
        success: true,
        comboOff: {
          status: comboOff.status,
          remarks: comboOff.remarks || null,
          approvedBy: comboOff.approvedBy || null,
          earnedOn: comboOff.earnedOn || null,
        },
        attendance: null,
        isComboOff: true,
        isCheckedIn: false,
        isCheckedOut: false,
        checkInTimeFormatted: null,
        checkOutTimeFormatted: null,
        currentWorkHours: 0,
        message: 'Today is a Combo Off day',
      });
    }

    // ── Default response when normal attendance exists ─────────────────────
    res.status(200).json({
      success: true,
      isComboOff: false,
      attendance: attendance || null,
      isCheckedIn: !!attendance?.checkIn?.time,
      isCheckedOut: !!attendance?.checkOut?.time,
      checkInTimeFormatted: attendance?.checkIn?.time
        ? formatISTTime(attendance.checkIn.time)
        : null,
      checkOutTimeFormatted: attendance?.checkOut?.time
        ? formatISTTime(attendance.checkOut.time)
        : null,
      currentWorkHours: attendance ? getCurrentWorkHours(attendance) : 0,
    });
  } catch (error) {
    console.error('Get today attendance error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get attendance report (Bulk or Individual Employee, Month/Year or Date range)
// @route   GET /api/attendance/report
// @access  Private (Manager, HR, Admin, Superadmin)
exports.getAttendanceReport = async (req, res) => {
  try {
    const { department, employeeId, month, year, startDate: qStartDate, endDate: qEndDate, includeDateWise } = req.query;
    const now = nowIST();
    const today = now.clone().startOf('day');

    let startDate, endDate;
    let selectedMonth = null;
    let selectedYear = null;

    if (qStartDate && qEndDate) {
      startDate = moment.tz(qStartDate, 'Asia/Kolkata').startOf('day');
      endDate = moment.tz(qEndDate, 'Asia/Kolkata').endOf('day');
      selectedMonth = startDate.month() + 1;
      selectedYear = startDate.year();
    } else {
      selectedYear = year ? parseInt(year, 10) : now.year();
      selectedMonth = month ? parseInt(month, 10) : now.month() + 1;
      if (!Number.isInteger(selectedMonth) || selectedMonth < 1 || selectedMonth > 12) {
        return res.status(400).json({ success: false, message: 'Invalid month' });
      }
      if (!Number.isInteger(selectedYear) || selectedYear < 1970) {
        return res.status(400).json({ success: false, message: 'Invalid year' });
      }
      startDate = moment.tz(getMonthStart(selectedYear, selectedMonth), TIMEZONE);
      endDate = moment.tz(getMonthEnd(selectedYear, selectedMonth), TIMEZONE);
    }

    const tenantFilter = getTenantFilter(req);

    // Role-based scoping: Manager can only view their own department
    const employeeQuery = { isActive: true, role: { $in: NON_ADMIN_ROLES }, ...tenantFilter };
    if (req.user && req.user.role === 'manager' && req.user.department) {
      employeeQuery.department = req.user.department;
    } else if (department) {
      employeeQuery.department = department;
    }

    if (employeeId) {
      employeeQuery._id = employeeId;
    }

    const employees = await User.find(employeeQuery)
      .select('firstName lastName fullName employeeId email department designation weekendType role dateOfJoining')
      .populate('department', 'name code')
      .lean();

    if (employees.length === 0) {
      return res.status(200).json({
        success: true,
        month: selectedMonth,
        year: selectedYear,
        startDate: startDate.format('YYYY-MM-DD'),
        endDate: endDate.format('YYYY-MM-DD'),
        count: 0,
        summary: {
          totalEmployees: 0,
          workingDays: 0,
          present: 0,
          absent: 0,
          halfDay: 0,
          onLeave: 0,
          weeklyOff: 0,
          publicHoliday: 0,
          comboOff: 0,
          lateCount: 0,
          totalWorkHours: 0,
          avgAttendancePercentage: '0.00',
        },
        report: [],
      });
    }

    const employeeIds = employees.map((e) => e._id);

    // Fetch related attendance documents in batch
    const [attendances, holidays, comboOffs, leaves] = await Promise.all([
      Attendance.find({
        ...tenantFilter,
        employee: { $in: employeeIds },
        date: { $gte: startDate.toDate(), $lte: endDate.toDate() },
      }).lean(),
      Holiday.find({
        ...tenantFilter,
        date: { $gte: startDate.toDate(), $lte: endDate.toDate() },
        isActive: true,
      }).lean(),
      ComboOff.find({
        ...tenantFilter,
        employee: { $in: employeeIds },
        date: { $gte: startDate.toDate(), $lte: endDate.toDate() },
        status: { $in: ['approved', 'earned', 'used'] },
      }).lean(),
      Leave.find({
        ...tenantFilter,
        employee: { $in: employeeIds },
        $or: [
          { startDate: { $lte: endDate.toDate() }, endDate: { $gte: startDate.toDate() } },
          { fromDate: { $lte: endDate.toDate() }, toDate: { $gte: startDate.toDate() } },
        ],
        status: 'approved',
      }).lean(),
    ]);

    // Build lookup maps
    const holidayMap = new Map(
      holidays.map((h) => [getISTDateString(h.date), h])
    );

    const comboOffMap = new Map();
    comboOffs.forEach((c) => {
      const key = `${c.employee.toString()}-${getISTDateString(c.date)}`;
      comboOffMap.set(key, c);
    });

    const leaveMap = new Map();
    leaves.forEach((l) => {
      const sDate = l.startDate || l.fromDate;
      const eDate = l.endDate || l.toDate;
      if (!sDate || !eDate) return;
      let cur = moment(sDate).tz(TIMEZONE).startOf('day');
      const end = moment(eDate).tz(TIMEZONE).startOf('day');
      while (cur.isSameOrBefore(end, 'day')) {
        const key = `${l.employee.toString()}-${cur.format('YYYY-MM-DD')}`;
        leaveMap.set(key, {
          type: l.type || l.leaveType,
          duration: l.leaveDuration || l.duration || 'full',
          halfDayType: l.halfDayType,
          reason: l.reason,
        });
        cur.add(1, 'day');
      }
    });

    const attendanceMap = new Map();
    attendances.forEach((a) => {
      const key = `${a.employee.toString()}-${getISTDateString(a.date)}`;
      attendanceMap.set(key, a);
    });

    const shouldIncludeDateWise =
      Boolean(employeeId) ||
      includeDateWise === 'true' ||
      includeDateWise === '1' ||
      includeDateWise === true;

    const report = [];
    let grandPresent = 0;
    let grandAbsent = 0;
    let grandHalfDay = 0;
    let grandOnLeave = 0;
    let grandWeeklyOff = 0;
    let grandPublicHoliday = 0;
    let grandComboOff = 0;
    let grandLateCount = 0;
    let grandWorkHours = 0;
    let grandWorkingDays = 0;

    for (const emp of employees) {
      const weekendType = emp.weekendType || 'sunday';
      const empDoj = emp.dateOfJoining
        ? moment(emp.dateOfJoining).tz(TIMEZONE).startOf('day')
        : null;

      let present = 0;
      let absent = 0;
      let onLeave = 0;
      let halfDay = 0;
      let lateCount = 0;
      let totalLateMins = 0;
      let shortCount = 0;
      let totalShortMins = 0;
      let totalHours = 0;
      let weeklyOff = 0;
      let publicHoliday = 0;
      let comboOff = 0;
      let workingDays = 0;

      const dateWise = [];
      let current = startDate.clone();

      while (current.isSameOrBefore(endDate, 'day')) {
        const dateStr = current.format('YYYY-MM-DD');
        const day = getISTDay(current.toDate());
        const key = `${emp._id.toString()}-${dateStr}`;

        const isWeekend =
          (weekendType === 'sunday' && day === 0) ||
          (weekendType === 'saturday_sunday' && (day === 0 || day === 6));

        const holiday = holidayMap.get(dateStr);
        const isHoliday = Boolean(holiday);
        const comboRecord = comboOffMap.get(key);
        const isComboOff = Boolean(comboRecord);
        const leaveData = leaveMap.get(key);
        const record = attendanceMap.get(key);

        const isBeforeJoining = empDoj && current.isBefore(empDoj, 'day');
        const isFuture = current.isAfter(today, 'day');

        let dayStatus = 'absent';
        let checkInTime = record?.checkIn?.time ? formatISTTime(record.checkIn.time) : null;
        let checkOutTime = record?.checkOut?.time ? formatISTTime(record.checkOut.time) : null;
        let dayWorkHours = 0;
        let isLate = Boolean(record?.isLate);
        let lateBy = Number(record?.lateBy || 0);
        let isShort = Boolean(record?.isShortAttendance);
        let shortBy = Number(record?.shortByMinutes || 0);
        let notes = record?.notes || '';

        if (isBeforeJoining) {
          dayStatus = 'not-joined';
        } else if (isFuture) {
          if (isHoliday) dayStatus = 'holiday';
          else if (isWeekend) dayStatus = 'weekly-off';
          else dayStatus = 'upcoming';
        } else if (isComboOff) {
          comboOff++;
          if (record?.checkIn?.time) {
            present++;
            dayStatus = 'present';
            const hours = record.checkOut?.time
              ? computeWorkHours(record.checkIn.time, record.checkOut.time)
              : (current.isSame(today, 'day') ? getCurrentWorkHours(record) : (record.workHours || 0));
            dayWorkHours = hours;
            totalHours += hours;
          } else {
            dayStatus = 'combo-off';
          }
        } else if (isHoliday) {
          publicHoliday++;
          if (record?.checkIn?.time) {
            present++;
            dayStatus = 'present';
            const hours = record.checkOut?.time
              ? computeWorkHours(record.checkIn.time, record.checkOut.time)
              : (current.isSame(today, 'day') ? getCurrentWorkHours(record) : (record.workHours || 0));
            dayWorkHours = hours;
            totalHours += hours;
          } else {
            dayStatus = 'holiday';
          }
        } else if (isWeekend) {
          weeklyOff++;
          if (record?.checkIn?.time) {
            present++;
            dayStatus = 'present';
            const hours = record.checkOut?.time
              ? computeWorkHours(record.checkIn.time, record.checkOut.time)
              : (current.isSame(today, 'day') ? getCurrentWorkHours(record) : (record.workHours || 0));
            dayWorkHours = hours;
            totalHours += hours;
          } else {
            dayStatus = 'weekly-off';
          }
        } else if (leaveData) {
          if (leaveData.duration === 'half') {
            onLeave += 0.5;
            halfDay++;
            dayStatus = 'half-day';
            notes = `${leaveData.type || 'Leave'} (Half Day)`;
            if (record?.checkIn?.time) {
              const hours = record.checkOut?.time
                ? computeWorkHours(record.checkIn.time, record.checkOut.time)
                : (current.isSame(today, 'day') ? getCurrentWorkHours(record) : (record.workHours || 0));
              dayWorkHours = hours;
              totalHours += hours;
            }
          } else {
            onLeave += 1;
            dayStatus = 'on-leave';
            notes = `${leaveData.type || 'Leave'}`;
          }
        } else if (record && record.checkIn?.time) {
          if (record.status === 'half-day') {
            halfDay++;
            dayStatus = 'half-day';
          } else {
            present++;
            dayStatus = 'present';
          }

          const hours = record.checkOut?.time
            ? computeWorkHours(record.checkIn.time, record.checkOut.time)
            : (current.isSame(today, 'day') ? getCurrentWorkHours(record) : (record.workHours || 0));
          dayWorkHours = hours;
          totalHours += hours;

          if (record.isLate) {
            lateCount++;
            totalLateMins += Number(record.lateBy || 0);
          }
          if (record.isShortAttendance) {
            shortCount++;
            totalShortMins += Number(record.shortByMinutes || 0);
          }
        } else {
          absent++;
          dayStatus = 'absent';
        }

        // Calculate workable days (elapsed working days for employee)
        if (!isBeforeJoining && !isWeekend && !isHoliday && !isComboOff && !isFuture) {
          workingDays++;
        }

        if (shouldIncludeDateWise) {
          dateWise.push({
            date: current.toDate(),
            dateStr,
            formattedDate: current.format('DD MMM YYYY'),
            dayName: current.format('ddd'),
            status: dayStatus,
            checkIn: checkInTime,
            checkInIso: record?.checkIn?.time || null,
            checkOut: checkOutTime,
            checkOutIso: record?.checkOut?.time || null,
            workHours: Number(dayWorkHours.toFixed(2)),
            isLate,
            lateBy,
            isShortAttendance: isShort,
            shortByMinutes: shortBy,
            holidayName: holiday?.name || null,
            leaveType: leaveData?.type || null,
            notes,
          });
        }

        current.add(1, 'day');
      }

      // Calculate attendance percentage
      const effectiveWorkingDays = workingDays > 0 ? workingDays : (present + absent + onLeave);
      const attPct = effectiveWorkingDays > 0
        ? (((present + halfDay * 0.5) / effectiveWorkingDays) * 100).toFixed(1)
        : '0.0';

      const employeeStats = {
        totalDays: startDate.clone().endOf('month').isSameOrBefore(endDate, 'day') ? startDate.daysInMonth() : endDate.diff(startDate, 'days') + 1,
        workingDays,
        present,
        absent,
        halfDay,
        onLeave: Number(onLeave.toFixed(1)),
        weeklyOff,
        publicHoliday,
        comboOff,
        nonWorkingDay: weeklyOff + publicHoliday + comboOff,
        lateCount,
        totalLateMins,
        shortCount,
        totalShortMins,
        totalWorkHours: Number(totalHours.toFixed(2)),
        attendancePercentage: attPct,
      };

      grandPresent += present;
      grandAbsent += absent;
      grandHalfDay += halfDay;
      grandOnLeave += onLeave;
      grandWeeklyOff += weeklyOff;
      grandPublicHoliday += publicHoliday;
      grandComboOff += comboOff;
      grandLateCount += lateCount;
      grandWorkHours += totalHours;
      grandWorkingDays += workingDays;

      const employeeItem = {
        employee: {
          id: emp._id,
          _id: emp._id,
          employeeId: emp.employeeId,
          name: `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || emp.fullName || '—',
          email: emp.email,
          department: emp.department?.name || 'N/A',
          departmentId: emp.department?._id || emp.department || null,
          designation: emp.designation || 'N/A',
          weekendType: emp.weekendType || 'sunday',
          dateOfJoining: emp.dateOfJoining || null,
        },
        stats: employeeStats,
      };

      if (shouldIncludeDateWise) {
        employeeItem.dateWise = dateWise;
      }

      report.push(employeeItem);
    }

    const n = employees.length || 1;
    const avgAttPct = report.length > 0
      ? (report.reduce((sum, r) => sum + parseFloat(r.stats.attendancePercentage || 0), 0) / report.length).toFixed(1)
      : '0.0';

    const summary = {
      totalEmployees: employees.length,
      workingDays: Math.round(grandWorkingDays / n),
      present: grandPresent,
      absent: grandAbsent,
      halfDay: grandHalfDay,
      onLeave: Number(grandOnLeave.toFixed(1)),
      weeklyOff: grandWeeklyOff,
      publicHoliday: grandPublicHoliday,
      comboOff: grandComboOff,
      nonWorkingDay: grandWeeklyOff + grandPublicHoliday + grandComboOff,
      lateCount: grandLateCount,
      totalWorkHours: Number(grandWorkHours.toFixed(2)),
      avgAttendancePercentage: avgAttPct,
    };

    res.status(200).json({
      success: true,
      month: selectedMonth,
      year: selectedYear,
      startDate: startDate.format('YYYY-MM-DD'),
      endDate: endDate.format('YYYY-MM-DD'),
      count: report.length,
      summary,
      report,
    });
  } catch (error) {
    console.error('getAttendanceReport error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Update attendance record
// @route   PUT /api/attendance/:attendanceId
// @access  Private (HR, Admin)
exports.updateAttendance = async (req, res) => {
  try {
    const { checkIn, checkOut, status, notes } = req.body;
    const tenantFilter = getTenantFilter(req);
    const attendance = await Attendance.findOne({ _id: req.params.attendanceId, ...tenantFilter });
    if (!attendance) {
      return res.status(404).json({ success: false, message: 'Attendance record not found' });
    }
    if (checkIn?.time) attendance.checkIn.time = new Date(checkIn.time);
    if (checkOut?.time) {
      attendance.checkOut = { time: new Date(checkOut.time), location: attendance.checkOut?.location };
      attendance.workHours = ((new Date(checkOut.time) - attendance.checkIn.time) / (1000 * 60 * 60)).toFixed(2);
    }
    if (status) attendance.status = status;
    if (notes) attendance.notes = notes;
    const standardTime = getISTStandardTime();
    attendance.isLate = attendance.checkIn?.time > standardTime;
    attendance.lateBy = attendance.isLate ? Math.round((attendance.checkIn.time - standardTime) / (1000 * 60)) : 0;
    await attendance.save();
    res.status(200).json({
      success: true,
      attendance: {
        ...attendance.toObject(),
        checkInTimeFormatted: formatISTTime(attendance.checkIn?.time),
        checkOutTimeFormatted: formatISTTime(attendance.checkOut?.time),
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Mark leave or special status
// @route   POST /api/attendance/mark-status
// @access  Private (HR, Admin)
exports.markStatus = async (req, res) => {
  try {
    const { employeeId, date, status, notes } = req.body;
    const istDate = moment.tz(date, 'Asia/Kolkata').startOf('day').toDate();
    const tenantFilter = getTenantFilter(req);
    let attendance = await Attendance.findOne({ employee: employeeId, date: istDate, ...tenantFilter });
    if (attendance) {
      attendance.status = status;
      attendance.notes = notes;
      await attendance.save();
    } else {
      attendance = await Attendance.create({
        organization: getTenantId(req),
        employee: employeeId,
        date: istDate,
        status,
        notes,
        checkIn: null,
        checkOut: null,
        workHours: 0,
      });
    }
    res.status(200).json({
      success: true,
      attendance: {
        ...attendance.toObject(),
        checkInTimeFormatted: formatISTTime(attendance.checkIn?.time),
        checkOutTimeFormatted: formatISTTime(attendance.checkOut?.time),
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Bulk upload attendance
// @route   POST /api/attendance/bulk-upload
// @access  Private (HR, Admin)
exports.bulkUploadAttendance = async (req, res) => {
  try {
    const { records } = req.body;
    const tenantFilter = getTenantFilter(req);
    const tenantOrgId = getTenantId(req);
    const results = [];
    for (const record of records) {
      const istDate = moment.tz(record.date, 'Asia/Kolkata').startOf('day').toDate();
      const existing = await Attendance.findOne({ employee: record.employeeId, date: istDate, ...tenantFilter });
      if (existing) {
        results.push({ employeeId: record.employeeId, date: record.date, status: 'skipped', reason: 'Record exists' });
        continue;
      }
      const attendance = await Attendance.create({
        organization: tenantOrgId,
        employee: record.employeeId,
        date: istDate,
        checkIn: record.checkIn ? { time: new Date(record.checkIn) } : null,
        checkOut: record.checkOut ? { time: new Date(record.checkOut) } : null,
        status: record.status || 'present',
        workHours: record.checkIn && record.checkOut ? ((new Date(record.checkOut) - new Date(record.checkIn)) / (1000 * 60 * 60)).toFixed(2) : 0,
      });
      results.push({ employeeId: record.employeeId, date: record.date, status: 'success' });
    }
    res.status(200).json({ success: true, results });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get attendance summary
// @route   GET /api/attendance/summary
// @access  Private (Manager, HR, Admin)
exports.getAttendanceSummary = async (req, res) => {
  try {
    const { department, startDate, endDate, month, year } = req.query;
    const tenantFilter = getTenantFilter(req);
    const start = startDate
      ? moment.tz(startDate, 'Asia/Kolkata').startOf('day').toDate()
      : moment.tz({ year: Number(year) || moment().year(), month: (Number(month) || moment().month() + 1) - 1, day: 1 }, 'Asia/Kolkata').startOf('day').toDate();
    const end = endDate ? moment.tz(endDate, 'Asia/Kolkata').endOf('day').toDate() : moment(start).endOf('month').toDate();
    const query = { date: { $gte: start, $lte: end }, ...tenantFilter };
    if (department) {
      const employees = await User.find({ department, ...tenantFilter }).select('_id');
      query.employee = { $in: employees.map((e) => e._id) };
    }
    const attendance = await Attendance.find(query);
    const summary = {
      totalEmployees: department
        ? await User.countDocuments({ department, ...tenantFilter })
        : await User.countDocuments({ isActive: true, ...tenantFilter }),
      presentDays: attendance.filter((a) => a.status === 'present').length,
      absentDays: attendance.filter((a) => a.status === 'absent').length,
      totalWorkHours: attendance.reduce((sum, a) => sum + (a.workHours || 0), 0),
      lateCount: attendance.filter((a) => a.isLate).length,
      averageWorkHours: attendance.length ? (attendance.reduce((sum, a) => sum + (a.workHours || 0), 0) / attendance.length).toFixed(2) : 0,
    };
    res.status(200).json({ success: true, summary });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Cancel check-in or check-out
// @route   DELETE /api/attendance/:attendanceId/action
// @access  Private (HR, Admin)
exports.cancelAction = async (req, res) => {
  try {
    const { action } = req.query;
    const tenantFilter = getTenantFilter(req);
    const attendance = await Attendance.findOne({ _id: req.params.attendanceId, ...tenantFilter });
    if (!attendance) {
      return res.status(404).json({ success: false, message: 'Attendance record not found' });
    }
    if (action === 'check-in') {
      if (!attendance.checkIn?.time) {
        return res.status(400).json({ success: false, message: 'No check-in to cancel' });
      }
      attendance.checkIn = null;
      attendance.status = 'absent';
      attendance.workHours = 0;
      attendance.isLate = false;
      attendance.lateBy = 0;
    } else if (action === 'check-out') {
      if (!attendance.checkOut?.time) {
        return res.status(400).json({ success: false, message: 'No check-out to cancel' });
      }
      attendance.checkOut = null;
      attendance.workHours = 0;
      attendance.missedCheckout = false;
    } else {
      return res.status(400).json({ success: false, message: 'Invalid action' });
    }
    await attendance.save();
    res.status(200).json({
      success: true,
      attendance: {
        ...attendance.toObject(),
        checkInTimeFormatted: formatISTTime(attendance.checkIn?.time),
        checkOutTimeFormatted: formatISTTime(attendance.checkOut?.time),
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get attendance status
// @route   GET /api/attendance/status
// @access  Private
exports.getAttendanceStatus = async (req, res) => {
  try {
    const today = getISTMidnight();

    // 1. Real attendance wins first
    const attendance = await Attendance.findOne({
      employee: req.user.id,
      date: today,
    }).lean();

    if (attendance?.checkOut?.time) {
      return res.status(200).json({
        success: true,
        status: 'checked-out',
        workHours: attendance.workHours || 0,
      });
    }

    if (attendance?.checkIn?.time) {
      return res.status(200).json({
        success: true,
        status: 'checked-in',
        currentWorkHours: getCurrentWorkHours(attendance),
      });
    }

    // 2. Holiday
    const holiday = await Holiday.findOne({
      ...getTenantFilter(req),
      date: { $gte: today, $lt: new Date(today.getTime() + 86400000) },
      isActive: true,
    }).lean();

    if (holiday) {
      return res.status(200).json({
        success: true,
        status: 'holiday',
        holidayName: holiday.name,
        holidayCategory: holiday.category,
      });
    }

    // 3. Weekend
    const user = await User.findById(req.user.id).select('weekendType');
    const weekendType = user?.weekendType || 'sunday';
    const day = getISTDay(today);
    const isWeekend =
      (weekendType === 'sunday' && day === 0) ||
      (weekendType === 'saturday_sunday' && (day === 0 || day === 6));

    if (isWeekend) {
      return res.status(200).json({ success: true, status: 'weekly-off' });
    }

    // 4. Leave
    const leave = await Leave.findOne({
      employee: req.user.id,
      startDate: { $lte: today },
      endDate: { $gte: today },
      status: 'approved',
    }).lean();

    if (leave) {
      return res.status(200).json({
        success: true,
        status: 'on-leave',
        leaveType: leave.type || leave.leaveType,
      });
    }

    // 5. Absent
    return res.status(200).json({ success: false, status: 'absent' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.getEmployeeAttendance = async (req, res) => {
  try {
    const { startDate, endDate, month, year } = req.query;
    const employeeId = req.params.employeeId;
    const tenantFilter = getTenantFilter(req);

    const user = await User.findOne({ _id: employeeId, ...tenantFilter }).select(
      'firstName lastName fullName email employeeId weekendType dateOfJoining createdAt'
    );

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'Employee not found',
      });
    }

    const weekendType = user.weekendType || 'sunday';

    // ── DOJ-safe logic ────────────────────────────────────────────────
    const doj = user.dateOfJoining
      ? moment(user.dateOfJoining).tz('Asia/Kolkata').startOf('day')
      : (user.createdAt ? moment(user.createdAt).tz('Asia/Kolkata').startOf('day') : moment(0));

    let start, end;
    if (startDate && endDate) {
      start = moment.tz(startDate, 'Asia/Kolkata').startOf('day');
      end = moment.tz(endDate, 'Asia/Kolkata').endOf('day');
    } else if (month && year) {
      start = moment
        .tz({ year: +year, month: +month - 1, day: 1 }, 'Asia/Kolkata')
        .startOf('day');
      end = moment(start).endOf('month');
    } else {
      start = moment.tz('Asia/Kolkata').startOf('month');
      end = moment(start).endOf('month');
    }

    start = moment.max(start, doj);

    if (start.isAfter(end, 'day')) {
      return res.status(200).json({
        success: true,
        count: 0,
        stats: {
          totalDays: 0,
          present: 0,
          absent: 0,
          halfDay: 0,
          onLeave: 0,
          holiday: 0,
          weeklyOff: 0,
          comboOff: 0,
          totalWorkHours: 0,
          lateCount: 0,
        },
        attendance: [],
        employee: {
          _id: user._id,
          firstName: user.firstName,
          lastName: user.lastName,
          fullName: user.fullName || `${user.firstName} ${user.lastName}`,
          email: user.email,
          employeeId: user.employeeId,
          weekendType: user.weekendType,
          dateOfJoining: user.dateOfJoining,
        },
      });
    }

    const startUTC = start.clone().utc().toDate();
    const endUTC = end.clone().utc().toDate();

    const [attendance, holidays, comboOffs, leaves] = await Promise.all([
      Attendance.find({
        employee: employeeId,
        date: { $gte: startUTC, $lte: endUTC },
      })
        .sort({ date: -1 })
        .lean(),
      Holiday.find({
        ...getTenantFilter(req),
        date: { $gte: startUTC, $lte: endUTC },
        isActive: true,
      }).lean(),
      ComboOff.find({
        employee: employeeId,
        date: { $gte: startUTC, $lte: endUTC },
        status: { $in: ['approved', 'used', 'earned'] },
      }).lean(),
      Leave.find({
        employee: employeeId,
        $or: [
          { startDate: { $lte: endUTC }, endDate: { $gte: startUTC } },
          { fromDate: { $lte: endUTC }, toDate: { $gte: startUTC } },
        ],
        status: 'approved',
      }).lean(),
    ]);

    const attendanceMap = new Map(
      attendance.map((a) => [
        moment(a.date).tz('Asia/Kolkata').format('YYYY-MM-DD'),
        a,
      ])
    );
    const holidayMap = new Map(
      holidays.map((h) => [
        moment(h.date).tz('Asia/Kolkata').format('YYYY-MM-DD'),
        h,
      ])
    );
    const comboOffMap = new Map(
      comboOffs.map((c) => [
        moment(c.date).tz('Asia/Kolkata').format('YYYY-MM-DD'),
        c,
      ])
    );

    const leaveMap = new Map();
    leaves.forEach((l) => {
      const sDate = l.startDate || l.fromDate;
      const eDate = l.endDate || l.toDate;
      if (!sDate || !eDate) return;
      let d = moment(sDate).tz('Asia/Kolkata').startOf('day');
      const last = moment(eDate).tz('Asia/Kolkata').startOf('day');
      while (d.isSameOrBefore(last, 'day')) {
        leaveMap.set(d.format('YYYY-MM-DD'), l);
        d.add(1, 'day');
      }
    });

    const today = moment.tz('Asia/Kolkata').startOf('day');
    const totalDays = [];
    let current = start.clone();

    while (
      current.isSameOrBefore(end, 'day') &&
      current.isSameOrBefore(today, 'day')
    ) {
      if (current.isBefore(doj, 'day')) {
        current.add(1, 'day');
        continue;
      }

      const dateKey = current.format('YYYY-MM-DD');
      const day = getISTDay(current);

      const record = attendanceMap.get(dateKey);
      const holiday = holidayMap.get(dateKey);
      const comboOff = comboOffMap.get(dateKey);
      const leave = leaveMap.get(dateKey);

      let isWeekend = false;
      if (weekendType === 'sunday') isWeekend = day === 0;
      else if (weekendType === 'saturday_sunday')
        isWeekend = day === 0 || day === 6;

      const hasRealPunch = !!(record && record.checkIn?.time);

      if (comboOff) {
        totalDays.push({
          date: current.toDate(),
          status: 'combo-off',
          comboOffStatus: comboOff.status,
          remarks: comboOff.remarks || null,
          approvedBy: comboOff.approvedBy || null,
          workHours: 0,
          checkIn: { time: null },
          checkOut: { time: null },
          isLate: false,
        });
      } else if (leave) {
        totalDays.push({
          date: current.toDate(),
          status: 'on-leave',
          leaveType: leave.type || leave.leaveType,
          workHours: 0,
          checkIn: { time: null },
          checkOut: { time: null },
          isLate: false,
        });
      } else if (hasRealPunch) {
        const isToday = current.isSame(today, 'day');
        const workHours = isToday
          ? getCurrentWorkHours(record)
          : record.checkOut?.time
            ? computeWorkHours(record.checkIn.time, record.checkOut.time)
            : record.workHours || 0;

        const {
          _id,
          employee,
          createdAt,
          updatedAt,
          __v,
          ...cleanRecord
        } = record;

        totalDays.push({
          ...cleanRecord,
          date: current.toDate(),
          workHours,
          holidayName: holiday?.name || null,
          holidayType: holiday?.type || null,
          isRestrictedHoliday: holiday?.category === 'Restricted',
          isWeeklyOffWork: isWeekend || false,
          checkInTimeFormatted: record.checkIn?.time
            ? formatISTTime(record.checkIn.time)
            : null,
          checkOutTimeFormatted: record.checkOut?.time
            ? formatISTTime(record.checkOut.time)
            : null,
        });
      } else if (holiday) {
        totalDays.push({
          date: current.toDate(),
          status: 'holiday',
          holidayName: holiday.name,
          holidayType: holiday.type,
          holidayCategory: holiday.category,
          workHours: 0,
          checkIn: { time: null },
          checkOut: { time: null },
          isLate: false,
        });
      } else if (isWeekend) {
        totalDays.push({
          date: current.toDate(),
          status: 'weekly-off',
          workHours: 0,
          checkIn: { time: null },
          checkOut: { time: null },
          isLate: false,
        });
      } else {
        totalDays.push({
          date: current.toDate(),
          status: 'absent',
          workHours: 0,
          checkIn: { time: null },
          checkOut: { time: null },
          isLate: false,
        });
      }

      current.add(1, 'day');
    }

    const stats = {
      totalDays: totalDays.length,
      present: totalDays.filter((a) => a.status === 'present').length,
      absent: totalDays.filter((a) => a.status === 'absent').length,
      halfDay: totalDays.filter((a) => a.status === 'half-day').length,
      onLeave: totalDays.filter((a) => a.status === 'on-leave').length,
      holiday: totalDays.filter((a) => a.status === 'holiday').length,
      weeklyOff: totalDays.filter((a) => a.status === 'weekly-off').length,
      comboOff: totalDays.filter((a) => a.status === 'combo-off').length,
      totalWorkHours: Number(
        totalDays.reduce((s, a) => s + (a.workHours || 0), 0).toFixed(2)
      ),
      lateCount: totalDays.filter((a) => a.isLate).length,
    };

    res.status(200).json({
      success: true,
      count: totalDays.length,
      stats,
      attendance: totalDays,
      employee: {
        _id: user._id,
        firstName: user.firstName,
        lastName: user.lastName,
        fullName: user.fullName || `${user.firstName} ${user.lastName}`,
        email: user.email,
        employeeId: user.employeeId,
        weekendType: user.weekendType,
        dateOfJoining: user.dateOfJoining,
      },
    });
  } catch (error) {
    console.error('Attendance fetch error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Export attendance data
// @route   GET /api/attendance/export
// @access  Private (HR, Admin)
exports.exportAttendance = async (req, res) => {
  try {
    const { department, startDate, endDate, format = 'json' } = req.query;
    const tenantFilter = getTenantFilter(req);
    const query = {
      ...tenantFilter,
      date: {
        $gte: moment.tz(startDate, 'Asia/Kolkata').startOf('day').toDate(),
        $lte: moment.tz(endDate, 'Asia/Kolkata').endOf('day').toDate(),
      },
    };
    if (department) {
      const employees = await User.find({ department, ...tenantFilter }).select('_id');
      query.employee = { $in: employees.map((e) => e._id) };
    }
    const attendance = await Attendance.find(query).populate('employee', 'firstName lastName employeeId');
    if (format === 'csv') {
      const csv = attendance.map((a) => ({
        employeeId: a.employee.employeeId,
        name: `${a.employee.firstName} ${a.employee.lastName}`,
        date: moment(a.date).format('YYYY-MM-DD'),
        checkIn: a.checkIn?.time ? formatISTTime(a.checkIn.time) : '',
        checkOut: a.checkOut?.time ? formatISTTime(a.checkOut.time) : '',
        workHours: a.workHours || 0,
        status: a.status,
        isLate: a.isLate,
      }));
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', 'attachment; filename=attendance.csv');
      res.status(200).json(csv); // Use a CSV library like `fast-csv` for actual file streaming
    } else {
      res.status(200).json({
        success: true,
        attendance: attendance.map((a) => ({
          ...a.toObject(),
          checkInTimeFormatted: formatISTTime(a.checkIn?.time),
          checkOutTimeFormatted: formatISTTime(a.checkOut?.time),
        })),
      });
    }
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.getTodayAllEmployeesAttendance = async (req, res) => {
  try {
    const today = getISTMidnight();
    const todayStart = moment().tz('Asia/Kolkata').startOf('day').toDate();
    const todayEnd = moment().tz('Asia/Kolkata').endOf('day').toDate();
    const { department } = req.query;
    const tenantFilter = getTenantFilter(req);

    const employeeQuery = {
      ...tenantFilter,
      isActive: true,
      role: { $in: NON_ADMIN_ROLES }
    };
    if (req.user && req.user.role === 'manager' && req.user.department) {
      employeeQuery.department = req.user.department;
    } else if (department) {
      employeeQuery.department = department;
    }

    const employees = await User.find(employeeQuery)
      .select('firstName lastName employeeId email department role weekendType')
      .populate('department', 'name')
      .lean();

    if (employees.length === 0) {
      return res.status(200).json({
        success: true,
        date: moment(today).tz('Asia/Kolkata').format('YYYY-MM-DD'),
        totalEmployees: 0,
        presentCount: 0,
        attendance: [],
      });
    }

    // Holiday — DO NOT early-return; use it as context
    const holiday = await Holiday.findOne({
      ...tenantFilter,
      date: { $gte: todayStart, $lte: todayEnd },
      isActive: true,
    }).lean();

    const employeeIds = employees.map((e) => e._id);

    const [attendanceRecords, leaves, comboOffs] = await Promise.all([
      Attendance.find({
        ...tenantFilter,
        date: { $gte: todayStart, $lte: todayEnd },
        employee: { $in: employeeIds },
      }).lean(),

      Leave.find({
        ...tenantFilter,
        employee: { $in: employeeIds },
        $or: [
          { startDate: { $lte: todayEnd }, endDate: { $gte: todayStart } },
          { fromDate: { $lte: todayEnd }, toDate: { $gte: todayStart } },
        ],
        status: 'approved',
      }).lean(),

      ComboOff.find({
        ...tenantFilter,
        employee: { $in: employeeIds },
        date: { $gte: todayStart, $lte: todayEnd },
        status: { $in: ['approved', 'used', 'earned'] },
      }).lean(),
    ]);

    const attendanceMap = new Map(
      attendanceRecords.map((r) => [r.employee.toString(), r])
    );
    const leaveMap = new Map(leaves.map((l) => [l.employee.toString(), l]));
    const comboOffMap = new Map(comboOffs.map((c) => [c.employee.toString(), c]));

    const todayAttendance = [];

    for (const employee of employees) {
      const empId = employee._id.toString();
      const record = attendanceMap.get(empId);
      const leave = leaveMap.get(empId);
      const comboOff = comboOffMap.get(empId);

      const weekendType = employee.weekendType || 'sunday';
      const day = getISTDay(today);
      const isWeekend =
        (weekendType === 'sunday' && day === 0) ||
        (weekendType === 'saturday_sunday' && (day === 0 || day === 6));

      const baseEmployee = {
        id: employee._id,
        employeeId: employee.employeeId,
        name: `${employee.firstName || ''} ${employee.lastName || ''}`.trim(),
        email: employee.email,
        department: employee.department?.name || 'N/A',
        role: employee.role,
      };

      // Priority: Combo Off → Leave → Attendance → Holiday → Weekend → Absent
      if (comboOff) {
        todayAttendance.push({
          employee: baseEmployee,
          status: 'combo-off',
          comboOffStatus: comboOff.status,
          remarks: comboOff.remarks || null,
          checkIn: null,
          checkOut: null,
          workHours: 0,
          isLate: false,
        });
      } else if (leave) {
        todayAttendance.push({
          employee: baseEmployee,
          status: 'on-leave',
          leaveType: leave.type || leave.leaveType,
          checkIn: null,
          checkOut: null,
          workHours: 0,
          isLate: false,
        });
      } else if (record && record.checkIn?.time) {
        // ✅ Real punch wins over holiday/weekend
        todayAttendance.push({
          employee: baseEmployee,
          status: record.status || 'present',
          checkIn: {
            time: formatISTTime(record.checkIn.time),
            rawTime: record.checkIn.time,
            location: record.checkIn.location,
            deviceInfo: record.checkIn.deviceInfo,
            punchedFrom: record.checkIn.punchedFrom,
            verificationMethod: record.checkIn.verificationMethod,
          },
          checkOut: record.checkOut?.time
            ? {
              time: formatISTTime(record.checkOut.time),
              rawTime: record.checkOut.time,
              location: record.checkOut.location,
              deviceInfo: record.checkOut.deviceInfo,
              punchedFrom: record.checkOut.punchedFrom,
              verificationMethod: record.checkOut.verificationMethod,
            }
            : null,
          workHours: getCurrentWorkHours(record),
          isLate: record.isLate || false,
          lateBy: record.lateBy || 0,
          isShortAttendance: record.isShortAttendance || false,
          shortByMinutes: record.shortByMinutes || 0,
          missedCheckout: record.missedCheckout || false,

          // Context badges
          holidayName: holiday?.name || null,
          holidayCategory: holiday?.category || null,
          isRestrictedHoliday: holiday?.category === 'Restricted',
          isWeeklyOffWork: isWeekend,
        });
      } else if (holiday) {
        todayAttendance.push({
          employee: baseEmployee,
          status: 'holiday',
          holidayName: holiday.name,
          holidayCategory: holiday.category,
          checkIn: null,
          checkOut: null,
          workHours: 0,
          isLate: false,
        });
      } else if (isWeekend) {
        todayAttendance.push({
          employee: baseEmployee,
          status: 'weekly-off',
          checkIn: null,
          checkOut: null,
          workHours: 0,
          isLate: false,
        });
      } else {
        todayAttendance.push({
          employee: baseEmployee,
          status: 'absent',
          checkIn: null,
          checkOut: null,
          workHours: 0,
          isLate: false,
        });
      }
    }

    const presentCount = todayAttendance.filter(a => a.status === 'present').length;
    const absentCount = todayAttendance.filter(a => a.status === 'absent').length;
    const onLeaveCount = todayAttendance.filter(a => a.status === 'on-leave').length;
    const weeklyOffCount = todayAttendance.filter(a => a.status === 'weekly-off').length;
    const comboOffCount = todayAttendance.filter(a => a.status === 'combo-off').length;
    const holidayCount = todayAttendance.filter(a => a.status === 'holiday').length;
    const lateCount = todayAttendance.filter(a => a.isLate).length;

    res.status(200).json({
      success: true,
      date: moment(today).tz('Asia/Kolkata').format('YYYY-MM-DD'),
      holiday: holiday ? { name: holiday.name, category: holiday.category } : null,
      totalEmployees: employees.length,
      presentCount,
      absentCount,
      onLeaveCount,
      weeklyOffCount,
      comboOffCount,
      holidayCount,
      lateCount,
      attendance: todayAttendance,
    });
  } catch (error) {
    console.error('Get today all employees attendance error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.getAllEmployeesAttendance = async (req, res) => {
  try {
    const { department, date } = req.query;

    let targetDate;
    if (date) {
      const parsed = moment.tz(date, 'YYYY-MM-DD', 'Asia/Kolkata');
      if (!parsed.isValid()) {
        return res.status(400).json({
          success: false,
          message: 'Invalid date format. Use YYYY-MM-DD',
        });
      }
      targetDate = parsed.startOf('day').toDate();
    } else {
      targetDate = getISTMidnight();
    }

    const startOfDay = moment(targetDate).tz('Asia/Kolkata').startOf('day').toDate();
    const endOfDay = moment(targetDate).tz('Asia/Kolkata').endOf('day').toDate();
    const tenantFilter = getTenantFilter(req);

    const employeeQuery = {
      ...tenantFilter,
      isActive: true,
      role: { $in: NON_ADMIN_ROLES }
    };
    if (req.user && req.user.role === 'manager' && req.user.department) {
      employeeQuery.department = req.user.department;
    } else if (department) {
      employeeQuery.department = department;
    }

    const employees = await User.find(employeeQuery)
      .select('firstName lastName employeeId email department role weekendType')
      .populate('department', 'name')
      .lean();

    if (employees.length === 0) {
      return res.status(200).json({
        success: true,
        date: moment(targetDate).tz('Asia/Kolkata').format('YYYY-MM-DD'),
        totalEmployees: 0,
        presentCount: 0,
        attendance: [],
      });
    }

    const employeeIds = employees.map((e) => e._id);

    // Holiday — no early return, treat as context
    const holiday = await Holiday.findOne({
      ...tenantFilter,
      date: { $gte: startOfDay, $lte: endOfDay },
      isActive: true,
    }).lean();

    const [attendanceRecords, leaves, comboOffs] = await Promise.all([
      Attendance.find({
        ...tenantFilter,
        date: { $gte: startOfDay, $lte: endOfDay },
        employee: { $in: employeeIds },
      }).lean(),

      Leave.find({
        ...tenantFilter,
        employee: { $in: employeeIds },
        $or: [
          { startDate: { $lte: endOfDay }, endDate: { $gte: startOfDay } },
          { fromDate: { $lte: endOfDay }, toDate: { $gte: startOfDay } },
        ],
        status: 'approved',
      }).lean(),

      ComboOff.find({
        ...tenantFilter,
        employee: { $in: employeeIds },
        date: { $gte: startOfDay, $lte: endOfDay },
        status: { $in: ['approved', 'used', 'earned'] },
      }).lean(),
    ]);

    const attendanceMap = new Map(
      attendanceRecords.map((r) => [r.employee.toString(), r])
    );
    const leaveMap = new Map(leaves.map((l) => [l.employee.toString(), l]));
    const comboOffMap = new Map(comboOffs.map((c) => [c.employee.toString(), c]));

    const dayIST = getISTDay(targetDate);
    const isToday =
      moment(targetDate).tz('Asia/Kolkata').format('YYYY-MM-DD') ===
      moment().tz('Asia/Kolkata').format('YYYY-MM-DD');

    const attendanceList = employees.map((employee) => {
      const empId = employee._id.toString();
      const record = attendanceMap.get(empId);
      const leave = leaveMap.get(empId);
      const comboOff = comboOffMap.get(empId);

      const weekendType = employee.weekendType || 'sunday';
      const isWeekend =
        (weekendType === 'sunday' && dayIST === 0) ||
        (weekendType === 'saturday_sunday' && (dayIST === 0 || dayIST === 6));

      const baseEmployee = {
        id: employee._id,
        employeeId: employee.employeeId,
        name: `${employee.firstName || ''} ${employee.lastName || ''}`.trim(),
        email: employee.email,
        department: employee.department?.name || 'N/A',
        role: employee.role,
      };

      // Priority: Combo Off → Leave → Attendance → Holiday → Weekend → Absent
      if (comboOff) {
        return {
          employee: baseEmployee,
          status: 'combo-off',
          comboOffStatus: comboOff.status,
          remarks: comboOff.remarks || null,
          checkIn: null,
          checkOut: null,
          workHours: 0,
          isLate: false,
        };
      }

      if (leave) {
        return {
          employee: baseEmployee,
          status: 'on-leave',
          leaveType: leave.type || leave.leaveType,
          checkIn: null,
          checkOut: null,
          workHours: 0,
          isLate: false,
        };
      }

      if (record && record.checkIn?.time) {
        // ✅ Real punch wins
        const workHours = isToday
          ? getCurrentWorkHours(record)
          : (record.checkOut?.time
            ? computeWorkHours(record.checkIn.time, record.checkOut.time)
            : record.workHours || 0);

        const missedCheckout = !isToday && !record.checkOut?.time;

        return {
          employee: baseEmployee,
          status: record.status || 'present',
          checkIn: {
            time: formatISTTime(record.checkIn.time),
            rawTime: record.checkIn.time,
            location: record.checkIn.location,
            deviceInfo: record.checkIn.deviceInfo,
            punchedFrom: record.checkIn.punchedFrom,
            verificationMethod: record.checkIn.verificationMethod,
            isGpsBypassed: record.checkIn.isGpsBypassed,
          },
          checkOut: record.checkOut?.time
            ? {
              time: formatISTTime(record.checkOut.time),
              rawTime: record.checkOut.time,
              location: record.checkOut.location,
              deviceInfo: record.checkOut.deviceInfo,
              punchedFrom: record.checkOut.punchedFrom,
              verificationMethod: record.checkOut.verificationMethod,
              isGpsBypassed: record.checkOut.isGpsBypassed,
            }
            : null,
          workHours,
          missedCheckout,
          isLate: record.isLate || false,
          lateBy: record.lateBy || 0,
          isShortAttendance: record.isShortAttendance || false,
          shortByMinutes: record.shortByMinutes || 0,

          // Context badges
          holidayName: holiday?.name || null,
          holidayCategory: holiday?.category || null,
          isRestrictedHoliday: holiday?.category === 'Restricted',
          isWeeklyOffWork: isWeekend,
        };
      }

      if (holiday) {
        return {
          employee: baseEmployee,
          status: 'holiday',
          holidayName: holiday.name,
          holidayCategory: holiday.category,
          checkIn: null,
          checkOut: null,
          workHours: 0,
          isLate: false,
        };
      }

      if (isWeekend) {
        return {
          employee: baseEmployee,
          status: 'weekly-off',
          checkIn: null,
          checkOut: null,
          workHours: 0,
          isLate: false,
        };
      }

      return {
        employee: baseEmployee,
        status: 'absent',
        checkIn: null,
        checkOut: null,
        workHours: 0,
        isLate: false,
      };
    });

    const stats = {
      totalEmployees: employees.length,
      presentCount: attendanceList.filter((a) => a.status === 'present').length,
      absentCount: attendanceList.filter((a) => a.status === 'absent').length,
      onLeaveCount: attendanceList.filter((a) => a.status === 'on-leave').length,
      weeklyOffCount: attendanceList.filter((a) => a.status === 'weekly-off').length,
      comboOffCount: attendanceList.filter((a) => a.status === 'combo-off').length,
      holidayCount: attendanceList.filter((a) => a.status === 'holiday').length,
      lateCount: attendanceList.filter((a) => a.isLate).length,
    };

    res.status(200).json({
      success: true,
      date: moment(targetDate).tz('Asia/Kolkata').format('YYYY-MM-DD'),
      holiday: holiday ? { name: holiday.name, category: holiday.category } : null,
      ...stats,
      attendance: attendanceList,
    });
  } catch (error) {
    console.error('Get employees attendance error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};


// ─────────────────────────────────────────────────────────────────────────────
// @desc  Get work-hours data for a chart (daily totals)
// @route GET /api/attendance/work-hours-chart
// @access Private (any logged-in user – shows only own data)
// ─────────────────────────────────────────────────────────────────────────────
exports.getEmployeeWorkHoursChart = async (req, res) => {
  try {
    const employeeId = req.user.id;

    // ── Optional query params ─────────────────────────────────────────────
    const { startDate, endDate, month, year } = req.query;

    // Build the date range (IST)
    let start, end;
    const tz = 'Asia/Kolkata';

    if (startDate && endDate) {
      start = moment.tz(startDate, tz).startOf('day');
      end = moment.tz(endDate, tz).endOf('day');
    } else if (month && year) {
      start = moment.tz({ year: +year, month: +month - 1, day: 1 }, tz).startOf('day');
      end = moment(start).endOf('month');
    } else {
      // default = current month
      start = moment.tz(tz).startOf('month');
      end = moment.tz(tz).endOf('month');
    }

    const startUTC = start.clone().utc().toDate();
    const endUTC = end.clone().utc().toDate();

    // ── Pull only the fields we need ─────────────────────────────────────
    const records = await Attendance.find({
      employee: employeeId,
      date: { $gte: startUTC, $lte: endUTC },
      status: 'present',                 // only days where user actually worked
    })
      .select('date workHours')
      .sort({ date: 1 })
      .lean();

    // ── Build a map: dateString → workHours ───────────────────────────────
    const dataMap = new Map();
    records.forEach(r => {
      const key = moment(r.date).tz(tz).format('YYYY-MM-DD');
      dataMap.set(key, parseFloat(r.workHours) || 0);
    });

    // ── Fill missing days with 0 (so the chart has a continuous line) ─────
    const chartData = [];
    let cur = start.clone();

    while (cur.isSameOrBefore(end, 'day')) {
      const key = cur.format('YYYY-MM-DD');
      chartData.push({
        date: key,
        label: cur.format('DD MMM'),          // e.g. "13 Nov"
        day: cur.format('ddd'),             // Mon, Tue…
        workHours: dataMap.get(key) ?? 0,
      });
      cur.add(1, 'day');
    }

    // ── Optional summary ─────────────────────────────────────────────────
    const totalHours = chartData.reduce((s, d) => s + d.workHours, 0);
    const avgHours = chartData.length ? (totalHours / chartData.length).toFixed(2) : '0';

    res.status(200).json({
      success: true,
      period: {
        from: start.format('YYYY-MM-DD'),
        to: end.format('YYYY-MM-DD'),
      },
      summary: {
        totalWorkHours: +totalHours.toFixed(2),
        averageDaily: +avgHours,
        workingDays: records.length,
      },
      chart: chartData,          // <-- plug straight into Chart.js
    });
  } catch (error) {
    console.error('Work-hours chart error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// @desc  Get work-hours data for a chart (daily totals)
// @route GET /api/attendance/work-hours-chart
// @access Private (logged-in user → own data)
// ─────────────────────────────────────────────────────────────────────────────
exports.getWorkHoursChartMonthly = async (req, res) => {
  try {
    const employeeId = req.user.id;
    const tz = 'Asia/Kolkata';

    // ── 1. Build date range (default = current month in IST) ─────────────
    let start, end;

    const { startDate, endDate, month, year } = req.query;

    if (startDate && endDate) {
      // Custom range
      start = moment.tz(startDate, tz).startOf('day');
      end = moment.tz(endDate, tz).endOf('day');
    } else if (month && year) {
      // Specific month/year
      start = moment.tz({ year: +year, month: +month - 1, day: 1 }, tz).startOf('day');
      end = moment(start).endOf('month');
    } else {
      // DEFAULT: current month in IST
      const now = moment.tz(tz);
      start = now.clone().startOf('month');
      end = now.clone().endOf('month');
    }

    const startUTC = start.clone().utc().toDate();
    const endUTC = end.clone().utc().toDate();

    // ── 2. Fetch attendance (only present days) ─────────────────────────
    const records = await Attendance.find({
      employee: employeeId,
      date: { $gte: startUTC, $lte: endUTC },
      status: 'present',
    })
      .select('date workHours')
      .sort({ date: 1 })
      .lean();

    // ── 3. Map: dateString → workHours ───────────────────────────────────
    const dataMap = new Map();
    records.forEach(r => {
      const key = moment(r.date).tz(tz).format('YYYY-MM-DD');
      dataMap.set(key, parseFloat(r.workHours) || 0);
    });

    // ── 4. Build continuous daily array (fill 0 for missing days) ───────
    const chartData = [];
    let cur = start.clone();

    while (cur.isSameOrBefore(end, 'day')) {
      const key = cur.format('YYYY-MM-DD');
      chartData.push({
        date: key,
        label: cur.format('DD MMM'),   // 01 Nov, 02 Nov...
        day: cur.format('ddd'),        // Mon, Tue...
        workHours: dataMap.get(key) ?? 0,
      });
      cur.add(1, 'day');
    }

    // ── 5. Summary ───────────────────────────────────────────────────────
    const totalHours = chartData.reduce((s, d) => s + d.workHours, 0);
    const avgHours = chartData.length ? (totalHours / chartData.filter(d => d.workHours > 0).length || 1).toFixed(2) : '0';

    // ── 6. Response ──────────────────────────────────────────────────────
    res.status(200).json({
      success: true,
      period: {
        from: start.format('YYYY-MM-DD'),
        to: end.format('YYYY-MM-DD'),
        display: start.format('MMM YYYY'), // e.g. "Nov 2025"
      },
      summary: {
        totalWorkHours: +totalHours.toFixed(2),
        averageDaily: +avgHours,
        workingDays: records.length,
      },
      chart: chartData,
    });

  } catch (error) {
    console.error('Work-hours chart error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Export Monthly Attendance Report (FULL HR VERSION - FIXED)
// @route   GET /api/attendance/export-monthly?month=12&year=2025&format=xlsx
// @access  Private (hr, superadmin)
exports.exportMonthlyAttendanceExcel = async (req, res) => {
  try {
    const { month, year, format = "xlsx", department } = req.query;

    // ── Resolve selected month/year ─────────────────────────────────────
    const now = nowIST();
    const today = now.clone().startOf("day"); // ✅ fixes `today is not defined`

    const selectedMonth = month ? parseInt(month, 10) : now.month() + 1;
    const selectedYear = year ? parseInt(year, 10) : now.year();

    if (
      !Number.isInteger(selectedMonth) ||
      selectedMonth < 1 ||
      selectedMonth > 12
    ) {
      return res.status(400).json({ success: false, message: "Invalid month" });
    }
    if (!Number.isInteger(selectedYear) || selectedYear < 1970) {
      return res.status(400).json({ success: false, message: "Invalid year" });
    }

    // ── Month boundaries (IST-aware) ────────────────────────────────────
    const startDate = moment.tz(
      getMonthStart(selectedYear, selectedMonth),
      TIMEZONE
    );
    const endDate = moment.tz(
      getMonthEnd(selectedYear, selectedMonth),
      TIMEZONE
    );

    // ── Employees ───────────────────────────────────────────────────────
    const tenantFilter = getTenantFilter(req);
    const employeeQuery = {
      ...tenantFilter,
      isActive: true,
      role: { $nin: ["admin", "superadmin"] },
    };
    if (req.user && req.user.role === "manager" && req.user.department) {
      employeeQuery.department = req.user.department;
    } else if (department) {
      employeeQuery.department = department;
    }
    if (req.query.employeeId) {
      employeeQuery._id = req.query.employeeId;
    }

    const employees = await User.find(employeeQuery)
      .select(
        "firstName lastName employeeId email department designation weekendType role dateOfJoining"
      )
      .populate("department", "name")
      .lean();

    if (employees.length === 0) {
      return res
        .status(404)
        .json({ success: false, message: "No employees found" });
    }

    const employeeIds = employees.map((e) => e._id);

    // ── Fetch related data ──────────────────────────────────────────────
    const [attendances, holidays, comboOffs, leaves] = await Promise.all([
      Attendance.find({
        ...tenantFilter,
        employee: { $in: employeeIds },
        date: { $gte: startDate.toDate(), $lte: endDate.toDate() },
      }).lean(),
      Holiday.find({
        ...tenantFilter,
        date: { $gte: startDate.toDate(), $lte: endDate.toDate() },
        isActive: true,
      }).lean(),
      ComboOff.find({
        ...tenantFilter,
        employee: { $in: employeeIds },
        date: { $gte: startDate.toDate(), $lte: endDate.toDate() },
        status: { $in: ["approved", "earned", "used"] },
      }).lean(),
      Leave.find({
        ...tenantFilter,
        employee: { $in: employeeIds },
        $or: [
          { startDate: { $lte: endDate.toDate() }, endDate: { $gte: startDate.toDate() } },
          { fromDate: { $lte: endDate.toDate() }, toDate: { $gte: startDate.toDate() } },
        ],
        status: "approved",
      }).lean(),
    ]);

    // ── Lookup maps ─────────────────────────────────────────────────────
    // Store the full holiday object so we can read name + type + category.
    const holidayMap = new Map(
      holidays.map((h) => [getISTDateString(h.date), h])
    );

    const comboOffMap = new Map(
      comboOffs.map((c) => [
        c.employee.toString() + "-" + getISTDateString(c.date),
        true,
      ])
    );

    const leaveMap = new Map();
    leaves.forEach((leave) => {
      const sDate = leave.startDate || leave.fromDate;
      const eDate = leave.endDate || leave.toDate;
      if (!sDate || !eDate) return;
      let current = moment(sDate).tz(TIMEZONE).startOf("day");
      const end = moment(eDate).tz(TIMEZONE).startOf("day");
      while (current.isSameOrBefore(end, "day")) {
        const key = leave.employee.toString() + "-" + current.format("YYYY-MM-DD");
        leaveMap.set(key, {
          type: leave.type || leave.leaveType,
          duration: leave.leaveDuration || leave.duration || "full",
          halfDayType: leave.halfDayType,
        });
        current.add(1, "day");
      }
    });

    const attendanceMap = new Map();
    attendances.forEach((a) => {
      const key = a.employee.toString() + "-" + getISTDateString(a.date);
      attendanceMap.set(key, a);
    });

    // ── Build rows ──────────────────────────────────────────────────────
    const daysInMonth = startDate.daysInMonth();
    const dayKeys = Array.from({ length: daysInMonth }, (_, i) =>
      String(i + 1).padStart(2, "0")
    );
    const rows = [];

    for (const emp of employees) {
      const weekendType = emp.weekendType || "sunday";
      const empDoj = emp.dateOfJoining
        ? moment(emp.dateOfJoining).tz(TIMEZONE).startOf("day")
        : startDate.clone();

      let present = 0;
      let absent = 0;
      let onLeave = 0;
      let halfDays = 0;
      let lateCount = 0;
      let totalLateMins = 0;
      let shortCount = 0;
      let totalShortMins = 0;
      let totalHours = 0;
      let overtimeHours = 0;
      let firstCheckIn = null;
      let lastCheckOut = null;
      let weeklyOffs = 0;
      let holidaysCount = 0;
      let comboOffUsed = 0;
      const dayStatuses = {};
      dayKeys.forEach((dk) => {
        dayStatuses[dk] = "-";
      });

      let current = startDate.clone();
      while (current.isSameOrBefore(endDate, "day")) {
        const dayKey = String(current.date()).padStart(2, "0");
        // Skip days before joining
        if (current.isBefore(empDoj, "day")) {
          dayStatuses[dayKey] = "-";
          current.add(1, "day");
          continue;
        }

        const dateStr = current.format("YYYY-MM-DD");
        const day = getISTDay(current.toDate());
        const key = emp._id.toString() + "-" + dateStr;

        const isWeekend =
          (weekendType === "sunday" && day === 0) ||
          (weekendType === "saturday_sunday" && (day === 0 || day === 6));

        const holiday = holidayMap.get(dateStr); // full object | undefined
        const isHoliday = !!holiday;
        const isComboOff = comboOffMap.has(key);
        const leaveData = leaveMap.get(key);
        const record = attendanceMap.get(key);

        // Counters for non-working contexts
        if (isWeekend) weeklyOffs++;
        if (isHoliday) holidaysCount++;
        if (isComboOff) comboOffUsed++;

        const hasRealPunch = !!record?.checkIn?.time;
        const isFutureDay = current.isAfter(today, "day");

        if (isComboOff || isHoliday || isWeekend) {
          // Real punch on an off/holiday/combo day → counts as present (worked).
          if (hasRealPunch) {
            present++;
            dayStatuses[dayKey] = "P";
            const workHours = record.checkOut?.time
              ? computeWorkHours(record.checkIn.time, record.checkOut.time)
              : getCurrentWorkHours(record);
            totalHours += workHours;

            const inT = moment(record.checkIn.time).tz(TIMEZONE);
            if (!firstCheckIn || inT.isBefore(firstCheckIn)) {
              firstCheckIn = inT.toDate();
            }
            if (record.checkOut?.time) {
              const outT = moment(record.checkOut.time).tz(TIMEZONE);
              if (!lastCheckOut || outT.isAfter(lastCheckOut)) {
                lastCheckOut = outT.toDate();
              }
            }
          } else if (isComboOff) {
            dayStatuses[dayKey] = "C";
          } else if (isHoliday) {
            dayStatuses[dayKey] = "PH";
          } else {
            dayStatuses[dayKey] = "W";
          }
        } else if (leaveData) {
          if (leaveData.duration === "half") {
            onLeave += 0.5;
            halfDays++;
            dayStatuses[dayKey] = "H";
          } else {
            onLeave += 1;
            dayStatuses[dayKey] = "L";
          }
        } else if (hasRealPunch) {
          // Normal working day, real punch
          present++;
          dayStatuses[dayKey] = record?.status === "half-day" ? "H" : "P";

          const isToday = current.isSame(today, "day");

          let workHours = Number(record.workHours || 0);
          if (isToday) {
            workHours = getCurrentWorkHours(record);
          } else if (record.checkIn?.time && record.checkOut?.time) {
            workHours = computeWorkHours(record.checkIn.time, record.checkOut.time);
          }
          totalHours += workHours;

          // Late / short attendance — adjust field names to your schema
          if (record.isLate) {
            lateCount++;
            totalLateMins += Number(record.lateBy || 0);
          }
          if (record.isShortAttendance) {
            shortCount++;
            totalShortMins += Number(record.shortByMinutes || 0);
          }
          if (record.overtimeHours) {
            overtimeHours += Number(record.overtimeHours || 0);
          }

          const inT = moment(record.checkIn.time).tz(TIMEZONE);
          if (!firstCheckIn || inT.isBefore(firstCheckIn)) {
            firstCheckIn = inT.toDate();
          }
          if (record.checkOut?.time) {
            const outT = moment(record.checkOut.time).tz(TIMEZONE);
            if (!lastCheckOut || outT.isAfter(lastCheckOut)) {
              lastCheckOut = outT.toDate();
            }
          }
        } else if (isFutureDay) {
          dayStatuses[dayKey] = "-";
        } else {
          absent++;
          dayStatuses[dayKey] = "A";
        }

        current.add(1, "day");
      }

      const workableDays = present + absent + onLeave;
      const attendancePercent =
        workableDays > 0
          ? (((present + halfDays * 0.5) / workableDays) * 100).toFixed(2)
          : "0.00";

      rows.push({
        "Emp ID": emp.employeeId || "-",
        "Employee Name": `${emp.firstName || ""} ${emp.lastName || ""}`.trim(),
        Department: emp.department?.name || "N/A",
        Designation: emp.designation || "N/A",
        Email: emp.email || "-",
        Month: startDate.format("MMMM YYYY"),
        "Total Days": startDate.daysInMonth(),
        "Working Days": workableDays.toFixed(1),
        Present: present,
        "Half Days": halfDays,
        Absent: absent,
        "On Leave":
          onLeave % 1 === 0 ? onLeave : parseFloat(onLeave.toFixed(1)),
        "Weekly Offs": weeklyOffs,
        Holidays: holidaysCount,
        "Combo Off Used": comboOffUsed,
        "Late Arrivals": lateCount,
        "Late By (Mins)": totalLateMins,
        "Short Attendance": shortCount,
        "Short By (Mins)": totalShortMins,
        "Total Work Hours": totalHours.toFixed(2),
        "Avg Hours/Present Day":
          present > 0 ? (totalHours / present).toFixed(2) : "0.00",
        "Overtime Hours": overtimeHours.toFixed(2),
        "First Check-in": firstCheckIn
          ? moment(firstCheckIn).tz(TIMEZONE).format("DD MMM, hh:mm A")
          : "-",
        "Last Check-out": lastCheckOut
          ? moment(lastCheckOut).tz(TIMEZONE).format("DD MMM, hh:mm A")
          : "-",
        "Attendance %": attendancePercent + "%",
        ...dayStatuses,
      });
    }

    rows.sort((a, b) => a["Employee Name"].localeCompare(b["Employee Name"]));

    // ── Workbook ────────────────────────────────────────────────────────
    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet(
      `Attendance - ${startDate.format("MMM YYYY")}`
    );

    const summaryHeaders = [
      "Emp ID",
      "Employee Name",
      "Department",
      "Designation",
      "Email",
      "Month",
      "Total Days",
      "Working Days",
      "Present",
      "Half Days",
      "Absent",
      "On Leave",
      "Weekly Offs",
      "Holidays",
      "Combo Off Used",
      "Late Arrivals",
      "Late By (Mins)",
      "Short Attendance",
      "Short By (Mins)",
      "Total Work Hours",
      "Avg Hours/Present Day",
      "Overtime Hours",
      "First Check-in",
      "Last Check-out",
      "Attendance %",
    ];
    const headers = [...summaryHeaders, ...dayKeys];
    const colCount = headers.length;
    const wideCols = ["Employee Name", "Email", "First Check-in", "Last Check-out"];
    const dayKeySet = new Set(dayKeys);

    // Define columns with keys FIRST — rows are then added by key, not by position
    worksheet.columns = headers.map((key) => ({
      header: key,
      key,
      width: dayKeySet.has(key) ? 4.8 : wideCols.includes(key) ? 28 : 18,
    }));

    // ── Row 1: Title + Row 2: Legend (merged across all columns) ───────
    worksheet.insertRow(1, []); // push auto-generated header down to row 2
    worksheet.insertRow(2, []); // push auto-generated header down to row 3
    worksheet.mergeCells(1, 1, 1, colCount);
    const titleCell = worksheet.getCell(1, 1);
    titleCell.value = `Monthly Attendance Report - ${startDate.format("MMMM YYYY")}`;
    titleCell.font = { bold: true, size: 18, color: { argb: "FF1E40AF" } };
    titleCell.alignment = { horizontal: "center", vertical: "middle" };
    worksheet.getRow(1).height = 30;

    worksheet.mergeCells(2, 1, 2, colCount);
    const legendCell = worksheet.getCell(2, 1);
    legendCell.value =
      "Legend:  P = Present (Green)  |  A = Absent (Red)  |  H = Half Day  |  L = On Leave  |  W = Weekly Off  |  PH = Holiday  |  C = Combo Off  |  - = Future / Pre-Joining";
    legendCell.font = { size: 10, italic: true, color: { argb: "FF475569" } };
    legendCell.alignment = { horizontal: "center", vertical: "middle" };
    legendCell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FFF8FAFC" },
    };
    worksheet.getRow(2).height = 20;

    // ── Row 3: Style the auto-generated header row (from `worksheet.columns`) ──
    const headerRow = worksheet.getRow(3);
    headerRow.height = 24;
    headerRow.eachCell({ includeEmpty: true }, (cell) => {
      cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
      cell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FF1E40AF" },
        bgColor: { argb: "FF1E40AF" }, // explicit bgColor avoids blank-fill rendering in some viewers
      };
      cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
      cell.border = {
        top: { style: "thin", color: { argb: "FF1E40AF" } },
        left: { style: "thin", color: { argb: "FF1E40AF" } },
        bottom: { style: "thin", color: { argb: "FF1E40AF" } },
        right: { style: "thin", color: { argb: "FF1E40AF" } },
      };
    });

    // ── Rows 4+: Data — add in exact `headers` order and style day-wise badges ──
    rows.forEach((row) => {
      const addedRow = worksheet.addRow(headers.map((h) => row[h]));
      addedRow.height = 22;
      for (let c = 1; c <= colCount; c++) {
        if (!dayKeySet.has(headers[c - 1])) continue;
        const cell = addedRow.getCell(c);
        const code = String(cell.value || "-").trim();
        cell.alignment = { horizontal: "center", vertical: "middle" };
        cell.border = {
          top: { style: "thin", color: { argb: "FFFFFFFF" } },
          left: { style: "thin", color: { argb: "FFFFFFFF" } },
          bottom: { style: "thin", color: { argb: "FFFFFFFF" } },
          right: { style: "thin", color: { argb: "FFFFFFFF" } },
        };
        if (code === "P") {
          cell.fill = {
            type: "gradient",
            gradient: "angle",
            degree: 90,
            stops: [
              { position: 0, color: { argb: "FF22C55E" } },
              { position: 1, color: { argb: "FF15803D" } },
            ],
          };
          cell.font = { bold: true, size: 10, color: { argb: "FFFFFFFF" } };
        } else if (code === "A") {
          cell.fill = {
            type: "gradient",
            gradient: "angle",
            degree: 90,
            stops: [
              { position: 0, color: { argb: "FFEF4444" } },
              { position: 1, color: { argb: "FFB91C1C" } },
            ],
          };
          cell.font = { bold: true, size: 10, color: { argb: "FFFFFFFF" } };
        } else if (code === "H") {
          cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFEF3C7" } };
          cell.font = { bold: true, size: 9.5, color: { argb: "FF000000" } };
        } else if (code === "L") {
          cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFDBEAFE" } };
          cell.font = { bold: true, size: 9.5, color: { argb: "FF000000" } };
        } else if (code === "PH") {
          cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF3E8FF" } };
          cell.font = { bold: true, size: 9, color: { argb: "FF000000" } };
        } else if (code === "C") {
          cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFCCFBF1" } };
          cell.font = { bold: true, size: 9.5, color: { argb: "FF000000" } };
        } else if (code === "W") {
          cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE2E8F0" } };
          cell.font = { bold: true, size: 9.5, color: { argb: "FF000000" } };
        } else {
          cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF1F5F9" } };
          cell.font = { bold: true, size: 9.5, color: { argb: "FF000000" } };
        }
      }
    });

    // Freeze title + legend + header rows
    worksheet.views = [{ state: "frozen", ySplit: 3 }];
    // ── Output ──────────────────────────────────────────────────────────
    const empSuffix = req.query.employeeId && employees.length === 1
      ? `_${employees[0].employeeId || employees[0].firstName}`
      : "";
    const fileName = `Attendance_Report${empSuffix}_${selectedMonth}_${selectedYear}.${format === "csv" ? "csv" : "xlsx"
      }`;

    res.setHeader(
      "Content-Type",
      format === "csv"
        ? "text/csv"
        : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );
    res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);

    if (format === "csv") {
      await workbook.csv.write(res);
    } else {
      await workbook.xlsx.write(res);
    }
    res.end();
  } catch (error) {
    console.error("Export Error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};


// controllers/attendanceController.js

// @desc    Export single employee attendance — monthly OR yearly
// @route   GET /api/attendance/export-employee/:employeeId
// @query   period=monthly|yearly  (default: monthly)
//          monthly: month=1..12, year=YYYY
//          yearly : year=YYYY
//          format=xlsx|csv  (default: xlsx)
// @access  Private (HR, Admin)
exports.exportEmployeeAttendanceExcel = async (req, res) => {
  try {
    const { employeeId } = req.params;
    const {
      period = 'monthly',
      month,
      year,
      format = 'xlsx',
    } = req.query;

    if (!['monthly', 'yearly'].includes(period)) {
      return res
        .status(400)
        .json({ success: false, message: "period must be 'monthly' or 'yearly'" });
    }

    // ── 1. Resolve employee ─────────────────────────────────────────────
    const tenantFilter = getTenantFilter(req);
    const employee = await User.findOne({ _id: employeeId, ...tenantFilter })
      .select(
        'firstName lastName employeeId email department designation weekendType role dateOfJoining isActive'
      )
      .populate('department', 'name')
      .lean();

    if (!employee) {
      return res
        .status(404)
        .json({ success: false, message: 'Employee not found' });
    }

    // ── 2. Resolve date window ──────────────────────────────────────────
    const now = nowIST();
    const today = now.clone().startOf('day');
    const selectedYear = year ? parseInt(year, 10) : now.year();

    if (!Number.isInteger(selectedYear) || selectedYear < 1970) {
      return res.status(400).json({ success: false, message: 'Invalid year' });
    }

    let rangeStart, rangeEnd, selectedMonth = null;

    if (period === 'monthly') {
      selectedMonth = month ? parseInt(month, 10) : now.month() + 1;
      if (
        !Number.isInteger(selectedMonth) ||
        selectedMonth < 1 ||
        selectedMonth > 12
      ) {
        return res
          .status(400)
          .json({ success: false, message: 'Invalid month' });
      }
      rangeStart = moment.tz(
        getMonthStart(selectedYear, selectedMonth),
        TIMEZONE
      );
      rangeEnd = moment.tz(
        getMonthEnd(selectedYear, selectedMonth),
        TIMEZONE
      );
    } else {
      // yearly
      rangeStart = moment.tz(
        { year: selectedYear, month: 0, day: 1 },
        TIMEZONE
      ).startOf('day');
      rangeEnd = moment
        .tz({ year: selectedYear, month: 11, day: 31 }, TIMEZONE)
        .endOf('day');
    }

    // ── 3. Fetch this employee's related data (one range query) ─────────
    const [attendances, holidays, comboOffs, leaves] = await Promise.all([
      Attendance.find({
        employee: employee._id,
        date: { $gte: rangeStart.toDate(), $lte: rangeEnd.toDate() },
      })
        .sort({ date: 1 })
        .lean(),

      Holiday.find({
        ...tenantFilter,
        date: { $gte: rangeStart.toDate(), $lte: rangeEnd.toDate() },
        isActive: true,
      }).lean(),

      ComboOff.find({
        employee: employee._id,
        date: { $gte: rangeStart.toDate(), $lte: rangeEnd.toDate() },
        status: { $in: ['approved', 'earned', 'used'] },
      }).lean(),

      Leave.find({
        employee: employee._id,
        startDate: { $lte: rangeEnd.toDate() },
        endDate: { $gte: rangeStart.toDate() },
        status: 'approved',
      }).lean(),
    ]);

    // ── 4. Lookup maps (shared for both modes) ──────────────────────────
    const holidayMap = new Map(
      holidays.map((h) => [getISTDateString(h.date), h])
    );

    const comboOffMap = new Map(
      comboOffs.map((c) => [getISTDateString(c.date), true])
    );

    const leaveMap = new Map();
    leaves.forEach((leave) => {
      let cur = moment(leave.startDate).tz(TIMEZONE).startOf('day');
      const end = moment(leave.endDate).tz(TIMEZONE).startOf('day');
      while (cur.isSameOrBefore(end, 'day')) {
        leaveMap.set(cur.format('YYYY-MM-DD'), {
          type: leave.type || leave.leaveType,
          duration: leave.leaveDuration || leave.duration || 'full',
          halfDayType: leave.halfDayType,
        });
        cur.add(1, 'day');
      }
    });

    const attendanceMap = new Map(
      attendances.map((a) => [getISTDateString(a.date), a])
    );

    // ── 5. Per-day builder (used by both modes) ─────────────────────────
    const weekendType = employee.weekendType || 'sunday';
    const empDoj = employee.dateOfJoining
      ? moment(employee.dateOfJoining).tz(TIMEZONE).startOf('day')
      : rangeStart.clone();

    /**
     * Builds rows for the [from,to] window.
     * Returns { dayRows, counters } — counters already respect DOJ skip.
     */
    const buildRange = (from, to) => {
      const dayRows = [];
      const counters = {
        present: 0,
        absent: 0,
        onLeave: 0,
        halfDays: 0,
        lateCount: 0,
        totalLateMins: 0,
        shortCount: 0,
        totalShortMins: 0,
        totalHours: 0,
        overtimeHours: 0,
        weeklyOffs: 0,
        holidaysCount: 0,
        comboOffUsed: 0,
        missedCheckouts: 0,
        firstCheckIn: null,
        lastCheckOut: null,
        workableDays: 0,
      };

      let current = from.clone();
      while (current.isSameOrBefore(to, 'day')) {
        if (current.isBefore(empDoj, 'day')) {
          current.add(1, 'day');
          continue;
        }

        const dateStr = current.format('YYYY-MM-DD');
        const day = getISTDay(current.toDate());

        const isWeekend =
          (weekendType === 'sunday' && day === 0) ||
          (weekendType === 'saturday_sunday' && (day === 0 || day === 6));

        const holiday = holidayMap.get(dateStr);
        const isHoliday = !!holiday;
        const isComboOff = comboOffMap.get(dateStr);
        const leaveData = leaveMap.get(dateStr);
        const record = attendanceMap.get(dateStr);
        const hasRealPunch = !!record?.checkIn?.time;

        if (isWeekend) counters.weeklyOffs++;
        if (isHoliday) counters.holidaysCount++;
        if (isComboOff) counters.comboOffUsed++;

        let status = 'absent';
        let checkInStr = '-';
        let checkOutStr = '-';
        let workHours = 0;
        let lateMins = 0;
        let shortMins = 0;
        let remarks = '';

        if (hasRealPunch) {
          status = record.status || 'present';
          counters.present++;

          const isToday = current.isSame(today, 'day');

          workHours = Number(record.workHours || 0);
          if (isToday) {
            workHours = getCurrentWorkHours(record);
          } else if (record.checkIn?.time && record.checkOut?.time) {
            workHours = computeWorkHours(
              record.checkIn.time,
              record.checkOut.time
            );
          }
          counters.totalHours += workHours;

          if (record.isLate) {
            counters.lateCount++;
            lateMins = Number(record.lateBy || 0);
            counters.totalLateMins += lateMins;
          }
          if (record.isShortAttendance) {
            counters.shortCount++;
            shortMins = Number(record.shortByMinutes || 0);
            counters.totalShortMins += shortMins;
          }
          if (record.overtimeHours) {
            counters.overtimeHours += Number(record.overtimeHours || 0);
          }
          if (!isToday && !record.checkOut?.time) {
            counters.missedCheckouts++;
          }

          const inT = moment(record.checkIn.time).tz(TIMEZONE);
          if (!counters.firstCheckIn || inT.isBefore(counters.firstCheckIn)) {
            counters.firstCheckIn = inT.toDate();
          }
          if (record.checkOut?.time) {
            const outT = moment(record.checkOut.time).tz(TIMEZONE);
            if (!counters.lastCheckOut || outT.isAfter(counters.lastCheckOut)) {
              counters.lastCheckOut = outT.toDate();
            }
            checkOutStr = outT.format('hh:mm A');
          }
          checkInStr = inT.format('hh:mm A');

          if (isHoliday) remarks = `Worked on holiday: ${holiday.name}`;
          else if (isWeekend) remarks = 'Worked on weekly off';
        } else if (isComboOff) {
          status = 'combo-off';
          remarks = 'Combo Off';
        } else if (leaveData) {
          status = 'on-leave';
          if (leaveData.duration === 'half') {
            counters.onLeave += 0.5;
            counters.halfDays++;
            remarks = `${leaveData.type} (half day)`;
          } else {
            counters.onLeave += 1;
            remarks = leaveData.type;
          }
        } else if (isHoliday) {
          status = 'holiday';
          remarks = `${holiday.name} (${holiday.category || 'Holiday'})`;
        } else if (isWeekend) {
          status = 'weekly-off';
        } else {
          status = 'absent';
          counters.absent++;
        }

        dayRows.push({
          Date: dateStr,
          Day: current.format('ddd'),
          Status: status,
          'Check-In': checkInStr,
          'Check-Out': checkOutStr,
          'Work Hours': workHours.toFixed(2),
          'Late (mins)': lateMins,
          'Short (mins)': shortMins,
          Remarks: remarks,
        });

        current.add(1, 'day');
      }

      counters.workableDays =
        counters.present + counters.absent + counters.onLeave;

      return { dayRows, counters };
    };

    // ── 6. Build summary row from a counters object ─────────────────────
    const buildSummaryRow = (counters, label) => {
      const attendancePercent =
        counters.workableDays > 0
          ? (
              ((counters.present + counters.halfDays * 0.5) /
                counters.workableDays) *
              100
            ).toFixed(2)
          : '0.00';

      return {
        'Emp ID': employee.employeeId || '-',
        'Employee Name':
          `${employee.firstName || ''} ${employee.lastName || ''}`.trim(),
        Department: employee.department?.name || 'N/A',
        Designation: employee.designation || 'N/A',
        Email: employee.email || '-',
        Period: label,
        'Working Days': counters.workableDays.toFixed(1),
        Present: counters.present,
        'Half Days': counters.halfDays,
        Absent: counters.absent,
        'On Leave':
          counters.onLeave % 1 === 0
            ? counters.onLeave
            : parseFloat(counters.onLeave.toFixed(1)),
        'Weekly Offs': counters.weeklyOffs,
        Holidays: counters.holidaysCount,
        'Combo Off Used': counters.comboOffUsed,
        'Late Arrivals': counters.lateCount,
        'Late By (Mins)': counters.totalLateMins,
        'Short Attendance': counters.shortCount,
        'Short By (Mins)': counters.totalShortMins,
        'Missed Checkouts': counters.missedCheckouts,
        'Total Work Hours': counters.totalHours.toFixed(2),
        'Avg Hours/Present Day':
          counters.present > 0
            ? (counters.totalHours / counters.present).toFixed(2)
            : '0.00',
        'Overtime Hours': counters.overtimeHours.toFixed(2),
        'First Check-in': counters.firstCheckIn
          ? moment(counters.firstCheckIn).tz(TIMEZONE).format('DD MMM, hh:mm A')
          : '-',
        'Last Check-out': counters.lastCheckOut
          ? moment(counters.lastCheckOut).tz(TIMEZONE).format('DD MMM, hh:mm A')
          : '-',
        'Attendance %': attendancePercent + '%',
      };
    };

    // ── 7. Build workbook ───────────────────────────────────────────────
    const workbook = new ExcelJS.Workbook();

    /** Style helpers (kept small, reused for both modes) */
    const styleHeaderRow = (sheet, rowNumber, colCount, fill = 'FF1E40AF') => {
      const row = sheet.getRow(rowNumber);
      row.height = 24;
      for (let c = 1; c <= colCount; c++) {
        const cell = row.getCell(c);
        cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: fill },
          bgColor: { argb: fill },
        };
        cell.alignment = {
          vertical: 'middle',
          horizontal: 'center',
          wrapText: true,
        };
        cell.border = {
          top: { style: 'thin', color: { argb: fill } },
          left: { style: 'thin', color: { argb: fill } },
          bottom: { style: 'thin', color: { argb: fill } },
          right: { style: 'thin', color: { argb: fill } },
        };
      }
    };

    const addTitle = (sheet, text, colCount) => {
      sheet.insertRow(1, []);
      sheet.mergeCells(1, 1, 1, colCount);
      const titleCell = sheet.getCell(1, 1);
      titleCell.value = text;
      titleCell.font = { bold: true, size: 16, color: { argb: 'FF1E40AF' } };
      titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
      sheet.getRow(1).height = 28;
    };

    const addDataSheet = (name, rows, titleText) => {
      const sheet = workbook.addWorksheet(name);
      const headers = Object.keys(rows[0] || {});
      sheet.columns = headers.map((key) => ({
        header: key,
        key,
        width:
          key === 'Remarks'
            ? 34
            : key === 'Employee Name' || key === 'Email'
            ? 28
            : key === 'Date' || key === 'Month'
            ? 14
            : 16,
      }));
      addTitle(sheet, titleText, headers.length);
      styleHeaderRow(sheet, 2, headers.length);
      rows.forEach((r) => sheet.addRow(r));
      sheet.views = [{ state: 'frozen', ySplit: 2 }];
    };

    // ── 7a. MONTHLY MODE ────────────────────────────────────────────────
    if (period === 'monthly') {
      const { dayRows, counters } = buildRange(rangeStart, rangeEnd);

      const label = rangeStart.format('MMMM YYYY');
      const summaryRow = buildSummaryRow(counters, label);
      summaryRow['Total Days'] = rangeStart.daysInMonth();

      // Summary sheet
      const summarySheet = workbook.addWorksheet('Summary');
      const summaryHeaders = Object.keys(summaryRow);
      summarySheet.columns = summaryHeaders.map((key) => ({
        header: key,
        key,
        width: 22,
      }));
      addTitle(
        summarySheet,
        `Attendance Summary — ${summaryRow['Employee Name']} (${label})`,
        summaryHeaders.length
      );
      styleHeaderRow(summarySheet, 2, summaryHeaders.length);
      summarySheet.addRow(summaryRow);
      summarySheet.views = [{ state: 'frozen', ySplit: 2 }];

      // Daily sheet
      addDataSheet('Daily Log', dayRows, `Daily Log — ${label}`);
    }

    // ── 7b. YEARLY MODE ─────────────────────────────────────────────────
    else {
      // Build month-by-month slices
      const monthlyRows = [];
      const allDayRows = [];

      const yearCounters = {
        present: 0,
        absent: 0,
        onLeave: 0,
        halfDays: 0,
        lateCount: 0,
        totalLateMins: 0,
        shortCount: 0,
        totalShortMins: 0,
        totalHours: 0,
        overtimeHours: 0,
        weeklyOffs: 0,
        holidaysCount: 0,
        comboOffUsed: 0,
        missedCheckouts: 0,
        firstCheckIn: null,
        lastCheckOut: null,
        workableDays: 0,
      };

      for (let m = 1; m <= 12; m++) {
        const mStart = moment.tz(
          getMonthStart(selectedYear, m),
          TIMEZONE
        );
        const mEnd = moment.tz(getMonthEnd(selectedYear, m), TIMEZONE);

        const { dayRows, counters } = buildRange(mStart, mEnd);

        // Skip months fully before DOJ / with zero activity
        if (
          dayRows.length === 0 ||
          (counters.present === 0 &&
            counters.absent === 0 &&
            counters.onLeave === 0)
        ) {
          // Still emit a row for consistency if month overlaps DOJ
          const anyAfterDoj = mEnd.isSameOrAfter(empDoj, 'day');
          if (!anyAfterDoj) continue;
        }

        monthlyRows.push(buildSummaryRow(counters, mStart.format('MMM YYYY')));

        // Accumulate year totals
        for (const k of Object.keys(yearCounters)) {
          if (k === 'firstCheckIn') {
            if (
              counters.firstCheckIn &&
              (!yearCounters.firstCheckIn ||
                moment(counters.firstCheckIn).isBefore(
                  yearCounters.firstCheckIn
                ))
            ) {
              yearCounters.firstCheckIn = counters.firstCheckIn;
            }
          } else if (k === 'lastCheckOut') {
            if (
              counters.lastCheckOut &&
              (!yearCounters.lastCheckOut ||
                moment(counters.lastCheckOut).isAfter(
                  yearCounters.lastCheckOut
                ))
            ) {
              yearCounters.lastCheckOut = counters.lastCheckOut;
            }
          } else {
            yearCounters[k] += counters[k];
          }
        }

        allDayRows.push(...dayRows);
      }

      // Year summary
      const yearLabel = `Year ${selectedYear}`;
      const yearSummary = buildSummaryRow(yearCounters, yearLabel);
      yearSummary['Total Days'] = moment
        .tz({ year: selectedYear, month: 11, day: 31 }, TIMEZONE)
        .dayOfYear();

      // Sheet 1: Year Summary
      const summarySheet = workbook.addWorksheet('Summary');
      const summaryHeaders = Object.keys(yearSummary);
      summarySheet.columns = summaryHeaders.map((key) => ({
        header: key,
        key,
        width: 22,
      }));
      addTitle(
        summarySheet,
        `Attendance Summary — ${yearSummary['Employee Name']} (${yearLabel})`,
        summaryHeaders.length
      );
      styleHeaderRow(summarySheet, 2, summaryHeaders.length);
      summarySheet.addRow(yearSummary);
      summarySheet.views = [{ state: 'frozen', ySplit: 2 }];

      // Sheet 2: Monthly Breakdown
      addDataSheet(
        'Monthly Breakdown',
        monthlyRows,
        `Monthly Breakdown — ${yearLabel}`
      );

      // Sheet 3: Daily Log (all 365 days)
      addDataSheet('Daily Log', allDayRows, `Daily Log — ${yearLabel}`);
    }

    // ── 8. Output ───────────────────────────────────────────────────────
    const safeName = `${employee.firstName || 'Employee'}_${
      employee.employeeId || employee._id
    }`;

    const periodLabel =
      period === 'monthly'
        ? `${selectedMonth}_${selectedYear}`
        : `YEAR_${selectedYear}`;

    const ext = format === 'csv' ? 'csv' : 'xlsx';
    const fileName = `Attendance_${safeName}_${periodLabel}.${ext}`;

    res.setHeader(
      'Content-Type',
      format === 'csv'
        ? 'text/csv'
        : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);

    if (format === 'csv') {
      // CSV exports only the first sheet (Summary). Use xlsx for multi-sheet.
      await workbook.csv.write(res);
    } else {
      await workbook.xlsx.write(res);
    }
    res.end();
  } catch (error) {
    console.error('Single employee export error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// REGULARIZATION CONTROLLERS
// ─────────────────────────────────────────────────────────────────────────────

// @desc    Request attendance regularization
// @route   POST /api/attendance/regularization
// @access  Private (Employee)
exports.requestRegularization = async (req, res) => {
  try {
    const { date, requestedCheckIn, requestedCheckOut, reason } = req.body;
    if (!date || !reason || (!requestedCheckIn && !requestedCheckOut)) {
      return res.status(400).json({
        success: false,
        message: 'Date, reason, and at least one punch time (check-in or check-out) are required',
      });
    }

    const regDate = moment.tz(date, 'Asia/Kolkata').startOf('day');
    const today = moment.tz('Asia/Kolkata').startOf('day');

    if (regDate.isAfter(today, 'day')) {
      return res.status(400).json({
        success: false,
        message: 'Cannot request regularization for a future date',
      });
    }

    // Employees can only request regularization for the last 15 days
    const daysAgo = today.diff(regDate, 'days');
    if (daysAgo > 15) {
      return res.status(400).json({
        success: false,
        message: 'Regularization requests can only be submitted for the last 15 days. Contact HR/Admin for older dates.',
      });
    }

    // Check if pending regularization exists for this date
    const existing = await AttendanceRegularization.findOne({
      employee: req.user.id,
      date: regDate.toDate(),
      status: 'pending',
    });

    if (existing) {
      return res.status(400).json({
        success: false,
        message: 'A pending regularization request already exists for this date',
      });
    }

    // Look up existing day attendance (helpful when employee only forgot punch-out)
    const dayAttendance = await Attendance.findOne({
      employee: req.user.id,
      date: { $gte: regDate.toDate(), $lte: regDate.clone().endOf('day').toDate() },
    });

    // Parse checkIn (fall back to existing day check-in time if omitted for missed punch-out)
    let checkInDate = null;
    if (requestedCheckIn) {
      checkInDate = new Date(requestedCheckIn);
      if (isNaN(checkInDate.getTime())) {
        const match = requestedCheckIn.match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
        if (match) {
          let hrs = parseInt(match[1], 10);
          const mins = parseInt(match[2], 10);
          const ampm = match[3] ? match[3].toUpperCase() : null;
          if (ampm === 'PM' && hrs < 12) hrs += 12;
          if (ampm === 'AM' && hrs === 12) hrs = 0;
          checkInDate = regDate.clone().hour(hrs).minute(mins).second(0).toDate();
        } else {
          return res.status(400).json({
            success: false,
            message: 'Invalid check-in time format',
          });
        }
      }
    } else if (dayAttendance?.checkIn?.time) {
      checkInDate = new Date(dayAttendance.checkIn.time);
    } else {
      return res.status(400).json({
        success: false,
        message: 'Requested check-in time is required when no existing check-in record exists',
      });
    }

    let checkOutDate = null;
    if (requestedCheckOut) {
      checkOutDate = new Date(requestedCheckOut);
      if (isNaN(checkOutDate.getTime())) {
        const match = requestedCheckOut.match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
        if (match) {
          let hrs = parseInt(match[1], 10);
          const mins = parseInt(match[2], 10);
          const ampm = match[3] ? match[3].toUpperCase() : null;
          if (ampm === 'PM' && hrs < 12) hrs += 12;
          if (ampm === 'AM' && hrs === 12) hrs = 0;
          checkOutDate = regDate.clone().hour(hrs).minute(mins).second(0).toDate();
        }
      }
      if (checkOutDate && checkOutDate <= checkInDate) {
        return res.status(400).json({
          success: false,
          message: 'Check-out time must be after check-in time',
        });
      }
    }

    const origCheckIn = dayAttendance?.checkIn?.time ? new Date(dayAttendance.checkIn.time) : null;
    const origCheckOut = dayAttendance?.checkOut?.time ? new Date(dayAttendance.checkOut.time) : null;
    const checkInChanged =
      !origCheckIn || Math.abs(origCheckIn.getTime() - checkInDate.getTime()) > 60 * 1000;
    const checkOutChanged =
      Boolean(checkOutDate) &&
      (!origCheckOut || Math.abs(origCheckOut.getTime() - checkOutDate.getTime()) > 60 * 1000);

    const regularization = await AttendanceRegularization.create({
      organization: getTenantId(req),
      employee: req.user.id,
      date: regDate.toDate(),
      requestedCheckIn: checkInDate,
      requestedCheckOut: checkOutDate,
      originalCheckIn: origCheckIn,
      originalCheckOut: origCheckOut,
      requestedFields: {
        checkIn: checkInChanged,
        checkOut: checkOutChanged,
      },
      attendance: dayAttendance?._id || null,
      reason: reason.trim(),
      status: 'pending',
    });

    res.status(201).json({
      success: true,
      message: 'Attendance regularization request submitted successfully',
      regularization,
    });
  } catch (error) {
    console.error('requestRegularization error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get logged in user's regularization requests
// @route   GET /api/attendance/regularization/my
// @access  Private (Employee)
exports.getMyRegularizations = async (req, res) => {
  try {
    const { status, month, year } = req.query;
    const query = { employee: req.user.id };
    if (status) query.status = status;

    if (month && year) {
      const start = moment.tz({ year: +year, month: +month - 1, day: 1 }, 'Asia/Kolkata').startOf('day').toDate();
      const end = moment(start).endOf('month').toDate();
      query.date = { $gte: start, $lte: end };
    }

    const regularizations = await AttendanceRegularization.find(query)
      .populate('reviewedBy', 'firstName lastName email')
      .sort({ date: -1 })
      .lean();

    res.status(200).json({
      success: true,
      count: regularizations.length,
      regularizations,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get all regularization requests (Manager / HR / Admin)
// @route   GET /api/attendance/regularization/all
// @access  Private (Manager, HR, Admin, Superadmin)
exports.getAllRegularizations = async (req, res) => {
  try {
    const { status, department, employeeId, month, year } = req.query;
    const tenantFilter = getTenantFilter(req);
    const userQuery = { isActive: true, ...tenantFilter };

    if (!isSystemAdmin(req.user)) {
      userQuery._id = { $in: await getDirectReportIds(req.user._id, tenantFilter) };
    } else if (department) {
      userQuery.department = department;
    }
    if (employeeId) userQuery._id = employeeId;

    const targetUsers = await User.find(userQuery).select('_id').lean();
    const userIds = targetUsers.map((u) => u._id);

    const query = { employee: { $in: userIds }, ...tenantFilter };
    if (status) query.status = status;

    if (month && year) {
      const start = moment.tz({ year: +year, month: +month - 1, day: 1 }, 'Asia/Kolkata').startOf('day').toDate();
      const end = moment(start).endOf('month').toDate();
      query.date = { $gte: start, $lte: end };
    }

    const regularizations = await AttendanceRegularization.find(query)
      .populate('employee', 'firstName lastName employeeId email department designation')
      .populate('reviewedBy', 'firstName lastName email')
      .sort({ createdAt: -1 })
      .lean();

    res.status(200).json({
      success: true,
      count: regularizations.length,
      regularizations,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Review (approve/reject) regularization request
// @route   PUT /api/attendance/regularization/:id/status
// @access  Private (Manager, HR, Admin, Superadmin)
exports.reviewRegularization = async (req, res) => {
  try {
    const { status, reviewRemarks } = req.body;
    if (!['approved', 'rejected'].includes(status)) {
      return res.status(400).json({
        success: false,
        message: 'Status must be either "approved" or "rejected"',
      });
    }

    const tenantFilter = getTenantFilter(req);
    const regularization = await AttendanceRegularization.findOne({ _id: req.params.id, ...tenantFilter })
      .populate('employee', 'firstName lastName email department role reportingManager');

    if (!regularization) {
      return res.status(404).json({ success: false, message: 'Regularization request not found' });
    }

    if (regularization.status !== 'pending') {
      return res.status(400).json({
        success: false,
        message: `This regularization request has already been ${regularization.status}`,
      });
    }

    if (!isSystemAdmin(req.user)) {
      const empId = String(regularization.employee?._id || '');
      if (empId === String(req.user._id)) {
        return res.status(403).json({
          success: false,
          message: 'Managers cannot approve or reject their own regularization request',
        });
      }
      const mgrRef = String(regularization.employee?.reportingManager || '');
      if (mgrRef !== String(req.user._id)) {
        return res.status(403).json({
          success: false,
          message: 'Not authorized to review requests outside your direct reports',
        });
      }
    }

    regularization.status = status;
    regularization.reviewedBy = req.user.id;
    regularization.reviewedAt = new Date();
    regularization.reviewRemarks = reviewRemarks || null;

    if (status === 'approved') {
      const regDate = moment(regularization.date).tz(TIMEZONE).startOf('day');
      const startOfDay = regDate.toDate();
      const endOfDay = regDate.clone().endOf('day').toDate();

      let attendance = await Attendance.findOne({
        employee: regularization.employee._id,
        date: { $gte: startOfDay, $lte: endOfDay },
      });

      if (!attendance) {
        attendance = new Attendance({
          organization: regularization.organization || getTenantId(req),
          employee: regularization.employee._id,
          date: startOfDay,
        });
      }

      const prevCheckInTime = attendance.checkIn?.time
        ? new Date(attendance.checkIn.time)
        : regularization.originalCheckIn || null;
      const prevCheckOutTime = attendance.checkOut?.time
        ? new Date(attendance.checkOut.time)
        : regularization.originalCheckOut || null;

      const existingCheckInMs = attendance.checkIn?.time
        ? new Date(attendance.checkIn.time).getTime()
        : null;
      const reqCheckInMs = regularization.requestedCheckIn
        ? new Date(regularization.requestedCheckIn).getTime()
        : null;

      // Preserve authentic existing check-in (e.g. mobile Face+GPS) unless check-in
      // was missing or materially changed (> 60s difference).
      const checkInUnchanged =
        Boolean(existingCheckInMs && reqCheckInMs) &&
        Math.abs(existingCheckInMs - reqCheckInMs) <= 60 * 1000;

      if (!existingCheckInMs || (reqCheckInMs && !checkInUnchanged)) {
        const prevCi = attendance.checkIn?.toObject?.() || attendance.checkIn || {};
        attendance.checkIn = {
          ...prevCi,
          time: regularization.requestedCheckIn,
          punchedFrom: prevCi.punchedFrom || 'regularization',
          verificationMethod: 'REGULARIZED',
          isGpsBypassed: false,
          bypassReason: null,
        };
      }

      const existingCheckOutMs = attendance.checkOut?.time
        ? new Date(attendance.checkOut.time).getTime()
        : null;
      const reqCheckOutMs = regularization.requestedCheckOut
        ? new Date(regularization.requestedCheckOut).getTime()
        : null;
      const checkOutUnchanged =
        Boolean(existingCheckOutMs && reqCheckOutMs) &&
        Math.abs(existingCheckOutMs - reqCheckOutMs) <= 60 * 1000;

      if (reqCheckOutMs && (!existingCheckOutMs || !checkOutUnchanged)) {
        const prevCo = attendance.checkOut?.toObject?.() || attendance.checkOut || {};
        attendance.checkOut = {
          ...prevCo,
          time: regularization.requestedCheckOut,
          punchedFrom: prevCo.punchedFrom || attendance.checkIn?.punchedFrom || 'regularization',
          verificationMethod: 'REGULARIZED',
          isGpsBypassed: false,
          bypassReason: null,
        };
      }

      // Compute work hours against the preserved/corrected timestamps
      const finalCheckIn = attendance.checkIn?.time || regularization.requestedCheckIn;
      const finalCheckOut = attendance.checkOut?.time || regularization.requestedCheckOut;
      let workHours = 8.0;
      if (finalCheckIn && finalCheckOut) {
        workHours = computeWorkHours(finalCheckIn, finalCheckOut);
      }

      attendance.workHours = workHours;
      attendance.status = workHours >= 4.0 ? (workHours >= 7.0 ? 'present' : 'half-day') : 'present';
      attendance.missedCheckout = false;
      attendance.isLate = false;
      attendance.lateBy = 0;
      attendance.isShortAttendance = false;
      attendance.remarks = `Regularized by ${req.user.firstName || 'Manager'}: ${regularization.reason}`;
      attendance.approvedBy = req.user.id;
      attendance.regularization = {
        isRegularized: true,
        regularizationId: regularization._id,
        reason: regularization.reason,
        approvedBy: req.user.id,
        approvedAt: regularization.reviewedAt,
        reviewRemarks: regularization.reviewRemarks || null,
        originalCheckIn: prevCheckInTime,
        originalCheckOut: prevCheckOutTime,
        correctedCheckIn: finalCheckIn ? new Date(finalCheckIn) : null,
        correctedCheckOut: finalCheckOut ? new Date(finalCheckOut) : null,
      };

      await attendance.save();
      regularization.attendance = attendance._id;
    }

    await regularization.save();

    // Fire FCM notification to employee
    try {
      const formattedDate = moment(regularization.date).tz('Asia/Kolkata').format('DD MMM YYYY');
      const actionTitle = status === 'approved' ? '✅ Regularization Approved' : '❌ Regularization Rejected';
      const actionBody = status === 'approved'
        ? `Your attendance regularization for ${formattedDate} has been approved.`
        : `Your regularization request for ${formattedDate} was rejected.${reviewRemarks ? ` Reason: ${reviewRemarks}` : ''}`;

      await sendNotification(regularization.employee._id, {
        title: actionTitle,
        body: actionBody,
        type: 'attendance',
        data: {
          regularizationId: regularization._id.toString(),
          status,
          date: formattedDate,
        },
      });
    } catch (notifErr) {
      console.warn('Regularization notification error:', notifErr.message);
    }

    res.status(200).json({
      success: true,
      message: `Regularization request ${status} successfully`,
      regularization,
    });
  } catch (error) {
    console.error('reviewRegularization error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Direct HR/Admin attendance regularization for any past/today date (no 15-day limit)
// @route   POST /api/attendance/regularization/admin
// @access  Private (HR Admin, Superadmin)
exports.adminRegularizeAttendance = async (req, res) => {
  try {
    const { employeeId, date, requestedCheckIn, requestedCheckOut, reason } = req.body;
    if (!employeeId || !date || !reason || (!requestedCheckIn && !requestedCheckOut)) {
      return res.status(400).json({
        success: false,
        message: 'Employee, date, reason, and at least one punch time are required',
      });
    }

    const tenantFilter = getTenantFilter(req);
    const empQuery = /^[a-f\d]{24}$/i.test(String(employeeId))
      ? { _id: employeeId, ...tenantFilter }
      : { employeeId: String(employeeId).trim().toUpperCase(), ...tenantFilter };

    const targetEmployee = await User.findOne(empQuery).select('_id firstName lastName employeeId organization');
    if (!targetEmployee) {
      return res.status(404).json({ success: false, message: 'Employee not found in your organization' });
    }

    const regDate = moment.tz(date, 'Asia/Kolkata').startOf('day');
    const today = moment.tz('Asia/Kolkata').startOf('day');
    if (!regDate.isValid()) {
      return res.status(400).json({ success: false, message: 'Invalid date' });
    }
    if (regDate.isAfter(today, 'day')) {
      return res.status(400).json({ success: false, message: 'Cannot regularize a future date' });
    }

    const startOfDay = regDate.toDate();
    const endOfDay = regDate.clone().endOf('day').toDate();

    let attendance = await Attendance.findOne({
      employee: targetEmployee._id,
      date: { $gte: startOfDay, $lte: endOfDay },
    });

    const parseTime = (raw) => {
      if (!raw) return null;
      const d = new Date(raw);
      if (!isNaN(d.getTime())) return d;
      const match = String(raw).match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
      if (!match) return null;
      let hrs = parseInt(match[1], 10);
      const mins = parseInt(match[2], 10);
      const ampm = match[3] ? match[3].toUpperCase() : null;
      if (ampm === 'PM' && hrs < 12) hrs += 12;
      if (ampm === 'AM' && hrs === 12) hrs = 0;
      return regDate.clone().hour(hrs).minute(mins).second(0).toDate();
    };

    const checkInDate = parseTime(requestedCheckIn) || (attendance?.checkIn?.time ? new Date(attendance.checkIn.time) : null);
    if (!checkInDate) {
      return res.status(400).json({
        success: false,
        message: 'Check-in time is required when no existing check-in record exists',
      });
    }

    const checkOutDate = parseTime(requestedCheckOut) || (attendance?.checkOut?.time ? new Date(attendance.checkOut.time) : null);
    if (checkOutDate && checkOutDate <= checkInDate) {
      return res.status(400).json({
        success: false,
        message: 'Check-out time must be after check-in time',
      });
    }

    const origCheckIn = attendance?.checkIn?.time ? new Date(attendance.checkIn.time) : null;
    const origCheckOut = attendance?.checkOut?.time ? new Date(attendance.checkOut.time) : null;

    if (!attendance) {
      attendance = new Attendance({
        organization: targetEmployee.organization || getTenantId(req),
        employee: targetEmployee._id,
        date: startOfDay,
      });
    }

    const prevCi = attendance.checkIn?.toObject?.() || attendance.checkIn || {};
    attendance.checkIn = {
      ...prevCi,
      time: checkInDate,
      punchedFrom: prevCi.punchedFrom || 'regularization',
      verificationMethod: 'REGULARIZED',
      isGpsBypassed: false,
      bypassReason: null,
    };

    if (checkOutDate) {
      const prevCo = attendance.checkOut?.toObject?.() || attendance.checkOut || {};
      attendance.checkOut = {
        ...prevCo,
        time: checkOutDate,
        punchedFrom: prevCo.punchedFrom || 'regularization',
        verificationMethod: 'REGULARIZED',
        isGpsBypassed: false,
        bypassReason: null,
      };
    }

    const workHours = checkOutDate ? computeWorkHours(checkInDate, checkOutDate) : 8.0;
    attendance.workHours = workHours;
    attendance.status = workHours >= 4.0 ? (workHours >= 7.0 ? 'present' : 'half-day') : 'present';
    attendance.missedCheckout = false;
    attendance.isLate = false;
    attendance.lateBy = 0;
    attendance.isShortAttendance = false;
    attendance.remarks = `Regularized by ${req.user.firstName || 'HR/Admin'}: ${reason.trim()}`;
    attendance.approvedBy = req.user.id;

    const regularization = await AttendanceRegularization.create({
      organization: targetEmployee.organization || getTenantId(req),
      employee: targetEmployee._id,
      date: startOfDay,
      requestedCheckIn: checkInDate,
      requestedCheckOut: checkOutDate,
      originalCheckIn: origCheckIn,
      originalCheckOut: origCheckOut,
      requestedFields: { checkIn: true, checkOut: Boolean(checkOutDate) },
      attendance: attendance._id,
      reason: reason.trim(),
      status: 'approved',
      reviewedBy: req.user.id,
      reviewedAt: new Date(),
      reviewRemarks: 'Direct HR/Admin regularization',
    });

    attendance.regularization = {
      isRegularized: true,
      regularizationId: regularization._id,
      reason: reason.trim(),
      approvedBy: req.user.id,
      approvedAt: regularization.reviewedAt,
      reviewRemarks: regularization.reviewRemarks,
      originalCheckIn: origCheckIn,
      originalCheckOut: origCheckOut,
      correctedCheckIn: checkInDate,
      correctedCheckOut: checkOutDate,
    };

    await attendance.save();

    try {
      const formattedDate = regDate.format('DD MMM YYYY');
      await sendNotification(targetEmployee._id, {
        title: '✅ Attendance Regularized by HR/Admin',
        body: `Your attendance for ${formattedDate} has been regularized.`,
        type: 'attendance',
        data: { regularizationId: regularization._id.toString(), status: 'approved', date: formattedDate },
      });
    } catch (_) {}

    return res.status(201).json({
      success: true,
      message: `Attendance regularized for ${targetEmployee.firstName} ${targetEmployee.lastName} (${regDate.format('DD MMM YYYY')})`,
      regularization,
      attendance,
    });
  } catch (error) {
    console.error('adminRegularizeAttendance error:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

// controllers/payrollController.js
const mongoose = require('mongoose');
const Payroll = require('../models/Payroll');
const User = require('../models/User');
const Reimbursement = require('../models/Reimbursement');
const Expense = require('../models/Expense');
const { buildMonthMap, summarize } = require('../services/attendanceResolver');
const {
  notifyPayslipGenerated,
  notifySalaryPaid,
  notifyPayrollCorrected,
} = require('../utils/payrollNotifications');
const { ACCESS_ROLES, isFinance } = require('../constants/roles');
const { getTenantFilter, getTenantId } = require('../utils/tenantFilter');

// ─────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────
const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

const EPF_WAGE_CEILING = 15000;
const EPF_RATE_DEFAULT = 0.12;
const BENEVOLENT_FUND_RATE_DEFAULT = 0.01;

// ─────────────────────────────────────────────
// @desc    Generate Payroll (draft — reimbursements attached at approval)
// @route   POST /api/payroll/generate
// @access  Private (HR, Admin)
// ─────────────────────────────────────────────
exports.generatePayroll = async (req, res) => {
  const TAG = '[generatePayroll]';
  try {
    const {
      employeeId, month, year,
      bonus = 0,
      overtime = 0,
      otherEarnings = 0,
      insurance = 0,
      advance = 0,
      otherDeductions = 0,
      pfRate = null,
      taxRate = 0.10,
      pt = 200,
      publicHolidays = [],
      paidWeekends = true,
      paidHolidays = true,
      paidLeaves = true,
      latePenalty = 'none',
      shortPenalty = 'none',
      graceMinutes = 15,
      halfDayLateMin = 120,
      lateDeductionPerMinute = 0,
    } = req.body;

    // ── 1. Validation ────────────────────────────────────────────
    if (!employeeId || !month || !year) {
      return res.status(400).json({
        success: false,
        message: 'employeeId, month, and year are required',
      });
    }
    const m = Number(month);
    const y = Number(year);
    if (!Number.isInteger(m) || m < 1 || m > 12) {
      return res.status(400).json({ success: false, message: 'Invalid month' });
    }
    if (!Number.isInteger(y) || y < 2000) {
      return res.status(400).json({ success: false, message: 'Invalid year' });
    }

    const numericInputs = { bonus, overtime, otherEarnings, insurance, advance, otherDeductions, pt, taxRate, lateDeductionPerMinute };
    for (const [field, val] of Object.entries(numericInputs)) {
      const n = Number(val);
      if (!Number.isFinite(n) || n < 0) {
        return res.status(400).json({ success: false, message: `${field} must be a non-negative number` });
      }
    }

    const now = new Date();
    if (
      y > now.getFullYear() ||
      (y === now.getFullYear() && m >= now.getMonth() + 1)
    ) {
      return res.status(400).json({
        success: false,
        message: `Cannot generate payroll for ${m}/${y}. Wait until the month ends.`,
      });
    }

    // ── 2. Duplicate check ───────────────────────────────────────
    const tenantFilter = getTenantFilter(req);
    const existing = await Payroll.findOne({
      employee: employeeId,
      month: m,
      year: y,
      ...tenantFilter,
    });
    if (existing) {
      return res.status(400).json({
        success: false,
        message: 'Payroll already exists for this period',
      });
    }

    // ── 3. Load employee + validate salary ───────────────────────
    const employee = await User.findOne({ _id: employeeId, ...tenantFilter });
    if (!employee) {
      return res.status(404).json({ success: false, message: 'Employee not found' });
    }

    console.log(`\n${'═'.repeat(60)}`);
    console.log(`${TAG} START`, { employeeId, month: m, year: y });
    console.log(`${'═'.repeat(60)}`);

    console.log(`\n${TAG} ─── 1. EMPLOYEE SNAPSHOT ───`);
    console.log(`  name:            ${employee.firstName} ${employee.lastName} (${employee.employeeId})`);
    console.log(`  role:            ${employee.role}`);
    console.log(`  weekendType:     ${employee.weekendType}`);
    console.log(`  dateOfJoining:   ${employee.dateOfJoining}  (raw: ${JSON.stringify(employee.dateOfJoining)})`);
    console.log(`  dateOfLeaving:   ${employee.dateOfLeaving}  (raw: ${JSON.stringify(employee.dateOfLeaving)})`);
    console.log(`  isActive:        ${employee.isActive}`);
    console.log(`  salary:`, JSON.stringify(employee.salary, null, 2));

    const salary = employee.salary || {};
    if (!salary.basic || salary.basic <= 0) {
      return res.status(400).json({
        success: false,
        message: 'Employee has no basic salary set',
      });
    }

    // ── 4. Employment window check ───────────────────────────────
    const monthStart = new Date(Date.UTC(y, m - 1, 1));
    const monthEnd = new Date(Date.UTC(y, m, 0, 23, 59, 59));

    const doj = employee.dateOfJoining ? new Date(employee.dateOfJoining) : null;
    const dol = employee.dateOfLeaving ? new Date(employee.dateOfLeaving) : null;

    console.log(`\n${TAG} ─── 2. EMPLOYMENT WINDOW ───`);
    console.log(`  monthStart:      ${monthStart.toISOString()}`);
    console.log(`  monthEnd:        ${monthEnd.toISOString()}`);
    console.log(`  doj (parsed):    ${doj ? doj.toISOString() : 'null'}`);
    console.log(`  dol (parsed):    ${dol ? dol.toISOString() : 'null'}`);

    if (doj && doj > monthEnd) {
      return res.status(400).json({
        success: false,
        message: `Employee joined on ${doj.toISOString().slice(0, 10)}, after ${m}/${y}.`,
      });
    }
    if (dol && dol < monthStart) {
      return res.status(400).json({
        success: false,
        message: `Employee left on ${dol.toISOString().slice(0, 10)}, before ${m}/${y}.`,
      });
    }

    // ── 5. Resolve per-day attendance map ────────────────────────
    console.log(`\n${TAG} ─── 3. CALLING buildMonthMap ───`);

    const dayMap = await buildMonthMap({
      employeeId,
      year: y,
      month: m,
      publicHolidays,
      dateOfJoining: doj,
      dateOfLeaving: dol,
    });

    console.log(`\n${TAG} ─── 4. DAY MAP RETURNED ───`);
    const dayKeys = Object.keys(dayMap).sort();
    console.log(`  total days in map: ${dayKeys.length}`);
    const statusCounts = {};
    const skipCounts = {};
    for (const k of dayKeys) {
      const d = dayMap[k];
      statusCounts[d.status] = (statusCounts[d.status] || 0) + 1;
      if (d.skip) skipCounts[d.status] = (skipCounts[d.status] || 0) + 1;
    }
    console.log(`  status counts:`, statusCounts);
    console.log(`  skipped counts:`, skipCounts);

    console.log(`\n  ── per-day breakdown ──`);
    for (const k of dayKeys) {
      const d = dayMap[k];
      const flags = [
        d.skip ? 'SKIP' : '',
        d.isWeekend ? 'WEEKEND' : '',
        d.isHoliday ? 'HOLIDAY' : '',
      ].filter(Boolean).join(',') || '—';
      console.log(
        `    ${k}  dow=${d.dayOfWeek}  status=${String(d.status).padEnd(14)}` +
        ` payable=${String(d.payableFraction).padEnd(4)}  [${flags}]`
      );
    }

    // ── 6. Aggregate into counters ───────────────────────────────
    const summary = summarize(dayMap, {
      paidWeekends,
      paidHolidays,
      paidLeaves,
      latePenalty,
      shortPenalty,
      graceMinutes,
      halfDayLateMin,
    });

    console.log(`\n${TAG} ─── 5. SUMMARY ───`);
    console.log(JSON.stringify(summary, null, 2));

    // ── 7. Proration ratio ───────────────────────────────────────
    const calendarDays = summary.calendarDays || 30;
    const ratio = calendarDays > 0
      ? round2(summary.payableDays / calendarDays)
      : 0;

    console.log(`\n${TAG} ─── 6. PRORATION (calendar-based) ───`);
    console.log(`  payableDays:     ${summary.payableDays}`);
    console.log(`  calendarDays:    ${calendarDays}`);
    console.log(`  ratio:           ${ratio}   (${summary.payableDays} / ${calendarDays})`);
    console.log(`  employedDays:    ${summary.employedDays}  (audit only)`);
    console.log(`  preJoiningDays:  ${summary.preJoiningDays}`);
    console.log(`  postLeavingDays: ${summary.postLeavingDays}`);

    const earned = (base) => round2((base || 0) * ratio);

    // ── 8. Prorated earnings ─────────────────────────────────────
    const earnedBasic = earned(salary.basic);
    const earnedHra = earned(salary.hra);
    const earnedMedical = earned(salary.medicalConveyance);
    const earnedConveyance = earned(salary.conveyanceAllowance);
    const earnedSpecial = earned(salary.specialAllowance);
    const earnedGratuity = earned(salary.gratuity);

    console.log(`\n${TAG} ─── 7. EARNINGS (prorated by ${ratio}) ───`);
    console.log(`  basic:       ${salary.basic} → ${earnedBasic}`);
    console.log(`  hra:         ${salary.hra} → ${earnedHra}`);
    console.log(`  medical:     ${salary.medicalConveyance} → ${earnedMedical}`);
    console.log(`  conveyance:  ${salary.conveyanceAllowance} → ${earnedConveyance}`);
    console.log(`  special:     ${salary.specialAllowance} → ${earnedSpecial}`);

    // ── 9. Statutory components ──────────────────────────────────
    const epfRate = pfRate != null ? Number(pfRate) : EPF_RATE_DEFAULT;
    const epfWageBaseRaw = Math.min(salary.basic, EPF_WAGE_CEILING);
    const epfWageBase = round2(epfWageBaseRaw * ratio);

    const employeeEPF = salary.employeeEPF > 0
      ? earned(salary.employeeEPF)
      : round2(epfWageBase * epfRate);

    const employerEPF = salary.employerEPF > 0
      ? earned(salary.employerEPF)
      : round2(epfWageBase * epfRate);

    const grossForFund =
      earnedBasic + earnedHra + earnedMedical + earnedConveyance + earnedSpecial;
    const benevolentFund = salary.benevolentFund > 0
      ? earned(salary.benevolentFund)
      : round2(grossForFund * BENEVOLENT_FUND_RATE_DEFAULT);

    const tax = round2(earnedBasic * Number(taxRate));

    console.log(`\n${TAG} ─── 8. STATUTORY ───`);
    console.log(`  epfWageBase:    ${epfWageBase} (min(${salary.basic}, ${EPF_WAGE_CEILING}) × ${ratio})`);
    console.log(`  employeeEPF:    ${employeeEPF}`);
    console.log(`  employerEPF:    ${employerEPF}`);
    console.log(`  benevolentFund: ${benevolentFund}`);
    console.log(`  tax:            ${tax}`);

    // ── 10. Late penalty (FIX: use summary.employedDays, guard 0) ──
    let lateDeduction = 0;
    if (latePenalty === 'deduct-minutes' && summary.totalLateMinutes > 0) {
      const perMinute = lateDeductionPerMinute > 0
        ? lateDeductionPerMinute
        : (summary.employedDays > 0
            ? earnedBasic / (summary.employedDays * 8 * 60)
            : 0);
      lateDeduction = round2(summary.totalLateMinutes * perMinute);
    }

    // ── 11. Create payroll record ────────────────────────────────
    const orgId = getTenantId(req) || (employee.organization ? (employee.organization._id || employee.organization) : null);
    const payroll = new Payroll({
      organization: orgId || null,
      employee: employeeId,
      month: m,
      year: y,

      earnings: {
        basicSalary: earnedBasic,
        hra: earnedHra,
        medical: earnedMedical,
        conveyance: earnedConveyance,
        specialAllowance: earnedSpecial,
        transport: 0,
        employerEPF,
        bonus,
        overtime,
        other: otherEarnings,
      },

      deductions: {
        pf: employeeEPF,
        benevolentFund,
        gratuity: earnedGratuity,
        tax,
        pt,
        insurance,
        advance,
        other: round2(otherDeductions + lateDeduction),
      },

      attendance: {
        workDays: summary.workDays,
        presentDays: summary.presentDays,
        absentDays: summary.absentDays,
        leaveDays: summary.leaveDays,
        halfDays: summary.halfDays,
        offDays: summary.weekendDays,
        publicHolidays: summary.holidayDays,
        payableDays: summary.payableDays,

        lateDays: summary.lateDays,
        totalLateMinutes: summary.totalLateMinutes,
        shortDays: summary.shortDays,
        totalShortMinutes: summary.totalShortMinutes,
        comboOffDays: summary.comboOffDays,
        lateDeduction,

        employedDays: summary.employedDays,
        calendarDays: summary.calendarDays,
        preJoiningDays: summary.preJoiningDays,
        postLeavingDays: summary.postLeavingDays,
        prorationRatio: round2(ratio),
        dateOfJoining: doj,
        dateOfLeaving: dol,
      },

      reimbursements: { linkedIds: [], totalAmount: 0 },

      generatedBy: req.user.id,
      status: 'draft',
    });

    payroll.markModified('earnings');
    payroll.markModified('deductions');
    payroll.markModified('attendance');
    payroll.markModified('reimbursements');

    await payroll.save();

    await payroll.populate([
      { path: 'employee', select: 'firstName lastName employeeId email department' },
      { path: 'generatedBy', select: 'firstName lastName' },
    ]);

    console.log(`\n${TAG} ─── 9. SAVED ───`);
    console.log(`  payroll._id:               ${payroll._id}`);
    console.log(`  attendance.employedDays:   ${payroll.attendance?.employedDays}`);
    console.log(`  attendance.payableDays:    ${payroll.attendance?.payableDays}`);
    console.log(`  attendance.prorationRatio: ${payroll.attendance?.prorationRatio}`);
    console.log(`  earnings.basicSalary:      ${payroll.earnings?.basicSalary}`);
    console.log(`  netSalary:                 ${payroll.netSalary}`);
    console.log(`\n${TAG} DONE\n`);

    await notifyPayslipGenerated(payroll);

    return res.status(201).json({
      success: true,
      message: 'Payroll generated (draft). Approve to lock in and attach reimbursements.',
      payroll,
    });
  } catch (error) {
    console.error(`${TAG} ERROR:`, error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

// ─────────────────────────────────────────────
// @desc    HR: Approve payroll (attaches pending reimbursements)
// @route   PUT /api/payroll/:id/approve
// @access  Private (HR, Admin)
// ─────────────────────────────────────────────
exports.approvePayroll = async (req, res) => {
  const session = await mongoose.startSession();
  try {
    const tenantFilter = getTenantFilter(req);
    const payroll = await Payroll.findOne({ _id: req.params.id, ...tenantFilter }).session(session);
    if (!payroll) {
      await session.endSession();
      return res.status(404).json({ success: false, message: 'Payroll not found' });
    }

    if (payroll.status !== 'draft') {
      await session.endSession();
      return res.status(400).json({
        success: false,
        message: `Cannot approve payroll in '${payroll.status}' state`,
      });
    }

    // Pull any pending payroll-scheduled reimbursements for this employee/period
    const pendingReimb = await Reimbursement.find({
      employee: payroll.employee,
      status: 'pending',
      payoutMethod: 'payroll',
      month: payroll.month,
      year: payroll.year,
    }).session(session);

    let attachedCount = 0;
    await session.withTransaction(async () => {
      if (pendingReimb.length > 0) {
        const total = round2(pendingReimb.reduce((s, r) => s + r.totalAmount, 0));
        payroll.reimbursements = {
          linkedIds: pendingReimb.map((r) => r._id),
          totalAmount: total,
        };
        payroll.markModified('reimbursements');
        attachedCount = pendingReimb.length;

        await Reimbursement.updateMany(
          { _id: { $in: pendingReimb.map((r) => r._id) } },
          { status: 'scheduled', payroll: payroll._id },
          { session }
        );
      }

      payroll.status = 'approved';
      payroll.approvedBy = req.user.id;
      payroll.approvedOn = new Date();
      payroll.recalculate();
      await payroll.save({ session });
    });
    await session.endSession();

    await payroll.populate([
      { path: 'employee', select: 'firstName lastName employeeId email department' },
      { path: 'approvedBy', select: 'firstName lastName' },
      { path: 'reimbursements.linkedIds', select: 'totalAmount status payoutMethod' },
    ]);

    return res.json({
      success: true,
      message: attachedCount > 0
        ? `Payroll approved with ${attachedCount} reimbursement(s) attached`
        : 'Payroll approved',
      payroll,
    });
  } catch (err) {
    await session.endSession().catch(() => {});
    res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────
// @desc    Finance: process payroll (must be approved)
// @route   PUT /api/payroll/:id/process
// @access  Private (Finance)
// ─────────────────────────────────────────────
exports.processPayroll = async (req, res) => {
  try {
    const tenantFilter = getTenantFilter(req);
    const payroll = await Payroll.findOne({ _id: req.params.id, ...tenantFilter });
    if (!payroll) {
      return res.status(404).json({ success: false, message: 'Payroll not found' });
    }

    if (payroll.status === 'paid') {
      return res.status(400).json({ success: false, message: 'Payroll is already paid' });
    }
    if (payroll.status !== 'approved') {
      return res.status(400).json({
        success: false,
        message: `Payroll must be approved by HR before processing (current: ${payroll.status})`,
      });
    }

    payroll.status = 'processed';
    await payroll.save();

    res.json({ success: true, message: 'Payroll processed', payroll });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────
// @desc    Finance: mark payroll as paid (cascades reimbursements + expenses)
// @route   PUT /api/payroll/:id/pay
// @access  Private (Finance)
// ─────────────────────────────────────────────
exports.markAsPaid = async (req, res) => {
  const session = await mongoose.startSession();
  try {
    const { paymentMethod, transactionId } = req.body;
    if (!paymentMethod) {
      await session.endSession();
      return res.status(400).json({ success: false, message: 'paymentMethod is required' });
    }

    const tenantFilter = getTenantFilter(req);
    const payroll = await Payroll.findOne({ _id: req.params.id, ...tenantFilter }).session(session);
    if (!payroll) {
      await session.endSession();
      return res.status(404).json({ success: false, message: 'Payroll not found' });
    }

    if (payroll.status === 'paid') {
      await session.endSession();
      return res.status(400).json({ success: false, message: 'Payroll already marked as paid' });
    }
    if (payroll.status !== 'processed') {
      await session.endSession();
      return res.status(400).json({
        success: false,
        message: `Payroll must be processed before payment (current: ${payroll.status})`,
      });
    }

    await session.withTransaction(async () => {
      payroll.status = 'paid';
      payroll.paidOn = Date.now();
      payroll.paymentMethod = paymentMethod;
      payroll.transactionId = transactionId;
      payroll.paidBy = req.user.id;
      await payroll.save({ session });

      // ── Cascade: mark linked reimbursements + their claims as paid ──
      const linkedIds = payroll.reimbursements?.linkedIds || [];
      if (linkedIds.length > 0) {
        const linkedReimb = await Reimbursement.find({ _id: { $in: linkedIds } }).session(session);
        const allClaimIds = linkedReimb.flatMap((r) => r.claims);

        await Reimbursement.updateMany(
          { _id: { $in: linkedIds } },
          {
            status: 'paid',
            paidOn: new Date(),
            processedBy: req.user.id,
            transactionId: transactionId || payroll.transactionId,
            paymentReference: `PAYROLL-${payroll._id}`,
          },
          { session }
        );

        if (allClaimIds.length > 0) {
          await Expense.updateMany(
            { _id: { $in: allClaimIds } },
            { status: 'reimbursed' },
            { session }
          );
        }
      }
    });
    await session.endSession();

    await payroll.populate([
      { path: 'employee', select: 'firstName lastName employeeId' },
      { path: 'paidBy', select: 'firstName lastName' },
    ]);

    await notifySalaryPaid(payroll, { paymentMethod, transactionId });

    res.json({ success: true, message: 'Payroll marked as paid', payroll });
  } catch (err) {
    await session.endSession().catch(() => {});
    res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────
// @desc    HR: update draft payroll (earnings/deductions/attendance)
//          Finance: update payment metadata on processed payroll
// @route   PUT /api/payroll/:id
// @access  Private (HR, Finance — field-level rules)
// ─────────────────────────────────────────────
exports.updatePayroll = async (req, res) => {
  try {
    const tenantFilter = getTenantFilter(req);
    const payroll = await Payroll.findOne({ _id: req.params.id, ...tenantFilter });
    if (!payroll) {
      return res.status(404).json({ success: false, message: 'Payroll not found' });
    }
    if (payroll.status === 'paid') {
      return res.status(400).json({ success: false, message: 'Cannot edit a paid payroll' });
    }

    const changedSections = [];
    const finance = isFinance(req.user.role);

    if (finance) {
      // Finance can only edit payment metadata on processed payroll
      const financeFields = ['paymentMethod', 'transactionId'];
      const bodyKeys = Object.keys(req.body);
      const touchesOther = bodyKeys.some((k) => !financeFields.includes(k));
      if (touchesOther) {
        return res.status(403).json({
          success: false,
          message: 'Finance can only update paymentMethod and transactionId',
        });
      }
      if (payroll.status !== 'processed') {
        return res.status(400).json({
          success: false,
          message: 'Finance can only edit processed payrolls',
        });
      }
      for (const f of financeFields) {
        if (req.body[f] !== undefined) {
          payroll[f] = req.body[f];
          changedSections.push(f);
        }
      }
    } else {
      // HR / superadmin path — draft only
      if (payroll.status !== 'draft') {
        return res.status(400).json({
          success: false,
          message: `Only draft payrolls can be edited by HR (current: ${payroll.status})`,
        });
      }
      const allowed = ['earnings', 'deductions', 'attendance'];
      for (const key of allowed) {
        if (req.body[key] !== undefined) {
          if (!req.body[key] || typeof req.body[key] !== 'object' || Array.isArray(req.body[key])) {
            return res.status(400).json({ success: false, message: `${key} must be an object` });
          }
          const sanitized = {};
          for (const [subKey, subVal] of Object.entries(req.body[key])) {
            if (subKey === '__proto__' || subKey === 'constructor' || subKey === 'prototype') continue;
            if (typeof subVal === 'number' && (!Number.isFinite(subVal) || subVal < 0)) {
              return res.status(400).json({ success: false, message: `${key}.${subKey} must be a non-negative number` });
            }
            sanitized[subKey] = subVal;
          }
          payroll[key] = { ...payroll[key].toObject(), ...sanitized };
          changedSections.push(key);
        }
      }
    }

    payroll.recalculate();
    await payroll.save();

    await payroll.populate([
      { path: 'employee', select: 'firstName lastName employeeId email department' },
      { path: 'generatedBy', select: 'firstName lastName' },
    ]);

    // Only HR-side structural edits trigger the "payslip corrected" notice.
    if (changedSections.length > 0 && !finance) {
      await notifyPayrollCorrected(payroll, {
        changedSections,
        changedBy: req.user?.firstName
          ? `${req.user.firstName} ${req.user.lastName || ''}`.trim()
          : undefined,
      });
    }

    res.json({ success: true, message: 'Payroll updated', payroll });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────
// @desc    Get all payrolls (HR / Finance read-only)
// @route   GET /api/payroll
// @access  Private (HR, Finance)
// ─────────────────────────────────────────────
exports.getAllPayrolls = async (req, res) => {
  try {
    const { month, year, status, employeeId, department } = req.query;
    const query = { ...getTenantFilter(req) };
    if (month) query.month = month;
    if (year) query.year = year;
    if (status) query.status = status;
    if (employeeId) query.employee = employeeId;

    let payrolls = await Payroll.find(query)
      .populate('employee', 'firstName lastName employeeId email department')
      .populate('generatedBy', 'firstName lastName')
      .populate('approvedBy', 'firstName lastName')
      .populate('paidBy', 'firstName lastName')
      .populate('reimbursements.linkedIds', 'totalAmount status payoutMethod')
      .sort({ year: -1, month: -1 });

    if (department) {
      payrolls = payrolls.filter(
        (p) =>
          p.employee?.department &&
          (String(p.employee.department) === String(department) ||
            p.employee.department.name === department ||
            p.employee.department.code === department)
      );
    }

    res.status(200).json({
      success: true,
      count: payrolls.length,
      payrolls,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// ─────────────────────────────────────────────
// @desc    Get aggregated payroll summary for Finance / HR
// @route   GET /api/payroll/summary
// @access  Private (Finance, HR, Admin)
// ─────────────────────────────────────────────
exports.getPayrollSummary = async (req, res) => {
  try {
    const { month, year, department } = req.query;
    const tenantFilter = getTenantFilter(req);
    const query = { ...tenantFilter };
    if (month) query.month = parseInt(month, 10);
    if (year) query.year = parseInt(year, 10);

    const payrolls = await Payroll.find(query)
      .populate('employee', 'firstName lastName employeeId department')
      .lean();

    const filtered = department
      ? payrolls.filter(
          (p) =>
            p.employee?.department &&
            (String(p.employee.department) === String(department) ||
              p.employee.department.name === department ||
              p.employee.department.code === department)
        )
      : payrolls;

    let totalGross = 0;
    let totalDeductions = 0;
    let totalReimbursements = 0;
    let totalNet = 0;
    let paidAmount = 0;
    let pendingAmount = 0;
    const statusCounts = { draft: 0, approved: 0, processed: 0, paid: 0, total: filtered.length };
    const paymentMethods = { 'bank-transfer': 0, cash: 0, cheque: 0, other: 0 };
    const deptTotals = {};

    filtered.forEach((p) => {
      const net = p.netSalary || 0;
      const gross = p.earnings?.total || p.earnings?.grossSalary || 0;
      const ded = p.deductions?.total || 0;
      const reimb = p.reimbursements?.totalAmount || 0;
      const st = p.status || 'draft';

      totalGross += gross;
      totalDeductions += ded;
      totalReimbursements += reimb;
      totalNet += net;

      statusCounts[st] = (statusCounts[st] || 0) + 1;

      if (st === 'paid') {
        paidAmount += net;
        const pm = p.paymentMethod || 'bank-transfer';
        paymentMethods[pm] = (paymentMethods[pm] || 0) + 1;
      } else if (st === 'approved' || st === 'processed') {
        pendingAmount += net;
      }

      const dName = p.employee?.department?.name || p.employee?.department || 'General';
      deptTotals[dName] = (deptTotals[dName] || 0) + net;
    });

    return res.json({
      success: true,
      summary: {
        totalRecords: filtered.length,
        statusCounts,
        totals: {
          grossSalary: round2(totalGross),
          deductions: round2(totalDeductions),
          reimbursements: round2(totalReimbursements),
          netSalary: round2(totalNet),
          paidAmount: round2(paidAmount),
          pendingAmount: round2(pendingAmount),
        },
        paymentMethods,
        departmentDistribution: deptTotals,
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────
// @desc    Get annual monthly payroll reports for Finance
// @route   GET /api/payroll/reports
// @access  Private (Finance, HR, Admin)
// ─────────────────────────────────────────────
exports.getPayrollReports = async (req, res) => {
  try {
    const year = parseInt(req.query.year, 10) || new Date().getFullYear();
    const payrolls = await Payroll.find({ ...getTenantFilter(req), year })
      .populate('employee', 'firstName lastName department')
      .lean();

    const monthlyTrends = Array.from({ length: 12 }, (_, i) => {
      const m = i + 1;
      return {
        month: m,
        monthName: [
          'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
          'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
        ][i],
        totalPayrolls: 0,
        paidCount: 0,
        processedCount: 0,
        approvedCount: 0,
        draftCount: 0,
        totalNetSalary: 0,
        paidAmount: 0,
        pendingAmount: 0,
        totalReimbursements: 0,
      };
    });

    payrolls.forEach((p) => {
      const idx = p.month - 1;
      if (idx >= 0 && idx < 12) {
        const item = monthlyTrends[idx];
        const net = p.netSalary || 0;
        item.totalPayrolls++;
        item.totalNetSalary = round2(item.totalNetSalary + net);
        item.totalReimbursements = round2(item.totalReimbursements + (p.reimbursements?.totalAmount || 0));

        if (p.status === 'paid') {
          item.paidCount++;
          item.paidAmount = round2(item.paidAmount + net);
        } else if (p.status === 'processed') {
          item.processedCount++;
          item.pendingAmount = round2(item.pendingAmount + net);
        } else if (p.status === 'approved') {
          item.approvedCount++;
          item.pendingAmount = round2(item.pendingAmount + net);
        } else {
          item.draftCount++;
        }
      }
    });

    return res.json({
      success: true,
      year,
      monthlyTrends,
      totalAnnualNet: round2(monthlyTrends.reduce((sum, m) => sum + m.totalNetSalary, 0)),
      totalAnnualPaid: round2(monthlyTrends.reduce((sum, m) => sum + m.paidAmount, 0)),
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────
// @desc    Finance / HR: return approved or processed payroll to draft
// @route   PUT /api/payroll/:id/return-to-draft
// @access  Private (Finance, HR, Admin)
// ─────────────────────────────────────────────
exports.returnPayrollToDraft = async (req, res) => {
  const session = await mongoose.startSession();
  try {
    const { reason } = req.body;
    const tenantFilter = getTenantFilter(req);
    const payroll = await Payroll.findOne({ _id: req.params.id, ...tenantFilter }).session(session);
    if (!payroll) {
      await session.endSession();
      return res.status(404).json({ success: false, message: 'Payroll not found' });
    }

    if (payroll.status === 'paid') {
      await session.endSession();
      return res.status(400).json({ success: false, message: 'Cannot return a paid payroll to draft' });
    }
    if (payroll.status === 'draft') {
      await session.endSession();
      return res.status(400).json({ success: false, message: 'Payroll is already in draft status' });
    }

    await session.withTransaction(async () => {
      // Unlink scheduled reimbursements back to pending
      const linkedIds = payroll.reimbursements?.linkedIds || [];
      if (linkedIds.length > 0) {
        await Reimbursement.updateMany(
          { _id: { $in: linkedIds } },
          { status: 'pending', $unset: { payroll: 1 } },
          { session }
        );
        payroll.reimbursements = { linkedIds: [], totalAmount: 0 };
        payroll.markModified('reimbursements');
      }

      payroll.status = 'draft';
      payroll.approvedBy = null;
      payroll.approvedOn = null;
      payroll.transactionId = null;
      payroll.paidOn = null;
      payroll.paidBy = null;
      payroll.recalculate();
      await payroll.save({ session });
    });
    await session.endSession();

    await payroll.populate([
      { path: 'employee', select: 'firstName lastName employeeId email department' },
    ]);

    return res.json({
      success: true,
      message: 'Payroll returned to draft status for revision. Linked reimbursements set back to pending.',
      payroll,
    });
  } catch (err) {
    await session.endSession().catch(() => {});
    res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────
// @desc    Get single payroll
// @route   GET /api/payroll/:id
// @access  Private (Owner, HR, Finance)
// ─────────────────────────────────────────────
exports.getPayrollById = async (req, res) => {
  try {
    const tenantFilter = getTenantFilter(req);
    const payroll = await Payroll.findOne({ _id: req.params.id, ...tenantFilter })
      .populate('employee', 'firstName lastName employeeId email department')
      .populate('generatedBy', 'firstName lastName')
      .populate('approvedBy', 'firstName lastName')
      .populate('paidBy', 'firstName lastName')
      .populate({
        path: 'reimbursements.linkedIds',
        populate: { path: 'claims', select: 'category amount date status' },
      });

    if (!payroll) {
      return res.status(404).json({ success: false, message: 'Payroll not found' });
    }

    const isOwner = String(payroll.employee._id) === String(req.user.id);
    const isPriv = [
      ACCESS_ROLES.SUPER_ADMIN,
      ACCESS_ROLES.HR_ADMIN,
      ACCESS_ROLES.FINANCE,
    ].includes(req.user.role);

    if (!isOwner && !isPriv) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to view this payroll',
      });
    }

    res.status(200).json({ success: true, payroll });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// ─────────────────────────────────────────────
// @desc    Get my payroll
// @route   GET /api/payroll/my-payroll
// @access  Private
// ─────────────────────────────────────────────
exports.getMyPayroll = async (req, res) => {
  try {
    const { month, year } = req.query;
    const tenantFilter = getTenantFilter(req);
    const query = { employee: req.user.id, ...tenantFilter };
    if (month) query.month = month;
    if (year) query.year = year;

    const payrolls = await Payroll.find(query)
      .populate('reimbursements.linkedIds')
      .sort({ year: -1, month: -1 });

    res.status(200).json({
      success: true,
      count: payrolls.length,
      payrolls,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};
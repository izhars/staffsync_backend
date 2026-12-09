// utils/exitDocumentGenerator.js
const fmtDate = (d) => {
  if (!d) return '—';
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return '—';
  return dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
};

const fmtCurrency = (val, currency = 'INR') => {
  const num = Number(val || 0);
  try {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(num);
  } catch {
    return `${currency} ${num.toFixed(2)}`;
  }
};

const esc = (str) =>
  String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

function wrapHtml({ title, orgName, refNo, generatedAt, bodyHtml }) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${esc(title)} - ${esc(orgName)}</title>
  <style>
    * { box-sizing: border-box; }
    body {
      font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, sans-serif;
      color: #0f172a;
      background: #f8fafc;
      margin: 0;
      padding: 32px 16px;
      line-height: 1.6;
    }
    .sheet {
      max-width: 820px;
      margin: 0 auto;
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 12px;
      padding: 40px 44px;
      box-shadow: 0 8px 24px rgba(15, 23, 42, 0.06);
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 2px solid #2563eb;
      padding-bottom: 18px;
      margin-bottom: 28px;
    }
    .org-name { font-size: 22px; font-weight: 800; color: #0f172a; margin: 0; }
    .doc-tag {
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: #2563eb;
      background: #eff6ff;
      padding: 4px 10px;
      border-radius: 999px;
      display: inline-block;
      margin-top: 6px;
    }
    .meta-right { text-align: right; font-size: 12px; color: #475569; }
    h1.doc-title {
      font-size: 20px;
      font-weight: 700;
      text-align: center;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      margin: 0 0 24px;
      color: #1e293b;
    }
    table { width: 100%; border-collapse: collapse; margin: 18px 0; font-size: 13px; }
    th, td { border: 1px solid #e2e8f0; padding: 10px 12px; text-align: left; }
    th { background: #f8fafc; font-weight: 700; color: #334155; }
    .num { text-align: right; font-variant-numeric: tabular-nums; }
    .total-row td { font-weight: 700; background: #f1f5f9; }
    .net-row td { font-weight: 800; background: #eff6ff; color: #1d4ed8; font-size: 14px; }
    .sig-row {
      display: flex;
      justify-content: space-between;
      margin-top: 48px;
      padding-top: 24px;
      border-top: 1px dashed #cbd5e1;
      font-size: 13px;
    }
    .sig-box { width: 220px; }
    .sig-line { border-top: 1px solid #334155; margin-top: 42px; padding-top: 6px; font-weight: 600; }
    .badge {
      display: inline-block;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 700;
    }
    .badge-green { background: #dcfce7; color: #166534; }
    .badge-amber { background: #fef3c7; color: #92400e; }
    .badge-slate { background: #f1f5f9; color: #475569; }
    .print-bar { text-align: right; max-width: 820px; margin: 0 auto 12px; }
    .print-btn {
      background: #2563eb;
      color: #fff;
      border: none;
      padding: 8px 16px;
      border-radius: 8px;
      font-weight: 600;
      cursor: pointer;
    }
    @media print {
      body { background: #fff; padding: 0; }
      .print-bar { display: none; }
      .sheet { border: none; box-shadow: none; padding: 20px; }
    }
  </style>
</head>
<body>
  <div class="print-bar">
    <button class="print-btn" onclick="window.print()">Print / Save as PDF</button>
  </div>
  <div class="sheet">
    <div class="header">
      <div>
        <h2 class="org-name">${esc(orgName)}</h2>
        <span class="doc-tag">${esc(title)}</span>
      </div>
      <div class="meta-right">
        <div><strong>Ref:</strong> ${esc(refNo)}</div>
        <div><strong>Date:</strong> ${fmtDate(generatedAt)}</div>
      </div>
    </div>
    ${bodyHtml}
  </div>
</body>
</html>`;
}

function generateExitDocumentHtml(docType, { resignation, employee, organization }) {
  const orgName = organization?.name || 'StaffSync Organization';
  const empName =
    resignation.employeeName ||
    `${employee?.firstName || ''} ${employee?.lastName || ''}`.trim() ||
    'Employee';
  const empCode = resignation.employeeCode || employee?.employeeId || '—';
  const designation = resignation.designation || employee?.designation || 'Employee';
  const department = resignation.departmentName || '—';
  const doj = fmtDate(employee?.dateOfJoining);
  const lwd = fmtDate(
    resignation.effectiveLastWorkingDate ||
      resignation.approvedLastWorkingDate ||
      resignation.proposedLastWorkingDate
  );
  const resDate = fmtDate(resignation.resignationDate);
  const refNo =
    resignation.exitDocuments?.referenceNumber ||
    `EXIT-${empCode}-${new Date().getFullYear()}`;
  const currency = employee?.salary?.currency || 'INR';

  if (docType === 'relieving') {
    return wrapHtml({
      title: 'Relieving Letter',
      orgName,
      refNo,
      generatedAt: new Date(),
      bodyHtml: `
        <h1 class="doc-title">Relieving Letter</h1>
        <p><strong>To,</strong><br/>${esc(empName)} (${esc(empCode)})<br/>${esc(designation)} — ${esc(department)}</p>
        <p>Dear ${esc(empName)},</p>
        <p>This is to acknowledge receipt of your resignation letter dated <strong>${resDate}</strong>. We confirm that your resignation has been accepted, and you are relieved from your duties and responsibilities with <strong>${esc(orgName)}</strong> effective close of business on <strong>${lwd}</strong>.</p>
        <p>We confirm that you have completed all required exit handover and departmental clearance formalities. Your Full &amp; Final settlement is processed in accordance with company policy.</p>
        <p>We thank you for your contributions during your tenure from <strong>${doj}</strong> to <strong>${lwd}</strong> and wish you every success in your future endeavors.</p>
        <div class="sig-row">
          <div class="sig-box"><div class="sig-line">Authorized Signatory (HR)</div><div>${esc(orgName)}</div></div>
          <div class="sig-box"><div class="sig-line">Employee Acknowledgement</div><div>${esc(empName)}</div></div>
        </div>
      `,
    });
  }

  if (docType === 'experience') {
    return wrapHtml({
      title: 'Experience Certificate',
      orgName,
      refNo,
      generatedAt: new Date(),
      bodyHtml: `
        <h1 class="doc-title">Experience Certificate</h1>
        <p><strong>TO WHOMSOEVER IT MAY CONCERN</strong></p>
        <p>This is to certify that <strong>${esc(empName)}</strong> (Employee ID: <strong>${esc(empCode)}</strong>) was employed with <strong>${esc(orgName)}</strong> from <strong>${doj}</strong> to <strong>${lwd}</strong>.</p>
        <p>At the time of relieving, ${esc(empName)} held the position of <strong>${esc(designation)}</strong> in the <strong>${esc(department)}</strong> department.</p>
        <p>During their tenure with us, we found ${esc(empName)} to be sincere, dedicated, and professional in carrying out assigned responsibilities. Their conduct and performance were satisfactory.</p>
        <p>We wish them all the best in their future career pursuits.</p>
        <div class="sig-row">
          <div class="sig-box"><div class="sig-line">Head of Human Resources</div><div>${esc(orgName)}</div></div>
          <div class="sig-box"><div class="sig-line">Company Seal</div><div>${fmtDate(new Date())}</div></div>
        </div>
      `,
    });
  }

  if (docType === 'fnf') {
    const s = resignation.settlement || {};
    return wrapHtml({
      title: 'Full & Final Settlement Statement',
      orgName,
      refNo,
      generatedAt: new Date(),
      bodyHtml: `
        <h1 class="doc-title">Full &amp; Final Settlement Statement</h1>
        <table>
          <tr><th>Employee Name</th><td>${esc(empName)}</td><th>Employee ID</th><td>${esc(empCode)}</td></tr>
          <tr><th>Designation</th><td>${esc(designation)}</td><th>Department</th><td>${esc(department)}</td></tr>
          <tr><th>Date of Joining</th><td>${doj}</td><th>Last Working Day</th><td>${lwd}</td></tr>
          <tr><th>Settlement Status</th><td>${esc(s.status || 'Draft')}</td><th>Payable / Working Days</th><td>${Number(s.payableDaysInExitMonth || 0)} / ${Number(s.workingDaysInExitMonth || 0)}</td></tr>
        </table>
        <table>
          <thead><tr><th>Earnings</th><th class="num">Amount</th><th>Deductions</th><th class="num">Amount</th></tr></thead>
          <tbody>
            <tr><td>Pending Salary</td><td class="num">${fmtCurrency(s.pendingSalary, currency)}</td><td>Notice Period Recovery</td><td class="num">${fmtCurrency(s.noticePeriodRecovery, currency)}</td></tr>
            <tr><td>Leave Encashment (${Number(s.leaveEncashmentDays || 0)} days)</td><td class="num">${fmtCurrency(s.leaveEncashmentAmount, currency)}</td><td>Advances Recovery</td><td class="num">${fmtCurrency(s.advances, currency)}</td></tr>
            <tr><td>Approved Reimbursements</td><td class="num">${fmtCurrency(s.reimbursements, currency)}</td><td>Other Deductions</td><td class="num">${fmtCurrency(s.deductions, currency)}</td></tr>
            <tr><td>Bonus / Incentives</td><td class="num">${fmtCurrency(s.bonusOrIncentives, currency)}</td><td>Tax / Statutory</td><td class="num">${fmtCurrency(s.taxDeduction, currency)}</td></tr>
            <tr class="total-row"><td>Gross Earnings</td><td class="num">${fmtCurrency(s.grossEarnings, currency)}</td><td>Total Deductions</td><td class="num">${fmtCurrency(s.totalDeductions, currency)}</td></tr>
            <tr class="net-row"><td colspan="3">Net Full &amp; Final Payable</td><td class="num">${fmtCurrency(s.netPayable, currency)}</td></tr>
          </tbody>
        </table>
        ${s.notes ? `<p><strong>Remarks:</strong> ${esc(s.notes)}</p>` : ''}
        <div class="sig-row">
          <div class="sig-box"><div class="sig-line">Prepared By (HR / Finance)</div><div>${esc(s.approvedByName || orgName)}</div></div>
          <div class="sig-box"><div class="sig-line">Employee Acceptance</div><div>${esc(empName)}</div></div>
        </div>
      `,
    });
  }

  // clearance report
  const rows = (resignation.clearances || [])
    .map((c) => {
      const cls = c.status === 'Cleared' ? 'badge-green' : c.status === 'Not Applicable' ? 'badge-slate' : 'badge-amber';
      return `<tr>
        <td><strong>${esc(c.department)}</strong></td>
        <td><span class="badge ${cls}">${esc(c.status)}</span></td>
        <td>${esc(c.remarks || '—')}</td>
        <td>${esc(c.updatedByName || '—')}</td>
        <td>${fmtDate(c.updatedAt)}</td>
      </tr>`;
    })
    .join('');

  return wrapHtml({
    title: 'Exit Clearance Report',
    orgName,
    refNo,
    generatedAt: new Date(),
    bodyHtml: `
      <h1 class="doc-title">Departmental Exit Clearance Report</h1>
      <table>
        <tr><th>Employee Name</th><td>${esc(empName)}</td><th>Employee ID</th><td>${esc(empCode)}</td></tr>
        <tr><th>Department</th><td>${esc(department)}</td><th>Designation</th><td>${esc(designation)}</td></tr>
        <tr><th>Resignation Date</th><td>${resDate}</td><th>Last Working Day</th><td>${lwd}</td></tr>
      </table>
      <table>
        <thead><tr><th>Department</th><th>Status</th><th>Remarks</th><th>Cleared By</th><th>Date</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <div class="sig-row">
        <div class="sig-box"><div class="sig-line">HR Sign-off</div><div>${esc(orgName)}</div></div>
        <div class="sig-box"><div class="sig-line">Employee Sign-off</div><div>${esc(empName)}</div></div>
      </div>
    `,
  });
}

module.exports = { generateExitDocumentHtml };

// utils/offerLetterGenerator.js
const fmtDate = (d) => {
  if (!d) return 'To Be Confirmed';
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return 'To Be Confirmed';
  return dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
};

const fmtCurrency = (val) =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(Number(val || 0));

const esc = (str) =>
  String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

function generateOfferLetterHtml({
  candidate,
  organization,
  offeredSalary = 0,
  joiningDate = null,
  workLocation = '',
  remarks = '',
  referenceNumber = '',
}) {
  const orgName = organization?.name || 'StaffSync Organization';
  const fullName = `${candidate.firstName || ''} ${candidate.lastName || ''}`.trim() || 'Candidate';
  const designation = candidate.designation || 'Employee';
  const deptName = candidate.department?.name || 'Operations';
  const category = candidate.candidateCategory === 'site' ? 'Site Employee' : 'Office Employee';
  const refNo = referenceNumber || `OFFER-${new Date().getFullYear()}-${String(candidate._id).slice(-5).toUpperCase()}`;
  const joinStr = fmtDate(joiningDate || candidate.expectedJoiningDate);
  const salaryNum = Number(offeredSalary || 0);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Offer Letter - ${esc(fullName)}</title>
  <style>
    * { box-sizing: border-box; }
    body {
      font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, sans-serif;
      background: #f8fafc;
      color: #0f172a;
      margin: 0;
      padding: 28px 16px;
      line-height: 1.65;
    }
    .sheet {
      max-width: 780px;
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
      padding-bottom: 16px;
      margin-bottom: 24px;
    }
    .org { font-size: 22px; font-weight: 800; margin: 0; }
    .tag {
      display: inline-block;
      margin-top: 6px;
      padding: 3px 10px;
      border-radius: 999px;
      background: #eff6ff;
      color: #1d4ed8;
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.06em;
    }
    .meta { text-align: right; font-size: 12px; color: #475569; }
    h1 {
      font-size: 19px;
      text-align: center;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      margin: 0 0 22px;
      color: #1e293b;
    }
    table { width: 100%; border-collapse: collapse; margin: 18px 0; font-size: 13px; }
    th, td { border: 1px solid #e2e8f0; padding: 10px 12px; text-align: left; }
    th { background: #f8fafc; width: 38%; color: #334155; }
    .sig-row {
      display: flex;
      justify-content: space-between;
      margin-top: 44px;
      padding-top: 20px;
      border-top: 1px dashed #cbd5e1;
      font-size: 13px;
    }
    .sig-box { width: 220px; }
    .sig-line { border-top: 1px solid #334155; margin-top: 40px; padding-top: 6px; font-weight: 600; }
    .print-bar { text-align: right; max-width: 780px; margin: 0 auto 12px; }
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
        <h2 class="org">${esc(orgName)}</h2>
        <span class="tag">Offer of Employment</span>
      </div>
      <div class="meta">
        <div><strong>Ref:</strong> ${esc(refNo)}</div>
        <div><strong>Date:</strong> ${fmtDate(new Date())}</div>
      </div>
    </div>

    <h1>Letter of Offer</h1>

    <p><strong>To,</strong><br/>${esc(fullName)}<br/>${esc(candidate.email)}${candidate.phone ? `<br/>${esc(candidate.phone)}` : ''}</p>

    <p>Dear ${esc(fullName)},</p>
    <p>Following the successful verification of your pre-onboarding documents, we are pleased to offer you the position of <strong>${esc(designation)}</strong> with <strong>${esc(orgName)}</strong>.</p>

    <table>
      <tr><th>Position / Designation</th><td>${esc(designation)}</td></tr>
      <tr><th>Department</th><td>${esc(deptName)}</td></tr>
      <tr><th>Employee Category</th><td>${esc(category)}</td></tr>
      <tr><th>Expected Date of Joining</th><td>${esc(joinStr)}</td></tr>
      ${workLocation ? `<tr><th>Work Location</th><td>${esc(workLocation)}</td></tr>` : ''}
      ${salaryNum > 0 ? `<tr><th>Offered Compensation (Monthly / CTC)</th><td><strong>${esc(fmtCurrency(salaryNum))}</strong></td></tr>` : ''}
    </table>

    ${remarks ? `<p><strong>Additional Terms &amp; Notes:</strong><br/>${esc(remarks)}</p>` : ''}

    <p>Your formal employment agreement, Employee ID, and system access credentials will be issued upon your joining confirmation.</p>
    <p>We look forward to welcoming you to <strong>${esc(orgName)}</strong>.</p>

    <div class="sig-row">
      <div class="sig-box"><div class="sig-line">Authorized Signatory (HR)</div><div>${esc(orgName)}</div></div>
      <div class="sig-box"><div class="sig-line">Candidate Acceptance</div><div>${esc(fullName)}</div></div>
    </div>
  </div>
</body>
</html>`;
}

module.exports = { generateOfferLetterHtml };

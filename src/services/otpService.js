// services/otpService.js
const crypto = require('crypto');
const emailService = require('./emailService');   // aapke existing emailService
const EmailOtp = require('../models/EmailOtp');

const OTP_TTL_MS = 10 * 60 * 1000;
const OTP_RESEND_SECONDS = 30;
const OTP_MAX_ATTEMPTS = 5;

const hashCode = (userId, code) =>
  crypto.createHash('sha256').update(`${userId}:${String(code).trim()}`).digest('hex');

const generateCode = () => String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');

const maskEmail = (email) => {
  const [name, domain] = String(email).split('@');
  return `${name.slice(0, 2)}${'*'.repeat(Math.max(1, name.length - 2))}@${domain}`;
};

async function issueOtp({ user, purpose, ticketId = null }) {
  const now = new Date();
  if (!user.email) throw Object.assign(new Error('No email on file'), { status: 400 });

  const recent = await EmailOtp.findOne({ user: user._id, purpose }).sort({ createdAt: -1 }).lean();
  if (recent && now - recent.createdAt < OTP_RESEND_SECONDS * 1000) {
    const wait = Math.ceil((OTP_RESEND_SECONDS * 1000 - (now - recent.createdAt)) / 1000);
    throw Object.assign(new Error(`Please wait ${wait}s before requesting another code`), { status: 429 });
  }

  const code = generateCode();
  await EmailOtp.create({
    user: user._id,
    purpose,
    codeHash: hashCode(user._id, code),
    expiresAt: new Date(now.getTime() + OTP_TTL_MS),
    ticketId,
  });

  // aapke emailService se bhejo
  await emailService.sendEmail({
    to: user.email,
    subject: 'Your SCAIL HRMS verification code',
    html: `
      <div style="font-family:sans-serif;max-width:480px;margin:auto;padding:24px">
        <h2>Verification code</h2>
        <p>Your 6-digit code (valid for 10 minutes):</p>
        <div style="font-size:32px;letter-spacing:8px;font-weight:700;
                    padding:16px;background:#f4f6f8;text-align:center;border-radius:8px">
          ${code}
        </div>
        <p style="color:#666;font-size:12px;margin-top:24px">
          If you didn't request this, ignore this email.
        </p>
      </div>`,
  });

  return { maskedEmail: maskEmail(user.email) };
}

async function consumeOtp({ userId, code, purpose, ticketId = null }) {
  const now = new Date();
  const otp = await EmailOtp.findOne({
    user: userId,
    purpose,
    consumedAt: null,
    expiresAt: { $gt: now },
    ...(ticketId && { ticketId }),
  })
    .sort({ createdAt: -1 })
    .select('+codeHash');

  if (!otp) return { error: 'expired_or_missing' };
  if (otp.attempts >= OTP_MAX_ATTEMPTS) {
    await EmailOtp.updateOne({ _id: otp._id }, { $set: { consumedAt: now } });
    return { error: 'too_many_attempts' };
  }

  otp.attempts += 1;
  if (otp.codeHash !== hashCode(userId, code)) {
    await otp.save();
    return { error: 'invalid_code', attemptsLeft: OTP_MAX_ATTEMPTS - otp.attempts };
  }

  otp.consumedAt = now;
  await otp.save();

  // baaki pending codes invalidate
  await EmailOtp.updateMany(
    { user: userId, purpose, _id: { $ne: otp._id }, consumedAt: null },
    { $set: { consumedAt: now } }
  );

  return { otp };
}

module.exports = {
  OTP_TTL_MS,
  issueOtp,
  consumeOtp,
  hashCode,
  maskEmail,
};
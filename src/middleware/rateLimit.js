const rateLimit = require('express-rate-limit');

const createRateLimit = (windowMs, max, message) => {
  return rateLimit({
    windowMs,
    max,
    message: { success: false, message },
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) => {
      res.status(429).json({
        success: false,
        message: message
      });
    }
  });
};

const loginAccountLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const raw =
      req.body?.identifier || req.body?.email || req.body?.employeeId || '';
    const acct = String(raw).trim().toLowerCase();
    return acct ? `login_acct:${acct}` : `login_ip:${req.ip}`;
  },
  handler: (req, res) => {
    res.status(429).json({
      success: false,
      message: 'Too many login attempts for this account. Please try again in 15 minutes.',
    });
  },
});

module.exports = {
  createRateLimit,
  loginLimiter: createRateLimit(1 * 60 * 1000, 20, 'Too many login attempts, try again later'),
  loginAccountLimiter,
  forgotPasswordLimiter: createRateLimit(15 * 60 * 1000, 5, 'Too many password reset requests, try again in 15 minutes'),
  exportLimiter: createRateLimit(5 * 60 * 1000, 15, 'Too many export requests, please wait a few minutes'),
  registerLimiter: createRateLimit(60 * 60 * 1000, 10, 'Too many registrations, try again in an hour'),
  apiLimiter: createRateLimit(15 * 60 * 1000, 300, 'Too many API requests, please slow down'),
  devLimiter: createRateLimit(1 * 60 * 1000, 120, 'Too many diagnostic requests, please slow down'),
  devUnlockLimiter: createRateLimit(15 * 60 * 1000, 10, 'Too many developer unlock attempts, try again later')
};
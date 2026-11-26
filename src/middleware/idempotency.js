// middleware/idempotency.js
const IdempotencyKey = require('../models/IdempotencyKey');
const { getTenantId } = require('../utils/tenantFilter');

const idempotency = async (req, res, next) => {
  const key =
    req.headers['idempotency-key'] ||
    req.headers['x-idempotency-key'] ||
    req.body?.idempotencyKey;

  // If client did not provide an idempotency key, proceed normally
  if (!key) {
    return next();
  }

  const rawOrg = getTenantId(req) || req.user?.organization;
  const orgId = rawOrg?._id || rawOrg?.id || (typeof rawOrg === 'string' ? rawOrg : null);
  const compositeKey = `${orgId || 'global'}:${String(key).trim()}`;

  try {
    const existing = await IdempotencyKey.findOne({
      key: compositeKey,
    });

    if (existing) {
      res.setHeader('X-Idempotent-Replay', 'true');
      return res.status(existing.statusCode).json(existing.responseBody);
    }

    // Intercept res.json to cache response on successful completion
    const originalJson = res.json.bind(res);
    res.json = function (body) {
      if (res.statusCode >= 200 && res.statusCode < 300) {
        IdempotencyKey.create({
          key: compositeKey,
          organization: orgId || null,
          user: req.user?._id || req.user?.id || null,
          path: req.originalUrl || req.path,
          statusCode: res.statusCode,
          responseBody: body,
        }).catch((err) => {
          // Ignore duplicate key race condition
          if (err.code !== 11000) {
            console.warn('[Idempotency] Failed to store key:', err.message);
          }
        });
      }
      return originalJson(body);
    };

    next();
  } catch (err) {
    console.warn('[Idempotency] Error processing idempotency:', err.message);
    next();
  }
};

module.exports = idempotency;

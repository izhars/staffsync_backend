// src/middleware/requestLogger.js
const { v4: uuidv4 } = require('uuid');
const { recordRequestTelemetry } = require('../services/devDiagnosticsService');

/**
 * Structured request logger middleware with correlation ID propagation.
 * Formats logs as JSON in production or standard console output in development.
 */
module.exports = function requestLogger(req, res, next) {
  const startTime = Date.now();

  // Correlation ID: accept incoming X-Request-Id or generate a new UUID
  const requestId = req.headers['x-request-id'] || uuidv4();
  req.id = requestId;
  res.setHeader('X-Request-Id', requestId);

  const ip =
    req.headers['x-forwarded-for']?.split(',')[0]?.trim() ||
    req.socket.remoteAddress ||
    'unknown';

  const isProduction = process.env.NODE_ENV === 'production' || process.env.LOG_FORMAT === 'json';

  // Wait until response is finished to capture full telemetry
  res.on('finish', () => {
    const duration = Date.now() - startTime;
    const statusCode = res.statusCode;

    recordRequestTelemetry({
      method: req.method,
      url: req.originalUrl,
      statusCode,
      durationMs: duration,
    });

    if (isProduction) {
      // Structured JSON log for production log aggregators (Datadog, CloudWatch, Loki)
      const logEntry = {
        level: statusCode >= 500 ? 'error' : statusCode >= 400 ? 'warn' : 'info',
        timestamp: new Date().toISOString(),
        requestId,
        method: req.method,
        url: req.originalUrl,
        statusCode,
        durationMs: duration,
        ip,
        userAgent: req.headers['user-agent'] || 'unknown',
        user: req.user?._id || req.user?.id || null,
        organization: req.user?.organization?._id || req.user?.organization || null,
      };
      console.log(JSON.stringify(logEntry));
    } else {
      // Human-friendly console log for development
      let icon = '✅';
      if (statusCode >= 400 && statusCode < 500) {
        icon = '⚠️';
      } else if (statusCode >= 500) {
        icon = '❌';
      }

      console.log(
        `${icon} [${new Date().toISOString()}] [${requestId.slice(0, 8)}] ${req.method} ${req.originalUrl} | ` +
        `Status: ${statusCode} | ${duration}ms | IP: ${ip}`
      );
    }
  });

  next();
};

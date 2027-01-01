// src/app.js
if ((process.env.DB_PROVIDER || 'mongodb').toLowerCase() === 'supabase') {
  require('./lib/supabaseDb').patchMongooseForSupabase();
}
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const mongoSanitize = require('express-mongo-sanitize');
const hpp = require('hpp');
const path = require('path');
const mongoose = require('mongoose');
const swaggerUi = require('swagger-ui-express');
const { corsOptions } = require('./config/cors');
const requestLogger = require('./middleware/requestLogger');
const errorHandler = require('./middleware/errorHandler');
const { registerRoutes } = require('./index');
const AppError = require('./utils/appError');
const { isRedisAvailable } = require('./config/redis');
const { protect, superAdminOnly } = require('./middleware/auth');
const csrfProtection = require('./middleware/csrf');
const { apiLimiter } = require('./middleware/rateLimit');
const { MEDIA_STORAGE_PATH } = require('./middleware/upload');
const swaggerDoc = require('./docs/swaggerDoc');

function createApp() {
  const app = express();

  // Trust proxy (needed if behind nginx/heroku for req.ip, secure cookies)
  app.set('trust proxy', 1);

  // ── Security ──────────────────────────────────
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          ...helmet.contentSecurityPolicy.getDefaultDirectives(),
          'form-action': ["'self'"],
          'img-src': ["'self'", 'data:', 'https:'],
          'script-src': ["'self'"],
          'style-src': ["'self'", "'unsafe-inline'"],
        },
      },
    })
  );
  app.use(cors(corsOptions));

  // ── Body parsers ──────────────────────────────
  app.use(express.json({ limit: '1mb' }));       // tighten unless you truly need 50mb
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));

  // ── Data sanitization against NoSQL injection & HTTP Parameter Pollution ──
  app.use(mongoSanitize());
  app.use(hpp({
    whitelist: ['status', 'role', 'department', 'types', 'tags', 'priority'],
  }));

  // ── Static files (before logger so assets aren't logged) ──
  app.use(express.static(path.join(__dirname, 'public')));
  // Gate sensitive upload directories behind authentication
  const sensitiveUploadDirs = ['/uploads/documents', '/uploads/expenses', '/uploads/reimbursements', '/uploads/bulk_imports', '/uploads/resumes', '/uploads/chat', '/uploads/profile'];
  app.use(sensitiveUploadDirs, protect);
  app.use(
    '/uploads',
    express.static(MEDIA_STORAGE_PATH, {
      dotfiles: 'ignore',
      index: false,
      setHeaders: (res) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
      },
    })
  );

  // Explicit page routes before generic static (already OK, but keep here)
  app.get('/reset-password/:token', (req, res) => {
    res.sendFile(path.join(__dirname, 'email', 'reset-password.html'));
  });

  // ── Logging (app routes only) ─────────────────
  app.use(requestLogger);

  // ── Socket.IO access for controllers ──────────
  // `startup.js` does `app.set('io', io)`, but controllers read `req.io`.
  // Without this bridge every HTTP-triggered socket emit is a silent no-op
  // (force-logout, notification:read/deleted, etc.).
  app.use((req, res, next) => {
    if (!req.io) req.io = app.get('io') || null;
    next();
  });

  // ── Health checks BEFORE api routers ───────────
  app.get('/api/test-connection', (req, res) => {
    res.json({
      success: true,
      message: 'Server is running smoothly',
      timestamp: new Date().toISOString(),
      socketEnabled: true,
    });
  });

  // Deep system health check (Database, Redis, Memory, Uptime)
  app.get('/api/health', (req, res) => {
    const isSupabase = (process.env.DB_PROVIDER || 'mongodb').toLowerCase() === 'supabase';
    const isMongoConnected = isSupabase || mongoose.connection.readyState === 1;
    const redisAvailable = isRedisAvailable();
    const memory = process.memoryUsage();

    const healthStatus = {
      status: isMongoConnected ? (redisAvailable ? 'healthy' : 'degraded') : 'unhealthy',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
      environment: process.env.NODE_ENV || 'development',
      version: '1.0.0',
      services: {
        database: {
          status: isMongoConnected ? 'up' : 'down',
          provider: isSupabase ? 'Supabase PostgreSQL' : 'MongoDB',
        },
        cacheAndQueues: {
          status: redisAvailable ? 'up' : 'in-memory-fallback',
          provider: redisAvailable ? 'Redis' : 'MemoryCache',
        },
      },
      memory: {
        rssMb: Math.round(memory.rss / (1024 * 1024)),
        heapUsedMb: Math.round(memory.heapUsed / (1024 * 1024)),
        heapTotalMb: Math.round(memory.heapTotal / (1024 * 1024)),
      },
    };

    const statusCode = isMongoConnected ? 200 : 503;
    res.status(statusCode).json(healthStatus);
  });

  // ── Interactive API Documentation (OpenAPI / Swagger) ──
  if (process.env.NODE_ENV !== 'production') {
    app.use('/api/docs', protect, superAdminOnly, swaggerUi.serve, swaggerUi.setup(swaggerDoc));
  }

  // ── API routes ────────────────────────────────
  app.use('/api', apiLimiter);
  app.use('/api', csrfProtection);
  registerRoutes(app);

  // ── 404 (forward to errorHandler) ─────────────
  app.all('*', (req, res, next) => {
    next(new AppError(`Route ${req.originalUrl} not found`, 404, {
      code: 'ROUTE_NOT_FOUND',
    }));
  });

  // ── Global error handler (must be last) ───────
  app.use(errorHandler);

  return app;
}

module.exports = createApp;
// src/docs/swaggerDoc.js

const swaggerDocument = {
  openapi: '3.0.0',
  info: {
    title: 'StaffSync HRMS Enterprise API',
    version: '1.0.0',
    description:
      'Production-ready Multi-Tenant HRMS & Payroll API with Role-Based Access Control (RBAC), Dual-Token Authentication, Distributed Caching, and Atomic Transactions.',
    contact: {
      name: 'StaffSync Engineering Team',
      email: 'support@staffsync.internal',
    },
  },
  servers: [
    {
      url: 'http://localhost:7000/api',
      description: 'Local Development Server',
    },
    {
      url: 'https://api.staffsync.com/api',
      description: 'Production Cluster',
    },
  ],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'Provide your JWT access token (15m validity). Example: Bearer eyJhbGciOi...',
      },
      idempotencyKey: {
        type: 'apiKey',
        in: 'header',
        name: 'X-Idempotency-Key',
        description: 'Unique UUID v4 to ensure idempotent execution for sensitive mutations (e.g. payroll approval).',
      },
    },
    schemas: {
      ErrorResponse: {
        type: 'object',
        properties: {
          success: { type: 'boolean', example: false },
          status: { type: 'string', example: 'fail' },
          code: { type: 'string', example: 'VALIDATION_ERROR' },
          message: { type: 'string', example: 'Detailed error explanation' },
          requestId: { type: 'string', example: 'b9e7c5b1-7a24-4f0e-89a1-cb68f86dc28e' },
        },
      },
      LoginRequest: {
        type: 'object',
        required: ['email', 'password'],
        properties: {
          email: { type: 'string', format: 'email', example: 'shariqkhan6370@superwaveinfra.com' },
          password: { type: 'string', format: 'password', example: 'Password123!' },
          deviceId: { type: 'string', example: 'mobile-pixel-8-uuid' },
          organizationId: { type: 'string', example: '67448... (required if user belongs to multiple orgs)' },
        },
      },
      LoginResponse: {
        type: 'object',
        properties: {
          success: { type: 'boolean', example: true },
          token: { type: 'string', description: 'Access token (15m TTL)' },
          refreshToken: { type: 'string', description: 'Refresh token (7d TTL)' },
          user: {
            type: 'object',
            properties: {
              _id: { type: 'string' },
              name: { type: 'string' },
              email: { type: 'string' },
              role: { type: 'string', example: 'superadmin' },
              organization: { type: 'object' },
            },
          },
        },
      },
      RefreshTokenRequest: {
        type: 'object',
        required: ['refreshToken'],
        properties: {
          refreshToken: { type: 'string', description: 'Valid refresh token' },
        },
      },
      CheckInRequest: {
        type: 'object',
        required: ['latitude', 'longitude'],
        properties: {
          latitude: { type: 'number', example: 28.6139 },
          longitude: { type: 'number', example: 77.2090 },
          faceData: { type: 'string', description: 'Biometric face verification vector' },
          remarks: { type: 'string', example: 'On-time office arrival' },
        },
      },
      PayrollGenerationRequest: {
        type: 'object',
        required: ['month', 'year'],
        properties: {
          month: { type: 'integer', example: 10, description: '1-12' },
          year: { type: 'integer', example: 2026 },
          departmentId: { type: 'string', description: 'Optional department filter' },
        },
      },
      HealthResponse: {
        type: 'object',
        properties: {
          status: { type: 'string', example: 'healthy' },
          uptimeSeconds: { type: 'integer', example: 3450 },
          environment: { type: 'string', example: 'production' },
          services: {
            type: 'object',
            properties: {
              database: { type: 'object', properties: { status: { type: 'string', example: 'up' }, provider: { type: 'string', example: 'MongoDB' } } },
              cacheAndQueues: { type: 'object', properties: { status: { type: 'string', example: 'up' }, provider: { type: 'string', example: 'Redis' } } },
            },
          },
          memory: {
            type: 'object',
            properties: {
              rssMb: { type: 'integer', example: 120 },
              heapUsedMb: { type: 'integer', example: 78 },
            },
          },
        },
      },
    },
  },
  paths: {
    '/health': {
      get: {
        tags: ['System & Observability'],
        summary: 'Deep system health check',
        description: 'Monitors database connectivity, Redis cache & queue status, memory consumption, and uptime.',
        responses: {
          200: {
            description: 'System healthy or operating with fallback cache',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/HealthResponse' } } },
          },
          503: {
            description: 'Database unavailable or critical subsystem down',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
          },
        },
      },
    },
    '/test-connection': {
      get: {
        tags: ['System & Observability'],
        summary: 'Lightweight ping / connectivity test',
        responses: {
          200: {
            description: 'Server reachable',
          },
        },
      },
    },
    '/auth/login': {
      post: {
        tags: ['Authentication'],
        summary: 'Authenticate employee or administrator',
        description: 'Generates access token (15m), refresh token (7d), and detects multi-org tenant collisions.',
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/LoginRequest' } } },
        },
        responses: {
          200: {
            description: 'Authentication successful',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/LoginResponse' } } },
          },
          400: {
            description: 'Invalid credentials or organization selection required',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
          },
        },
      },
    },
    '/auth/refresh-token': {
      post: {
        tags: ['Authentication'],
        summary: 'Rotate refresh token and issue new access token',
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/RefreshTokenRequest' } } },
        },
        responses: {
          200: {
            description: 'Token successfully rotated',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/LoginResponse' } } },
          },
          401: {
            description: 'Invalid, expired, or revoked refresh token',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
          },
        },
      },
    },
    '/auth/me': {
      get: {
        tags: ['Authentication'],
        summary: 'Get current authenticated user profile',
        security: [{ bearerAuth: [] }],
        responses: {
          200: { description: 'Authenticated user profile' },
          401: { description: 'Unauthorized' },
        },
      },
    },
    '/attendance/check-in': {
      post: {
        tags: ['Attendance & Biometrics'],
        summary: 'Atomic employee punch-in with geolocation and biometrics',
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/CheckInRequest' } } },
        },
        responses: {
          200: { description: 'Attendance marked successfully' },
          400: { description: 'Already punched in today or invalid face/geofence' },
        },
      },
    },
    '/attendance/check-out': {
      post: {
        tags: ['Attendance & Biometrics'],
        summary: 'Employee punch-out with duration calculation',
        security: [{ bearerAuth: [] }],
        responses: {
          200: { description: 'Checked out successfully' },
          400: { description: 'No active check-in record found' },
        },
      },
    },
    '/payroll/generate': {
      post: {
        tags: ['Payroll & Compensation'],
        summary: 'Calculate and generate monthly payroll batch',
        security: [{ bearerAuth: [] }, { idempotencyKey: [] }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/PayrollGenerationRequest' } } },
        },
        responses: {
          200: { description: 'Payroll batch generated successfully' },
          400: { description: 'Active month cannot be closed before month ends' },
          409: { description: 'Payroll already generated for this period' },
        },
      },
    },
    '/payroll/{id}/approve': {
      put: {
        tags: ['Payroll & Compensation'],
        summary: 'Approve payroll record with ACID transaction and Idempotency key',
        security: [{ bearerAuth: [] }, { idempotencyKey: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          200: { description: 'Payroll approved atomically' },
          404: { description: 'Payroll record not found in organization' },
        },
      },
    },
    '/plans': {
      get: {
        tags: ['Subscriptions & Multi-Tenancy'],
        summary: 'List available SaaS subscription plans (cached)',
        responses: {
          200: { description: 'List of subscription tiers and limits' },
        },
      },
    },
  },
};

module.exports = swaggerDocument;

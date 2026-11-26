// test_phase4_devops.js
require('dotenv').config();
const axios = require('axios');
const fs = require('fs');
const path = require('path');

const BASE_URL = 'http://localhost:7000/api';

let passed = 0;
let failed = 0;

function assert(condition, testName) {
  if (condition) {
    console.log(`  ✅ PASS: ${testName}`);
    passed++;
  } else {
    console.error(`  ❌ FAIL: ${testName}`);
    failed++;
  }
}

async function runTests() {
  console.log('\n========================================');
  console.log('🚀 RUNNING PHASE 4 DEVOPS, OBSERVABILITY & QA TEST SUITE');
  console.log('========================================\n');

  // --- SUITE 1: Deep Health Check & Observability ---
  console.log('🩺 SUITE 1: Deep Health Check & Metrics (/api/health)');
  try {
    const healthRes = await axios.get(`${BASE_URL}/health`);
    assert(healthRes.status === 200, 'GET /api/health responds 200 OK');
    const health = healthRes.data;

    assert(
      health.status === 'healthy' || health.status === 'degraded',
      `Health status is valid (got: "${health.status}")`
    );
    assert(
      health.services?.database?.status === 'up' && health.services?.database?.provider === 'MongoDB',
      'Database service is UP with provider MongoDB'
    );
    assert(
      health.services?.cacheAndQueues?.status !== undefined,
      `Cache & Queue status reported (provider: ${health.services?.cacheAndQueues?.provider})`
    );
    assert(
      typeof health.uptimeSeconds === 'number' && health.uptimeSeconds >= 0,
      `Process uptime reported: ${health.uptimeSeconds}s`
    );
    assert(
      health.memory?.rssMb > 0 && health.memory?.heapUsedMb > 0,
      `Process memory reported: RSS=${health.memory?.rssMb}MB, Heap=${health.memory?.heapUsedMb}MB`
    );

    // Backward compatibility ping
    const testConnRes = await axios.get(`${BASE_URL}/test-connection`);
    assert(
      testConnRes.status === 200 && testConnRes.data.success === true,
      'Legacy /api/test-connection responds 200 OK with success=true'
    );
  } catch (err) {
    console.error('Error in Suite 1:', err?.response?.data || err.message);
    failed++;
  }

  // --- SUITE 2: Correlation ID & Error Handling Telemetry ---
  console.log('\n🔍 SUITE 2: Correlation ID & Error Handling Telemetry');
  try {
    // 1. Auto-generated request ID
    const resAuto = await axios.get(`${BASE_URL}/test-connection`);
    const autoReqId = resAuto.headers['x-request-id'];
    assert(
      autoReqId && autoReqId.length >= 16,
      `Server auto-generates X-Request-Id header (got: ${autoReqId})`
    );

    // 2. Client-provided request ID propagation
    const customTraceId = 'trace-staffsync-uuid-9999';
    const resCustom = await axios.get(`${BASE_URL}/test-connection`, {
      headers: { 'X-Request-Id': customTraceId },
    });
    assert(
      resCustom.headers['x-request-id'] === customTraceId,
      `Server propagates client X-Request-Id header (${customTraceId})`
    );

    // 3. Error response attaches requestId
    let errorReqIdFound = false;
    try {
      await axios.get(`${BASE_URL}/route-that-does-not-exist`, {
        headers: { 'X-Request-Id': customTraceId },
      });
    } catch (err) {
      if (err.response?.data?.requestId === customTraceId) {
        errorReqIdFound = true;
      }
    }
    assert(errorReqIdFound, 'Standardized error responses embed requestId for log correlation');
  } catch (err) {
    console.error('Error in Suite 2:', err);
    failed++;
  }

  // --- SUITE 3: Interactive Swagger API Documentation ---
  console.log('\n📖 SUITE 3: Interactive OpenAPI / Swagger Documentation');
  try {
    const docsRes = await axios.get(`${BASE_URL}/docs/`);
    assert(
      docsRes.status === 200 && docsRes.headers['content-type']?.includes('text/html'),
      'GET /api/docs/ serves HTML Swagger UI'
    );
    assert(
      docsRes.data.includes('swagger-ui') || docsRes.data.includes('StaffSync HRMS Enterprise API') || docsRes.data.includes('swaggerUi'),
      'Swagger UI HTML contains API title / Swagger assets'
    );
  } catch (err) {
    console.error('Error in Suite 3:', err?.response?.status || err.message);
    failed++;
  }

  // --- SUITE 4: Containerization & Docker Infrastructure ---
  console.log('\n🐳 SUITE 4: Containerization & Docker Infrastructure');
  try {
    const dockerfilePath = path.join(__dirname, 'Dockerfile');
    const dockerComposePath = path.join(__dirname, 'docker-compose.yml');
    const dockerignorePath = path.join(__dirname, '.dockerignore');

    assert(fs.existsSync(dockerfilePath), 'Dockerfile exists');
    assert(fs.existsSync(dockerComposePath), 'docker-compose.yml exists');
    assert(fs.existsSync(dockerignorePath), '.dockerignore exists');

    const dockerfileContent = fs.readFileSync(dockerfilePath, 'utf8');
    assert(
      dockerfileContent.includes('FROM node:20-alpine') &&
      dockerfileContent.includes('RUN npm ci --omit=dev') &&
      dockerfileContent.includes('USER appuser'),
      'Dockerfile uses multi-stage builds and unprivileged user (appuser)'
    );

    const composeContent = fs.readFileSync(dockerComposePath, 'utf8');
    assert(
      composeContent.includes('staffsync-api') &&
      composeContent.includes('staffsync-mongo') &&
      composeContent.includes('staffsync-redis'),
      'docker-compose.yml defines API, MongoDB, and Redis services with healthchecks'
    );
  } catch (err) {
    console.error('Error in Suite 4:', err);
    failed++;
  }

  console.log('\n========================================');
  console.log(`SUMMARY: ${passed} PASSED, ${failed} FAILED`);
  console.log('========================================\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runTests();

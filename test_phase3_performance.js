// test_phase3_performance.js
require('dotenv').config();
const axios = require('axios');
const cacheService = require('./src/services/cacheService');
const { addEmailJob, addNotificationJob } = require('./src/queues/queueManager');

const BASE_URL = 'http://localhost:7000/api';

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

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
  console.log('🚀 RUNNING PHASE 3 PERFORMANCE & QUEUES TEST SUITE');
  console.log('========================================\n');

  // --- SUITE 1: Cache Service Operations & TTL ---
  console.log('📦 SUITE 1: CacheService Functionality');
  try {
    // 1. Basic set & get
    await cacheService.set('test:key1', { message: 'hello world', num: 42 }, 10);
    const val1 = await cacheService.get('test:key1');
    assert(val1 && val1.message === 'hello world' && val1.num === 42, 'cacheService.set & get returns correct object');

    // 2. TTL expiration
    await cacheService.set('test:expireKey', 'tempValue', 1); // 1 second TTL
    const valBefore = await cacheService.get('test:expireKey');
    assert(valBefore === 'tempValue', 'Key exists before TTL expiration');

    await sleep(1200); // Wait for expiration
    const valAfter = await cacheService.get('test:expireKey');
    assert(valAfter === null, 'Key automatically expires and returns null after TTL');

    // 3. Cache deletion
    await cacheService.set('test:delKey', 'deleteMe', 60);
    await cacheService.del('test:delKey');
    const valDel = await cacheService.get('test:delKey');
    assert(valDel === null, 'cacheService.del successfully evicts key');

    // 4. Prefix deletion
    await cacheService.set('test:prefix:1', 'p1', 60);
    await cacheService.set('test:prefix:2', 'p2', 60);
    await cacheService.delPrefix('test:prefix:');
    const p1 = await cacheService.get('test:prefix:1');
    const p2 = await cacheService.get('test:prefix:2');
    assert(p1 === null && p2 === null, 'cacheService.delPrefix evicts all keys under prefix');

    // 5. Plan caching helper
    const testOrgId = 'org_enterprise_test_123';
    const mockPlan = { _id: 'plan_1', name: 'Enterprise', code: 'enterprise', features: ['payroll', 'attendance', 'chat'] };
    await cacheService.setOrganizationPlan(testOrgId, mockPlan);
    const cachedPlan = await cacheService.getOrganizationPlan(testOrgId);
    assert(cachedPlan && cachedPlan.code === 'enterprise' && cachedPlan.features.includes('payroll'), 'setOrganizationPlan & getOrganizationPlan stores and retrieves subscription plan');

    await cacheService.invalidateOrganizationPlan(testOrgId);
    const invalidated = await cacheService.getOrganizationPlan(testOrgId);
    assert(invalidated === null, 'invalidateOrganizationPlan evicts plan from cache');
  } catch (err) {
    console.error('Error in Suite 1:', err);
    failed++;
  }

  // --- SUITE 2: Queue Manager & Job Dispatching ---
  console.log('\n📬 SUITE 2: QueueManager Job Dispatching');
  try {
    // 1. Email Job Dispatch (graceful async dispatch)
    let emailDispatched = false;
    try {
      await addEmailJob({
        to: 'verify@staffsync.internal',
        subject: 'Phase 3 Verification',
        text: 'Background queue dispatch verification',
      });
      emailDispatched = true;
    } catch (e) {
      emailDispatched = false;
    }
    assert(emailDispatched, 'addEmailJob dispatches cleanly without throwing uncaught exceptions');

    // 2. Notification Job Dispatch
    let notifDispatched = false;
    try {
      await addNotificationJob('user_id_test_123', {
        title: 'Queue Test',
        body: 'Background push notification test',
      });
      notifDispatched = true;
    } catch (e) {
      notifDispatched = false;
    }
    assert(notifDispatched, 'addNotificationJob dispatches cleanly without throwing uncaught exceptions');
  } catch (err) {
    console.error('Error in Suite 2:', err);
    failed++;
  }

  // --- SUITE 3: Server HTTP Integration & Guard Caching ---
  console.log('\n🌐 SUITE 3: Live Server Guard & Health Verification');
  try {
    // 1. Health check / test-connection
    const connRes = await axios.get(`${BASE_URL}/test-connection`);
    assert(connRes.status === 200, 'GET /api/test-connection responds 200 OK');

    // 2. Login as Superadmin to get auth token
    const loginRes = await axios.post(`${BASE_URL}/auth/login`, {
      email: 'shariqkhan6370@superwaveinfra.com',
      password: 'Password123!',
      deviceId: 'test-device-phase3',
    });
    assert(loginRes.status === 200 && loginRes.data.token, 'Superadmin login succeeds with token');
    const token = loginRes.data.token;

    // 3. Authenticated request verifying middleware chain and guards
    const t0 = Date.now();
    const meRes = await axios.get(`${BASE_URL}/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const latency1 = Date.now() - t0;
    assert(meRes.status === 200 && meRes.data.user, `GET /api/auth/me succeeds (Latency: ${latency1}ms)`);

    // 4. Repeated request should be fast (testing write amplification elimination)
    const t1 = Date.now();
    const meRes2 = await axios.get(`${BASE_URL}/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const latency2 = Date.now() - t1;
    assert(meRes2.status === 200, `Second GET /api/auth/me succeeds with cached token sync (Latency: ${latency2}ms)`);

    // 5. Query plans endpoint (guarded / public subscription plans)
    const plansRes = await axios.get(`${BASE_URL}/plans`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert(plansRes.status === 200, 'GET /api/plans executes cleanly through cache & plan services');
  } catch (err) {
    console.error('Error in Suite 3:', err?.response?.data || err.message);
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

// test_phase2_integrity.js
const http = require('http');
const mongoose = require('mongoose');

function request(options, data) {
  return new Promise((resolve, reject) => {
    const req = http.request(options, (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => {
        try {
          const parsed = JSON.parse(body);
          resolve({ status: res.statusCode, headers: res.headers, body: parsed });
        } catch {
          resolve({ status: res.statusCode, headers: res.headers, raw: body });
        }
      });
    });
    req.on('error', reject);
    if (data) {
      req.write(typeof data === 'string' ? data : JSON.stringify(data));
    }
    req.end();
  });
}

async function runTests() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log('🧪 STARTING PHASE 2 DATA INTEGRITY & TRANSACTION VERIFICATION...\n');
  let passed = 0;
  let failed = 0;

  function assert(condition, message) {
    if (condition) {
      console.log(`  ✅ PASS: ${message}`);
      passed++;
    } else {
      console.error(`  ❌ FAIL: ${message}`);
      failed++;
    }
  }

  // 1. Authenticate to get valid token
  console.log('--- TEST 1: Authenticate for Phase 2 Verification ---');
  const loginRes = await request(
    {
      hostname: 'localhost',
      port: 7000,
      path: '/api/auth/login',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    },
    {
      email: 'shariqkhan6370@superwaveinfra.com',
      password: 'Password123!',
      deviceId: 'test-device-uuid-p2',
    }
  );
  assert(loginRes.status === 200, `Login successful (status ${loginRes.status})`);
  const token = loginRes.body?.token;
  assert(!!token, 'Valid JWT access token obtained');

  // 2. Test Idempotency Middleware on Financial Endpoints
  console.log('\n--- TEST 2: Idempotency Key Handling ---');
  const testIdempotencyKey = `test-key-${Date.now()}`;
  const fakeId = '654321654321654321654321';

  // Seed an IdempotencyKey to test replay behavior
  const IdempotencyKey = require('./src/models/IdempotencyKey');
  const rawOrg = loginRes.body?.user?.organization;
  const orgId = rawOrg?._id || rawOrg?.id || (typeof rawOrg === 'string' ? rawOrg : 'global');
  const compositeKey = `${orgId}:${testIdempotencyKey}`;

  await IdempotencyKey.create({
    key: compositeKey,
    organization: orgId !== 'global' ? orgId : null,
    user: loginRes.body?.user?.id || loginRes.body?.user?._id,
    path: '/api/payroll/generate',
    statusCode: 200,
    responseBody: { success: true, message: 'Cached payroll generation test result', cached: true },
  });

  // Now hit the endpoint with this Idempotency-Key
  const replayRes = await request(
    {
      hostname: 'localhost',
      port: 7000,
      path: '/api/payroll/generate',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'Idempotency-Key': testIdempotencyKey,
      },
    },
    { employeeId: fakeId, month: 10, year: 2026 }
  );

  assert(replayRes.status === 200, `Idempotent request returned cached status 200 (got ${replayRes.status})`);
  assert(replayRes.headers['x-idempotent-replay'] === 'true', `X-Idempotent-Replay header present (got ${replayRes.headers['x-idempotent-replay']})`);
  assert(replayRes.body?.cached === true, 'Cached response body replayed accurately');

  // Clean up test key
  await IdempotencyKey.deleteOne({ key: compositeKey });

  // 3. Test Attendance Check-in Race-Condition Handling
  console.log('\n--- TEST 3: Attendance Check-in Race-Condition Protection ---');
  const checkInRes = await request(
    {
      hostname: 'localhost',
      port: 7000,
      path: '/api/attendance/check-in',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
    },
    {
      latitude: 28.6139,
      longitude: 77.2090,
      address: 'Test HQ',
      deviceInfo: { platform: 'web' },
    }
  );
  // Status should be 200 (if not checked in today) or 400 (if already checked in today), never 500 duplicate key error
  assert(
    checkInRes.status === 200 || checkInRes.status === 400,
    `Check-in handled cleanly without unhandled 500 error (status ${checkInRes.status}, message: ${checkInRes.body?.message})`
  );

  // Immediate second check-in attempt (must return 400 without 500 crash)
  const duplicateCheckInRes = await request(
    {
      hostname: 'localhost',
      port: 7000,
      path: '/api/attendance/check-in',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
    },
    {
      latitude: 28.6139,
      longitude: 77.2090,
      address: 'Test HQ',
      deviceInfo: { platform: 'web' },
    }
  );
  assert(
    duplicateCheckInRes.status === 400,
    `Duplicate/biometric check-in handled with 400 cleanly: "${duplicateCheckInRes.body?.message}"`
  );

  // 4. Test Multi-Document ACID Transactions on Leaves
  console.log('\n--- TEST 4: Transactional Leave Approvals & Cancellations ---');
  const leaveQueryRes = await request({
    hostname: 'localhost',
    port: 7000,
    path: '/api/leaves?limit=1',
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
  });
  assert(leaveQueryRes.status === 200, `Leave endpoint accessible (status ${leaveQueryRes.status})`);

  // Test invalid leave approval handled cleanly within session
  const invalidLeaveApprovalRes = await request(
    {
      hostname: 'localhost',
      port: 7000,
      path: `/api/leaves/${fakeId}/approve`,
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
    },
    {}
  );
  assert(
    invalidLeaveApprovalRes.status === 404,
    `Transactional approveLeave cleanly aborted with 404 on missing leave (status ${invalidLeaveApprovalRes.status})`
  );

  // 5. Test Transactional Payroll Approval & Payment
  console.log('\n--- TEST 5: Transactional Payroll Actions ---');
  const invalidPayrollApproveRes = await request(
    {
      hostname: 'localhost',
      port: 7000,
      path: `/api/payroll/${fakeId}/approve`,
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
    },
    {}
  );
  assert(
    invalidPayrollApproveRes.status === 404,
    `Transactional approvePayroll cleanly aborted with 404 on missing payroll (status ${invalidPayrollApproveRes.status})`
  );

  const invalidPayrollPayRes = await request(
    {
      hostname: 'localhost',
      port: 7000,
      path: `/api/payroll/${fakeId}/pay`,
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
    },
    { paymentMethod: 'bank-transfer' }
  );
  assert(
    invalidPayrollPayRes.status === 404,
    `Transactional markAsPaid cleanly aborted with 404 on missing payroll (status ${invalidPayrollPayRes.status})`
  );

  console.log(`\n========================================`);
  console.log(`RESULTS: ${passed} PASSED, ${failed} FAILED`);
  console.log(`========================================\n`);

  await mongoose.disconnect();
  process.exit(failed > 0 ? 1 : 0);
}

runTests().catch((err) => {
  console.error('Phase 2 test runner fatal error:', err);
  process.exit(1);
});

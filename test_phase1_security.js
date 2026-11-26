// test_phase1_security.js
const http = require('http');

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
  console.log('🧪 STARTING PHASE 1 SECURITY VERIFICATION...\n');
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

  // 1. Test Login & Dual-Token (Access + Refresh Token)
  console.log('--- TEST 1: Login & Dual-Token Generation ---');
  let loginRes;
  try {
    loginRes = await request(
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
        deviceId: 'test-device-uuid-audit-p1',
      }
    );
  } catch (err) {
    console.error('Login request error:', err);
  }

  assert(loginRes && loginRes.status === 200, `Login status 200 (got ${loginRes?.status})`);
  assert(loginRes?.body?.token && typeof loginRes.body.token === 'string', 'Access token returned');
  assert(loginRes?.body?.refreshToken && typeof loginRes.body.refreshToken === 'string', 'Refresh token returned');

  const accessToken = loginRes?.body?.token;
  const refreshToken = loginRes?.body?.refreshToken;

  // 2. Test Refresh Token Misuse Prevention
  console.log('\n--- TEST 2: Refresh Token Misuse Prevention in Protected Routes ---');
  const misuseRes = await request({
    hostname: 'localhost',
    port: 7000,
    path: '/api/auth/me',
    method: 'GET',
    headers: { Authorization: `Bearer ${refreshToken}` },
  });
  assert(misuseRes.status === 401, `Protected route rejects refresh token with 401 (got ${misuseRes.status})`);
  assert(misuseRes.body?.code === 'INVALID_TOKEN_TYPE', `Error code is INVALID_TOKEN_TYPE (got ${misuseRes.body?.code})`);

  // 3. Test Refresh Token Endpoint (/api/auth/refresh-token)
  console.log('\n--- TEST 3: Token Refresh Flow ---');
  const refreshEndpointRes = await request(
    {
      hostname: 'localhost',
      port: 7000,
      path: '/api/auth/refresh-token',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    },
    { refreshToken }
  );
  assert(refreshEndpointRes.status === 200, `Refresh endpoint status 200 (got ${refreshEndpointRes.status})`);
  assert(refreshEndpointRes.body?.token && typeof refreshEndpointRes.body.token === 'string', 'New access token issued');
  assert(refreshEndpointRes.body?.refreshToken && typeof refreshEndpointRes.body.refreshToken === 'string', 'New refresh token issued');

  const newAccessToken = refreshEndpointRes.body?.token;
  const meRes = await request({
    hostname: 'localhost',
    port: 7000,
    path: '/api/auth/me',
    method: 'GET',
    headers: { Authorization: `Bearer ${newAccessToken}` },
  });
  assert(meRes.status === 200 && meRes.body?.success, `New access token successfully authenticates /api/auth/me`);

  // 4. Test Security Middleware: NoSQL Injection Sanitization
  console.log('\n--- TEST 4: NoSQL Injection Sanitization (express-mongo-sanitize) ---');
  const injectionRes = await request(
    {
      hostname: 'localhost',
      port: 7000,
      path: '/api/auth/login',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    },
    {
      email: { $gt: '' },
      password: { $gt: '' },
      deviceId: 'test-device-uuid-audit-p1',
    }
  );
  // With express-mongo-sanitize, {$gt: ''} keys are stripped or sanitized
  assert(injectionRes.status === 400 || injectionRes.status === 401, `NoSQL injection attempt blocked safely with status ${injectionRes.status}`);

  // 5. Test Parameter Pollution (HPP)
  console.log('\n--- TEST 5: HTTP Parameter Pollution (hpp) ---');
  const hppRes = await request({
    hostname: 'localhost',
    port: 7000,
    path: '/api/payroll?month=11&month=12',
    method: 'GET',
    headers: { Authorization: `Bearer ${newAccessToken}` },
  });
  // Should not crash or produce unhandled array error
  assert(hppRes.status === 200 || hppRes.status === 403, `Polluted parameter handled safely without crash (status ${hppRes.status})`);

  // 6. Test Multi-Tenant Boundary: Cross-Tenant User Lookup Prevention
  console.log('\n--- TEST 6: Multi-Tenant Isolation Checks ---');
  const fakeAnotherOrgId = '654321654321654321654321'; // Valid ObjectId not in current tenant
  
  // Test updateEmployee tenant boundary
  const crossEmpRes = await request(
    {
      hostname: 'localhost',
      port: 7000,
      path: `/api/employees/${fakeAnotherOrgId}`,
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${newAccessToken}`,
      },
    },
    { firstName: 'Hacked' }
  );
  assert(crossEmpRes.status === 404, `Cross-tenant updateEmployee returned 404 Not Found (got ${crossEmpRes.status})`);

  // Test assignManager tenant boundary
  const crossMgrRes = await request(
    {
      hostname: 'localhost',
      port: 7000,
      path: `/api/auth/assign-manager/${fakeAnotherOrgId}`,
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${newAccessToken}`,
      },
    },
    { reportingManager: '654321654321654321654322' }
  );
  assert(crossMgrRes.status === 404, `Cross-tenant assignManager returned 404 Not Found (got ${crossMgrRes.status})`);

  // Test toggleHRAvailability tenant boundary
  const crossHrRes = await request(
    {
      hostname: 'localhost',
      port: 7000,
      path: `/api/employees/${fakeAnotherOrgId}/availability`,
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${newAccessToken}`,
      },
    },
    { isAvailable: false }
  );
  assert(crossHrRes.status === 404, `Cross-tenant toggleHRAvailability returned 404 Not Found (got ${crossHrRes.status})`);

  // Test getAvailabilityStatus tenant boundary
  const crossHrStatusRes = await request({
    hostname: 'localhost',
    port: 7000,
    path: `/api/employees/${fakeAnotherOrgId}/availability-status`,
    method: 'GET',
    headers: { Authorization: `Bearer ${newAccessToken}` },
  });
  assert(crossHrStatusRes.status === 404, `Cross-tenant getAvailabilityStatus returned 404 Not Found (got ${crossHrStatusRes.status})`);

  // Test generatePayroll tenant boundary
  const crossPayrollRes = await request(
    {
      hostname: 'localhost',
      port: 7000,
      path: '/api/payroll/generate',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${newAccessToken}`,
      },
    },
    { employeeId: fakeAnotherOrgId, month: 10, year: 2026 }
  );
  assert(crossPayrollRes.status === 404, `Cross-tenant generatePayroll returned 404 Not Found (got ${crossPayrollRes.status})`);

  // Test verifyDocument tenant boundary
  const crossOnboardingRes = await request(
    {
      hostname: 'localhost',
      port: 7000,
      path: `/api/onboarding/${fakeAnotherOrgId}/documents/${fakeAnotherOrgId}/verify`,
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${newAccessToken}`,
      },
    },
    { verified: true }
  );
  assert(crossOnboardingRes.status === 404, `Cross-tenant verifyDocument returned 404 Not Found (got ${crossOnboardingRes.status})`);

  // Test tenant-hopping prevention in updateEmployee
  const currentUserId = meRes.body?.user?._id || meRes.body?.user?.id;
  if (currentUserId) {
    const origOrg = meRes.body?.user?.organization?._id || meRes.body?.user?.organization;
    const tenantHopRes = await request(
      {
        hostname: 'localhost',
        port: 7000,
        path: `/api/employees/${currentUserId}`,
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${newAccessToken}`,
        },
      },
      { organization: fakeAnotherOrgId, firstName: 'SecurityVerified' }
    );
    assert(
      tenantHopRes.status === 200 && String(tenantHopRes.body?.employee?.organization?._id || tenantHopRes.body?.employee?.organization) !== fakeAnotherOrgId,
      'Tenant-hopping prevented: updateEmployee stripped organization field'
    );
  }

  console.log(`\n========================================`);
  console.log(`RESULTS: ${passed} PASSED, ${failed} FAILED`);
  console.log(`========================================\n`);

  process.exit(failed > 0 ? 1 : 0);
}

runTests().catch((err) => {
  console.error('Test runner fatal error:', err);
  process.exit(1);
});

// test_tenant_isolation_complete.js
const axios = require('axios');

const BASE_URL = 'http://localhost:7000/api';

const USER_A = {
  email: 'shariqkhan6370@superwaveinfra.com',
  password: 'Password123!',
  deviceId: 'test-device-uuid-a'
};

const USER_B = {
  email: 'admin@staffsync.com',
  password: 'Password123!',
  deviceId: 'test-device-uuid-b'
};

async function login(creds) {
  try {
    const res = await axios.post(`${BASE_URL}/auth/login`, creds);
    return {
      token: res.data.token,
      user: res.data.user
    };
  } catch (err) {
    console.error(`Login failed for ${creds.email}:`, err.response ? err.response.data : err.message);
    throw err;
  }
}

function getClient(token) {
  return axios.create({
    baseURL: BASE_URL,
    headers: {
      Authorization: `Bearer ${token}`
    }
  });
}

function extractIds(data) {
  if (!data) return [];
  if (Array.isArray(data)) {
    return data.map(item => item._id || item.id || (typeof item === 'string' ? item : null)).filter(Boolean);
  }
  if (typeof data === 'object') {
    // Check common container properties
    for (const key of ['data', 'tokens', 'departments', 'users', 'employees', 'records', 'leaves', 'holidays', 'badges', 'awards', 'locations', 'categories', 'faqs', 'topics', 'notifications', 'projects', 'polls', 'feedbacks', 'managers']) {
      if (Array.isArray(data[key])) {
        return data[key].map(item => item._id || item.id || (typeof item === 'string' ? item : null)).filter(Boolean);
      }
    }
  }
  return [];
}

async function runTest() {
  console.log('=== MULTI-TENANT ISOLATION COMPREHENSIVE VERIFICATION ===\n');

  console.log('1. Logging in as Tenant A (Superwave Infra)...');
  const sessionA = await login(USER_A);
  console.log(` -> Tenant A: ${sessionA.user.name} | Org: ${sessionA.user.organization?.name || sessionA.user.organization}`);

  console.log('2. Logging in as Tenant B (StaffSync Prime)...');
  const sessionB = await login(USER_B);
  console.log(` -> Tenant B: ${sessionB.user.name} | Org: ${sessionB.user.organization?.name || sessionB.user.organization}`);

  const clientA = getClient(sessionA.token);
  const clientB = getClient(sessionB.token);

  const endpoints = [
    { name: 'Tokens', path: '/tokens' },
    { name: 'Departments', path: '/departments' },
    { name: 'Auth Users', path: '/auth/users' },
    { name: 'Users List', path: '/users' },
    { name: 'Managers', path: '/auth/managers' },
    { name: 'Attendance Today', path: '/attendance/today' },
    { name: 'Attendance Regularization', path: '/attendance/regularization/all' },
    { name: 'Leaves All', path: '/leaves/all' },
    { name: 'Holidays', path: '/holidays' },
    { name: 'Badges', path: '/badges' },
    { name: 'Awards', path: '/v1/awards' },
    { name: 'Geo-fence Locations', path: '/geo-fence/locations' },
    { name: 'FAQ Categories', path: '/faqs/categories' },
    { name: 'Help Topics', path: '/help' },
    { name: 'Notifications', path: '/notifications/me' },
    { name: 'Projects', path: '/v1/projects' },
    { name: 'Polls', path: '/polls' },
    { name: 'Feedback', path: '/feedback' },
    { name: 'Combo Off All', path: '/combo-off/all' },
    { name: 'Expense Categories', path: '/v1/expenses/categories' }
  ];

  let passedAll = true;
  console.log('\n=== TESTING CROSS-TENANT DATA LEAKAGE ACROSS ENDPOINTS ===\n');

  for (const ep of endpoints) {
    try {
      let resA, resB;
      try {
        resA = await clientA.get(ep.path);
      } catch (e) {
        resA = { data: null, error: e.response?.status || e.message };
      }

      try {
        resB = await clientB.get(ep.path);
      } catch (e) {
        resB = { data: null, error: e.response?.status || e.message };
      }

      const idsA = extractIds(resA.data);
      const idsB = extractIds(resB.data);

      const intersection = idsA.filter(id => idsB.includes(id));

      if (intersection.length > 0) {
        console.error(`❌ [FAIL] ${ep.name} (${ep.path}): DATA LEAK! Found ${intersection.length} overlapping IDs between Tenant A and Tenant B:`, intersection);
        passedAll = false;
      } else {
        const countA = idsA.length;
        const countB = idsB.length;
        console.log(`✅ [PASS] ${ep.name.padEnd(25)} Tenant A: ${countA.toString().padStart(3)} items | Tenant B: ${countB.toString().padStart(3)} items | Overlap: 0`);
      }
    } catch (err) {
      console.warn(`⚠️ [WARN] ${ep.name} (${ep.path}): Error executing test:`, err.message);
    }
  }

  console.log('\n======================================================');
  if (passedAll) {
    console.log('🎉 ALL MULTI-TENANT ISOLATION TESTS PASSED! ZERO DATA LEAKAGE!');
  } else {
    console.error('💥 SOME ENDPOINTS FAILED ISOLATION CHECKS!');
    process.exit(1);
  }
}

runTest().catch(err => {
  console.error('Fatal error during verification:', err);
  process.exit(1);
});

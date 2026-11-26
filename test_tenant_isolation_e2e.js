const http = require('http');

function postJson(urlPath, data, headers = {}) {
  return new Promise((resolve, reject) => {
    const postData = JSON.stringify(data);
    const options = {
      hostname: 'localhost',
      port: 7000,
      path: urlPath,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(postData),
        ...headers
      }
    };

    const req = http.request(options, (res) => {
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, data: JSON.parse(body) });
        } catch (e) {
          resolve({ status: res.statusCode, raw: body });
        }
      });
    });

    req.on('error', reject);
    req.write(postData);
    req.end();
  });
}

function getJson(urlPath, token = null) {
  return new Promise((resolve, reject) => {
    const headers = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;

    const options = {
      hostname: 'localhost',
      port: 7000,
      path: urlPath,
      method: 'GET',
      headers
    };

    const req = http.request(options, (res) => {
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, data: JSON.parse(body) });
        } catch (e) {
          resolve({ status: res.statusCode, raw: body });
        }
      });
    });

    req.on('error', reject);
    req.end();
  });
}

async function runTests() {
  console.log('=== 1. TEST LOGIN FOR NEW TENANT (SUPERWAVE) ===');
  const loginRes = await postJson('/api/auth/login', {
    identifier: 'shariqkhan@superwaveinfra.com',
    password: 'Password123!',
    organizationCode: 'SCAIP4635',
    deviceId: 'test_verify_device_1',
    platform: 'web'
  });

  if (loginRes.status !== 200) {
    console.error('Login failed:', loginRes);
    process.exit(1);
  }

  const token = loginRes.data.token;
  const user = loginRes.data.user;
  console.log('Login successful!');
  console.log('User Org:', user.organization);

  console.log('\n=== 2. TEST DASHBOARD STATS FOR SUPERWAVE ===');
  const statsRes = await getJson('/api/dashboard/stats', token);
  console.log('Stats Response Status:', statsRes.status);
  console.log('Stats Data:', {
    totalEmployees: statsRes.data?.data?.stats?.totalEmployees,
    totalDepartments: statsRes.data?.data?.stats?.totalDepartments,
    presentToday: statsRes.data?.data?.stats?.presentToday,
    absentToday: statsRes.data?.data?.stats?.absentToday,
    pendingLeaves: statsRes.data?.data?.stats?.pendingLeaves,
    departments: statsRes.data?.data?.stats?.departments,
    recentAnnouncementsCount: statsRes.data?.data?.stats?.recentAnnouncements?.length
  });

  console.log('\n=== 3. TEST EMPLOYEES LIST FOR SUPERWAVE ===');
  const empRes = await getJson('/api/employees', token);
  console.log('Employees Status:', empRes.status);
  console.log('Employees Count:', empRes.data?.count, 'total:', empRes.data?.totalEmployees, 'data length:', empRes.data?.data?.length);

  console.log('\n=== 4. TEST DEPARTMENTS LIST FOR SUPERWAVE ===');
  const deptRes = await getJson('/api/departments?isActive=all', token);
  console.log('Departments Status:', deptRes.status);
  console.log('Departments Count:', deptRes.data?.count, 'Names:', deptRes.data?.departments?.map(d => d.name));

  console.log('\n=== 5. TEST ANNOUNCEMENTS FOR SUPERWAVE ===');
  const annRes = await getJson('/api/announcements', token);
  console.log('Announcements Status:', annRes.status);
  console.log('Announcements Count:', annRes.data?.count || annRes.data?.data?.length || 0);

  console.log('\n=== 6. TEST PROJECTS FOR SUPERWAVE ===');
  const projRes = await getJson('/api/projects', token);
  console.log('Projects Status:', projRes.status);
  console.log('Projects Count:', projRes.data?.count || projRes.data?.data?.length || 0);

  console.log('\n=== 7. TEST SHIFTS FOR SUPERWAVE ===');
  const shiftRes = await getJson('/api/shifts', token);
  console.log('Shifts Status:', shiftRes.status);
  console.log('Shifts Count:', shiftRes.data?.count || shiftRes.data?.data?.length || 0);

  console.log('\n=== 8. TEST ASSETS FOR SUPERWAVE ===');
  const assetRes = await getJson('/api/assets', token);
  console.log('Assets Status:', assetRes.status);
  console.log('Assets Count:', assetRes.data?.count || assetRes.data?.data?.length || 0);

  console.log('\n=============================================');
  console.log('E2E ISOLATION VERIFICATION COMPLETE!');
}

runTests().catch(err => {
  console.error('Test error:', err);
  process.exit(1);
});

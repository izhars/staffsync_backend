// src/routes/index.js
const { Router } = require('express');

/**
 * Central API route registry.
 * Each entry: { path: '/mount-path', router: require('./file') }
 * Add new routes here — no need to touch app.js.
 */
const routes = [
  { path: '/auth', router: require('./routes/authRoutes') },
  { path: '/employees', router: require('./routes/employeeRoutes') },
  { path: '/manager', router: require('./routes/managerRoutes') },
  { path: '/attendance', router: require('./routes/attendanceRoutes') },
  { path: '/leaves', router: require('./routes/leaveRoutes') },
  { path: '/departments', router: require('./routes/departmentRoutes') },
  { path: '/announcements', router: require('./routes/announcementRoutes') },
  { path: '/assets', router: require('./routes/assetRoutes') },
  { path: '/dashboard', router: require('./routes/dashboardRoutes') },
  { path: '/holidays', router: require('./routes/holidayRoutes') },
  { path: '/celebrations', router: require('./routes/celebrationRoutes') },
  { path: '/chat', router: require('./routes/chatRoutes') },
  { path: '/feedbacks', router: require('./routes/feedbackRoutes') },
  { path: '/polls', router: require('./routes/pollRoutes') },
  { path: '/awards', router: require('./routes/awardRoutes') },
  { path: '/badges', router: require('./routes/badgeRoutes') },
  { path: '/notifications', router: require('./routes/notificationRoutes') },
  { path: '/cron', router: require('./routes/cronTestRoutes') },
  { path: '/combooff', router: require('./routes/comboOffRoutes') },
  { path: '/faqs', router: require('./routes/faqRoutes') },
  { path: '/help-topics', router: require('./routes/helpRoutes') },
  { path: '/tickets', router: require('./routes/ticketRoutes') },
  { path: '/about', router: require('./routes/aboutRoutes') },
  { path: '/email', router: require('./routes/emailRoutes') },
  { path: '/upload', router: require('./routes/uploadRoutes') },
  { path: '/tasks', router: require('./routes/taskRoutes') },
  { path: '/system', router: require('./routes/systemRoutes') },
  { path: '/projects', router: require('./routes/projectRoutes') },
  { path: '/project-roles', router: require('./routes/roleRoutes') },
  { path: '/tokens', router: require('./routes/tokenRoutes') },
  { path: '/debug', router: require('./routes/debugRoutes') },
  { path: '/daily-tasks', router: require('./routes/dailyTaskRoutes') },
  { path: '/calls', router: require('./routes/callRoutes') },
  { path: '/employee-interactions', router: require('./routes/employeeInteractionRoutes') },
  { path: '/rfid-scans', router: require('./routes/rfidRoutes') },
  { path: '/plate', router: require('./routes/numberPlateRoutes') },
  { path: '/geo-fence', router: require('./routes/geoFence') },
  { path: '/geocode', router: require('./routes/geocode') },
  { path: '/face', router: require('./routes/faceRoutes') },
  { path: '/shifts', router: require('./routes/shiftsRoutes') },
  { path: '/test_notifications', router: require('./routes/notifications.test') },
  { path: '/onboarding', router: require('./routes/onboardingRoutes') },
  { path: '/pre-onboarding', router: require('./routes/preOnboardingRoutes') },
  { path: '/resignations', router: require('./routes/resignationRoutes') },
  { path: '/recruitment', router: require('./routes/recruitmentRoutes') },
  { path: '/dev', router: require('./routes/devRoutes') },
  { path: '/notifications-preferences', router: require('./routes/notificationPrefrenceRoutes') },
  { path: '/apk', router: require('./routes/apkRoutes') },
  { path: '/quotes', router: require('./routes/quoteRoutes') },

  { path: '/expenses', router: require('./routes/expenseRoutes') },
  { path: '/expense-categories', router: require('./routes/expenseCategoryRoutes') },
  { path: '/payroll', router: require('./routes/payrollRoutes') },
  { path: '/reimbursements', router: require('./routes/reimbursementRoutes') },
  { path: '/policies', router: require('./routes/policyRoutes') },
  { path: '/organizations', router: require('./routes/organizationRoutes') },
  { path: '/plans', router: require('./routes/planRoutes') },
  { path: '/platform', router: require('./routes/platformRoutes') }
];

function registerRoutes(app) {
  const api = Router();
  for (const { path, router } of routes) {
    api.use(path, router);
  }
  app.use('/api', api);
}

module.exports = { registerRoutes, routes };
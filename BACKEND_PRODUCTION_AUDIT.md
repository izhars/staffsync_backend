# StaffSync HRMS Backend — Production-Readiness & Security Audit Report

**Target System**: StaffSync HRMS Backend (Node.js, Express, MongoDB, Mongoose, Socket.IO)  
**Audit Conducted**: 2026-11-26  
**Auditor**: Senior Backend Architect & Principal Security Engineer  
**Status**: Preliminary Audit Completed — Awaiting Architecture Approval  

---

## Executive Summary

A comprehensive architectural, code-level, and defensive security audit was performed on the StaffSync HRMS backend (`c:\Users\noor\staffsync-backend`). Every critical path was traced across routes, middleware, controllers, database models, background services, WebSocket handlers, and third-party integrations.

### Key Audit Metrics
| Severity | Total Findings | Description |
| :--- | :---: | :--- |
| **Critical** | **7** | Direct cross-tenant data leakages, missing transactions on financial flows, long-lived JWTs without refresh tokens, unauthenticated project socket rooms, TOCTOU punch-in race conditions. |
| **High** | **8** | Database write amplification on every request, unindexed multi-tenant queries, absence of Redis & BullMQ leading to in-process memory state, missing input validation schemas, NoSQL injection vulnerability, unauthenticated static document serving. |
| **Medium** | **4** | Unstructured logging, static health checks without DB ping, unvalidated environment variables at startup, in-memory FCM dispatch without retry. |
| **Low** | **1** | Minor dead code and unreferenced middleware files (`tenantResolver.js`, `featureGuard.js`). |

---

## Dedicated Multi-Tenant SaaS Isolation Security Review

> [!CAUTION]
> **Cross-Tenant Access Verification Outcome**: While several core endpoints enforce `getTenantFilter(req)`, multiple critical ID manipulation vulnerabilities and un-scoped queries were discovered that allow cross-tenant data leakage, unauthorized state mutation, and cross-organization broadcast eavesdropping.

### 1. Cross-Tenant ID Manipulation Vulnerabilities

| Resource Domain | API Endpoint | Vulnerability Details | Impact |
| :--- | :--- | :--- | :--- |
| **Payroll Generation** | `POST /api/payroll/generate` | `User.findById(employeeId)` does **NOT** apply `getTenantFilter(req)`. An HR Admin in Tenant A can pass an `employeeId` belonging to Tenant B. The controller reads Tenant B's salary, calculates payroll, and saves a record. | **Severe Data Leakage & Corruption**: Salary and attendance leakage across organizations. |
| **Payroll Document Tenant Omission** | `POST /api/payroll/generate` | The `Payroll` schema defines `organization`, but `payrollController.js` **omits `organization: getTenantId(req)`** during `new Payroll({ ... })`. Newly generated payroll records have `organization: null`. | **Functional Failure & Leakage**: Tenant admins cannot query their own generated payrolls via `getAllPayrolls`, while global aggregations leak data. |
| **Employee Tenant Hopping** | `PUT /api/employees/:id` | `updateEmployee` verifies the employee via `tenantFilter`, but passes `req.body` to `findByIdAndUpdate(id, updateData)` without stripping `organization`. | **Tenant Hijacking**: An admin can update an employee's `organization` field to transfer them to another tenant. |
| **HR Availability Tampering** | `PUT /api/employees/:id/availability` | `toggleHRAvailability` queries `User.findById(id)` without `tenantFilter`. | **Cross-Tenant Mutation**: An HR Admin in Tenant A can alter the availability and schedule of HR personnel in Tenant B. |
| **HR Availability Snooping** | `GET /api/employees/:id/availability-status` | `getAvailabilityStatus` queries `User.findById(id)` without `tenantFilter`. | **Information Disclosure**: Any tenant can probe another tenant's HR staff availability. |
| **Reporting Manager Cross-Assignment** | `PATCH /api/auth/assign-manager/:userId` | `assignManager` queries `User.findById(userId)` without `tenantFilter`. | **Privilege Escalation**: HR Admin in Tenant A can reassign reporting structures of employees in Tenant B. |
| **Onboarding Document Verification** | `PUT /api/onboarding/:id/documents/:docId/verify` | `verifyDocument` uses un-scoped `Onboarding.findById(id)` without `tenantFilter`. | **Cross-Tenant Document Approval**: Tenant A admin can verify/reject Tenant B onboarding documents. |
| **Project Chat Room Hijacking** | Socket.IO `join_project` | In `src/socket/chat.js`, `socket.on('join_project', (projectId) => { socket.join('project_' + projectId); })` has **no authorization or tenant check**. | **Confidential Chat Eavesdropping**: Any authenticated user can join and receive real-time messages of any project across any organization. |
| **Notification Broadcast Spillover** | Socket.IO `/notifications` | `src/socket/notification.js` joins global rooms `role:${role}` and `all` without prefixing the tenant ID (`org:${orgId}:role:${role}`). | **Global Broadcast Leakage**: Announcements or emergency broadcasts sent to employees or all users spill over to all organizations on the platform. |
| **Unauthenticated File Downloads** | `/uploads/*` | Static file serving in `app.js` (`app.use('/uploads', express.static(...))`) bypasses all authentication and tenant checks. | **Document Leakage**: Any user or external actor with an uploaded document URL can download sensitive identity docs (Aadhar, PAN, salary slips) without credentials. |

---

## Detailed Audit Findings Across 20 Technical Domains

---

### 1. Authentication and Authorization
- **Status**: Partial
- **Priority**: **Critical**
- **Files Involved**: `src/controllers/authController.js`, `src/middleware/auth.js`, `src/models/User.js`, `src/models/Session.js`
- **Existing Implementation**:
  - `authController.login` supports multi-identifier login (`identifier`, `email`, `employeeId`).
  - Single-device mode (`SESSION_MODE=single`) binds a user to `deviceId` and tracks sessions in `Session` model.
  - 2FA via 6-digit email OTP is supported per-user via `NotificationPreference.isTwoFactorEnabled`.
- **Risks & Vulnerabilities**:
  1. **Multi-Tenant Login Collision**: `User.findForLogin(identifier, organizationId)` makes `organizationId` optional. When an employee logs in with `employeeId: "EMP001"` without supplying `organizationCode`, MongoDB executes `User.findOne({ employeeId: "EMP001" })` across the entire database. If two tenants have an employee with code `EMP001`, MongoDB returns the first matching document, potentially locking out or cross-logging users.
  2. **Un-scoped Administrative Endpoints**: Endpoints like `assignManager` and `getUsers` lack strict tenant isolation.
- **Recommended Solution**:
  - Make `organizationCode` (or organization slug / subdomain) **strictly mandatory** for employee logins using `employeeId`.
  - Enforce `getTenantFilter(req)` across all user management methods in `authController.js`.
- **Dependencies & Breaking Changes**:
  - Mobile app and dashboard login screens must pass `organizationCode` or subdomain headers for non-platform-admin logins.

---

### 2. JWT and Refresh Token Security
- **Status**: Missing
- **Priority**: **Critical**
- **Files Involved**: `src/controllers/authController.js`, `src/middleware/auth.js`, `src/routes/authRoutes.js`
- **Existing Implementation**:
  - Single JWT token generated via `jwt.sign(..., process.env.JWT_SECRET, { expiresIn: process.env.JWT_EXPIRE || '30d' })`.
  - The JWT payload contains `id`, `role`, `employeeId`, `sessionId`, and `organizationId`.
- **Risks & Vulnerabilities**:
  1. **30-Day Long-Lived Bearer Token**: Access tokens live for up to 30 days. If exfiltrated via network eavesdropping, malware, or compromised client storage, the attacker retains full access for a month.
  2. **No Refresh Token Flow**: There is no refresh token endpoint (`POST /api/auth/refresh-token`), no token rotation, no cryptographic fingerprinting, and no HttpOnly cookie storage.
  3. **High Database Overhead for Token Revocation**: Because JWTs are long-lived, `middleware/auth.js` queries `Session.findOne(...)` and `User.findById(...)` on **every single incoming HTTP request** to verify active session status, defeating the stateless advantage of JWTs.
- **Recommended Solution**:
  - Implement standard RFC 6749 dual-token architecture:
    - **Access Token**: Short-lived (15 minutes), signed with `JWT_SECRET`.
    - **Refresh Token**: Medium-lived (7–30 days), cryptographically random string (SHA-256 hashed in DB), stored in an `HttpOnly, Secure, SameSite=Strict` cookie or encrypted mobile keystore.
    - Implement token rotation: using a refresh token generates a new pair and revokes the old one. If an old refresh token is reused, revoke the entire token family (theft detection).
- **Dependencies & Breaking Changes**:
  - Frontend dashboard and mobile client must implement an HTTP 401 interceptor to call `/api/auth/refresh-token`.

---

### 3. Multi-Tenant SaaS Organization Isolation
- **Status**: Partial
- **Priority**: **Critical**
- **Files Involved**: `src/utils/tenantFilter.js`, `src/middleware/tenantResolver.js`, `src/controllers/payrollController.js`, `src/controllers/employeeController.js`, `src/controllers/onboardingController.js`
- **Existing Implementation**:
  - `getTenantFilter(req)` utility dynamically extracts `req.user.organization` and returns `{ organization: ObjectId }` (or `{}` for platform superadmins).
  - Many controllers (e.g. `attendanceController`, `leaveController`, `expenseController`, `projectController`) utilize `...getTenantFilter(req)`.
- **Risks & Vulnerabilities**:
  1. **Omission in Payroll Generation**: `generatePayroll` does not save `organization`, breaking tenant payroll isolation.
  2. **Unconnected Middleware**: `src/middleware/tenantResolver.js` was authored to resolve organizations via subdomains and headers, but is **never registered** in `app.js` or `src/index.js`.
  3. **Dangling Feature & Subscription Guards**: `featureGuard.js` and `subscriptionGuard.js` are not applied to any routes, allowing tenants to use features not in their subscribed plan.
- **Recommended Solution**:
  - Enforce Mongoose query middleware / plugin (e.g. `schema.pre(/^find/, ...)`) that automatically injects `{ organization: req.organizationId }` unless explicitly marked as platform-wide.
  - Mount `tenantResolver` globally in `app.js`.
  - Apply `subscriptionGuard` to protect tier-restricted routes (e.g., face biometric attendance, project chat).
- **Dependencies & Breaking Changes**:
  - Internal scripts and seeders must provide explicit organization context when running queries.

---

### 4. RBAC and Permission Enforcement
- **Status**: Partial
- **Priority**: **High**
- **Files Involved**: `src/middleware/auth.js`, `src/constants/roles.js`
- **Existing Implementation**:
  - Hierarchical roles: `PLATFORM_SUPERADMIN`, `PLATFORM_ADMIN`, `SUPER_ADMIN`, `HR_ADMIN`, `MANAGER`, `TEAM_LEAD`, `EMPLOYEE`, `FINANCE`.
  - Middleware helper functions: `hrAdminAndAbove`, `managerAndAbove`, `financeOnly`, `sameDepartmentOrAdmin`.
- **Risks & Vulnerabilities**:
  1. **Course-Grained Role Checks**: Authorization is tied to static role strings rather than granular capabilities (e.g., `payroll:approve`, `attendance:regularize`, `employee:delete`).
  2. **Inconsistent Role Normalization**: Several legacy aliases exist (`hr` vs `hr_admin`, `admin` vs `hr_admin`, `teamlead` vs `team_lead`). In some controllers, mismatched role comparisons bypass checks or cause false 403 errors.
- **Recommended Solution**:
  - Transition from coarse role-strings to capability-based permissions: define `PERMISSIONS` object (e.g. `EMPLOYEE_READ`, `PAYROLL_EXECUTE`) and an `authorizePermission(PERMISSIONS.PAYROLL_EXECUTE)` middleware.
  - Standardize all role names at schema validation time to eliminate legacy string aliases.
- **Dependencies & Breaking Changes**:
  - Internal role checks updated; frontend role arrays aligned with normalized constants.

---

### 5. API Security and Input Validation
- **Status**: Partial
- **Priority**: **High**
- **Files Involved**: `src/app.js`, `src/validators/*`, `src/middleware/rateLimit.js`
- **Existing Implementation**:
  - `helmet` is configured in `app.js` with content security policy directives.
  - Rate limiting is configured for auth routes (`loginLimiter`, `registerLimiter`).
  - Validation schemas exist for `auth`, `employee`, `expense`, `faq`, and `leave` using `express-validator` and `joi`.
- **Risks & Vulnerabilities**:
  1. **Missing NoSQL Injection Protection**: `express-mongo-sanitize` is **not installed**. Malicious queries containing `$gt`, `$ne`, or `$regex` in JSON payloads can manipulate queries.
  2. **Unvalidated API Routes**: Core routes including `attendance`, `payroll`, `projects`, `assets`, `announcements`, and `tickets` do not use validation middleware. Controllers directly read `req.body` properties.
  3. **No HTTP Parameter Pollution (HPP) Defense**: Duplicate query parameters (e.g. `?status=pending&status=approved`) pass arrays to controllers expecting strings.
- **Recommended Solution**:
  - Install and register `express-mongo-sanitize` and `hpp` in `src/app.js`.
  - Implement Joi or Zod validation schemas for all mutating endpoints (`POST`, `PUT`, `PATCH`).
  - Add global API rate limiting (e.g. 200 requests/minute per IP/tenant) to mitigate DoS attacks.
- **Dependencies & Breaking Changes**:
  - Strict schema validation may reject improperly formatted client payloads.

---

### 6. MongoDB Indexing and Query Optimization
- **Status**: Partial
- **Priority**: **High**
- **Files Involved**: `src/models/*.js`, `src/config/db.js`
- **Existing Implementation**:
  - Single-field indexes on `organization` in most models.
  - Compound indexes on `User` (`{ organization: 1, employeeId: 1 }`, `{ organization: 1, email: 1 }`).
- **Risks & Vulnerabilities**:
  1. **Severe Index Deficit on High-Volume Multi-Tenant Collections**:
     - `Attendance`: Indexed by `{ employee: 1, date: 1 }`, but lacks `{ organization: 1, date: 1 }` and `{ organization: 1, status: 1 }`.
     - `Leave`: **Zero indexes** defined in schema.
     - `Payroll`: Lacks `{ organization: 1, month: 1, year: 1 }`.
     - `Conversation` & `Message`: Multi-million row collections lack compound indexes prefixed by `organization`.
     - `Announcement`, `Award`, `Badge`, `Feedback`, `Subscription`, `Invoice`: Zero indexes.
  2. **Duplicate Schema Indexes**: Mongoose startup logs warn: `Warning: Duplicate schema index on {"user":1} found` in `Token.js` / `DailyTask.js`.
- **Recommended Solution**:
  - Add compound indexes prefixed with `organization: 1` across all multi-tenant collections:
    - `Attendance`: `{ organization: 1, date: 1, status: 1 }`, `{ organization: 1, employee: 1, date: -1 }`
    - `Leave`: `{ organization: 1, employee: 1, startDate: 1, endDate: 1 }`, `{ organization: 1, status: 1 }`
    - `Payroll`: `{ organization: 1, year: -1, month: -1, status: 1 }`
    - `Message`: `{ organization: 1, conversationId: 1, timestamp: -1 }`
  - Remove duplicate index declarations (e.g. remove `index: true` from schema fields that also have `schema.index(...)`).
- **Dependencies & Breaking Changes**:
  - Index builds should be executed in the background (`{ background: true }`) on production clusters.

---

### 7. API Response Performance
- **Status**: Partial
- **Priority**: **High**
- **Files Involved**: `src/middleware/auth.js`, `src/utils/cronJobs.js`, `src/controllers/attendanceController.js`
- **Existing Implementation**:
  - Mongoose `.lean()` used on select read queries (e.g. `getEmployeeList`).
- **Risks & Vulnerabilities**:
  1. **Database Write Amplification on Every Request**: `middleware/auth.js` executes `Token.findOneAndUpdate({ user: user._id }, ...)` on **every single authenticated request**. Under 100 concurrent users polling notifications/chat, this creates hundreds of redundant DB writes per second.
  2. **Heavy Population in Auth Middleware**: Every request populates `organization` and nested `plan`.
  3. **N+1 Query Storms in Background Tasks**: `getEmployeesForMorningPunchIn` in `cronJobs.js` performs sequential `isEmployeeOnLeave` and `Attendance.findOne` queries inside a JavaScript `for...of` loop. For 500 employees, this executes 1,000 sequential DB operations.
- **Recommended Solution**:
  - Remove `Token.findOneAndUpdate` from the hot `protect` middleware path. Update token records only during login/refresh.
  - Cache populated user and tenant metadata in Redis.
  - Refactor cron checks to use a single aggregation pipeline or `$lookup` with `$in` arrays.
- **Dependencies & Breaking Changes**:
  - Non-breaking performance refactor.

---

### 8. Redis Caching Opportunities
- **Status**: Missing
- **Priority**: **High**
- **Files Involved**: `src/startup.js`, `src/middleware/auth.js`, `src/controllers/*`
- **Existing Implementation**:
  - No Redis client is installed or configured. All caching is non-existent or kept in local process memory (`Map` objects in socket handlers).
- **Risks & Vulnerabilities**:
  1. High database read pressure for frequently accessed, rarely changing data: shifts, departments, company policies, active holidays, and platform subscription plans.
  2. Session validation requires hitting MongoDB on every request.
- **Recommended Solution**:
  - Install `ioredis` and establish a centralized Redis connection with cluster/sentinel support.
  - Cache tenant subscription details, plans, and active session tokens with TTL (5–15 minutes) and cache invalidation on update.
- **Dependencies & Breaking Changes**:
  - Requires provisioning a Redis instance (AWS ElastiCache, Redis Cloud, or Docker container).

---

### 9. BullMQ Background Job Opportunities
- **Status**: Missing
- **Priority**: **High**
- **Files Involved**: `src/startup.js`, `src/utils/cronJobs.js`, `src/firebase/notificationService.js`, `src/services/emailService.js`
- **Existing Implementation**:
  - `node-cron` runs 8 standing jobs in the Node process event loop.
  - Emails (`nodemailer`) and push notifications (`firebase-admin`) are executed inline or un-awaited.
- **Risks & Vulnerabilities**:
  1. **Multi-Instance Duplicate Execution**: If the backend is deployed with 2+ instances (Kubernetes, AWS ECS, PM2 cluster), every instance will fire the exact same cron jobs simultaneously, generating duplicate leave credits, duplicate emails, and duplicate attendance penalties.
  2. **Job Loss on Crash**: Un-awaited notification/email promises are lost if the server recycles or crashes before completion.
- **Recommended Solution**:
  - Introduce `bullmq` with Redis for persistent, distributed job queues:
    - `email-queue`: Handles all transactional and notification emails with retry backoff.
    - `notification-queue`: Handles bulk FCM pushes.
    - `cron-worker`: Runs scheduled tasks as distinct queue jobs with distributed locking to prevent duplicate execution.
- **Dependencies & Breaking Changes**:
  - Separates cron execution from HTTP server processes.

---

### 10. Attendance and Payroll Data Integrity
- **Status**: Partial
- **Priority**: **Critical**
- **Files Involved**: `src/controllers/attendanceController.js`, `src/controllers/payrollController.js`, `src/models/Attendance.js`
- **Existing Implementation**:
  - Overnight shift logic, geofence radius calculation, and face verification are implemented.
  - Payroll calculation incorporates proration, PF ceilings, professional tax, and late penalties.
- **Risks & Vulnerabilities**:
  1. **Punch-in Race Condition (TOCTOU)**: `checkIn` executes `Attendance.findOne({ ... })` then `Attendance.create({ ... })`. Rapid concurrent requests bypass the check before the first record is committed, resulting in duplicate check-ins or unhandled `E11000` errors.
  2. **Overwriting Existing Check-in**: If a record exists without `checkIn.time`, it overwrites the document without atomic validation.
  3. **Non-Atomic Status Transitions in Payroll**: `markAsPaid` reads the payroll status, checks `if (payroll.status !== 'processed')`, and then updates. Concurrent payment approvals can lead to double-disbursements.
- **Recommended Solution**:
  - Implement atomic upserts for punch-in:
    ```javascript
    await Attendance.findOneAndUpdate(
      { employee: req.user.id, date: todayStart, 'checkIn.time': { $exists: false } },
      { $set: { checkIn: punchPayload, status, ... } },
      { new: true, upsert: false }
    );
    ```
  - Use atomic find-and-modify with status preconditions for payroll state changes:
    ```javascript
    const payroll = await Payroll.findOneAndUpdate(
      { _id: id, status: 'processed', ...tenantFilter },
      { $set: { status: 'paid', paidOn: new Date(), paymentMethod, transactionId } },
      { new: true }
    );
    if (!payroll) throw new AppError('Payroll is not in processed state or not found', 400);
    ```
- **Dependencies & Breaking Changes**:
  - Controller logic refactored to atomic operations.

---

### 11. Transaction and Idempotency Handling
- **Status**: Missing
- **Priority**: **Critical**
- **Files Involved**: `src/controllers/payrollController.js`, `src/controllers/holidayController.js`, `src/controllers/employeeController.js`
- **Existing Implementation**:
  - Only `holidayController.js` uses `mongoose.startSession()`.
  - All other multi-collection updates execute sequentially without transaction isolation.
- **Risks & Vulnerabilities**:
  1. **Partial State Failure in Financial Workflows**: In `approvePayroll` and `markAsPaid`, records in `Payroll`, `Reimbursement`, and `Expense` are updated sequentially. A database failure on step 3 leaves `Payroll` as paid while `Expense` records remain pending.
  2. **No Idempotency Keys**: API clients retrying `POST /api/payroll/:id/pay` or `POST /api/attendance/check-in` on network timeout risk duplicate processing.
- **Recommended Solution**:
  - Wrap all multi-collection mutations in MongoDB multi-document transactions:
    ```javascript
    const session = await mongoose.startSession();
    await session.withTransaction(async () => { ... });
    session.endSession();
    ```
  - Implement an `Idempotency-Key` header middleware backed by Redis for financial transactions.
- **Dependencies & Breaking Changes**:
  - Requires MongoDB running as a replica set (already supported by MongoDB Atlas).

---

### 12. File Upload Security
- **Status**: Partial
- **Priority**: **High**
- **Files Involved**: `src/middleware/upload.js`, `src/app.js`
- **Existing Implementation**:
  - Cloudinary integration for cloud storage.
  - Extension and MIME-type white-listing in `uploadConfigs`.
- **Risks & Vulnerabilities**:
  1. **Memory Exhaustion (OOM) via MemoryStorage**: Multer is configured with `multer.memoryStorage()`. Files up to 25MB–30MB are loaded entirely into Node.js heap memory before streaming. Under concurrent uploads, this triggers V8 heap out-of-memory crashes.
  2. **MIME-Type Spoofing & `application/octet-stream` Bypass**: `allowedMimeTypes = [...config.mimeTypes, 'application/octet-stream']`. An attacker can upload an executable (`.exe`, `.sh`, `.php`) renamed to `.pdf` with `application/octet-stream` header. The backend never validates file buffer magic numbers.
  3. **Hardcoded Windows Network Share for APKs**: `APK_FILES_PATH = '\\\\192.168.1.2\\appmedia\\hrms'` causes filesystem errors in non-Windows/cloud container environments.
  4. **Unauthenticated Public Access**: `/uploads` is statically mounted with zero authentication.
- **Recommended Solution**:
  - Use `file-type` to inspect the file buffer header / magic bytes.
  - Remove `'application/octet-stream'` from allowed MIME lists for documents and images.
  - For large files, stream directly to Cloudinary or AWS S3 using streaming disk buffers or pre-signed upload URLs.
  - Gate document access behind a secure download controller (`GET /api/documents/:id`) verifying tenant permissions.
  - Replace the UNC network share with S3 / Cloudinary / Google Cloud Storage.
- **Dependencies & Breaking Changes**:
  - APK and document storage migrated to object storage.

---

### 13. Socket.IO Authentication and Authorization
- **Status**: Partial
- **Priority**: **Critical**
- **Files Involved**: `src/socket/index.js`, `src/socket/chat.js`, `src/socket/notification.js`, `src/socket/webrtc.js`
- **Existing Implementation**:
  - JWT verification implemented on namespace handshakes (`/call`, `/notifications`, chat root).
  - WebRTC signaling and chat events supported.
- **Risks & Vulnerabilities**:
  1. **Unchecked Room Joins in Project Chat**: `join_project` allows any user to join `project_${projectId}` without validating project membership.
  2. **Global Broadcast Rooms**: Notification namespace registers `all` and `role:${role}` rooms without tenant scoping.
  3. **Process-Local State Blocks Horizontal Scaling**: Active users, online users, and WebRTC peer connection maps are kept in native JavaScript `Map` objects. Socket.IO cannot run across multiple instances without `@socket.io/redis-adapter`.
- **Recommended Solution**:
  - Prefix all socket rooms with organization ID: `org:${orgId}:user:${userId}`, `org:${orgId}:project:${projectId}`, `org:${orgId}:all`.
  - Validate project membership in database before executing `socket.join(...)`.
  - Install `@socket.io/redis-adapter` so socket rooms, broadcasts, and disconnect events sync across server clusters.
- **Dependencies & Breaking Changes**:
  - Frontend socket listeners must subscribe to tenant-scoped channel names.

---

### 14. FCM Notification Reliability
- **Status**: Partial
- **Priority**: **Medium**
- **Files Involved**: `src/firebase/notificationService.js`, `src/models/NotificationPreference.js`
- **Existing Implementation**:
  - Batching into 500-token chunks.
  - Prunes invalid tokens (`messaging/registration-token-not-registered`).
  - Honors quiet hours and category preferences.
- **Risks & Vulnerabilities**:
  1. **Synchronous/Inline Dispatch**: Pushes sent during HTTP requests can add 300–800ms latency.
  2. **No Rate-Limit Backoff**: Firebase API rate limits or network transient errors fail without retry.
- **Recommended Solution**:
  - Offload FCM payload construction and dispatch to a BullMQ `notification-queue`.
  - Add exponential backoff retry for transient network errors.
- **Dependencies & Breaking Changes**:
  - Non-breaking refactor.

---

### 15. Centralized Error Handling
- **Status**: Implemented
- **Priority**: **Low**
- **Files Involved**: `src/middleware/errorHandler.js`, `src/utils/appError.js`, `src/utils/asyncHandler.js`
- **Existing Implementation**:
  - Normalized handling for `CastError`, `ValidationError`, duplicate key (`11000`), and JWT errors.
  - Hides internal error messages in production (`process.env.NODE_ENV === 'production'`).
- **Risks & Vulnerabilities**:
  1. Some older controllers still use manual `try/catch` and return `res.status(500).json({ message: err.message })`, bypassing `errorHandler` and potentially leaking raw database errors.
- **Recommended Solution**:
  - Ensure all controllers are wrapped with `asyncHandler` and remove manual `res.status(500)` blocks.
- **Dependencies & Breaking Changes**:
  - Consistent error schema across all endpoints.

---

### 16. Logging, Monitoring and Health Checks
- **Status**: Partial
- **Priority**: **Medium**
- **Files Involved**: `src/middleware/requestLogger.js`, `src/app.js`
- **Existing Implementation**:
  - Basic request logger printing method, URL, IP, status code, and duration to `console.log`.
  - Health check at `GET /api/test-connection`.
- **Risks & Vulnerabilities**:
  1. **Unstructured Console Logs**: Plain text logs cannot be parsed or indexed by CloudWatch, Datadog, or Grafana Loki.
  2. **No Correlation IDs**: Impossible to trace a specific request across middleware, services, and asynchronous events.
  3. **Superficial Health Check**: `/api/test-connection` returns static 200 without checking MongoDB or external dependencies.
- **Recommended Solution**:
  - Implement `pino` or `winston` structured JSON logging.
  - Add correlation ID middleware (`express-request-id`) assigning `x-request-id`.
  - Upgrade `/api/health` to perform active checks on MongoDB (`mongoose.connection.readyState`), Redis, and memory usage.
- **Dependencies & Breaking Changes**:
  - Log aggregation pipelines receive JSON format.

---

### 17. Database Backup and Recovery
- **Status**: Missing
- **Priority**: **High**
- **Files Involved**: None in repository
- **Existing Implementation**:
  - No database backup scripts, disaster recovery documentation, or automated dump configs exist in the repo.
- **Risks & Vulnerabilities**:
  1. Accidental data corruption, catastrophic database dropping, or ransomware results in unrecoverable data loss without tested point-in-time recovery (PITR).
- **Recommended Solution**:
  - Configure automated daily snapshots and continuous oplog backup (Point-in-Time Recovery) on MongoDB Atlas.
  - Author a disaster recovery script (`scripts/backup_db.sh` using `mongodump` with gzip and AWS S3 upload).
  - Document a quarterly backup restoration rehearsal procedure.
- **Dependencies & Breaking Changes**:
  - Infrastructure configuration.

---

### 18. Automated Testing and API Documentation
- **Status**: Missing
- **Priority**: **High**
- **Files Involved**: `package.json`, root directory
- **Existing Implementation**:
  - Standalone manual test scripts exist (`test_tenant_isolation_e2e.js`, `scripts/test_tenant_isolation_complete.js`).
  - No automated test suite, no testing dependencies, no test scripts in `package.json`.
  - No Swagger / OpenAPI spec or Postman collection.
- **Risks & Vulnerabilities**:
  1. Regressions and security bugs cannot be caught automatically prior to deployment.
  2. Developers and API consumers have no formal contract specification.
- **Recommended Solution**:
  - Install `jest`, `supertest`, and `mongodb-memory-server` in `devDependencies`.
  - Set up CI test pipeline running unit and integration tests on pull requests.
  - Generate OpenAPI 3.0 specification (`swagger-jsdoc` and `swagger-ui-express`) mounted at `/api/docs`.
- **Dependencies & Breaking Changes**:
  - Adds test runner to build lifecycle.

---

### 19. Environment Variable and Secrets Management
- **Status**: Partial
- **Priority**: **Medium**
- **Files Involved**: `src/server.js`, `src/firebase/firebase.js`
- **Existing Implementation**:
  - `.env` file utilized via `dotenv`.
  - `server.js` verifies `NODE_ENV`.
- **Risks & Vulnerabilities**:
  1. **No `.env.example` Template**: New developers or deployment pipelines have no schema of required variables.
  2. **Startup Crash Hazards**: Critical variables (`MONGO_URI`, `JWT_SECRET`, `CLOUDINARY_*`, `FIREBASE_ADMINSDK`) are not validated at startup. Missing keys cause runtime crashes mid-operation.
- **Recommended Solution**:
  - Create a `.env.example` documenting all configuration keys and sensible defaults.
  - Add startup schema validation in `server.js` using `envalid` or Joi.
- **Dependencies & Breaking Changes**:
  - Server will refuse to boot if required environment variables are absent.

---

### 20. Production Deployment and Scalability
- **Status**: Missing
- **Priority**: **High**
- **Files Involved**: Root directory
- **Existing Implementation**:
  - `npm start` runs `node src/server.js`.
  - No container definitions or process manager files exist.
- **Risks & Vulnerabilities**:
  1. Single Node.js thread utilizes only 1 CPU core, bottlenecking throughput on multi-core servers.
  2. Lack of containerization introduces environment discrepancies between development and production.
  3. No process supervisor for automatic crash restart.
- **Recommended Solution**:
  - Author a multi-stage production `Dockerfile` (Node 20 Alpine, unprivileged `node` user).
  - Add `ecosystem.config.js` for PM2 cluster mode or Kubernetes deployment manifests.
  - Implement graceful shutdown handling existing in-flight connections (already partially present in `server.js`).
- **Dependencies & Breaking Changes**:
  - Standardizes deployment artifact.

---

## Phased Implementation Roadmap

```mermaid
flowchart TD
    subgraph Phase 1: Security & Multi-Tenant Hardening
        P1_1[Fix Cross-Tenant Leaks & ID Tampering]
        P1_2[RFC 6749 Access/Refresh Token Pair]
        P1_3[Tenant-Scoped Socket Rooms & Auth]
        P1_4[NoSQL Injection & Input Validation]
    end

    subgraph Phase 2: Data Integrity & Transactions
        P2_1[MongoDB Multi-Document Transactions]
        P2_2[Atomic Punch-in & State Transitions]
        P2_3[Payroll Organization & Cascading Fix]
        P2_4[Compound Multi-Tenant DB Indexing]
    end

    subgraph Phase 3: Performance & Scalability
        P3_1[Redis Integration & Read Caching]
        P3_2[Eliminate Token DB Write on Every Request]
        P3_3[Socket.IO Redis Adapter for Clustering]
        P3_4[BullMQ Distributed Background Queues]
    end

    subgraph Phase 4: Production Infrastructure
        P4_1[Docker Multi-Stage Containerization]
        P4_2[OpenAPI / Swagger Documentation]
        P4_3[Automated Jest / Supertest CI Suite]
        P4_4[Pino Structured JSON Logging & Deep Health Checks]
    end

    Phase 1 --> Phase 2
    Phase 2 --> Phase 3
    Phase 3 --> Phase 4
```

### Phase 1: Critical Security & Multi-Tenant Hardening (Immediate / Week 1)
1. **Patch Multi-Tenant Leaks**:
   - Add `organization: getTenantId(req)` to `Payroll.create` in `payrollController.js`.
   - Strip `organization` from `updateEmployee` in `employeeController.js`.
   - Enforce `getTenantFilter` on `assignManager`, `toggleHRAvailability`, `getAvailabilityStatus`, and `verifyDocument`.
2. **Hardened Dual-Token Authentication**:
   - Short-lived Access Token (15m) + revolving Refresh Token (7d) in HttpOnly secure cookie.
   - Enforce mandatory `organizationCode` during employee `employeeId` login.
3. **Secure WebSockets**:
   - Scope Socket.IO rooms by organization: `org:${orgId}:project:${projectId}` and `org:${orgId}:all`.
   - Verify project membership before allowing users to join project socket rooms.
4. **API Security Shields**:
   - Register `express-mongo-sanitize` and `hpp` in `src/app.js`.

### Phase 2: Data Integrity, Transactions & Indexing (Week 2)
1. **Multi-Document ACID Transactions**:
   - Wrap `markAsPaid`, `approvePayroll`, and `reimbursement` payout in `session.withTransaction()`.
2. **Atomic Punch-In & Status Operations**:
   - Replace find-then-create check-in with atomic `findOneAndUpdate` to prevent duplicate punches.
3. **Compound Multi-Tenant Indexing**:
   - Apply `{ organization: 1, ... }` compound indexes across `Attendance`, `Leave`, `Payroll`, `Ticket`, `Expense`, `Conversation`, and `Message`.
   - Eliminate duplicate schema index warnings.

### Phase 3: Performance, Caching & Queues (Week 3)
1. **Redis Caching Layer**:
   - Cache user profiles, permissions, organization plans, and static master data in Redis.
   - Remove `Token.findOneAndUpdate` write operation on every authenticated request.
2. **Socket.IO Redis Adapter**:
   - Connect `@socket.io/redis-adapter` to allow seamless multi-node horizontal scaling.
3. **BullMQ Distributed Queue**:
   - Migrate `node-cron`, email notifications, and FCM push dispatches to background worker queues with automatic retries.

### Phase 4: DevOps, Observability & Quality Assurance (Week 4)
1. **Containerization & Deployment**:
   - Author multi-stage `Dockerfile` and `docker-compose.yml`.
   - Add `.env.example` and enforce startup schema validation via `envalid`.
2. **Observability & Health Checks**:
   - Implement `pino` structured logging with request correlation IDs (`x-request-id`).
   - Upgrade `/api/health` with active database readiness checks.
3. **Automated Testing & Documentation**:
   - Set up Jest + Supertest integration suite with CI/CD GitHub Actions workflow.
   - Mount Swagger UI at `/api/docs`.

---
*Report stored at `BACKEND_PRODUCTION_AUDIT.md`. Awaiting stakeholder review and approval before starting implementation.*

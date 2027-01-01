# StaffSync HRMS — End-to-End QA Testing & Security Audit Report

**Audit Date:** 2027-01-01  
**Auditor Role:** Senior QA Engineer  
**Scope:** Node.js Backend (`staffsync-backend`), React Admin Dashboard (`staffsync-dashboard`), Flutter Mobile App (`staffsync`), and Docker Infrastructure  
**Audit Constraints Observed:** No application source code was modified; no production database records were mutated; all live checks were read-only or non-destructive validation tests.

---

## 1. Executive Summary

An end-to-end technical QA and security audit was conducted across the StaffSync HRMS backend API (`http://127.0.0.1:7000`), React Admin Dashboard (`http://192.168.1.51:3002`), Flutter mobile codebase, and Docker runtime environment.

**Key Findings:**
- **Core API & Infrastructure Health:** The live backend (`staffsync-api`), Redis (`staffsync-redis`), and Supabase PostgreSQL database are operational, with sub-20ms health responses and proper Helmet security headers (`nosniff`, `SAMEORIGIN`, CSP, hidden `X-Powered-By`).
- **Critical Security Exposures Found:** Three unauthenticated route groups (`/api/cron/test/*`, `/api/debug/*`, and `/api/test_notifications/test`) are mounted on `/api` without `protect` or admin authorization middleware. Live GET requests to `/api/cron/test/pending-checkouts` and `/api/cron/test/today-attendance` returned `200 OK` with live attendance data, and `/api/debug/online-users` returned `200 OK`.
- **Automated Test Suites Broken / Stale:** All 4 repositories have automated test/lint issues:
  - Backend `test_phase1_security.js` (2/17), `test_phase2_integrity.js` (0/11), and `test_phase3_performance.js` (10/11) fail due to stale hardcoded credentials returning `401 INVALID_CREDENTIALS`. `test_phase4_devops.js` (15/17) fails due to outdated MongoDB-only and Dockerfile string assertions.
  - React Dashboard `npm test` (`src/App.test.js`) fails to compile (`Cannot find module 'react-router/dom'`).
  - Flutter `flutter test` passes 4/4 face-recognition unit tests (`face_accuracy_test.dart`), while `widget_test.dart` fails to compile (`Couldn't find constructor 'MyApp'`). `flutter analyze` reports **1,225 issues**.
- **Browser UI & Authenticated E2E Flows:** Interactive Chrome browser testing was **Blocked** because Chrome remote debugging (`DevToolsActivePort`) was not enabled on the host. Authenticated multi-role functional flows (Payroll calculations, Leave/Combo-Off approvals, Geofence punch-in/out, FCM delivery) were **Not Tested** live to avoid modifying production data or creating unverified test accounts without explicit seed fixtures.

---

## 2. Modules Tested

| # | Module | Audit Status | Method Used |
|---|--------|-------------|-------------|
| 1 | Authentication & Session Security | Tested (Partial) | Live API negative/validation tests, code inspection of `auth.js` & `authRoutes.js` |
| 2 | Employee Management | Tested (Partial) | Live unauthenticated RBAC check + code inspection of `employeeRoutes.js` & `employeeController.js` |
| 3 | Attendance & Geo-Fencing | Tested (Partial) | Live RBAC check + exposed cron endpoint check + route inspection |
| 4 | Leave Management | Tested (Partial) | Live RBAC check + route middleware inspection (`leaveRoutes.js`) |
| 5 | Combo-Off | Tested (Partial) | Live RBAC check + route middleware inspection (`comboOffRoutes.js`) |
| 6 | Dashboard & Analytics | Tested (Partial) | Live RBAC check + HTTP 200 serving check (`:3002`) + Jest suite run |
| 7 | Payroll | Tested (Partial) | Live RBAC check + route middleware inspection (`payrollRoutes.js`) |
| 8 | Notifications & Real-Time | Tested (Partial) | Live RBAC check + `notifications.test.js` & `debugRoutes.js` inspection |
| 9 | Admin, HR & Manager Access | Tested (Partial) | Live RBAC check (`managerRoutes.js`, `auth.js` middleware) |
| 10 | Reports & Exports | Not Tested Live | Route inspection only (`attendanceRoutes.js`); authenticated export not executed |
| 11 | UI/UX (Dashboard & Flutter) | Blocked / Static Only | Browser DevTools blocked (`DevToolsActivePort` missing); Flutter `flutter analyze` & `flutter test` executed |
| 12 | API, Database & DevOps | Tested | Live health/CORS/headers/404 checks, Docker container inspection, Phase 1–4 test suites |

---

## 3. Total Test Cases & Summary Counts

> **Strict Accounting Rule:** Every count below reflects only executed automated tests, live HTTP checks, and attempted UI verification in this session.

| Category | Total | Passed | Failed | Blocked | Not Tested (Live E2E) |
|----------|-------|--------|--------|---------|----------------------|
| Backend Existing Suites (Phase 1–4) | 56 | 27 | 29 | 0 | 0 |
| Live API, Security & RBAC Checks | 25 | 21 | 4 | 0 | 0 |
| React Dashboard Automated Test (`App.test.js`) | 1 | 0 | 1 | 0 | 0 |
| React Dashboard HTTP Serving (`:3002`) | 1 | 1 | 0 | 0 | 0 |
| React Dashboard Browser UI Verification | 4 | 0 | 0 | 4 | 0 |
| Flutter Automated Tests (`flutter test`) | 5 | 4 | 1 | 0 | 0 |
| Flutter Static Analysis (`flutter analyze`) | 1 | 0 | 1 | 0 | 0 |
| **Total Executed / Attempted** | **93** | **53** | **36** | **4** | **—** |

*Note: Authenticated end-to-end functional flows across Roles (Employee, Manager, HR Admin, Super Admin) for Payroll calculation, Leave/Combo-Off approval workflows, Geo-fence check-in/out, and Excel/PDF export verification remain **Not Tested** live because no isolated test-account credentials were provisioned and production data modification is prohibited.*

---

## 4. Module-Wise Testing Results

### 4.1 Existing Automated Test Suites
1. **Backend `test_phase1_security.js`** (`node test_phase1_security.js`): **2 PASSED, 15 FAILED**
   - Passed: Refresh token rejected on protected route (401), NoSQL injection blocked (400).
   - Failed: Login returned `401` (stale test credentials), causing cascading 401 failures across token refresh, HPP, and multi-tenant isolation checks.
2. **Backend `test_phase2_integrity.js`** (`node -r dotenv/config test_phase2_integrity.js`): **0 PASSED, 11 FAILED**
   - Failed: Login returned `401`, cascading to idempotency, check-in race condition, leave approval, and payroll tests.
3. **Backend `test_phase3_performance.js`** (`node test_phase3_performance.js`): **10 PASSED, 1 FAILED**
   - Passed: `CacheService` (7/7), `QueueManager` (2/2), `GET /api/test-connection` (1/1).
   - Failed: Live login check (`401 INVALID_CREDENTIALS`).
4. **Backend `test_phase4_devops.js`** (`node test_phase4_devops.js`): **15 PASSED, 2 FAILED**
   - Passed: `/api/health` (200), `X-Request-Id` correlation, `/api/docs/` Swagger UI, `Dockerfile` / `docker-compose.yml` / `.dockerignore` existence.
   - Failed: Asserted DB provider is `MongoDB` (live provider is `Supabase PostgreSQL`), and Dockerfile regex check failed despite `Dockerfile` using multi-stage builds (`deps`, `runner`) and `USER appuser`.
5. **React Dashboard `npm test -- --watchAll=false`**: **0 PASSED, 1 FAILED**
   - `src/App.test.js` failed to run: `Cannot find module 'react-router/dom' from '../node_modules/react-router-dom/dist/index.js'`.
6. **Flutter `flutter test`**: **4 PASSED, 1 FAILED**
   - `test/face_accuracy_test.dart`: **4/4 PASSED** (cosine similarity & 0.68 threshold verification).
   - `test/widget_test.dart`: **FAILED** compilation (`Error: Couldn't find constructor 'MyApp'`).
7. **Flutter `flutter analyze --no-fatal-infos`**: **FAILED** (exit code 1, **1,225 issues found**, including `use_build_context_synchronously`, `unused_field`, `unused_import`, `avoid_print`, `deprecated_member_use`).

### 4.2 Live API, Security & RBAC Audit (`http://127.0.0.1:7000`)
- **Health & Docs:**
  - `GET /api/test-connection` → `200 OK` (18ms)
  - `GET /api/health` → `200 OK` (4ms), `status: "healthy"`, `database: "Supabase PostgreSQL" (up)`, `cacheAndQueues: "Redis" (up)`
  - `GET /api/docs/` → `200 OK` (5ms), Swagger UI served
  - `GET /api/nonexistent-qa-route-12345` → `404 Not Found` JSON (2ms)
- **Unauthenticated RBAC Enforcement (10/10 Passed):**
  - `/api/auth/me`, `/api/employees`, `/api/leaves`, `/api/combooff/me`, `/api/attendance/today`, `/api/payroll/my-payroll`, `/api/manager/summary`, `/api/dashboard/stats`, `/api/geo-fence/my-locations`, `/api/notifications` all returned `401` (2–3ms).
- **Authentication & Input Validation:**
  - Empty login payload → `400 Validation failed` (3ms)
  - NoSQL injection (`{$ne: ''}`) → `400 Validation failed` (3ms)
  - Login without `deviceId` → `400 MISSING_DEVICE_ID` (2ms)
  - Login with `deviceId` + invalid credentials → `401 INVALID_CREDENTIALS`
  - Empty refresh token → `400 Refresh token is required` (2ms)
  - Malformed JWT (`Bearer invalid.jwt.token`) → `401` (2ms)
- **Exposed Unauthenticated Endpoints (Failed):**
  - `GET /api/debug/online-users` → `200 OK` (6ms)
  - `GET /api/cron/test/pending-checkouts` → `200 OK` (1050ms, returned live `pendingAttendances` payload)
  - `GET /api/cron/test/today-attendance` → `200 OK` (1153ms, returned live `attendances` payload)
- **CORS Disallowed Origin:**
  - `Origin: https://evil-attacker.example.com` → No `Access-Control-Allow-Origin` header returned (blocked), but returned HTTP `500` instead of `403`.

### 4.3 Dashboard & PWA HTTP + Browser Verification
- `http://192.168.1.51:3002` (Dashboard) and `http://127.0.0.1:3005` (PWA) both respond `200 OK` (897 bytes `index.html`).
- Browser DevTools UI verification (login form, console errors, negative validation UI, 1280x800 & 375x812 responsiveness) is **Blocked** due to missing Chrome `DevToolsActivePort`.

---

## 5. Bug List

| Bug ID | Module | Description | Steps to Reproduce | Expected Result | Actual Result | Severity | Evidence |
|--------|--------|-------------|-------------------|-----------------|---------------|----------|----------|
| **BUG-01** | Security / Attendance | Unauthenticated access to `/api/cron/test/*` endpoints exposes attendance data and allows triggering `mark-absent` / `auto-checkout` mutations. | Send `GET http://127.0.0.1:7000/api/cron/test/today-attendance` or `/pending-checkouts` with no `Authorization` header. | `401 Unauthorized` (or disabled in production). | Returns `200 OK` with `count`, `date`, and `attendances` / `pendingAttendances`. | **Critical** | `src/routes/cronTestRoutes.js` has no `protect` or `superAdminOnly`; confirmed via live `qa_live_audit.js` (`SEC-03`, `SEC-04`). |
| **BUG-02** | Security / Notifications | Unauthenticated `POST /api/test_notifications/test` allows arbitrary push/in-app notification dispatch. | Inspect `src/routes/notifications.test.js` mounted at `/api/test_notifications`. | Protected by `protect` + `superAdminOnly` or disabled in production. | `router.post('/test', ...)` has zero auth middleware. | **Critical** | `src/routes/notifications.test.js` L1-60; mounted in `src/index.js` L46. |
| **BUG-03** | Security / Real-Time | Unauthenticated `/api/debug/*` routes expose online user list, connection stats, and socket IDs. | Send `GET http://127.0.0.1:7000/api/debug/online-users` without token. | `401 Unauthorized` or `403 Forbidden`. | Returns `200 OK` (`{"success":true,"count":0,"users":[]}`). | **High** | `src/routes/debugRoutes.js` L1-100; confirmed via live `qa_live_audit.js` (`SEC-02`). |
| **BUG-04** | Security / Storage | `/uploads` static directory is served without authentication (`express.static`). | Request any known file path under `/uploads/...` without a JWT. | Authenticated/signed access for employee documents and profile uploads. | Publicly served via `app.use('/uploads', express.static(...))`. | **High** | `src/app.js` L55 (`// Consider gating /uploads behind auth`). |
| **BUG-05** | Security / Employees | `GET /api/employees` is accessible to base `employee` role and only strips `-password`, potentially exposing PII/HR fields of peers. | Authenticated `employee` calls `GET /api/employees`. | Regular employees should receive only directory-safe fields (`name`, `employeeId`, `designation`, `department`, `profilePicture`). | `employeeRoutes.js` L15 has no role guard; `employeeController.js` L227 uses `.select('-password')`. | **High** | `src/routes/employeeRoutes.js` L15; `src/controllers/employeeController.js` L227. |
| **BUG-06** | Security / Auth | Single-device binding check (`DEVICE_MISMATCH`) is skipped if `device-id` header and `body.deviceId` are omitted. | Replay a stolen valid access token without sending `device-id` header. | Reject requests missing expected `device-id` in single-device mode. | `if (... && incomingDeviceId && ...)` in `auth.js` L129 skips check when `incomingDeviceId` is null. | **Medium** | `src/middleware/auth.js` L123-139. |
| **BUG-07** | DevOps / Docker | `staffsync-tunnel-sync` container is permanently `(unhealthy)` in `docker ps`. | Run `docker ps` and `docker inspect staffsync-tunnel-sync --format "{{json .State.Health}}"`. | Sidecar container should not inherit port-7000 HTTP healthcheck or should have a process check. | `FailingStreak: 2656`, `wget http://127.0.0.1:7000/api/health` -> `Connection refused`. | **Medium** | `docker ps` & `Dockerfile` L30-31. |
| **BUG-08** | Dashboard Tests | React Dashboard Jest suite fails to run (`App.test.js`). | Run `npm test -- --watchAll=false` in `staffsync-dashboard`. | Test suite executes and passes. | Fails with `Cannot find module 'react-router/dom'` due to `react-router-dom` v7 / CRA Jest resolver mismatch. | **Medium** | `task-5915` Jest output. |
| **BUG-09** | Flutter Tests & Lint | `test/widget_test.dart` fails to compile; `flutter analyze` reports 1,225 issues. | Run `flutter test` and `flutter analyze --no-fatal-infos` in `staffsync`. | Clean compilation and zero analyzer errors/warnings. | `Error: Couldn't find constructor 'MyApp'` in `widget_test.dart`; 1,225 analyzer issues. | **Medium** | `task-5914` & `task-5921` outputs. |
| **BUG-10** | Backend Test Suite | Phase 1–4 automated tests fail on stale credentials and outdated MongoDB/Dockerfile assertions. | Run `npm test` in `staffsync-backend`. | Tests seed/use valid test credentials and match Supabase provider. | Phase 1: 2/17, Phase 2: 0/11, Phase 3: 10/11, Phase 4: 15/17. | **Medium** | `npm test` & `task-5920` output. |
| **BUG-11** | API / CORS | Disallowed CORS origin returns HTTP `500` instead of `403`. | Send `GET /api/test-connection` with `Origin: https://evil-attacker.example.com`. | HTTP `403 Forbidden` without ACAO header. | HTTP `500` (no ACAO header). | **Low** | `qa_live_audit.js` (`SEC-05`). |

---

## 6. Security & Permission Audit Summary

- **Strengths:**
  - `helmet`, `express-mongo-sanitize`, `hpp`, and `express-rate-limit` (`loginLimiter`, `registerLimiter`) are active in `src/app.js` and `authRoutes.js`.
  - Refresh tokens are explicitly rejected on `protect`-guarded routes (`INVALID_TOKEN_TYPE` 401).
  - `devRoutes.js` (`/api/dev/*`) is properly gated by `devLimiter`, `devEnvironmentGate`, `protect`, and `devRoleGate`.
  - `managerRoutes.js`, `leaveRoutes.js`, `comboOffRoutes.js`, and `attendanceRoutes.js` enforce granular `requireManagerPermission(...)` checks (`view_team`, `view_team_attendance`, `approve_leave`, `approve_combo_off`, `approve_regularization`, `view_team_reports`).
- **Gaps Requiring Immediate Remediation:**
  - Unauthenticated `/api/cron/test/*`, `/api/test_notifications/test`, and `/api/debug/*` routes must be removed in production or gated with `protect` + `superAdminOnly`.
  - `/uploads` static exposure should be gated or moved to signed URLs.
  - `GET /api/employees` should project only non-sensitive directory fields when called by non-HR/non-Admin users.

---

## 7. Performance Observations

- **Fast Endpoints (2–18ms):** `/api/health` (4ms), `/api/test-connection` (18ms), `/api/docs/` (5ms), and all 401/400 auth/RBAC rejections (2–3ms). Caching org+plan in memory (30s TTL) and throttling `Token` writes (5m) in `auth.js` keeps auth overhead minimal.
- **Slow Endpoints (>1,000ms):** `GET /api/cron/test/pending-checkouts` took **1,050ms** and `GET /api/cron/test/today-attendance` took **1,153ms** under zero concurrent load, indicating full-table/unindexed query overhead on attendance scans.
- **Redis & Queue:** Redis is up (`healthy`) and `CacheService` / `QueueManager` unit tests pass cleanly.

---

## 8. Recommended Fixes in Priority Order

1. **[P0 - Critical]** Gate or disable `cronTestRoutes.js` (`/api/cron/test/*`) and `notifications.test.js` (`/api/test_notifications/*`) behind `protect` + `superAdminOnly` (and `NODE_ENV !== 'production'`).
2. **[P1 - High]** Gate `debugRoutes.js` (`/api/debug/*`) behind `protect` + `superAdminOnly`.
3. **[P1 - High]** Restrict `GET /api/employees` field projection for regular employees (exclude phone, personal email, address, financial/identity fields) and require auth for `/uploads`.
4. **[P2 - Medium]** Enforce `device-id` header presence when `IS_SINGLE_DEVICE` is enabled (for mobile clients) instead of skipping `DEVICE_MISMATCH` when omitted.
5. **[P2 - Medium]** Fix `staffsync-tunnel-sync` Docker healthcheck override in `docker-compose.yml` (`healthcheck: { disable: true }` or process check).
6. **[P2 - Medium]** Fix broken automated tests: update `test_phase1..4` to use seeded test credentials and Supabase assertions; fix `widget_test.dart` (`MyApp` reference); fix `App.test.js` Jest resolver for `react-router-dom` v7.
7. **[P3 - Low]** Return HTTP `403` instead of `500` on CORS origin rejection, and incrementally clean up critical `flutter analyze` warnings (`use_build_context_synchronously`, unused fields/imports).

---

## 9. Overall Application Quality Assessment

**Overall Rating: Needs Security Hardening & Test Stabilization Before Production Sign-Off**

The core StaffSync architecture (Node/Express + Supabase PostgreSQL + Redis + Docker + Flutter + React) is well-structured, performant on health/auth paths, and implements granular RBAC (`managerAccess.permissions`) across primary business routes. However, **exposed internal test/debug routes (`/api/cron/test/*`, `/api/test_notifications/*`, `/api/debug/*`) pose immediate production security risks**, and broken automated test suites across all three codebases prevent reliable CI/CD regression gating.

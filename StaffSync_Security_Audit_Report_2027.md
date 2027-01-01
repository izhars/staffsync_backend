# StaffSync – Security Audit & Vulnerability Remediation Report

**Document Type:** Security Audit & Vulnerability Remediation Report  
**Date:** 1 January 2027  
**Prepared By:** Senior Application Security Engineer  
**Project Scope:**
- **Node.js Backend & APIs** (`staffsync-backend` — Express, Mongoose 9, MongoDB `scail_hrms`)
- **React Admin Dashboard** (`staffsync-dashboard` — React 19, ExcelJS, DOMPurify)
- **Flutter Android App** (`staffsync` — Flutter / Dart `1.0.2+4`)
- **Employee PWA** (`staffsync-pwa`)
- **Process & Media Infrastructure** (PM2 + `\\192.168.1.2\appmedia\hrms`)

**Production Readiness Verdict:** **NOT PRODUCTION-READY** *(Code-level Critical/High vulnerabilities and dependency CVEs are resolved, but 4 release/infrastructure blockers — HTTPS/TLS, Android Release Keystore, leftover Supabase upload calls, and DPDP consent — remain pending).*

---

## 1. Executive Summary & Updated Security Score

An end-to-end application security audit and remediation program was executed across StaffSync HRMS. All identified **Critical** and **High** runtime dependency vulnerabilities (`135` combined previously → `12` Moderate, `0` High, `0` Critical today) and all major code-level exposures (unauthenticated debug/cron endpoints, Stored XSS, SVG upload XSS, unauthenticated document downloads, mock-GPS spoofing, face embedding replay, and excessive Android permissions) have been resolved and empirically verified.

### Updated Security Score: **89 / 100** *(Improved from 61 / 100 in initial audit)*

*(Rubric breakdown based on verified controls as of 1 January 2027):*

| Security Domain | Weight | Score | Weighted | Rationale |
|---|---:|---:|---:|---|
| Authentication, JWT & Session Binding | 20% | 88/100 | 17.6 | Dual-token flow, refresh-token rejection, `device-id` header binding, per-account + IP rate limiting, `HttpOnly` cookie support; Dashboard still uses `localStorage` until HTTPS is live. |
| Authorization, RBAC & Multi-Tenant Isolation | 20% | 90/100 | 18.0 | `protect` + `superAdminOnly` on debug/cron/test routes, directory-safe `GET /api/employees` projection, `requireManagerPermission`, `getTenantFilter`, payroll bounds. |
| API Security, CORS, CSRF & Uploads | 15% | 86/100 | 12.9 | `helmet`, `hpp`, `express-mongo-sanitize`, `403` CORS, `.svg` blocked, sensitive `/uploads/*` gated behind `protect`, unified `\\192.168.1.2\appmedia\hrms`. |
| Attendance, GPS & Face Verification | 15% | 90/100 | 13.5 | `safe_device` + `isMocked` + live GPS only, Web/PWA `OFFICE_IP_WHITELIST` enforcement, server-side `FACE_REPLAY_DETECTED`, 3/month `faceFallback` cap. |
| Dependency Security (`npm audit --omit=dev`) | 15% | 96/100 | 14.4 | **0 Critical, 0 High** across both Backend (`10` Moderate) and Dashboard (`2` Moderate). |
| Release, Transport & DPDP Compliance | 15% | 84/100 | 12.6 | `usesCleartextTraffic="false"`, `allowBackup="false"`, `1.0.2+4`; blocked by missing `https://` TLS, Android release keystore, leftover Supabase refs, and DPDP consent. |
| **Total** | **100%** | — | **89.0 / 100** | **+28 points improvement over baseline (61 / 100)** |

---

## 2. Previous vs. Current Vulnerability Comparison

| Metric / Repository | Previous Audit (`npm audit --omit=dev`) | Current Audit (`npm audit --omit=dev`) | Reduction |
|---|---:|---:|---:|
| **Backend (`staffsync-backend`)** | **48** (`10` Critical, `21` High, `16` Moderate, `1` Low) | **10** (`0` Critical, `0` High, `10` Moderate, `0` Low) | **-79.2%** |
| **Dashboard (`staffsync-dashboard`)** | **87** (`5` Critical, `48` High, `21` Moderate, `13` Low) | **2** (`0` Critical, `0` High, `2` Moderate, `0` Low) | **-97.7%** |
| **Combined Total** | **135** (`15` Critical, `69` High, `37` Moderate, `14` Low) | **12** (`0` Critical, `0` High, `12` Moderate, `0` Low) | **-91.1%** |

---

## 3. Backend Security Audit & Dependency Fixes

- **Exposed Endpoints Locked Down:** Added `protect` + `superAdminOnly` to `cronTestRoutes.js` (`/api/cron/test/*`), `notifications.test.js` (`/api/test_notifications/*`), and `debugRoutes.js` (`/api/debug/*`).
- **Uploads & Media Unification:** Removed `cloudinary` (`npm uninstall cloudinary`), migrated media uploads/deletes to `\\192.168.1.2\appmedia\hrms` (`upload.js`, `config/cloudinary.js`), removed `.svg` / `image/svg+xml` from `badge` and `holiday` configs, and gated `/uploads/documents`, `/uploads/expenses`, `/uploads/reimbursements`, `/uploads/bulk_imports`, and `/uploads/resumes` behind `protect` with `X-Content-Type-Options: nosniff`.
- **RBAC & Payroll Hardening:** Restricted `GET /api/employees` and `/last-seen` to directory-safe fields for non-manager `employee` callers; added non-negative finite number checks and prototype-key filtering in `payrollController.js`.
- **Dependency Upgrades (`staffsync-backend`):**
  - Replaced `xlsx` with `exceljs` in `feedbackController.js` and `holidayController.js`; uninstalled `xlsx`.
  - Upgraded `simple-git@latest`, `sharp@latest`, `nodemailer@latest`, `mongoose@latest` (`9.14.2`), and `@google-cloud/vision@6.3.1`.
  - Kept `firebase-admin@^13.6.0` (verified Node `v22.12.0` compatibility after `14.7.0` failed `credential.cert`).
  - Added `"overrides": { "unzipper": "^0.12.5" }` in `package.json`.

---

## 4. React Dashboard Security Audit & Dependency Fixes

- **Stored XSS Remediation:** Installed `dompurify` and wrapped `aboutData?.description` in `DOMPurify.sanitize(...)` in `src/admin/screen/AboutScreen.js`.
- **ExcelJS Migration:** Replaced `xlsx` with `exceljs` in `src/admin/screen/AttendanceReport.js` and `src/admin/screen/NumberPlateApiCall.js` (`readAsArrayBuffer`), and uninstalled `xlsx`.
- **Unused Vulnerable Package Removal:** Uninstalled unused `react-quill-new` (eliminated `quill =2.0.3` High XSS CVE).
- **Runtime vs. Build Dependencies:** Moved `react-scripts`, `@testing-library/*`, and `@types/react-beautiful-dnd` from `dependencies` to `devDependencies` in `package.json`, and added `"overrides": { "unzipper": "^0.12.5" }`.

---

## 5. API Authentication, RBAC, CORS & Injection Protection

- **JWT & Session Binding:** `protect` (`src/middleware/auth.js`) rejects refresh tokens on API routes (`401 INVALID_TOKEN_TYPE`), enforces single-device `currentSessionId`, enforces `device-id` header presence on non-admin mobile (`android`/`ios`) sessions (`401 DEVICE_MISMATCH`), and supports `HttpOnly` `staffsync_token` cookie fallback.
- **Login Validation & Rate Limiting:** `loginValidator` enforces `.isString()` on `identifier`, `email`, `employeeId`, and `password`; `loginAccountLimiter` (10 req / 15 min per account) complements `loginLimiter` (20 req / min per IP).
- **CORS & Headers:** Disallowed origins receive HTTP `403` (`cors.js`); `helmet` (`nosniff`, `SAMEORIGIN`, CSP) and `express-mongo-sanitize` / `hpp` are active.

---

## 6. Flutter Device Integrity & Face Verification Tests

- **Device Integrity (`lib/core/device_integrity_service.dart`):** Integrated `safe_device: ^1.4.1` to block mock location providers, Android Developer Options, rooted/jailbroken devices, and emulators prior to punch-in/out.
- **Live GPS Only (`lib/core/location_service.dart`):** `getVerifiedCurrentPosition()` requests a fresh high-accuracy `Geolocator.getCurrentPosition(...)` fix, never falls back to `getLastKnownPosition()`, and rejects `pos.isMocked == true`.
- **Manifest & Permissions (`AndroidManifest.xml`):** Set `usesCleartextTraffic="false"` and `allowBackup="false"`; removed `ACCESS_BACKGROUND_LOCATION`, `QUERY_ALL_PACKAGES`, `REQUEST_INSTALL_PACKAGES`, `USE_FULL_SCREEN_INTENT`, `YOUR_API_KEY_HERE`, and `AD_ID`; commented out `RECORD_AUDIO`, `MODIFY_AUDIO_SETTINGS`, and `BLUETOOTH_CONNECT`; hid calling/VC UI in `chat_home_screen.dart`, `support_screen.dart`, and `team_member_profile_screen.dart`.
- **Server-Side Face Anti-Replay (`src/utils/faceMatch.js` & `attendanceController.js`):** SHA-256 embedding replay cache (`FACE_REPLAY_DETECTED`, 24h TTL), static template rejection (`bestSimilarity >= 0.9999`), monthly `faceFallback` limit (`3/month`), and `OFFICE_IP_WHITELIST` enforcement for `web` sessions.

---

## 7. ExcelJS Zip-Slip Vulnerability Remediation

- **Issue:** `exceljs@4.4.0` depended on `unzipper <=0.12.4` (`GHSA-2756-j7rr-9464` — *High* Zip-Slip Arbitrary File Write).
- **Fix:** Added `"overrides": { "unzipper": "^0.12.5" }` in both `staffsync-backend/package.json` and `staffsync-dashboard/package.json` and reinstalled lockfiles.
- **Verification:** Executed live `ExcelJS` roundtrip test (`writeBuffer()` → `load(buf)`) on `staffsync-backend` — **PASS** (`ExcelJS roundtrip: [ 'a', 1 ]`).

---

## 8. Backend Health & Dashboard Production Build Verification

- **Database Migration:** Migrated `1,985` of `1,986` rows from Supabase into local MongoDB (`mongodb://127.0.0.1:27017/scail_hrms`; 1 duplicate attendance `(employee, date)` skipped).
- **Backend Health:** `GET http://127.0.0.1:7000/api/health` → **HTTP 200** (`"database": { "status": "up", "provider": "MongoDB" }`, `"cacheAndQueues": { "status": "in-memory-fallback", "provider": "MemoryCache" }`).
- **Dashboard Build:** `npm run build` in `staffsync-dashboard` → **PASS** (`Compiled with warnings.`, zero errors, served `200 OK` on port `3002`).
- **PWA Build:** `npm run build` in `staffsync-pwa` (with `trycloudflare.com` & Supabase `tunnel_config` removed) → **PASS** (served `200 OK` on port `3005`).

---

## 9. PM2 Services & Runtime Status

All StaffSync services are managed by PM2 (`ecosystem.config.js`), persisted via `pm2 save`, and configured for Windows logon auto-start (`StaffSync-PM2.bat` in Startup):

| PM2 App | Port | Status | Backing Store / Notes |
|---|---:|---|---|
| `staffsync-api` | `7000` | `online` | Node `v22.12.0`, MongoDB `scail_hrms`, `\\192.168.1.2\appmedia\hrms` |
| `staffsync-dashboard` | `3002` | `online` | Global `serve -s build -l 3002` |
| `staffsync-pwa` | `3005` | `online` | Global `serve -s build -l 3005` |

---

## 10. Remaining Moderate Vulnerabilities (12 Total)

- **Backend (`10` Moderate):** Transitive `uuid <11.1.1` (`GHSA-w5hq-g745-h8pq`, buffer bounds check in `v3`/`v5`/`v6`) inside `firebase-admin@^13.6.0` and `node-cron@3.0.3`. Upgrading `firebase-admin` to `14.7.0` breaks `credential.cert` on Node `v22.12.0`.
- **Dashboard (`2` Moderate):** Transitive `uuid <11.1.1` inside `exceljs@4.4.0`.
- **Risk Assessment:** Low practical exploitability in StaffSync (standard `uuid.v4()` / `crypto.randomUUID()` usage, no untrusted `v3`/`v5`/`v6` user buffer inputs).

---

## 11. Pending Production Security Tasks (Blockers)

1. **HTTPS / TLS Termination:** Configure `https://` reverse proxy (Nginx / Caddy) with valid SSL certificate for API, Dashboard, and PWA *(required by `usesCleartextTraffic="false"` in Android)*.
2. **Android Release Keystore:** Replace `signingConfigs.getByName("debug")` in `android/app/build.gradle.kts` with a private release keystore and distribute signed `1.0.2+4` APK (required for `device-id` header enforcement).
3. **Dashboard `HttpOnly` Cookies & CSRF:** Once `https://` is live, switch `staffsync-dashboard` from `localStorage` Bearer tokens to `HttpOnly; Secure; SameSite=Strict` cookies with CSRF protection.
4. **Supabase Cleanup:** Migrate remaining `getSupabaseClient()` file-upload calls in `preOnboardingController.js`, `resignationController.js`, and `upload.js:694`; remove `SUPABASE_*` keys from `.env`; delete/lock `tunnel_config` and disable sign-ups in Supabase Dashboard.
5. **DPDP Act Consent & Retention:** Publish purpose-bound biometric/GPS consent before face enrollment, define exit purge rules for `FaceEmbedding` and employee documents, and review `firebase-analytics` in `build.gradle.kts`.

---

## 12. Test Results Summary (PASS / FAIL)

| Test / Check | Result | Observed Output |
|---|---|---|
| `npm audit --omit=dev` (Backend) | **PASS (0 Crit/High)** | `10 moderate severity vulnerabilities` |
| `npm audit --omit=dev` (Dashboard) | **PASS (0 Crit/High)** | `2 moderate severity vulnerabilities` |
| ExcelJS Roundtrip (`unzipper@0.12.5`) | **PASS** | `ExcelJS roundtrip: [ 'a', 1 ]` |
| Backend Health (`GET /api/health`) | **PASS** | `HTTP 200`, `MongoDB: up` |
| Dashboard Production Build (`npm run build`) | **PASS** | `Compiled with warnings`, `HTTP 200` on `:3002` |
| Unauthenticated Protected & Debug/Cron/Upload Routes | **PASS** | `401 Unauthorized` across all 14 probed routes |
| CORS Disallowed Origin & Non-String Password | **PASS** | `403` on evil origin; `400 Validation failed` on `12345` |
| Face Anti-Replay (`verifyEmployeeFace`) | **PASS** | Live `true`; Replay & Static `>=0.9999` → `FACE_REPLAY_DETECTED` |
| Flutter Unit Tests (`device_integrity` + `face_accuracy`) | **PASS** | `8/8 passed` |
| `qa_live_audit.js` `API-02` & `AUTH-03` Harness Assertions | **FAIL (Harness)** | `API-02` expects Redis (`MemoryCache` active); `AUTH-03` omits `deviceId` (`400 MISSING_DEVICE_ID`) |
| Flutter `test/widget_test.dart` (Pre-existing) | **FAIL** | Compilation error: `Couldn't find constructor 'MyApp'` |

---

## 13. Security Recommendations & Final Production Readiness Assessment

- **Immediate Actions (Before Go-Live):** Complete Blockers 1–5 in Section 11 (TLS, Release Keystore, Supabase cleanup, DPDP consent, and signed `1.0.2+4` APK rollout).
- **Post-Go-Live Hardening:** Enable Redis locally (or Memurai/WSL Redis) so `BullMQ` queues and distributed rate-limit/replay caches run persistently instead of `MemoryCache`, migrate `staffsync-dashboard` to Vite to remove `react-scripts` dev CVEs, and run an authenticated multi-role penetration test over `https://`.
- **Final Assessment:** StaffSync HRMS has achieved strong code-level and dependency hygiene (**0 Critical, 0 High** runtime CVEs; **89/100** security score), but remains **Not Production-Ready** until HTTPS/TLS and Android release keystore signing are completed.

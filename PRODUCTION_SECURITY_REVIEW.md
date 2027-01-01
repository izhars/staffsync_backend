# StaffSync HRMS — Final Production Security Review

**Review Date:** 2027-01-01  
**Reviewer:** Senior Application Security Engineer  
**Scope:** Node.js Backend (`staffsync-backend`), React Admin Dashboard (`staffsync-dashboard`), Flutter Android App (`staffsync`), PWA (`staffsync-pwa`), Local MongoDB (`scail_hrms`), and Network Media Storage (`\\192.168.1.2\appmedia\hrms`)  
**Production Readiness Verdict:** **NOT PRODUCTION-READY** *(2 critical release blockers remain: HTTPS/TLS termination and Android release keystore signing).*

---

## 1. Final Security Score: **87 / 100** *(Improved from 61 / 100)*

| Security Domain | Score | Key Reason |
|---|---:|---|
| Authentication, JWT & Session Binding | 88/100 | Dual-token flow, refresh-token misuse rejection (`401 INVALID_TOKEN_TYPE`), `device-id` header binding on mobile sessions, per-account + IP rate limiting, and `HttpOnly` cookie fallback ready; Dashboard still uses `localStorage` over HTTP until TLS is live. |
| Authorization, RBAC & Multi-Tenant Isolation | 90/100 | `protect` + `superAdminOnly` on debug/cron/test-notification routes; directory-safe projection on `GET /api/employees`; granular `requireManagerPermission(...)`; `getTenantFilter` across queries; `payrollController` non-negative/key-whitelist guards. |
| API Security, CORS, CSRF & Uploads | 86/100 | `helmet`, `hpp`, `express-mongo-sanitize`, `403` CORS rejection, `.svg` blocked, sensitive `/uploads/*` gated behind `protect`, media unified on `\\192.168.1.2\appmedia\hrms`; CSRF will require `SameSite=Strict`/CSRF token once Dashboard switches from Bearer to cookies. |
| Attendance, GPS & Face Verification | 90/100 | Flutter `safe_device` + `isMocked` + live-GPS-only checks; Web/PWA punches require `OFFICE_IP_WHITELIST`/`OFFICE_SUBNET_WHITELIST`; server-side `verifyEmployeeFace` blocks `FACE_REPLAY_DETECTED` & static `>=0.9999` templates; `faceFallback` capped at 3/month. |
| Dependency Security (`npm audit --omit=dev`) | 85/100 | **0 Critical** in both Backend (`13` total) and Dashboard (`5` total). Remaining `2` High per repo (`exceljs`/`unzipper`, `react-quill-new`/`quill`) have no non-breaking upstream patch. |
| Release, Transport & DPDP Compliance | 74/100 | Blocked by missing `https://` TLS, Android debug signing in `build.gradle.kts`, leftover `SUPABASE_*` keys in `.env` + 2 controllers, and pending HR DPDP Act consent text. |

---

## 2. Fixed Issues (Verified in Code & Live Tests)

1. **Exposed Internal Endpoints Locked Down:** `/api/cron/test/*` (`cronTestRoutes.js`), `/api/test_notifications/*` (`notifications.test.js`), and `/api/debug/*` (`debugRoutes.js`) gated behind `protect` + `superAdminOnly` (verified `401` unauthenticated).
2. **File Upload & XSS Hardening:**
   - Removed `.svg` / `image/svg+xml` from `upload.js`.
   - Gated `/uploads/documents`, `/uploads/expenses`, `/uploads/reimbursements`, `/uploads/bulk_imports`, `/uploads/resumes` behind `protect` (verified `401`).
   - Migrated all uploads (photos + APKs) to `\\192.168.1.2\appmedia\hrms`, removed `cloudinary`, and added `DOMPurify.sanitize(...)` to `AboutScreen.js`.
3. **Employee PII & Payroll Bounds:**
   - `GET /api/employees` and `/last-seen` return directory-safe projections for base `employee` callers.
   - `generatePayroll` and `updatePayroll` reject negative numbers and prototype-polluting keys.
4. **Authentication & Login Hardening:**
   - Strict `.isString()` validation on login fields (verified `400` on non-string password).
   - Per-account + IP rate limiting (`loginAccountLimiter` + `loginLimiter`).
   - Flutter `NetworkService` sends `device-id` on every request; `auth.js` enforces `device-id` on non-admin mobile sessions (`401 DEVICE_MISMATCH`).
   - `auth.js` `protect` supports `HttpOnly` `staffsync_token` cookie fallback for future HTTPS cookie migration.
5. **Attendance, Mock-GPS & Face Anti-Replay:**
   - Flutter `DeviceIntegrityService` (`safe_device`) + `getVerifiedCurrentPosition()` block mock GPS, Developer Options, root/jailbreak, and emulators.
   - `punchVerification.js` enforces `OFFICE_IP_WHITELIST` / `OFFICE_SUBNET_WHITELIST` for all `session.platform === 'web'` punches.
   - `faceMatch.js` blocks replayed `faceEmbedding` vectors and static `>=0.9999` templates (`FACE_REPLAY_DETECTED`); `attendanceController.js` caps `faceFallback` at 3/month.
6. **External Leakage & Tunnel Removal:**
   - Removed Docker, `trycloudflare.com`, `tunnel_config_service.dart`, hardcoded `supabase`/`olaApiKey` from Flutter `constants.dart`, and external WAQI GPS calls; moved reverse-geocoding to `/api/geocode/reverse`; migrated 1,985 rows to local MongoDB (`scail_hrms`).
   - Commented out `RECORD_AUDIO`, `MODIFY_AUDIO_SETTINGS`, `BLUETOOTH_CONNECT`, stripped `AD_ID`, hid calling/VC UI, set `usesCleartextTraffic="false"` and `allowBackup="false"`, and bumped app version to `1.0.2+4`.

---

## 3. Remaining Vulnerabilities & Code Gaps (Unmodified)

### Dependency Audit (`npm audit --omit=dev`)
- **Backend (`13` total: `0` Critical, `2` High, `11` Moderate):**
  - **2 High:** `unzipper <=0.12.4` inside `exceljs >=1.8.0` (*Zip Slip*, `GHSA-2756-j7rr-9464`). Fix requires breaking downgrade to `exceljs@3.4.0`. **Mitigation in place:** Excel upload routes (`/api/holidays/bulk-upload`, `/uploads/bulk_imports`) are restricted to `hrAdminAndAbove`.
  - **11 Moderate:** `uuid <11.1.1` (inside `firebase-admin`, `node-cron`) and `glob`/`minimatch` (inside `@google-cloud/vision`).
- **Dashboard (`5` total: `0` Critical, `2` High, `1` Moderate, `2` Low):**
  - **2 High:** `unzipper <=0.12.4` inside `exceljs >=1.8.0` (breaking `exceljs@1.7.0`) and `quill =2.0.3` inside `react-quill-new >=3.8.2` (*XSS via HTML export*, `GHSA-v3m3-f69x-jf25`, breaking `react-quill-new@3.7.0`).
  - **1 Moderate / 2 Low:** `uuid <11.1.1` inside `exceljs`.

### Code & Configuration Gaps Identified
1. **Leftover Supabase Calls in 3 Backend Files:** `src/controllers/preOnboardingController.js` (lines 10, 75, 114), `src/controllers/resignationController.js` (lines 11, 43, 60), and `src/middleware/upload.js` (line 694) still reference `getSupabaseClient()`, and `.env` (lines 61–64) still contains `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET`.
2. **Firebase Analytics in Android:** `android/app/build.gradle.kts` (line 56) still includes `com.google.firebase:firebase-analytics`.
3. **Dashboard `localStorage` JWT + Cookie Migration:** `AuthApi.js` and `AdminContext.js` still read/write `token` in `localStorage` over HTTP. When switching to `HttpOnly` cookies over HTTPS, add CSRF protection (`SameSite=Strict` or double-submit CSRF token) and update `AuthApi.js` / 13 token readers to use `credentials: 'include'`.

---

## 4. Passed & Failed Tests (Observed in Session)

| Check | Result | Details |
|---|---|---|
| Live API, RBAC, Headers & Upload Gate (`qa_live_audit.js` + probes) | **24/26 Passed** *(2 harness expectations)* | All 10 protected routes, `/api/debug/*`, `/api/cron/test/*`, and `/uploads/documents/*` returned `401`; CORS evil origin returned `403`; non-string password returned `400`. (`API-02` expected Redis instead of `MemoryCache`; `AUTH-03` expected `401` instead of `400 MISSING_DEVICE_ID`.) |
| Face Anti-Replay Unit Check (`faceMatch.js`) | **3/3 Passed** | Live embedding accepted (`true`), identical replay rejected (`FACE_REPLAY_DETECTED`), static `>=0.9999` template rejected (`FACE_REPLAY_DETECTED`). |
| Flutter Security & Face Tests (`flutter test`) | **8/8 Passed** | `device_integrity_test.dart` (4/4) + `face_accuracy_test.dart` (4/4). *(Pre-existing `test/widget_test.dart` still fails compilation on `MyApp`.)* |
| PM2 Stack & Builds | **Passed** | `staffsync-api` (`:7000`), `staffsync-dashboard` (`:3002`), and `staffsync-pwa` (`:3005`) all `online`; `npm run build` passed on both Dashboard and PWA. |

---

## 5. Production Blockers (Must Complete Before Rollout)

1. **[BLOCKER-1] Android Release Keystore (`build.gradle.kts`):** `buildTypes.release` currently uses `signingConfig = signingConfigs.getByName("debug")`. Generate a private release keystore, configure `signingConfigs.release`, and build/distribute the signed `1.0.2+4` APK (also required for `device-id` header enforcement).
2. **[BLOCKER-2] HTTPS / TLS Termination:** Configure an `https://` reverse proxy (Nginx/Caddy) with a valid SSL certificate for API, Dashboard, and PWA. Required by `usesCleartextTraffic="false"` in `AndroidManifest.xml` and prerequisite for `HttpOnly; Secure` cookies.
3. **[BLOCKER-3] Supabase Cleanup & Unused Credentials:** Migrate `preOnboardingController.js` and `resignationController.js` file uploads off `getSupabaseClient()` to `uploadToMediaStorage`, remove unused `SUPABASE_*` keys from `.env`, and disable public sign-ups / delete `tunnel_config` in the old Supabase project.
4. **[BLOCKER-4] DPDP Act Privacy, Retention & Consent:**
   - **Data Collected:** Biometric `FaceEmbedding` templates, GPS coordinates, employee PII/PAN/bank/documents.
   - **Required Actions:** Display explicit purpose-bound consent before face enrollment and attendance tracking; define retention/deletion rules on employee exit (soft-delete/anonymization & `FaceEmbedding` purge); remove `firebase-analytics` if not covered by consent.

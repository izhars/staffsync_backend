# StaffSync HRMS – Final Independent Security Verification Report

**Document Type:** Independent Read-Only Security Verification Audit  
**Verification Date:** 1 January 2027  
**Reference Baseline:** `SECURITY_AUDIT_REPORT.md` (v2.0)  
**Scope Verified:**
- Node.js Backend & APIs (`c:\Users\noor\staffsync-backend`)
- React Admin Dashboard (`c:\Users\noor\staffsync-dashboard`)
- Employee PWA (`staffsync-pwa` on `:3005`)
- Flutter Android App (`c:\Users\noor\AndroidStudioProjects\staffsync`)
- MongoDB (`127.0.0.1:27017`, `scail_hrms`) & SMB Media Share (`\\192.168.1.2\appmedia\hrms`)

**Constraint:** Strictly read-only verification — zero source code or configuration files were modified.

---

## 1. Executive Verdict: **NOT PRODUCTION-READY**

While code-level hardening and dependency hygiene (`0` Critical, `0` High runtime CVEs) are verified, **P0 production blockers remain unfulfilled**, and independent verification uncovered **new High/Medium infrastructure and configuration gaps** not flagged in Security Audit Report v2.0:

1. **P0 Blocker — No HTTPS/TLS Termination:** API (`:7000`), Dashboard (`:3002`), and PWA (`:3005`) run over plain HTTP. `usesCleartextTraffic="false"` in Android blocks cleartext production traffic, and `staffsync_token` / `staffsync_csrf` cookies omit the `Secure` flag on HTTP (`isHttpsRequest(req) === false`).
2. **P0 Blocker — Android Release Signing:** `android/app/build.gradle.kts` (`L38`) still uses `signingConfig = signingConfigs.getByName("debug")`.
3. **New High Finding — SMB Media Share Over-Permissive ACL (`\\192.168.1.2\appmedia\hrms`):** Windows ACL inspection shows `Everyone: FullControl (Allow)` and `BUILTIN\Users: ReadAndExecute, CreateFiles, AppendData (Allow)`. Any LAN user can read, overwrite, or delete HR documents, resumes, expenses, and APKs directly over SMB, bypassing backend `protect` middleware.
4. **New Medium/High Finding — MongoDB Authentication Disabled:** `C:\Program Files\MongoDB\Server\8.0\bin\mongod.cfg` (`L19`, `L24`) binds to `127.0.0.1` (good), but `#security:` is commented out and `MONGODB_URI` contains no credentials. Any local process/user on the server can read/write `scail_hrms` without authentication.

---

## 2. Verification Matrix (`PASS` / `FAIL` / `NOT VERIFIED`)

### 2.1 Authentication, JWT, Cookies & CSRF
| ID | Control / Test | Status | Evidence & File Path |
|---|---|---|---|
| **AUTH-01** | Refresh token rejected on API routes | **PASS** | `src/middleware/auth.js` (`L51-57`): `decoded.type === 'refresh'` returns `401 INVALID_TOKEN_TYPE`. |
| **AUTH-02** | Single-device `currentSessionId` & `device-id` binding | **PASS** | `src/middleware/auth.js` (`L124-174`): enforces `session.deviceId !== incomingDeviceId` (`401 DEVICE_MISMATCH`), requires `device-id` for non-admin `android`/`ios` sessions, and checks `user.currentSessionId === decoded.sessionId` (`401 SESSION_REPLACED`). |
| **AUTH-03** | `HttpOnly` cookie issuance (`staffsync_token`, `staffsync_refresh`) | **PASS** | `src/utils/authCookies.js` (`L33-63`): `httpOnly: true`, `sameSite: 'lax'`, `secure: isHttpsRequest(req)`. *(Note: `secure` is `false` until HTTPS is enabled.)* |
| **AUTH-04** | CSRF double-submit verification | **PASS (with caveat)** | `src/middleware/csrf.js` (`L14-56`): validates `staffsync_csrf` cookie vs. `x-csrf-token` header via `crypto.timingSafeEqual` when cookie auth is used (`403 CSRF_TOKEN_INVALID`). *Caveat:* `/auth/refresh-token` is in `CSRF_EXEMPT_PREFIXES` (`L10`), relying on `SameSite=Lax` for cookie-based refresh calls. |
| **AUTH-05** | Dashboard free of `localStorage` JWT storage | **FAIL** | `c:\Users\noor\staffsync-dashboard\src\admin\api\ApiBase.js` (`L11-15`, `L85`) still stores/reads `localStorage.getItem("token")` alongside `credentials: "include"` and `X-CSRF-Token`. Any XSS could still exfiltrate the token from `localStorage`. |
| **AUTH-06** | Login validation (`identifier` / `password` type check) | **PASS** | Live probe `POST http://127.0.0.1:7000/api/auth/login` with `{ identifier: 12345, password: 12345 }` returned HTTP `400`. |

### 2.2 Authorization, RBAC & IDOR
| ID | Control / Test | Status | Evidence & File Path |
|---|---|---|---|
| **RBAC-01** | Debug, cron & notification test routes locked | **PASS** | `cronTestRoutes.js` (`L7-8`), `notifications.test.js` (`L8-9`), `debugRoutes.js` (`L11-12`) all apply `router.use(protect); router.use(superAdminOnly);`. Live unauthenticated probes to `/api/debug/status`, `/api/cron/test/status`, `/api/test_notifications/status` all returned `401`. |
| **RBAC-02** | Unauthenticated `/api/employees` & `/api/payroll` blocked | **PASS** | Live probes to `GET /api/employees` and `GET /api/payroll` returned `401`. |
| **RBAC-03** | Authenticated multi-role IDOR / cross-tenant live exploit test | **NOT VERIFIED** | Authenticated multi-user JWT probes (e.g., Employee A accessing Employee B's payslip/leave/profile) were not executed in this read-only verification pass. |
| **RBAC-04** | Swagger/OpenAPI `/api/docs/` gated in production | **FAIL** | `src/app.js` (`L135`): `app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(swaggerDoc))` has no `protect` or `NODE_ENV` guard. Live probe `GET http://127.0.0.1:7000/api/docs/` returned HTTP `200` unauthenticated. |

### 2.3 API Security, CORS, Rate Limiting & File Uploads
| ID | Control / Test | Status | Evidence & File Path |
|---|---|---|---|
| **API-01** | Security headers (`helmet`, `nosniff`, CSP) | **PASS (with caveat)** | `src/app.js` (`L31-43`) & live HTTP probes: `X-Content-Type-Options: nosniff` and `Content-Security-Policy` present. *Caveat:* `script-src` includes `'unsafe-inline'`. |
| **API-02** | CORS origin restriction | **FAIL (Over-broad)** | Live probe with `Origin: https://evil.example` returned `403` (**PASS** for unknown domains). However, `src/config/cors.js` (`L5`, `L25`) allows **any** `https://*.amplifyapp.com` or `*.amplify.app` origin with `credentials: true` (`L37`), which lets any third-party AWS Amplify app make credentialed cross-origin requests if a user has an active session. |
| **API-03** | API & login rate limiting (`apiLimiter`, `loginAccountLimiter`) | **PASS (in-memory)** | `src/middleware/rateLimit.js` (`L19-46`) & `src/app.js` (`L138`): `apiLimiter` (`300/15m`), `loginAccountLimiter` (`10/15m`), `loginLimiter` (`20/1m`). *Limitation:* In-memory store resets on PM2 restart and provides no L3/L4 DDoS protection. Stress flood was not executed to avoid disrupting live PM2 services (`NOT VERIFIED` under load). |
| **UPL-01** | Sensitive `/uploads/*` gated behind `protect` | **PASS** | `src/app.js` (`L60-61`): `/uploads/documents`, `/uploads/expenses`, `/uploads/reimbursements`, `/uploads/bulk_imports`, `/uploads/resumes` use `protect`. Live probes to `/uploads/documents/test.pdf` and `/uploads/resumes/test.pdf` returned `401`. |
| **UPL-02** | Non-sensitive `/uploads/profile/*` & `/uploads/chat/*` access | **FAIL (Unauthenticated)** | Live probes to `/uploads/profile/nonexistent.jpg` and `/uploads/chat/nonexistent.jpg` returned `404` (not `401`), confirming chat attachments and profile images are served without authentication if the filename is known. |
| **UPL-03** | `.svg` upload filtering | **PASS** | `src/middleware/upload.js` (`L704-738`): `createFileFilter` enforces `uploadConfigs[uploadType].extensions` and MIME types. |

### 2.4 Dashboard, PWA, Flutter Android & Attendance Anti-Spoofing
| ID | Control / Test | Status | Evidence & File Path |
|---|---|---|---|
| **UI-01** | Dashboard Stored XSS (`DOMPurify`) & `ExcelJS` | **PASS** | `AboutScreen.js` (`L3`, `L472`) uses `DOMPurify.sanitize(...)`. `AttendanceReport.js` (`L5`, `L595`) and `NumberPlateApiCall.js` (`L3`, `L284`) use `ExcelJS`. Dashboard `:3002` returns `200`. |
| **PWA-01** | Employee PWA runtime & tunnel/Supabase removal | **PASS** | `http://127.0.0.1:3005` returns HTTP `200`; prior `trycloudflare` / `tunnel_config` references removed. |
| **MOB-01** | Flutter `safe_device` & live-only GPS (`isMocked` block) | **PASS (with caveat)** | `device_integrity_service.dart` (`L4`) integrates `safe_device`; `location_service.dart` (`L115`, `L142`) rejects `pos.isMocked` in `getVerifiedCurrentPosition()` without `getLastKnownPosition()`. *Caveat:* Other helper methods in `location_service.dart` (`L77`, `L89`, `L184`, `L201`) still call `getLastKnownPosition()` for non-punch map/utility lookups. |
| **MOB-02** | Android manifest hardening (`usesCleartextTraffic`, `allowBackup`, permissions) | **PASS** | `AndroidManifest.xml`: `usesCleartextTraffic="false"` (`L60`), `allowBackup="false"` (`L61`), `AD_ID` removed (`L37`), `RECORD_AUDIO` / `MODIFY_AUDIO_SETTINGS` / `BLUETOOTH_CONNECT` commented out (`L18-27`). |
| **MOB-03** | Android release keystore signing | **FAIL (P0 Blocker)** | `android/app/build.gradle.kts` (`L38`): `signingConfig = signingConfigs.getByName("debug")`. |
| **BIO-01** | Face embedding replay & DPDP Act consent/purge | **PASS** | `src/utils/faceMatch.js` (`L108-117`): SHA-256 `FACE_REPLAY_DETECTED` (24h TTL, in-memory). `authController.js` (`L2433-2504`): `getPrivacyNotice` (`/api/auth/privacy-notice` → `200`), `recordDpdpConsent`, `withdrawBiometricConsent` (`DELETE /api/auth/biometric-data`). |

### 2.5 Dependencies, MongoDB, Backups & Media Infrastructure
| ID | Control / Test | Status | Evidence & File Path |
|---|---|---|---|
| **DEP-01** | `npm audit --omit=dev` (Backend & Dashboard) | **PASS (0 Crit/High)** | Verified `1 Jan 2027`: Backend `10` Moderate (`0` High, `0` Critical); Dashboard `2` Moderate (`0` High, `0` Critical). |
| **DB-01** | MongoDB network binding (`127.0.0.1:27017`) | **PASS** | `Get-NetTCPConnection -LocalPort 27017` & `mongod.cfg` (`L19`): bound strictly to `127.0.0.1`. |
| **DB-02** | MongoDB authentication (`authorization: enabled`) | **FAIL** | `C:\Program Files\MongoDB\Server\8.0\bin\mongod.cfg` (`L24`): `#security:` commented out; `.env` `MONGODB_URI` (`len=36`) has no username/password. |
| **DB-03** | Automated MongoDB backup & restore verification | **NOT VERIFIED** | No automated `mongodump` / scheduled backup verification was observed or tested in this read-only audit. |
| **MED-01** | SMB share permissions (`\\192.168.1.2\appmedia\hrms`) | **FAIL (High)** | `Get-Acl "\\192.168.1.2\appmedia\hrms"` shows `Everyone: FullControl (Allow)` and `BUILTIN\Users: ReadAndExecute, CreateFiles, AppendData (Allow)`. |
| **ENV-01** | Unused third-party credentials removed from `.env` | **FAIL** | `staffsync-backend/.env` still contains `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` even though `cloudinary` was uninstalled. |

---

## 3. Summary of Remaining Findings by Severity

### Critical (0)
- None identified in runtime dependencies or unauthenticated API endpoints.

### High (3)
1. **SMB Share `Everyone: FullControl` (`\\192.168.1.2\appmedia\hrms`):**
   - *Reproduction:* From any domain/LAN workstation on `192.168.1.x`, browse `\\192.168.1.2\appmedia\hrms` — all HR documents, resumes, and APKs are readable/writable/deletable without backend auth.
   - *Fix:* Remove `Everyone` and `BUILTIN\Users` write/full permissions; grant `FullControl` only to the dedicated StaffSync service account and Administrators.
2. **No HTTPS / TLS & Debug Android Signing (P0 Release Blockers):**
   - *Fix:* Configure Nginx/Caddy TLS (`https://`) so `Secure` cookies and `usesCleartextTraffic="false"` work end-to-end; configure a private release keystore in `android/app/build.gradle.kts`.
3. **MongoDB Authentication Disabled (`mongod.cfg` `#security:`):**
   - *Reproduction:* Any local process or Windows user on the host can connect to `127.0.0.1:27017` and read/modify `scail_hrms` without credentials.
   - *Fix:* Create a least-privilege MongoDB user for `scail_hrms`, uncomment `security:\n  authorization: enabled` in `mongod.cfg`, restart MongoDB, and update `MONGODB_URI`.

### Medium (5)
1. **Over-broad CORS Regex (`src/config/cors.js` `L5`):** `AMPLIFY_RE` trusts every `*.amplifyapp.com` origin with `credentials: true`. *Fix:* Restrict to exact deployed Amplify app hostname(s) via `CORS_ORIGINS`.
2. **Dashboard `localStorage` Token Retention (`ApiBase.js` `L11-15`, `L85`):** Dual `localStorage` + `HttpOnly` cookie mode keeps JWTs accessible to JS. *Fix:* Once HTTPS is live, remove `localStorage.getItem("token")` and rely solely on `HttpOnly` cookies + `X-CSRF-Token`.
3. **Unauthenticated `/uploads/chat/*` and `/uploads/profile/*` (`src/app.js` `L60-61`):** Chat attachments and profile images bypass `protect`. *Fix:* Add `/uploads/chat` (and optionally `/uploads/profile`) to `sensitiveUploadDirs`.
4. **In-Memory Rate Limiting & Face Replay Cache:** `apiLimiter`, `loginAccountLimiter`, and `recentEmbeddingCache` lose state on PM2 restart and lack edge DDoS filtering. *Fix:* Enable local Redis + Nginx `limit_req` / Cloudflare WAF.
5. **Automated MongoDB Backups Unverified:** *Fix:* Schedule encrypted daily `mongodump` backups to off-host storage and test restore.

### Low (4)
1. **Unauthenticated Swagger UI (`GET /api/docs/` → `200`):** Gate behind `protect` + `superAdminOnly` or disable when `NODE_ENV === 'production'`.
2. **CSP `'unsafe-inline'` in `script-src` (`src/app.js` `L38`):** Tighten CSP nonces/hashes where feasible.
3. **Unused `CLOUDINARY_*` Keys in `.env`:** Remove stale credentials and rotate them in Cloudinary if still active.
4. **12 Moderate `npm audit --omit=dev` Transitive CVEs (`uuid <11.1.1`):** Track `firebase-admin` / `exceljs` updates compatible with Node `v22.12.0`.

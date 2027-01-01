# StaffSync HRMS – Security Remediation Phase 1 Report

**Date:** 1 January 2027  
**Baseline Reference:** `SECURITY_FINAL_VERIFICATION_REPORT.md`  
**Scope:** Phase 1 remediation of the 8 targeted findings without modifying Android signing, deploying HTTPS, or deleting employee data/media.

---

## Executive Summary

- **6 of 8 findings** were remediated in code/configuration and **empirically verified PASS** against live PM2 services (`staffsync-api` on `:7000`, `staffsync-dashboard` on `:3002`).
- **2 infrastructure findings** require **Administrator / host-level manual execution**:
  1. **SMB Share ACLs (`\\192.168.1.2\appmedia\hrms`):** Client-side `icacls` could not remove `Everyone` / `BUILTIN\Users` inherited from the remote host `192.168.1.2`.
  2. **MongoDB Authentication (`mongod.cfg`):** `C:\Program Files\MongoDB\Server\8.0\bin\mongod.cfg` is read-only without Windows Administrator elevation (`IsLocalAdmin: False`), so `authorization: enabled` and `Restart-Service MongoDB` remain manual elevated steps.

---

## Finding-by-Finding Remediation Status

### 1. Restrict SMB Media Share Permissions (`\\192.168.1.2\appmedia\hrms`)
- **Before Status:** **FAIL (High)** — `Everyone: FullControl (Allow)` and `BUILTIN\Users: ReadAndExecute, CreateFiles, AppendData (Allow)`.
- **After Status:** **MANUAL ACTION REQUIRED (Not Fixed from Client)** — `icacls /save` backed up the ACL to scratch (`smb_acl_backup.txt`, exit `0`), and `icacls` was executed, but post-check `Get-Acl "\\192.168.1.2\appmedia\hrms"` confirmed `Everyone` and `BUILTIN\Users` remain present (controlled on host `192.168.1.2`).
- **Files/Configurations Modified:** None on `192.168.1.2` (read-only ACL backup saved).
- **Tests Performed:** `Get-Acl "\\192.168.1.2\appmedia\hrms"` after `icacls` — **FAIL** (`Everyone: FullControl` still present).
- **Remaining Risks:** Any LAN user on `192.168.1.x` can read/write/delete HR media directly over SMB.
- **Manual Action Required:** Log in directly on host `192.168.1.2` as Administrator, remove `Everyone` and `BUILTIN\Users` from both the SMB Share Permissions and NTFS/filesystem ACLs of `appmedia\hrms`, and grant `FullControl` only to Administrators and the dedicated StaffSync service account.

---

### 2. Enable MongoDB Authentication with Least-Privilege Credentials
- **Before Status:** **FAIL (High/Medium)** — `mongod.cfg` binds to `127.0.0.1` (`L19`), `#security:` is commented out (`L24`), and `MONGODB_URI` has no credentials.
- **After Status:** **MANUAL ACTION REQUIRED (Backups Taken)** — `mongod.cfg` and `.env` were backed up to scratch (`mongod.cfg.bak`, `.env.bak`). Writing `C:\Program Files\MongoDB\Server\8.0\bin\mongod.cfg` returned `Access to the path ... is denied` (`IsLocalAdmin: False`), so `authorization: enabled` was not enabled to avoid leaving credentials unverified.
- **Files/Configurations Modified:** Backups created only; `mongod.cfg` and `MONGODB_URI` unchanged.
- **Tests Performed:** Write-access check on `mongod.cfg` (`not_writable`), `GET /api/health` (`200`, MongoDB `up`).
- **Remaining Risks:** Local processes on the Windows host can access `127.0.0.1:27017` without authentication.
- **Manual Action Required (Run in Elevated Administrator PowerShell):**
  1. Connect to MongoDB (`127.0.0.1:27017`) and create an `admin` user (`userAdminAnyDatabase`) and a least-privilege `scail_hrms` user with role `readWrite` on database `scail_hrms`.
  2. Uncomment `security:` and set `  authorization: enabled` in `C:\Program Files\MongoDB\Server\8.0\bin\mongod.cfg`.
  3. Run `Restart-Service MongoDB`, update `MONGODB_URI` in `c:\Users\noor\staffsync-backend\.env` with the new credentials (`?authSource=scail_hrms`), and run `pm2 restart staffsync-api --update-env`.

---

### 3. Restrict CORS to Exact Production Domains
- **Before Status:** **FAIL (Medium)** — `AMPLIFY_RE` allowed any `https://*.amplifyapp.com` or `*.amplify.app` origin with `credentials: true`.
- **After Status:** **PASS** — Removed `AMPLIFY_RE` wildcard and replaced with explicit `EXACT_PRODUCTION_ORIGINS` (`https://staffsync-pwa.amplify.app`) alongside `CLIENT_URL`, `FRONTEND_URL`, `CORS_ORIGINS`, and private LAN/localhost origins (`http://localhost:3005` added).
- **Files/Configurations Modified:** `c:\Users\noor\staffsync-backend\src\config\cors.js`.
- **Tests Performed (Live on `:7000`):**
  - `GET /api/health` with `Origin: https://evil-tenant.amplifyapp.com` → **HTTP `403`** (`acao: null`).
  - `GET /api/health` with `Origin: https://staffsync-pwa.amplify.app` → **HTTP `200`** (`Access-Control-Allow-Origin: https://staffsync-pwa.amplify.app`).
- **Remaining Risks:** `PRIVATE_LAN_ORIGIN_RE` still allows `192.168.x.x` / `10.x.x.x` / `172.16-31.x.x` for office LAN access.

---

### 4. Remove `localStorage` JWT Auth & Migrate to `HttpOnly` Cookie-Only Auth + CSRF
- **Before Status:** **FAIL (Medium)** — `AdminContext.js` (`L258`) still wrote `localStorage.setItem("token", data.token)` during developer unlock, and `handleLogout` did not call `AuthApi.logout()` or clear `isAuthenticated`.
- **After Status:** **PASS** — `devDiagnosticsController.js` (`unlockDiagnostics`) now calls `setAuthCookies(res, req, { accessToken: result.token })`; `AdminContext.js` removes `localStorage.setItem("token", ...)` (`L258`), sets `isAuthenticated`, and invokes `AuthApi.logout()` on logout.
- **Files/Configurations Modified:**
  - `c:\Users\noor\staffsync-backend\src\controllers\devDiagnosticsController.js`
  - `c:\Users\noor\staffsync-dashboard\src\admin\context\AdminContext.js`
- **Tests Performed:**
  - Static check across `c:\Users\noor\staffsync-dashboard\src` for `localStorage.getItem('token')` / `localStorage.setItem('token')` → **`0` matches**.
  - `npm run build` in `staffsync-dashboard` → **PASS** (`Compiled with warnings.`).
  - `pm2 restart staffsync-dashboard` & `http://127.0.0.1:3002` → **HTTP `200`**.
- **Remaining Risks:** `HttpOnly` cookies omit the `Secure` flag while served over HTTP (`isHttpsRequest(req) === false`); HTTPS deployment (planned outside Phase 1) is still required for `Secure` cookies. Mobile/Flutter Bearer + `device-id` auth remains intact.

---

### 5. Secure Chat & Profile File Access
- **Before Status:** **FAIL (Medium)** — `/uploads/chat/*` and `/uploads/profile/*` returned `404` unauthenticated instead of `401`.
- **After Status:** **PASS** — Added `'/uploads/chat'` and `'/uploads/profile'` to `sensitiveUploadDirs` in `src/app.js` behind `protect` middleware.
- **Files/Configurations Modified:** `c:\Users\noor\staffsync-backend\src\app.js`.
- **Tests Performed (Live on `:7000`):**
  - `GET /uploads/chat/nonexistent.jpg` (unauthenticated) → **HTTP `401`**.
  - `GET /uploads/profile/nonexistent.jpg` (unauthenticated) → **HTTP `401`**.
- **Remaining Risks:** `protect` enforces authenticated access rather than per-conversation/per-user ownership checks on static file paths. Additionally, any client loading `/uploads/profile/*` or `/uploads/chat/*` via unauthenticated `<img>` tags across origins without cookies/Bearer headers will receive `401` and should use credentialed fetches or `Authorization` headers.

---

### 6. Disable or Restrict Swagger in Production
- **Before Status:** **FAIL (Low)** — `GET /api/docs/` returned `200` unauthenticated even in PM2 `production` mode.
- **After Status:** **PASS** — `src/app.js` disables `/api/docs` completely when `process.env.NODE_ENV === 'production'` and gates it behind `protect, superAdminOnly` in non-production environments.
- **Files/Configurations Modified:** `c:\Users\noor\staffsync-backend\src\app.js`.
- **Tests Performed (Live on `:7000`, PM2 `NODE_ENV=production`):** `GET /api/docs/` → **HTTP `404`**.
- **Remaining Risks:** None.

---

### 7. Remove Unused Cloudinary Credentials and References
- **Before Status:** **FAIL (Low)** — `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET` remained in `staffsync-backend/.env`.
- **After Status:** **PASS (`.env` cleaned)** — Removed all `CLOUDINARY_*` keys from `staffsync-backend/.env`. (`src/config/cloudinary.js` and controller helper names remain as a local/SMB storage compatibility shim with zero `cloudinary` npm package usage.)
- **Files/Configurations Modified:** `c:\Users\noor\staffsync-backend\.env` (backup saved in scratch).
- **Tests Performed:** `Select-String -Path 'c:\Users\noor\staffsync-backend\.env' -Pattern 'CLOUDINARY_'` → **`0` matches**.
- **Remaining Risks:** Rotate the old Cloudinary API key/secret in the Cloudinary dashboard if the account is still active.

---

### 8. Review CSP and Remove `'unsafe-inline'` Where Feasible
- **Before Status:** **FAIL (Low)** — `helmet` CSP included `'unsafe-inline'` in `script-src`.
- **After Status:** **PASS** — Removed `'unsafe-inline'` from `script-src` in `src/app.js` (`'script-src': ["'self'"]`). Retained `'unsafe-inline'` in `style-src` for UI/email compatibility.
- **Files/Configurations Modified:** `c:\Users\noor\staffsync-backend\src\app.js`.
- **Tests Performed (Live on `:7000`):** Verified `Content-Security-Policy` header on `GET /api/health` contains `script-src 'self';script-src-attr 'none'`.
- **Remaining Risks:** Any future inline `<script>` in server-served HTML (such as password-reset pages) will be blocked unless moved to an external `.js` file or given a CSP nonce.

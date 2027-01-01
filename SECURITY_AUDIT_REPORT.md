# StaffSync HRMS – Comprehensive Security Audit Report (v3.0)

**Document Version:** 3.0 (Post-Phase-1 Hardening & Dedicated MongoDB `27018` Migration)  
**Audit Date:** 1 January 2027  
**Prepared By:** Senior Application Security Engineer  
**Related Reports:**
- `SECURITY_FINAL_VERIFICATION_REPORT.md`
- `SECURITY_REMEDIATION_PHASE_1_REPORT.md`
- `MONGODB_DEDICATED_MIGRATION_REPORT.md`

---

## 1. Executive Summary & Production Readiness Verdict

StaffSync HRMS has completed initial remediation, **Phase 1 security hardening**, and **Option A database isolation** (dedicated authenticated MongoDB `8.2` instance on `127.0.0.1:27018`, with TollDesk untouched on `27017`). All **Critical** and **High** runtime dependency CVEs (`0` Critical, `0` High) and all targeted code-level findings have been resolved and verified.

### Production Readiness Verdict: **NOT PRODUCTION-READY (3 Remaining Blockers)**
1. **No HTTPS / TLS Termination:** Local services run over HTTP (`:7000`, `:3002`, `:3005`), so `HttpOnly` cookies omit the `Secure` flag and Android `usesCleartextTraffic="false"` requires an `https://` reverse proxy.
2. **Android Debug Signing:** `android/app/build.gradle.kts` (`L38`) still uses `signingConfig = signingConfigs.getByName("debug")` instead of a private release keystore.
3. **SMB Media Share ACL (`\\192.168.1.2\appmedia\hrms`):** `Everyone: FullControl` and `BUILTIN\Users` permissions remain inherited from remote host `192.168.1.2` and must be restricted directly on `192.168.1.2`.

### Updated Security Score: **93 / 100** *(61 → 89 → 91 → 93)*

| Security Domain | Weight | Score | Weighted | Verified Controls |
|---|---:|---:|---:|---|
| Authentication, JWT, Cookies & CSRF | 20% | 95/100 | 19.0 | `HttpOnly` `staffsync_token` + `staffsync_refresh`, `X-CSRF-Token` (`crypto.timingSafeEqual`), `0` `localStorage` token reads/writes in Dashboard, `device-id` binding, refresh-token rejection, account + IP login rate limiters. |
| Authorization, RBAC & Multi-Tenant Isolation | 20% | 92/100 | 18.4 | `protect` + `superAdminOnly` on debug/cron/test routes, `/api/docs` disabled in production (`404`), directory-safe `GET /api/employees`, `requireManagerPermission`, `getTenantFilter`, payroll bounds. |
| API Security, CORS, Uploads & DDoS Protection | 15% | 92/100 | 13.8 | Exact production CORS (`https://staffsync-pwa.amplify.app` allowed, wildcard `*.amplifyapp.com` rejected `403`), `helmet` CSP (`script-src 'self'`, no `'unsafe-inline'`), `hpp`, `express-mongo-sanitize`, `apiLimiter` (`300/15m`), all sensitive `/uploads/*` including `/uploads/chat` & `/uploads/profile` gated behind `protect` (`401`). |
| Database, Credentials & Media Infrastructure | 15% | 88/100 | 13.2 | Dedicated `127.0.0.1:27018` MongoDB with `authorization: enabled`, least-privilege `staffsync_app` (`readWrite` only on `scail_hrms`), `unauthRejected: true`, `crossDbDenied: true`, legacy `27017/scail_hrms` dropped safely, unused `CLOUDINARY_*` keys removed from `.env`; deducted for remote SMB `Everyone: FullControl` on `192.168.1.2`. |
| Attendance, GPS & Face Verification | 15% | 93/100 | 13.95 | `safe_device` + `isMocked` + live-only GPS, `OFFICE_IP_WHITELIST` for Web/PWA, `FACE_REPLAY_DETECTED` (24h SHA-256 cache), static template check (`>= 0.9999`), 3/month `faceFallback` cap, DPDP Act privacy notice + consent + `DELETE /api/auth/biometric-data`. |
| Dependency Security (`npm audit --omit=dev`) | 15% | 96/100 | 14.4 | **0 Critical, 0 High** (`10` Moderate in Backend, `2` Moderate in Dashboard — down from `135` combined). |
| **Total** | **100%** | — | **92.75 → 93 / 100** | *(Capped below 95 until HTTPS, Android release signing, and SMB ACLs on `192.168.1.2` are closed.)* |

---

## 2. Live Verification Snapshot (Verified 1 Jan 2027)

| Check | Result | Observed Evidence |
|---|---|---|
| `GET http://127.0.0.1:7000/api/health` | **PASS** | HTTP `200` |
| `GET http://127.0.0.1:7000/api/docs/` | **PASS** | HTTP `404` (disabled in `production`) |
| `GET http://127.0.0.1:7000/uploads/chat/nonexistent.jpg` | **PASS** | HTTP `401` (`protect` enforced) |
| `GET http://127.0.0.1:7000/uploads/profile/nonexistent.jpg` | **PASS** | HTTP `401` (`protect` enforced) |
| CORS `Origin: https://evil-tenant.amplifyapp.com` | **PASS** | HTTP `403` (wildcard Amplify blocked) |
| CORS `Origin: https://staffsync-pwa.amplify.app` | **PASS** | HTTP `200` (exact production origin allowed) |
| Dashboard (`:3002`) & PWA (`:3005`) | **PASS** | HTTP `200` on both |
| MongoDB `127.0.0.1:27018` unauthenticated access | **PASS** | `mongo27018UnauthRejected: true` |
| `npm audit --omit=dev` (Backend & Dashboard) | **PASS** | `0` Critical, `0` High (`10` Mod Backend, `2` Mod Dashboard) |
| PM2 Processes (`staffsync-api`, `staffsync-dashboard`, `staffsync-pwa`, `staffsync-mongodb`, TollDesk `backend`/`frontend`) | **PASS** | All `6` processes `online` |

---

## 3. Remaining Action Items Before Production Go-Live

1. **P0 — Enable HTTPS / TLS:** Place Nginx or Caddy in front of `:7000`, `:3002`, and `:3005` with valid TLS certificates (`Secure` cookies + Android `usesCleartextTraffic="false"`).
2. **P0 — Android Release Keystore:** Replace debug signing in `android/app/build.gradle.kts` (`L38`) with a private release keystore and distribute signed APK `1.0.2+4`.
3. **P0 — Restrict SMB Share ACLs on `192.168.1.2`:** Remove `Everyone` and `BUILTIN\Users` from `\\192.168.1.2\appmedia\hrms` directly on host `192.168.1.2`.
4. **P1 — Redis & Automated MongoDB Backups:** Enable local Redis for persistent rate-limit/replay caches + Nginx/Cloudflare edge DDoS limiting, and schedule automated `mongodump` backups on `127.0.0.1:27018/scail_hrms`.

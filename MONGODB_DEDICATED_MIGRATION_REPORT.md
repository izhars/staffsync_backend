# StaffSync Dedicated Authenticated MongoDB Migration Report (Option A)

**Date:** 1 January 2027  
**Migration Target:** Dedicated MongoDB `8.2` instance bound strictly to `127.0.0.1:27018`  
**TollDesk Isolation:** Original `MongoDB` Windows service on `127.0.0.1:27017` and TollDesk (`backend` / `frontend`) remained **100% untouched**.

---

## 1. Pre-Migration Inspection & Backups

- **System Capacity:** `C:` `86.23 GB` free (`475.95 GB` total); `2.09 GB` free RAM (`15.62 GB` total).
- **Backups Preserved (Untouched):**
  - JSON backup: `scail_hrms_backup/` (`66` collections, `1,989` documents — verified valid).
  - BSON-preserving `EJSON` + index backup: `scail_hrms_ejson_backup/` (`66` collections, `1,989` documents, `362` indexes).
  - Config/env backups: `mongod.cfg.bak`, `.env.bak`.
  - Original `scail_hrms` database on `127.0.0.1:27017` was **not** deleted or overwritten.

---

## 2. Changes Made (StaffSync Only)

1. **Dedicated MongoDB Instance (`c:\Users\noor\staffsync-mongodb\`):**
   - Created `data\`, `logs\mongod.log`, `mongod-staffsync.cfg`, and `pm2-mongodb.config.js`.
   - Configured `net.bindIp: 127.0.0.1`, `net.port: 27018`, `wiredTiger.engineConfig.cacheSizeGB: 0.5`, and `security.authorization: enabled`.
2. **Least-Privilege Credentials:**
   - Created `staffsync_admin` (`userAdminAnyDatabase` on `admin`) and `staffsync_app` (`readWrite` **only** on `scail_hrms`). *(Credentials redacted — never logged or stored in reports.)*
3. **Data & Index Restoration:**
   - Restored `66` collections, `1,989` documents, and `362` indexes into `127.0.0.1:27018/scail_hrms`.
4. **Backend & PM2 Configuration:**
   - Updated **only** `c:\Users\noor\staffsync-backend\.env` (`MONGODB_URI` pointing to `127.0.0.1:27018/scail_hrms?authSource=scail_hrms`).
   - Added `staffsync-mongodb` to PM2, restarted `staffsync-api --update-env`, and ran `pm2 save`.

---

## 3. Verification Results

| Check | Status | Observed Evidence |
|---|---|---|
| Loopback-only binding (`127.0.0.1:27018`) | **PASS** | `Get-NetTCPConnection -LocalPort 27018`: `127.0.0.1:27018 Listen` |
| Unauthenticated `27018` access rejected | **PASS** | `unauthRejected: true` |
| Cross-DB access (`staffsync_app` → `test`) denied | **PASS** | `crossDbDenied: true` |
| Restored collection, document & index counts | **PASS** | `66` collections, `1,989` documents, `362` indexes |
| Authenticated CRUD smoke test on `27018/scail_hrms` | **PASS** | `staffsyncUsersCount: 344`, `crudSmokePass: true` |
| StaffSync API health & privacy endpoints (`:7000`) | **PASS** | `GET /api/health` → `200`; `GET /api/auth/privacy-notice` → `200` |
| TollDesk (`27017/test`, PM2 `backend` & `frontend`) | **PASS** | `26` collections intact on `127.0.0.1:27017/test`; `backend` (PID `33248`) & `frontend` (PID `33352`) untouched and `online` |
| All PM2 Processes (`pm2 jlist`) | **PASS** | `backend`, `frontend`, `staffsync-api`, `staffsync-dashboard`, `staffsync-pwa`, `staffsync-mongodb` all `online` |

---

## 4. Remaining Manual / Optional Steps

- **Optional Cleanup (After Comfort Period):** Once you have verified StaffSync over a few days on port `27018`, you may optionally archive/remove the legacy `scail_hrms` copy on `27017` and the temporary scratch backups.
- **Automated Backups:** Schedule periodic `mongodump` / `EJSON` backups targeting `127.0.0.1:27018/scail_hrms` using `staffsync_app` credentials.

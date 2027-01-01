# StaffSync MongoDB Security Assessment & Pre-Change Stop Report

**Date:** 1 January 2027  
**Status:** **STOPPED BEFORE ENABLING GLOBAL AUTHENTICATION (Safety Rule Triggered)**  
**Reason for Stop:** Enabling global `authorization: enabled` on `127.0.0.1:27017` **will break TollDesk** unless TollDesk is either given credentials or StaffSync is moved to an isolated `mongod` instance.

---

## 1. Current MongoDB & Application Inspection (Read-Only)

- **MongoDB Host & Port:** `127.0.0.1:27017` (bound strictly to loopback `127.0.0.1` in `C:\Program Files\MongoDB\Server\8.0\bin\mongod.cfg` `L19`).
- **Authentication Status:** Disabled (`#security:` commented out at `mongod.cfg` `L24`; `usersInfo` returned `0` users across all databases).
- **Existing Databases:**
  - `scail_hrms` (`7,036,928` bytes on disk) — StaffSync HRMS
  - `test` (`24,121,344` bytes on disk) — TollDesk
  - `admin`, `config`, `local` (system databases)
- **StaffSync Connection (`c:\Users\noor\staffsync-backend\.env`):**
  - Connects to `scail_hrms` on `localhost:27017` without credentials (`PM2` app: `staffsync-api`).
- **TollDesk Connection (`C:\Users\noor\toll-plaza-shobackend\.env`):**
  - Running in PM2 as `backend` (`C:\Users\noor\toll-plaza-shobackend\server.js`).
  - `MONGODB_URI` has **`hasAuth=False, db=test`** (connects to local `test` database with **no username or password**).

---

## 2. Why Global Authentication Was NOT Enabled

MongoDB `security.authorization: enabled` is **instance-wide** — once enabled on `127.0.0.1:27017`, MongoDB rejects **every** unauthenticated connection to **every** database, including `test`.  
Because TollDesk (`C:\Users\noor\toll-plaza-shobackend`) currently connects with `hasAuth=False` and your safety rules forbid modifying TollDesk's connection string, credentials, database, or configuration without explicit approval, enabling global authentication now would immediately break TollDesk.

---

## 3. Backup Status & Changes Made

- **Changes Made:** **None** to MongoDB users, `mongod.cfg`, `staffsync-backend/.env`, or TollDesk (`C:\Users\noor\toll-plaza-shobackend`).
- **Backups Taken:**
  - `mongod.cfg.bak` and `.env.bak` saved in scratch (`C:\Users\noor\.gemini\antigravity\brain\4cb822d2-45db-4419-bc18-ed3dcd3253f7\scratch\`).
  - Full read-only JSON export of `scail_hrms` saved to `scratch\scail_hrms_backup\`.

---

## 4. Verification Status

- **StaffSync Connectivity:** `staffsync-api` online in PM2; `scail_hrms` intact.
- **TollDesk Connectivity:** Untouched and running in PM2 (`backend` / `frontend` online); zero modifications made.

---

## 5. Recommended Next Steps (Requires Your Approval)

Choose one of the two safe paths below:

1. **Option A — Separate Dedicated `mongod` Instance for StaffSync (Zero Changes to TollDesk):**
   - Keep existing MongoDB (`127.0.0.1:27017`, no auth) untouched for TollDesk.
   - Start a second `mongod` service/instance on `127.0.0.1:27018` with its own data directory (`scail_hrms` restored from backup) and `security.authorization: enabled`.
   - Create a least-privilege `readWrite` user on `scail_hrms` and update **only** `staffsync-backend/.env` to `127.0.0.1:27018/scail_hrms`.
2. **Option B — Shared `mongod` (`27017`) with Per-Database Auth (Requires Approval to Update TollDesk `.env`):**
   - Create a `readWrite` user for `scail_hrms` (StaffSync) and a separate `readWrite` user for `test` (TollDesk) plus an `admin` user.
   - Update both `staffsync-backend/.env` and `C:\Users\noor\toll-plaza-shobackend\.env`.
   - Enable `security.authorization: enabled` in `mongod.cfg` (requires elevated Administrator PowerShell) and restart `MongoDB`, `staffsync-api`, and `backend`.

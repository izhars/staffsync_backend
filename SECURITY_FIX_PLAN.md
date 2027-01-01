# StaffSync HRMS — Prioritized Security Fix Plan

**Last Updated:** 2027-01-01  
This plan tracks all remediations from [SECURITY_AUDIT_REPORT.md](file:///c:/Users/noor/staffsync-backend/SECURITY_AUDIT_REPORT.md) with their current implementation status.

---

## Phase 0 — Immediate Blockers (P0: Before Any Rollout)

| ID | Task | Target Files / Systems | Status | Notes / Verification |
|---|---|---|---|---|
| **FIX-01** | **Sanitize `AboutScreen` HTML & Protect Tokens** | `staffsync-dashboard/src/admin/screen/AboutScreen.js`, `staffsync-backend/src/middleware/auth.js` | **Partially Done** | `DOMPurify.sanitize(...)` applied & `protect` supports `HttpOnly` `staffsync_token` cookie fallback; Dashboard stays on `Authorization: Bearer` over HTTP until `https://` TLS is added (`FIX-03`). |
| **FIX-02** | **Configure Android Release Keystore** | `staffsync/android/app/build.gradle.kts` | **Pending (Skipped per user)** | Needs `keytool` release keystore + `key.properties` + `signingConfigs.release`. |
| **FIX-03** | **Deploy Behind HTTPS (TLS) on Company Domain** | Reverse proxy (Nginx/Caddy) + `staffsync-pwa` + `staffsync` | **Pending (Skipped per user)** | Local PM2 + MongoDB active; production `https://` TLS termination needed before rollout (`usesCleartextTraffic="false"`). |
| **FIX-04** | **Lock/Decommission Old Supabase Project** | Supabase Dashboard + Flutter/PWA | **Done in App Code** | Removed `tunnel_config` lookups & Supabase keys from Flutter/PWA and migrated all 1,985 rows to local MongoDB (`scail_hrms`). Manual Supabase dashboard cleanup/key rotation remains. |

---

## Phase 1 — High-Risk Backend & Client Hardening (P1)

| ID | Task | Target Files / Systems | Status | Notes / Verification |
|---|---|---|---|---|
| **FIX-05** | **Gate `/uploads` & Block `.svg` Uploads** | `staffsync-backend/src/app.js`, `src/middleware/upload.js` | **Done** | `.svg` removed from `badge`/`holiday`; `/uploads/documents`, `/expenses`, `/reimbursements`, `/bulk_imports`, `/resumes` gated behind `protect` (verified `401` unauthenticated) + `nosniff`. |
| **FIX-06** | **Restrict `GET /api/employees` Projection** | `staffsync-backend/src/controllers/employeeController.js` | **Done** | Restricted `getAllEmployees` & `getEmployeeList` to directory-safe fields for non-manager `employee` callers. |
| **FIX-07** | **Remove Hardcoded Keys & LAN IPs from Flutter** | `staffsync/lib/app/constants.dart`, `lib/core/geocoding_service.dart` | **Done** | Removed `supabaseUrl`, `supabasePublishableKey`, `olaApiKey`, and dead direct Ola/Nominatim methods; added `--dart-define=API_BASE_URL` support. |
| **FIX-08** | **Patch Critical/High `npm audit` Vulnerabilities** | `staffsync-backend/package.json`, `staffsync-dashboard/package.json` | **Partially Done** | Ran `npm audit fix`: Backend reduced `48 → 22` (`4` Critical, `7` High); Dashboard reduced `86 → 45` (`1` Critical, `22` High). Remaining require breaking major upgrades (`mongoose@9`, `xlsx`, migrating off `react-scripts`). |

---

## Phase 2 — Medium-Risk Controls & Integrity (P2)

| ID | Task | Target Files / Systems | Status | Notes / Verification |
|---|---|---|---|---|
| **FIX-09** | **Enforce `device-id` Header in Single-Device Mode** | `staffsync/lib/services/network_service.dart`, `staffsync-backend/src/middleware/auth.js` | **Done** | Flutter sends `device-id` on all API & upload requests; backend enforces `device-id` presence for non-admin mobile (`android`/`ios`) sessions (`401 DEVICE_MISMATCH`). |
| **FIX-10** | **Add Numeric & Key Whitelist Validation in Payroll** | `staffsync-backend/src/controllers/payrollController.js` | **Done** | Non-negative finite checks added to `generatePayroll` and `updatePayroll`, plus prototype-key filtering. |
| **FIX-11** | **Enforce Web/PWA Office IP & Remove External WAQI Calls** | `staffsync-backend/src/utils/punchVerification.js`, `staffsync/lib/widgets/day_time_widget.dart` | **Done** | `session.platform === 'web'` punches now require `OFFICE_IP_WHITELIST`/`OFFICE_SUBNET_WHITELIST`; external WAQI `_aqiService.fetchByGeo` call removed. |
| **FIX-12** | **Comment Out Call/VC Permissions & Hide Call UI; DPDP Consent** | `staffsync/android/app/src/main/AndroidManifest.xml`, `chat_home_screen.dart`, `support_screen.dart`, `team_member_profile_screen.dart` | **Partially Done** | Calling/VC UI hidden & `RECORD_AUDIO`/`MODIFY_AUDIO_SETTINGS`/`BLUETOOTH_CONNECT` commented out in `AndroidManifest.xml`. HR/Legal DPDP Act privacy consent text remains pending. |

---

## Phase 3 — Remaining Pre-Rollout Gate

1. Configure Android release keystore (`FIX-02`) and build signed release APK (`1.0.2+4`).
2. Put backend, Dashboard, and PWA behind `https://` TLS (`FIX-03`).
3. Clean up/disable public sign-ups in old Supabase project (`FIX-04`) and publish HR DPDP consent text (`FIX-12`).
4. Run full authenticated multi-role E2E test pass on staging/production HTTPS build.

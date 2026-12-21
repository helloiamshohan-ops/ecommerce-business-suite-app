# Zorvian Commerce Suite — Security & QA Hardening Review

Date: 2026-12-21 · Scope: `src/main/**`, `src/preload/**`, `src/shared/permissions.ts`,
renderer token/print handling, `docs/CONTRACT.md`. Method: code review plus
runtime probes against the service layer (probes were run as throwaway tests and
removed; durable coverage is in `tests/hardening-qa.test.ts`). No `src/**` files
were modified by this review; every finding below is for the owning track to fix.

Severity key: **Critical** = unauthenticated/remote full compromise ·
**High** = privilege escalation or sensitive-data exposure by a plausible actor ·
**Medium** = meaningful weakening needing a precondition · **Low** = hardening.

## Fix status (updated 2026-12-21)

Regression coverage: `tests/hardening-security-fixes.test.ts` (22 tests).

| Finding | Status | Notes |
|---|---|---|
| C1 LAN idempotency cache | **Fixed 2026-12-21** | Auth/RBAC before cache lookup; scoped per (user, method, key); request-hash binding; 72 h TTL + 5000-entry cap; `auth.*`/`system.*`/`backup.*` and any token-bearing response never cached. Schema v2 drops pre-fix cached responses. |
| H1 LAN plaintext HTTP | **Accepted for now 2026-12-21** | No TLS/pairing secret exists yet (checked: no partial implementation). LAN mode is trusted-network-only: use a private shop network, never guest Wi-Fi/port-forwarding; passwords/tokens are sniffable by anyone on that network. Mitigations landed with this pass: login lockout (M3), auth-first idempotency (C1), minimal unauthenticated status (M2), host-local backups (H5), browser-origin rejection (M6 partial). TLS with TOFU fingerprint pinning remains the planned fix before marketing multi-PC as secure on shared networks. |
| H2 purchases.pay permission | **Fixed 2026-12-21** | Exhaustive method→permission table, fail-closed on unmapped methods; `purchases.pay`/`payment` require `purchases.edit`; `audit.list` now requires `users.manage`. |
| H3 CSV import permission | **Fixed 2026-12-21** | Requires `<entity>.create` for the imported entity; opening stock requires `inventory.edit`; 5 MB / 10000-row caps. |
| H4 Privilege escalation | **Fixed 2026-12-21** | `roles.is_owner` flag (schema v2) replaces name-based bypass; reserved "Owner" role name; non-Owners cannot create/edit/delete Owner accounts, assign roles/permissions beyond their own, edit higher-privilege users/roles, change their own role, or reset another password without `users.manage`. |
| H5 Backup exposure | **Fixed (partial) 2026-12-21** | `backup.create` is host-local only (LAN blocklist + service check, no caller-chosen LAN directory); backup copies have `sessions`/`idempotency_keys`/`login_attempts` deleted and VACUUMed so tokens are physically absent. Still open: backup encryption at rest and hashing session tokens in the live DB. |
| H6 Restore verification | **Fixed (partial) 2026-12-21** | Recorded SHA-256 verified for known backups; full Zorvian schema required; different-business backups refused; license binding preserved across restore; planted sessions/idempotency purged; staged verify + atomic rename with rollback to safety copy; sidecar `restore-audit.log`. Still open: signed/HMAC backups for external files (an unknown-but-well-formed same-business DB can still be restored by a `settings.manage` user on the host PC). |
| M1 settings.update | **Fixed 2026-12-21** | Key allowlist; licensing/internal/arbitrary keys rejected; `settings.get` exposes allowlisted keys only. |
| M2 system.status leak | **Fixed 2026-12-21** | Unauthenticated LAN status is `{licensed, needsSetup, version, mode}`; business/license summary requires a session; device token/components never sent over LAN (local activation flow unchanged). |
| M3 Login rate limiting | **Fixed 2026-12-21** | Persisted per-username+source throttle: 5 failures → 5 min lock, doubling to 60 min cap; audited (`auth.login.failed`/`auth.login.locked`); success resets. Source-scoped so LAN attackers cannot lock out the host PC. |
| M4 Password policy/hashing | Open | Not in this pass. |
| M5 License env override | **Fixed 2026-12-21** | Runtime `ZORVIAN_LICENSE_PUBLIC_KEY_PEM` override removed entirely; production key is embedded at build time by `scripts/embed-license-public-key.mjs` only. |
| M6 Browser-origin LAN requests | **Fixed (partial) 2026-12-21** | `/rpc` requires `Content-Type: application/json` and rejects any `Origin` header. Still open: Host-header validation, request timeout/connection limits, generic error messages. |
| M7 CSV formula injection | **Fixed 2026-12-21** | `toCsv` apostrophe-escapes string cells starting with `= + - @` (after optional whitespace) or tab/CR; genuine negative numbers untouched. Import size/row caps added (H3). |
| M8–M10, L1–L7 | Open | Not in this pass, except audit additions noted under M3/H6. |

---

## Critical

### C1. LAN idempotency cache is served before authentication — session-token replay
- **Where:** `src/main/service.ts:202-215` (`dispatchFromLan`), schema
  `idempotency_keys` in `src/main/db.ts:165-166`.
- **Issue:** A cached response is returned for any mutating method purely on
  `params._idem`, *before* `dispatch()` runs the license check, authentication
  or RBAC. The cache is not scoped to user, method or token, never expires,
  and stores full responses in plaintext. `auth.login` counts as "mutating",
  so a LAN login response — **including the session token** — is cached.
- **Verified:** login over LAN with `_idem:"probe-login-1"`, then replay the
  same `_idem` with a *wrong password and no token* → returned `ok:true` with
  the **same session token**. Any mutating method replayed with that key
  returns the cached body instead of executing.
- **Impact:** Anyone on the LAN who learns/guesses an idempotency key (they are
  client-generated UUIDs, but they travel in plaintext HTTP — see H1 — and the
  table also persists in every backup) can replay responses and hijack the
  session. Even without sniffing, cached order/payment responses leak business
  data unauthenticated.
- **Fix:** Authenticate + authorize first, then check idempotency scoped to
  `(user_id, method, key)`; never cache `auth.*` (or any response containing a
  token); add expiry (e.g. 24–72 h) and prune; store a hash of the request and
  reject key reuse with a different payload.

---

## High

### H1. LAN transport is plaintext HTTP — passwords and session tokens are sniffable
- **Where:** `src/main/lan.ts:19` (`listen(port,'0.0.0.0')`), `:34-66`;
  token-in-body design `src/main/service.ts:171-176`; client
  `forwardToHost` `service.ts:187-200` (accepts `http://` URLs, `lanConnect`
  even defaults bare hosts to `http://`).
- **Issue:** `auth.login` sends the raw password and every RPC sends the
  bearer token over cleartext HTTP on the shop LAN. Any device on the network
  (staff phone, compromised IoT, guest Wi-Fi client) can passively capture
  credentials/tokens, or actively MITM the client (no host authentication at
  all — `lanConnect` trusts whatever answers `/health` with `app:"zorvian"`).
- **Fix:** TLS with a host-generated self-signed cert + pinning/fingerprint
  confirmation on first connect (TOFU pairing code), or at minimum a
  pairing-secret + HMAC-signed requests. Until then, document LAN mode as
  trusted-network-only in `docs/LAN_SETUP.md` and warn in the UI when starting
  the host. Also validate the `Host` header / reject browser-originated
  requests (see M6).

### H2. `purchases.pay` requires only `purchases.view` — Accountant can pay suppliers
- **Where:** `src/main/service.ts:47-62` (`requiredPermission`): `pay`/`payment`
  are absent from the action map, so they fall through to the default `'view'`.
  Seed Accountant role has `purchases: ['view']` (`src/shared/permissions.ts:44-47`).
- **Verified:** Accountant paid 500 paisa against a purchase; `paid_paisa`
  updated. Money-out with a view-only permission.
- **Fix:** Add `pay: 'create'` (or `'approve'`) and `payment: 'create'` to the
  map — and change the default for unmapped actions from `'view'` to deny
  (`'manage'`), so future methods fail closed. Audit every routed method
  against the map (currently also unmapped: `auth.*` — intentionally
  self-service; `lan.status`→settings.view is fine).

### H3. CSV import checks the wrong permission per entity
- **Where:** `import` maps to module `products` (`service.ts:45,53`), but
  `importCsv` (`service.ts:2166-2203`) accepts `customers`/`suppliers` and
  calls `genericCrud` directly, bypassing the dispatch permission check.
- **Verified:** a role with only `products.view/create` imported a customer
  (`created:1`) while direct `customers.create` was correctly `FORBIDDEN`.
  Imported products can also carry `currentStock` (opening stock) with no
  inventory permission.
- **Fix:** In `importCsv`, require `<entity>.create` for the actual entity
  (pass the authenticated user and check `hasPermission`), or route each row
  through `dispatch`.

### H4. Users/roles administration allows full privilege escalation
- **Where:** `userCreate` `service.ts:1827-1842`, `userUpdate` `:1843-1879`,
  `roleUpsert` `:1880-1903`; Owner bypass by role **name** at `service.ts:174`.
- **Verified:** a custom role with only `users.view/create` created a new
  **Owner** account and signed in with full permissions. Symmetrically,
  `users.edit` can reassign any user (including self) to Owner or reset the
  Owner's password. There is no "cannot grant more than you hold" rule, and
  `roles.create/edit` lets a `users.create`-only role mint a role with every
  permission.
- **Fix:** Only Owner (or `users.manage`) may create/edit users with the Owner
  role, edit roles, or reset another user's password; cap granted permissions
  at the actor's own. Replace the name-based Owner bypass with an
  `is_system`/flag check so a renamed/duplicated role can't inherit it
  (name is UNIQUE today, which is the only thing preventing a second "Owner").

### H5. Backups are unencrypted full database copies — including live session tokens
- **Where:** `backupCreate` `service.ts:1984-2000`; `backup.create` is allowed
  over LAN (only `backup.restore` is blocklisted, `src/main/lan.ts:55-58`)
  with a caller-chosen `dir` parameter; sessions stored plaintext
  (`src/main/db.ts:23-25`).
- **Issue:** A backup contains password hashes (min length 6 — see M4), all
  business/customer data, the license key, and **plaintext session tokens
  valid for up to 24 h**. A `settings.manage` user (Administrator seed role)
  on any LAN client can write a backup to an arbitrary host path (shared
  folder, synced drive). Anyone who obtains a backup file can extract a live
  token or crack weak passwords offline.
- **Fix:** Encrypt backups with a user passphrase (scrypt + AES-256-GCM, as in
  the License Generator), exclude/expire `sessions` and `idempotency_keys`
  from backups, store only a SHA-256 hash of session tokens in the DB, and
  restrict `backup.create` to the host PC (add to the LAN blocklist) with the
  output directory fixed to the configured backup dir.

### H6. Restore accepts any SQLite file with an `orders` table — crafted-DB takeover
- **Where:** `verifyBackupFile` `service.ts:2075-2091`, `backupRestore`
  `:2092-2115`. The recorded `sha256` in the `backups` table is **never
  checked** on restore; verification is only `integrity_check` +
  `user_version <= SCHEMA_VERSION` + existence of an `orders` table.
- **Issue:** A hand-crafted database (attacker's own Owner user/password,
  pre-planted session, `bound_business_id`/`license_key` settings) passes
  verification and replaces the live DB. `settings.manage` (Administrator)
  locally, or anyone who can talk an operator into restoring a received file,
  gets full takeover and a license-binding reset. Restore also rolls back the
  audit log (the restore entry is written into the *restored* DB), erasing
  evidence. The safety copy is made but there is no automatic rollback if
  `copyFileSync` fails midway — the `finally` reopens whatever is on disk.
- **Fix:** Verify the file's SHA-256 against the `backups` record when
  restoring a known backup; for external files require an HMAC/signature or
  at least validate the full expected schema + `businesses.id` matches the
  bound business; preserve `license_key`/`bound_business_id` across restore;
  write the audit entry to a sidecar log that survives restore; restore to a
  temp file and atomically rename, rolling back to the safety copy on failure.

---

## Medium

### M1. `settings.update` can overwrite licensing state and arbitrary keys
- **Where:** `settingsUpdate` `service.ts:1920-1945` excludes only
  `_token,_idem,business,license_key`. **Verified:** `bound_business_id`,
  `license_payload` and arbitrary keys (`evil_key`) are accepted and persisted
  (values JSON-encoded, which corrupts the raw-format `bound_business_id` and
  breaks future activation with `BUSINESS_MISMATCH` — a settings.manage DoS
  on licensing). `backupDir` can be pointed anywhere, feeding H5.
- **Fix:** Allowlist writable setting keys; hard-exclude `license_*`,
  `bound_business_id`, `order_seq`, `customer_seq`, `lan_host_port`.

### M2. Unauthenticated `system.status` leaks business + device identity over LAN
- **Where:** `PUBLIC_METHODS` `service.ts:34`; `systemStatus` `:311-330`
  returns business record, full license payload, `deviceId` (ZDEV1 token with
  component hashes), `deviceComponents`, mode/hostUrl. Reachable by anyone on
  the LAN with no token (**verified**), and by any local process via IPC.
- **Fix:** Split status: unauthenticated callers get only
  `{licensed, needsSetup, version}` (+ deviceId only while unlicensed, which
  the activation screen needs); business/license/components require auth.

### M3. No login rate-limiting or lockout (LAN-exposed)
- **Where:** `login` `service.ts:406-426`. Unlimited attempts, locally and
  from any LAN device; failed logins are audited (good) but never throttled.
  Combined with 6-character minimum passwords (M4) and plaintext transport
  (H1), credential guessing is practical.
- **Fix:** Per-username + per-IP exponential backoff/lockout (e.g. 5 failures
  → 1 min, doubling), persisted in DB; alert in audit/notifications.

### M4. Password policy and hashing parameters are weak
- **Where:** minimum 6 chars (`service.ts:359,1831,1866,429`); scrypt defaults
  (N=16384) with no stored parameters (`src/main/helpers.ts:13-24`) — the
  License Generator already uses N=32768 (`licensing.ts:151`). Unknown-user
  logins skip the scrypt verify (`service.ts:412`), giving a timing oracle
  for username enumeration despite the generic error message.
  `verifyPassword` derives key length from the stored hash, so a truncated
  hash in a tampered DB verifies against a shorter output.
- **Fix:** Minimum 10+ chars for Owner/Admin; store scrypt params in the hash
  string and raise N; run a dummy verify for unknown users; require exact
  64-byte hash length.

### M5. Runtime env override of the license public key
- **Where:** `getEmbeddedPublicKeyPem` `src/main/licensing.ts:73-80` trusts
  `ZORVIAN_LICENSE_PUBLIC_KEY_PEM` at **runtime**. The release workflow embeds
  the production key at build time, but a customer (or malware running as the
  customer) can set the env var in a shortcut, generate their own keypair,
  and mint valid licenses for any device/business.
- **Fix:** Remove the runtime override in packaged builds (build-time embed
  only; keep env support behind an unpackaged/dev check). Note the general
  truth in docs: offline licensing on a customer-controlled PC is
  tamper-evident, not tamper-proof — but the env var makes bypass trivial.

### M6. LAN server accepts browser-originated requests; no Host/Origin validation
- **Where:** `src/main/lan.ts:34-66` parses the body regardless of
  `Content-Type` and never checks `Host`/`Origin`. A website visited on the
  host PC can POST `text/plain` (no CORS preflight) to
  `http://<lan-ip>:47821/rpc` — it can't read responses or forge a token, but
  it can brute-force `auth.login` (M3), spam audit, and probe `system.status`
  timing; DNS-rebinding removes even the same-origin read barrier.
- **Fix:** Require `Content-Type: application/json`, reject requests with an
  `Origin` header or non-IP/local `Host`, add a request timeout (slow-loris:
  body read at `lan.ts:45-52` has a 5 MB cap but no deadline) and connection
  limits. Error responses should not echo raw internal error messages
  (`lan.ts:63`, `index.ts` IPC handler).

### M7. CSV formula injection on export
- **Where:** `toCsv` `src/main/helpers.ts:72-78` quotes correctly for CSV
  structure but does not neutralize leading `= + - @ \t \r`. **Verified:**
  customer name `@SUM(1+1)` is exported verbatim by `orders.exportCsv`;
  product names/reasons/phones flow into report CSVs the same way. Opening in
  Excel/Sheets can execute formulas (data exfiltration via `WEBSERVICE`/
  `IMPORTXML`-style payloads, DDE on older Excel).
- **Fix:** Prefix cells starting with `=+-@\t\r` (after optional whitespace)
  with `'` or a tab, in `toCsv` so all exports inherit it. Also cap import
  size/rows (`importCsv` has no limit over IPC; LAN body cap is 5 MB).

### M8. Fuzzy device matching is weaker than documented
- **Where:** `deviceMatches` `src/main/licensing.ts:299-310`;
  `processorId` component `src/main/fingerprint.ts:107`.
- **Issues:** (a) duplicate hashes in the licensed component list are counted
  multiple times, so one real match can satisfy "≥2"; (b) a license carrying
  a single component passes on that one component; (c) matching ignores
  component *names* (cross-name matches count); (d) `Win32_Processor
  .ProcessorId` is identical across PCs with the same CPU model — it is not a
  device identifier, so "2 components" may be CPU-model + one generic serial;
  (e) the hostname fallback (`fingerprint.ts:205-208`, single component) is
  trivially cloneable if CIM ever returns nothing on a customer PC.
- **Fix:** Dedupe + match by name, require ≥2 *distinct named* components and
  at least one strong identifier (system UUID / motherboard serial), drop
  `processorId` or weight it as weak, and refuse activation (with a clear
  message) when only the fallback fingerprint is available. Also add a
  last-seen timestamp check so term licenses can't be extended by rolling
  the system clock back (expiry is pure wall-clock today,
  `licensing.ts:365-374`, `service.ts:140-142`).

### M9. Session handling gaps
- **Where:** `login`/`authenticate` `service.ts:406-426,217-233`;
  token in `localStorage` `src/renderer/api.ts:16-18`.
- 24 h fixed expiry, no idle timeout; `last_seen_at` is written once and
  never updated/checked. Tokens are bearer secrets stored plaintext in DB and
  renderer `localStorage` (any renderer XSS = token theft; CSP is strong —
  see Positives — but print iframe is unsandboxed, L2). No per-device session
  listing/revocation UI. Deactivating a user or changing their role takes
  effect immediately (good); changing a password kills other sessions (good).
- **Fix:** Hash tokens at rest, add idle timeout + `last_seen_at` updates,
  shorten lifetime for LAN sessions.

### M10. Audit log completeness
- **Where:** dispatch audit `service.ts:179-182`, `audit()` `:131-138`.
- **Gaps:** only successful mutations are audited — `FORBIDDEN`/`UNAUTHORIZED`
  attempts (probing) are not; reads/exports of sensitive data are mostly
  unaudited (`reports.run`, `users.list`, `settings.get`, `backup.list`,
  `customers.list` PII); entries carry no details (no before/after, no amount,
  `entity_id` only when `params.id` exists — creates record no new id);
  `backup.restore` is audited as `user_id NULL` into the restored DB (H6);
  audit failures are silently swallowed; the log has no integrity protection
  and is rolled back by restore. Login success/failure, activation, setup
  *are* audited (good).
- **Fix:** Audit authz failures, exports and sensitive reads; include entity
  id from the result and a small redacted details payload; append restore
  events to a file outside the DB; consider hash-chaining rows.

---

## Low

- **L1. Print logo URL not scheme-restricted** (`src/main/print.ts:51`):
  `business.logo` is attribute-escaped but `http(s)://`, `file://` etc. are
  loaded by the print preview (tracking/SSRF-ish local-file image load).
  Restrict to `data:image/...` (CSP `img-src 'self' data: blob:` already
  blocks remote in the main window; keep it that way). QR text double-escapes
  the business name (`print.ts:53`, cosmetic).
- **L2. Print preview iframe has no `sandbox` attribute**
  (`src/renderer/pages/Orders.tsx:32`): `srcDoc` is same-origin; escaping is
  thorough today and parent CSP blocks inline script, but `sandbox="allow-modals"`
  (for `print()`) would be defence-in-depth. Report print window
  (`ReturnsReports.tsx` `printReport`) escapes only `&<` — safe in text
  context, but use the shared `escapeHtml`.
- **L3. No navigation guard in Electron windows** (`src/main/index.ts:33-45`,
  `license-index.ts` window): `setWindowOpenHandler` denies new windows, but
  same-frame navigation isn't blocked (`will-navigate`); a navigated remote
  page would inherit the preload `window.api`. Add `will-navigate`/
  `will-attach-webview` denial. `VITE_DEV_SERVER_URL`/`ZORVIAN_LICENSE_DEV_URL`
  env-based load URL should be ignored in packaged builds.
- **L4. LIKE wildcards unescaped in search** (`service.ts:432-434,758`):
  `%`/`_` in search act as wildcards (minor info-disclosure/enumeration
  semantics, not injection — values are bound parameters).
- **L5. Error-message leakage:** raw DB/internal errors propagate to renderer
  and LAN clients (e.g. UNIQUE-constraint text from `roleUpsert` rename,
  SQLite messages from backup verify). Map to generic messages + log detail.
- **L6. Employees module mapped to `users` permission** (`service.ts:40`):
  anyone with `users.view` sees employee salaries; `notes` mapped to
  `dashboard.view` exposes all notes to every dashboard viewer. Consider
  dedicated modules.
- **L7. `system.activate`/`setupBusiness` are unauthenticated locally**
  (`service.ts:34`): necessary pre-login, and LAN-blocklisted (good), but any
  local process/user at the unlocked PC can re-activate a different valid
  license for the bound business or race first-time setup. Acceptable for a
  single-user desktop threat model; document it.

---

## Verified good (keep)

- **IPC surface:** renderer can invoke any method name, but `dispatch`
  enforces license → authentication → per-method RBAC server-side for every
  non-public method (`service.ts:157-183`); unknown methods are rejected.
  Electron windows use `contextIsolation:true, nodeIntegration:false,
  sandbox:true`; preload exposes only `api.invoke`; CSP in `index.html` /
  `license.html` is strict (`script-src 'self'`).
- **LAN blocklist:** `lan.*`, `system.activate`, `system.setupBusiness`,
  `backup.restore` are refused over HTTP even with an owner token (tested).
  5 MB body cap; host serializes writes through the service layer; clients
  never touch the SQLite file.
- **SQL injection:** values are bound parameters everywhere; interpolated
  identifiers come only from internal allowlists (`ENTITIES` columns/tables,
  fixed editable-field lists in order/shipment update, report switch).
  `VACUUM INTO` path quotes are escaped. Injection probes stored/searched
  literally (tested).
- **Print HTML:** all user-controlled fields (product/customer/courier/
  business names, address, notes, instructions, header/footer, tracking id)
  are `escapeHtml`-escaped in all four formats (tested with
  `<script>`/`<img onerror>`/attribute-breakout payloads).
- **CSV structure:** RFC4180 quoting of commas/quotes/newlines on export and
  parsing on import (tested) — only formula neutralization is missing (M7).
- **Licensing crypto:** Ed25519 verify-before-trust, canonical JSON,
  tamper/wrong-key/wrong-device/expired/garbage rejection (tested at both
  `verifyLicense` and service level); private key encrypted at rest
  (scrypt N=32768 + AES-256-GCM), never sent to the Generator renderer;
  business-binding check on activation; license re-verified on every
  dispatch (DB-copy to another PC fails device match).
- **Passwords/sessions:** salted scrypt + `timingSafeEqual`, generic login
  error, 256-bit random tokens, expiry enforced and expired sessions deleted,
  logout/password-change/disable invalidation (all tested). `settings.get`
  and `users.list` do not disclose license key or password hashes (tested).
- **Backup basics:** `VACUUM INTO` + `integrity_check` + schema-version gate +
  confirm flag + pre-restore safety copy; corrupted/missing files rejected
  without touching live data (tested) — gaps are authenticity/encryption
  (H5/H6), not integrity detection.
- **Mass assignment:** generic CRUD column allowlists ignore `id`,
  `reserved_stock`, `deleted_at`, account `balance_paisa` (tested).

## Test coverage added

`tests/hardening-qa.test.ts` — 32 tests, all passing at review time:
auth/session lifecycle (8), RBAC denial incl. 25 sensitive methods for a
minimal role + unknown-method rejection + secret non-disclosure + mass
assignment (5), real-Ed25519 license tamper/expiry/device/service gate (7),
print HTML escaping ×4 formats + service-level (3), CSV quoting + SQL
injection + filter allowlist (4), backup confirm/corruption/sha256 (3),
LAN auth + host-only blocklist (1), audit trail (1).

Findings C1, H2, H3, H4, M1, M2, M7 were each reproduced at runtime before
being written up; they are documented here rather than encoded as tests so
the suite stays green — add regression tests as each fix lands.

# Architecture — Zorvian Commerce Suite

Zorvian is an offline-first Windows desktop application for Bangladesh
e-commerce businesses. This document describes how it is put together and the
rules that keep its data and money correct. The internal build contract
(`docs/CONTRACT.md`) is the authoritative interface specification for
contributors; this document is the explanatory companion.

## Design constraints

- **Fully offline core.** No cloud, no account server, no external API
  (courier, bKash/Nagad/Rocket, bank, SMS, payment gateway) is required for
  any core operation. Courier and payment data is entered manually.
- **No paid services or dependencies.** Free/open-source stack only.
- **Single self-contained Windows executable** (NSIS installer + portable).
  Users install no Python, Node.js, or database server.
- **Money correctness over speed.** All money is stored and computed as
  **integer paisa** (1 taka = 100 paisa); conversion to taka happens only at
  display. No floating-point money anywhere in storage or services.
- **No placeholder functionality, no fabricated statistics.** Every number
  on the dashboard and in reports is derived from database records.

## Technology stack

| Concern | Choice | Why |
|---|---|---|
| Shell | Electron (Windows x64) | One codebase for main app + License Generator; mature packaging via electron-builder |
| UI | React + TypeScript + Vite | Typed, componentised renderer; fast builds |
| Database | SQLite via Node built-in `node:sqlite` (`DatabaseSync`) | Zero native modules to compile/sign; transactional, single-file, backup-friendly |
| Crypto | Node `crypto` (Ed25519, scrypt, AES-256-GCM) | Built-in, audited primitives; no extra dependency |
| LAN transport | Embedded HTTP server in the Electron main process | Same service layer for local UI and LAN clients |
| Packaging | electron-builder (NSIS + portable) | Unsigned builds; no certificate required |
| CI/CD | GitHub Actions (Ubuntu + Windows) | Windows runners produce the real EXEs |
| Tests | Vitest | Unit/integration tests for services, accounting, licensing |

## Layered structure

```
┌──────────────────────────────────────────────────────────────┐
│ Renderer (React/TypeScript)                                  │
│  Dashboard, orders, products, reports, settings, printing    │
│  preview, light/dark themes. No direct DB or Node access.    │
├──────────────────────────────────────────────────────────────┤
│ Preload bridge                                               │
│  Exposes window.api.invoke(method, params) only.             │
├──────────────────────────────────────────────────────────────┤
│ Main process — application & service layer                   │
│  Auth + permission enforcement for EVERY method, business    │
│  logic, accounting rules, print-HTML generation, backup,     │
│  licensing verification, LAN host server / client proxy.     │
├──────────────────────────────────────────────────────────────┤
│ Data layer — SQLite (node:sqlite)                            │
│  Schema + migrations, foreign keys, unique constraints,      │
│  indexes, transactions. Single writer: the host process.     │
└──────────────────────────────────────────────────────────────┘
```

The renderer is untrusted: it can only call named methods through the
preload bridge, and the main process re-checks authentication and
permissions server-side for every call. The same method surface is exposed
to LAN clients over HTTP, so local and remote users go through identical
validation, permission and accounting code paths — there is no second,
weaker implementation to drift out of sync.

### IPC / RPC contract

- Renderer calls `window.api.invoke(method, params)`.
- Responses are `{ ok: true, data }` or `{ ok: false, error: string }`.
- `auth.login {username, password}` returns a session token; the renderer
  passes it as `_token` in every subsequent call.
- LAN clients `POST /rpc` with the same method/params/token shape.

Method families: `system.*` (status, activation, first-run business setup),
`auth.*`, `dashboard.summary`, generic CRUD for products, customers,
suppliers, couriers, categories, expense categories, accounts, employees and
notes, plus `orders.*`, `purchases.*`, `payments.*`, `expenses.*`,
`income.*`, `courierShipments.*`, `settlements.*`, `returns.*`,
`inventory.*`, `reports.*`, `users.*`, `roles.*`, `settings.*`, `backup.*`,
`lan.*`, `audit.list`, `print.render`, `import.csv`. See
`docs/CONTRACT.md` for the full list and parameter shapes.

## Database

- **SQLite, single file**, owned by exactly one process: the standalone app
  or the LAN host. **Clients never open the SQLite file over a network
  share** — concurrent writers over SMB would corrupt data; instead clients
  call the host's service layer.
- Proper primary keys, foreign keys with referential integrity, unique
  constraints (SKU, order IDs, usernames), and indexes on search/filter
  columns (phone numbers, order status/date, tracking IDs).
- **Transactions** wrap every multi-table operation (order creation with
  stock reservation + advance payment + ledger entry; purchase with stock
  layers + supplier payable; settlement with receivable conversion), so a
  crash mid-operation cannot leave half-written state.
- **Migrations** version the schema so future releases upgrade existing
  customer databases in place without data loss.
- Soft deletes where history must survive (products/customers referenced by
  past orders), hard constraints where duplicates must be impossible.
- Product images/attachments are stored with the business data and included
  in backups (see [BACKUP_RESTORE.md](BACKUP_RESTORE.md)).

## Accounting rules (must not double-count)

These rules are the heart of the product; dashboard and reports derive from
them, never from hardcoded figures.

1. **Revenue is recognised on delivery.** When an order reaches *Delivered*,
   sales revenue = item totals − discounts + delivery charge.
2. **Collections are not revenue.** Advance payments and COD collections are
   cash movements against an order. Counting both the order total and the
   collection would double-count.
3. **Courier COD is a receivable.** Shipping/delivering a COD parcel creates
   a courier receivable. A courier **settlement** converts receivable → cash;
   any difference between expected and received is recorded explicitly, so
   shortages are visible per courier.
4. **COGS from FIFO cost layers.** Each purchase creates cost layers;
   delivery consumes oldest layers first. The same product bought at
   different prices therefore costs correctly. (Weighted-average valuation
   is the documented alternative where configured.)
5. **Returns reverse proportionally.** A return reverses the corresponding
   revenue and COGS; resalable items go back into stock, damaged items do
   not; refunds are cash-out movements linked to the return.
6. **Purchases** increase inventory and supplier payable; **supplier
   payments** reduce payable and cash. Customer/supplier dues are always
   derivable from orders/purchases minus payments.
7. **Expenses and income** are ledger entries against cash/bank/mobile-
   banking accounts (packaging, courier charges, salary, rent, advertising,
   …). **Profit = revenue − COGS − courier charges − operational expenses −
   refunds/damage.** Profit is never just "selling price − purchase price".
8. Every payment has a transaction record; the ledger is auditable and user
   activity is written to the audit log.

## Orders and inventory

- Order lifecycle: Pending → Confirmed → Processing → Ready to Ship →
  Shipped → In Transit → Delivered, plus Cancelled and Returned. Stock is
  reserved/deducted according to status rules; cancellation releases it.
- **Duplicate detection** on order creation compares phone, address,
  products, date and amount; a potential duplicate returns a
  `DUPLICATE_WARNING` with the matches and requires explicit override by an
  authorised user. Legitimate repeat orders are never auto-deleted.
- Inventory tracks current/reserved/minimum stock, variants (size, colour,
  model, custom fields), stock adjustments, damaged/lost stock, and full
  movement history, with low-stock and out-of-stock alerts.

## Printing

The main process renders print HTML (`print.render`) for four document
kinds — **thermal 58 mm**, **thermal 80 mm**, **A4 courier delivery slip**,
**A4 customer invoice/memo** — and the renderer shows a preview before
printing. Business branding (name, logo, header/footer, contact details,
return policy), font size, alignment, margins and paper size are
configurable in Settings. Thermal labels include order/tracking IDs,
customer name/phone/address, courier, COD collection amount, advance,
delivery charge, instructions, and a barcode/QR code. Layouts are designed
against physical label/paper dimensions, not just screen preview; see the
printing notes in [USER_GUIDE.md](USER_GUIDE.md) and
[TROUBLESHOOTING.md](TROUBLESHOOTING.md).

## LAN multi-PC architecture

```
        ┌──────────────────── Host PC ────────────────────┐
        │ Zorvian (host mode)                              │
        │  ├─ Service layer (auth, permissions, accounting)│
        │  ├─ SQLite database (single writer)              │
        │  └─ Embedded HTTP server  POST /rpc              │
        └───────────────▲───────────────▲──────────────────┘
                        │ LAN (no internet)
                 ┌──────┴─────┐  ┌──────┴─────┐
                 │ Client PC  │  │ Client PC  │
                 │ (proxy UI) │  │ (proxy UI) │
                 └────────────┘  └────────────┘
```

- One PC is the **host**; it centrally manages the database, sessions,
  transactions and permissions. Clients hold no independent copy of the
  business database, so there is nothing to conflict or merge.
- Clients connect by manual host address (LAN discovery where feasible),
  authenticate with their own user account, and are subject to the same
  role permissions as local users.
- Transaction safety and idempotency guard against duplicate submissions on
  reconnect. If the host is offline, clients fail gracefully with a clear
  connection error instead of corrupting or silently caching data.
- Backups in a LAN setup are coordinated through the host. Setup guide:
  [LAN_SETUP.md](LAN_SETUP.md).

## Users, roles and permissions

Seed roles: Owner, Administrator, Manager, Order Manager, Inventory
Manager, Accountant, Sales Executive, Customer Support, Warehouse Staff —
plus custom roles. Permissions are per module (dashboard, orders, products,
inventory, customers, suppliers, purchases, couriers, payments, expenses,
income, accounting, returns, reports, users, settings) and per action
(view, create, edit, delete, print, export, approve, manage). The Owner role
has all permissions. Financial data is restricted to authorised roles.
Passwords are stored hashed (never plain text), sessions are token-based,
and significant actions are written to the audit log.

## Licensing architecture

Two applications, one asymmetric keypair:

- **Main app** embeds **only the Ed25519 public key** (injected at build
  time from the `ZORVIAN_LICENSE_PUBLIC_KEY_PEM` repository variable by
  `scripts/embed-license-public-key.mjs`, which rewrites the embedded
  public-key constant before building — a packaged app has no such env var
  at runtime. Development builds fall back to a development key whose
  private half was discarded, so no license can activate against it).
  It verifies licenses fully offline.
- **License Generator** (separate portable EXE, owner-only) holds the
  **private signing key**, encrypted at rest with a passphrase
  (scrypt + AES-256-GCM). The private key is never committed to the
  repository and never embedded in the main app.

License payload (JSON): `{v, licenseId, businessId, businessName, ownerName,
deviceFingerprint, type: lifetime|term, issuedAt, expiresAt}`. The payload is
signed over its canonical JSON form; the key format is
`ZORV1.<base64url(payload)>.<base64url(signature)>`. Base64 here is only an
encoding — security comes from the signature, not obfuscation. Tampering,
device mismatch, wrong business identity and unsupported license versions
are all detected at activation and on startup.

**Device fingerprint:** a hash of stable hardware identifiers (system UUID,
motherboard serial, BIOS serial where available via Windows CIM) with fuzzy
component matching (at least 2 of N components must match). Reinstalling
Windows therefore keeps a license valid; replacing the motherboard may
require reactivation through the owner (see
[LICENSE_ACTIVATION.md](LICENSE_ACTIVATION.md)). No single easily-spoofed
identifier (Windows install ID, user account, config file) is trusted alone.

**Multiple devices, one business:** every PC gets its own device license,
but all licenses for a business share one Business Identity (`businessId`),
so authorised PCs can join the same LAN environment while each validates
independently.

## Security summary

- Renderer isolation: no Node/DB access from the UI; all calls permission-
  checked in the main process (and identically on the LAN host).
- Passwords hashed; session tokens required for every method after login.
- Private signing key: offline, encrypted, never in git, never in the main
  app. See [SECURITY.md](../SECURITY.md) and the key ceremony in
  [RELEASE.md](RELEASE.md).
- LAN traffic stays on the local network; treat the LAN itself as trusted
  infrastructure (see the honest limitations in [LAN_SETUP.md](LAN_SETUP.md)).
- Backups are integrity-verified before restore and never silently
  overwrite live data.

## Performance

Indexed queries, pagination on list endpoints, asynchronous/background work
for long operations, and report aggregation in SQL keep the UI responsive on
realistic business datasets (tens of thousands of orders/products). Errors
surface to the user; data is never silently dropped.

## Known limitations (honest list)

- Builds are **unsigned** (no code-signing certificate); Windows
  SmartScreen may warn on first run.
- The name "Zorvian" is provisional pending formal trademark/domain
  clearance ([BRANDING.md](BRANDING.md)).
- Hardware fingerprinting cannot survive every hardware change; motherboard
  replacement may need owner reactivation.
- LAN mode depends on the host PC being on; there is no cloud failover
  (by design — the product is offline-first).

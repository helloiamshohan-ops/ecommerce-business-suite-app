# Zorvian — internal build contract (all contributors follow this)

Product: **Zorvian Commerce Suite** by Shohan Khan <helloiamshohan@gmail.com>.
Offline Windows desktop app for Bangladesh e-commerce. English UI, BDT (৳).
Money is stored and computed as **integer paisa** everywhere in DB/services; UI converts to taka.
No paid services, no external APIs. No placeholder buttons, no fake stats.

## Stack
Electron (main process = application + data layer) + React/TypeScript/Vite renderer.
SQLite via Node built-in `node:sqlite` (DatabaseSync) — no native modules.
Ed25519 via Node `crypto`. LAN: host PC runs an embedded HTTP server in the main
process exposing the same service layer; clients proxy to it. Clients never open
the SQLite file over a share.

## IPC / service contract
Renderer calls `window.api.invoke(method, params)` (see src/preload).
Main returns `{ ok: true, data }` or `{ ok: false, error: string }`.
Auth: `auth.login {username,password}` returns session token; renderer stores it
and passes `_token` in params of every later call. Main enforces permissions
server-side for every method. LAN host uses the same methods over HTTP POST /rpc
with the same token.

### Methods (implement all; params are plain JSON)
- system.status {} -> {licensed, license?, deviceId, mode:'standalone'|'host'|'client', hostUrl?, business, version}
- system.activate {licenseKey} ; system.setupBusiness {businessName, ownerName, phone, address, adminUsername, adminPassword}
- auth.login, auth.logout, auth.me, auth.changePassword
- dashboard.summary {from,to} -> real aggregates (sales, orders by status, products, low/out stock, revenue, expenses, gross/net profit, courierPending, customerDue, supplierDue, recentOrders, recentTransactions, dailySeries, notifications)
- Generic CRUD for entities: products, customers, suppliers, couriers, categories,
  expenseCategories, accounts, employees, notes
  Methods: `<entity>.list {search?,limit?,offset?,filters?}`, `<entity>.get {id}`,
  `<entity>.create {data}`, `<entity>.update {id,data}`, `<entity>.delete {id}` (soft delete where sensible)
- orders.list/get/create/update/setStatus/duplicate/cancel/bulkStatus/exportCsv
  Order create: {customerId?|customer{...}, items:[{productId,qty,unitPricePaisa,discountPaisa}], deliveryChargePaisa, advancePaisa, paymentMethod, courierId?, trackingId?, notes, address, phone, altPhone, allowDuplicate?}
  -> reserves/deducts stock per status rules, records advance payment + ledger, duplicate warning error code DUPLICATE_WARNING with matches unless allowDuplicate.
- purchases.list/get/create (supplier, items, paidPaisa, method) / payments to supplier
- payments.list/create {direction:'in'|'out', partyType, partyId?, orderId?, amountPaisa, method, accountId?, note, date}
- expenses.list/create/update/delete ; income.list/create/update/delete (ledger-backed)
- courierShipments.list/create/update ; settlements.list/create {courierId, amountPaisa, method, shipmentIds[], note}
- returns.list/create {orderId, items, type:'return'|'exchange'|'refund', refundPaisa, restock, reason}
- inventory.adjust {productId, delta, reason, type} ; inventory.movements {productId?}
- reports.run {name, from, to, filters} -> {columns, rows, totals} ; reports.exportCsv same params -> csv string
- users.list/create/update/delete ; roles.list/create/update (permissions JSON)
- settings.get/update {business profile, print settings, currency, theme defaults, backup}
- backup.create {dir?} -> path ; backup.list ; backup.restore {path} (verify integrity first, confirm flag)
- lan.startHost {port} ; lan.stopHost ; lan.connect {url} ; lan.disconnect ; lan.status
- audit.list {limit}
- print.render {kind:'thermal58'|'thermal80'|'a4-slip'|'a4-invoice', orderId} -> {html} (main builds print HTML; renderer opens preview; print via window.print in preview window or main printToPDF)
- import.csv {entity, csv} -> {created, errors[]}

## Permissions
Modules: dashboard, orders, products, inventory, customers, suppliers, purchases,
couriers, payments, expenses, income, accounting, returns, reports, users, settings.
Actions: view, create, edit, delete, print, export, approve, manage.
Owner role = all. Seed roles: Owner, Administrator, Manager, Order Manager,
Inventory Manager, Accountant, Sales Executive, Customer Support, Warehouse Staff.

## Accounting rules (must not double-count)
- Order revenue recognised on delivery (delivered status): sales revenue = items - discount + delivery charge.
- Advance/COD collections are cash movements, not extra revenue. Courier COD receivable created on shipment/delivery; settlement converts receivable to cash, difference recorded.
- COGS from FIFO cost layers consumed on delivery; returns reverse COGS/revenue proportionally, restock if resalable.
- Expenses/income ledger entries hit cash/bank/mobile accounts. Purchases increase inventory + supplier payable; supplier payments reduce payable + cash.
- Profit = revenue - COGS - courier charges - packaging/operational expenses - refunds/damage. Dashboard/reports derive from ledger + orders, never hardcoded.

## Licensing
License payload (JSON): {v:1, licenseId, businessId, businessName, ownerName,
deviceFingerprint, type:'lifetime'|'term', issuedAt, expiresAt|null}
Signed Ed25519 over canonical JSON; key format `ZORV1.<base64url(payload)>.<base64url(sig)>`.
Main app embeds ONLY public key (build-time env ZORVIAN_LICENSE_PUBLIC_KEY_PEM,
fallback: clearly-marked development key that must be replaced before sale).
Private key lives only with the owner / in the License Generator, encrypted at rest
with a passphrase (scrypt + AES-256-GCM). Never commit a private key.
Device fingerprint: hash of stable hardware identifiers (system UUID, motherboard
serial, BIOS serial where available via Windows CIM), with fuzzy component matching
(at least 2 of N components must match) so OS reinstall keeps working.

## File ownership (parallel work)
- Core agent: src/shared/**, src/main/** (except licensing files), tests/**
- UI agent: src/renderer/**, index.html, src/preload/**
- License agent: src/license/**, license.html, src/main/licensing.ts, src/main/fingerprint.ts, src/main/license-index.ts
- Docs/CI agent: docs/** (except this file), .github/**, README.md, build/icon.svg

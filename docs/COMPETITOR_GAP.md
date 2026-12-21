# Competitor gap analysis — MERQO e-Commerce Suite v0.3.0

Research date: 2026-12-21. Scope: features feasible **fully offline, no paid
APIs/services**, for Bangladesh e-commerce sellers (Facebook/WhatsApp/phone
orders, COD, courier, bKash/Nagad/Rocket manual records).

## Method and honesty notes

- MERQO baseline taken from the v0.3.0 feature list supplied for this track,
  cross-checked against this repo (`README.md`, `docs/CONTRACT.md`,
  `CHANGELOG.md` up to 0.2.1, and the DB schema in `src/main/db.ts`). Where
  the repo already has a field but no workflow uses it, that is called out
  (e.g. `products.wholesale_price_paisa`, `products.barcode` + barcode-label
  printing exist; barcode *scan input* and automatic wholesale pricing do
  not appear to).
- Competitor facts are from vendor/product pages found by web search on the
  date above. **Vendor marketing claims are not independently verified** —
  no hands-on trials were run. Several Bangladesh vendor pages are SEO-heavy
  and some published prices look implausibly low; treat prices as "as
  advertised", not as market truth.
- "BD local" in the matrix aggregates the Bangladeshi vendors below; a ●
  means at least the leading local products advertise it, not all of them.

## 1. Competitors

### Bangladesh

| Product | Model (as advertised) | Advertised price | Strengths vs MERQO | Weakness / MERQO opening |
|---|---|---|---|---|
| MNR POS (pos.virtualmnr.com) | Cloud SaaS, F-commerce | ৳90–450/mo | Walk-in POS + barcode, channel-tagged inbox orders (FB/WhatsApp/IG/phone/TikTok), Steadfast/Pathao/RedX API booking, COD fraud screening/blacklist, split payments + TrxID | Cloud/subscription; courier/fraud features need APIs/internet |
| SolvexPOS (pos.solvexbd.com) | Cloud SaaS | subscription (n/s) | POS hold/resume + split payment + coupons/gift cards, multi-warehouse + transfers, double-entry (P&L/BS/cash flow/trial balance), HRM/payroll, EMI/loan, SMS marketing, EN/BN | Cloud; breadth over e-commerce/COD depth |
| YES SME (yessme.com) | Cloud + "offline POS" | ৳500–3,000/mo | Barcode POS, multi-branch transfers, courier API booking, bKash/Nagad dynamic QR + auto-reconciliation, customer due + SMS | Cloud-first; API-dependent headline features |
| LedgerBuddy (Thrive IT) | Offline-first Windows/Android, SQLite | $6–9.99/mo, $299 lifetime | True offline POS + barcode, customer/supplier khata with credit limits + WhatsApp ledger statements, batch/expiry (pharmacy), wholesale tiers | Retail/pharmacy/wholesale focus, not COD/courier e-commerce; USD pricing |
| Nodibyte Store Mgmt | Browser SaaS | ৳999+/mo/shop | Fast barcode counter (qty syntax, change calc), per-warehouse stock + reservation, installments/dues, audit trail, CSV everywhere | Browser/cloud; retail-shop focus |
| UyTech Inventory ERP | Cloud or self-hosted licence | ৳2,500–6,000/mo cloud; ৳45k–120k one-time | Multi-warehouse, PO/GRN/purchase returns, delivery challans, double-entry + chart of accounts, sales commission, BOM/manufacturing, EN/BN | Enterprise price/complexity; server deployment |
| Afiyah Solutions / MHN IT | Laravel storefront + POS, one-time | ৳5,000–15,000 one-time | Storefront + POS + courier/payment-gateway APIs, auto-call order verification, SMS | It's a website you must host/secure; API/hosting dependent |

Pattern: every local competitor leads with **POS + barcode scanning**, most
with **courier/payment APIs** (which MERQO deliberately excludes), several
with **multi-warehouse, khata/credit, batch/expiry, double-entry**. MERQO's
differentiators — fully offline desktop, LAN multi-PC without cloud,
per-device licensing, COD settlement accounting that doesn't double-count,
EN/BN — are real but invisible if the daily-workflow basics (scan, counter
sale, channel, zones) are missing.

### Global

| Product | Model | Relevant strengths | Why not a direct threat in BD |
|---|---|---|---|
| Odoo Inventory/Sales | SaaS/self-host, per user | Multi-warehouse, lot/serial/expiry + FEFO, barcode ops, pricelists, reordering rules → RFQ, batch/wave picking | Setup/consultant cost, no BD COD/courier/MFS workflow, cloud or server |
| Zoho Inventory | Cloud SaaS | Price lists, batch/serial, picklists, transfer orders, reorder points, barcode, partial shipments/backorders | Cloud, USD, channel integrations irrelevant offline |
| inFlow | Cloud SaaS ($99+/mo advertised) | Pick/pack/ship, partial shipments, one-click PO from reorder points, pricing schemes/volume pricing, credit limits, lot/expiry | Price, cloud, no BD localisation |
| Sortly | Cloud/mobile | Barcode/QR scan in/out, low-stock + date alerts, activity history/audit, multi-location | Stock tracking only — no orders/accounting/COD |
| Shopify POS/admin | Cloud SaaS + hardware | Counter POS, staff PINs/permissions, discount codes, gift cards, cash tracking, daily sales reports; offline mode exists but loses gift cards, discount codes, returns, customer search (per Shopify's own help page) | Needs internet/store subscription; offline is a degraded fallback — MERQO can honestly beat this |
| QuickBooks Online | Cloud SaaS | Inventory + reorder points (higher tiers), customer statements, recurring invoices, payment reminders, audit log, class/location P&L | USD subscription, no BD COD/courier |
| Wave | Free/cheap cloud | Invoicing, recurring invoices, basic statements | No inventory at all; US/CA-centric |
| ERPNext | Open source, self-host/cloud | POS (offline-capable) + POS closing vouchers, multi-warehouse, batch expiry blocking dispatch, pricing rules/promotions, loyalty, reorder → material request | Server/admin burden, generic; implementation cost is the real price |
| Dolibarr | Open source, self-host | POS, multi-warehouse + transfers, multi-price levels, agenda/follow-ups, reorder alerts + draft POs, stocktakes | Web/server app, dated UX, no BD workflow |

## 2. Feature matrix

● = advertised/present · ◐ = partial · ○ = absent/not advertised · — = n/a

| Feature | MERQO | BD local | Odoo | Zoho Inv | ERPNext | inFlow | Sortly | Shopify POS | QB / Wave | Dolibarr |
|---|---|---|---|---|---|---|---|---|---|---|
| Offline core (no internet) | ● | ◐ | ◐ | ○ | ◐ | ○ | ◐ | ◐ | ○ | ◐ |
| LAN multi-PC, no cloud | ● | ○ | ◐ | ○ | ◐ | ○ | ○ | ○ | ○ | ◐ |
| Products/variants, FIFO | ● | ● | ● | ● | ● | ● | ◐ | ○ | ◐/○ | ● |
| Orders + COD + courier settlement | ● | ● | ○ | ◐ | ○ | ◐ | ○ | ◐ | ○ | ○ |
| POS / quick counter sale | ○ | ● | ● | ◐ | ● | ◐ | ○ | ● | ○ | ● |
| Barcode scan input (wedge) | ○* | ● | ● | ● | ● | ● | ● | ● | ◐/○ | ● |
| Barcode label printing | ● | ● | ● | ● | ● | ● | ● | ◐ | ○ | ● |
| Order channel/source + analytics | ○ | ● | ◐ | ● | ◐ | ● | ○ | ● | ◐ | ◐ |
| Delivery zone / charge rules | ○ | ◐ | ◐ | ◐ | ◐ | ◐ | ○ | ◐ | ○ | ○ |
| Multi-warehouse + transfers | ○ | ● | ● | ● | ● | ● | ● | ● | ◐/○ | ● |
| Batch/lot + expiry (FEFO) | ○ | ◐ | ● | ● | ● | ● | ◐ | ○ | ◐/○ | ● |
| Serial numbers / warranty | ○ | ◐ | ● | ● | ● | ● | ◐ | ○ | ○ | ● |
| Price lists / wholesale auto-price | ◐† | ● | ● | ● | ● | ● | ○ | ◐ | ◐ | ● |
| Discount / coupon codes | ◐‡ | ● | ● | ◐ | ● | ◐ | ○ | ● | ◐ | ◐ |
| Customer khata: credit limit + statement print | ◐§ | ● | ● | ◐ | ● | ● | ○ | ◐ | ● | ● |
| Low-stock alert | ● | ● | ● | ● | ● | ● | ● | ◐ | ●/○ | ● |
| Reorder → draft purchase order | ◐¶ | ◐ | ● | ● | ● | ● | ◐ | ◐ | ◐ | ● |
| Pick / packing list, dispatch sheet | ○ | ◐ | ● | ● | ● | ● | ◐ | ◐ | ○ | ◐ |
| Partial delivery / backorder | ○ | ◐ | ● | ● | ● | ● | ○ | ◐ | ◐ | ● |
| Follow-up reminders / tasks | ○ | ◐ | ● | ◐ | ◐ | ○ | ◐ | ○ | ● | ● |
| Message templates (copy, no API) | ○ | ◐ | ◐ | ◐ | ◐ | ○ | ○ | ○ | ◐ | ◐ |
| Day-end closing / Z-report, cash count | ○ | ● | ● | ○ | ● | ○ | ○ | ● | ◐ | ● |
| Staff performance / targets / commission | ○ | ◐ | ◐ | ○ | ◐ | ○ | ◐ | ● | ◐ | ◐ |
| Audit trail views | ◐# | ● | ● | ● | ● | ◐ | ● | ● | ● | ● |
| Double-entry BS / trial balance | ○ | ● | ● | ◐ | ● | ○ | ○ | ○ | ● | ● |
| Returns/exchanges/refunds | ● | ● | ● | ● | ● | ● | ○ | ● | ◐ | ● |
| Thermal/A4 print, EN/BN UI | ● | ● | ◐ | ◐ | ◐ | ○ | ○ | ◐ | ○ | ◐ |
| Courier/payment/SMS APIs | ○ (by design) | ● | ◐ | ● | ◐ | ● | ○ | ● | ● | ◐ |

\* Barcode field + label sheet exist; no scan-to-add workflow found.
† `wholesale_price_paisa`/`retail_price_paisa` stored, not auto-applied.
‡ Per-line/order discount amounts exist; no reusable coupon codes.
§ Customer ledger report + due reminders exist; no credit limit, no
printable statement with running balance.
¶ Reorder-suggestions report exists; it doesn't create a purchase draft.
# `audit_log` + order timeline exist; no filterable audit view found.

## 3. Gap list, scored

Impact/effort 1–5 for a typical BD e-commerce seller (5 = highest).
Priority ≈ impact ÷ effort, judgement-adjusted for accounting risk.

| # | Gap | Impact | Effort | Note |
|---|---|---|---|---|
| 1 | POS/quick sale + barcode scan input | 5 | 3 | Every local rival leads with this; showroom + walk-in + phone-order speed |
| 2 | Order channel/source, tags, assignee + channel/staff analytics & targets | 5 | 2 | Sellers live on FB/WhatsApp; "which channel/staff makes money" is unanswerable today |
| 3 | Delivery zone/charge rules (Dhaka in/out, weight tiers, free-over) | 4 | 2 | Manual charge entry = errors + disputes on every order |
| 4 | WhatsApp/SMS message templates (copy-only) + follow-up reminders | 4 | 2 | Confirmation/dispatch/due messages typed by hand daily |
| 5 | Customer khata: credit limit, printable statement (running balance) | 4 | 2 | Ledger report exists; print + limit is the missing half |
| 6 | Reorder → purchase draft + PO status/partial receiving | 4 | 3 | Report exists; closing the loop prevents stockouts |
| 7 | Pick/packing list + bulk dispatch sheet | 4 | 2 | Warehouse errors = returns; print infra already exists |
| 8 | Day-end closing/Z-report + cash count variance | 4 | 2 | Cash leakage control; POS makes it essential |
| 9 | Coupon codes + auto wholesale/retail price application | 3 | 2 | Fields exist, workflow doesn't |
| 10 | Customer risk flag from own history (return/refusal rate, blacklist) | 4 | 2 | Offline answer to rivals' API fraud screening |
| 11 | Invoice payment-info QR (static bKash/Nagad number) | 3 | 1 | Must be labelled honestly — not an official dynamic payment QR |
| 12 | Stock-count (cycle count) session with variance approval | 3 | 3 | Sortly/Dolibarr staple; adjustments exist, session doesn't |
| 13 | Landed cost on purchases (freight/customs allocation) | 3 | 3 | Importers' margins are wrong without it; touches FIFO layers |
| 14 | Quotations → order | 3 | 3 | Wholesale/B2B sellers |
| 15 | Recurring expenses/income templates | 2 | 1 | Rent/salary/subscriptions re-typed monthly |
| 16 | Batch/expiry + FEFO | 4 | 5 | Cosmetics/food/pharma sellers need it; FIFO-layer redesign risk |
| 17 | Multi-warehouse + stock transfer | 4 | 5 | Godown+showroom is common; touches every stock query |
| 18 | Partial delivery / backorder | 3 | 5 | Revenue/COGS/COD splitting is accounting-heavy |
| 19 | Serial/warranty tracking | 2 | 4 | Electronics niche |
| 20 | Double-entry balance sheet/trial balance | 3 | 5 | Accountants ask; P&L already covers most sellers |

## 4. Recommended implement-now set (v0.3.0)

Ten items, ordered. All offline, integer paisa, EN/BN strings, RBAC-gated,
LAN-safe (server-side enforcement in the service layer, as today).

### 1. POS / quick sale with barcode scan input
- **Why:** the single most-advertised local feature; also speeds phone-order
  entry. A USB scanner is a keyboard wedge — no driver/API needed.
- **Data model:** reuse `orders` with new `channel='pos'` (item 2) and
  `sale_type` (`'ecommerce'|'pos'`, default `'ecommerce'`). POS sale =
  order created directly in `delivered` status, delivery charge 0, paid in
  full (allow split across ≤2 payment rows: cash + MFS). Optional
  `pos_sessions` only if item 8 needs it — prefer deriving Z-report from
  payments; skip sessions in v0.3.
- **UI sketch:** full-screen POS page: autofocus scan/search box (scan =
  exact barcode/SKU match → add/increment line, beep/flash on miss),
  line list with qty steppers, customer optional (walk-in default),
  tendered/change calculator, payment method buttons, "Complete & print
  receipt" (existing thermal58/80). Keyboard-first: F2 search, F9 pay.
  Same scan-box component reused in order-create and purchase-receive.
- **Tests:** scan exact-match add/increment; unknown barcode no-op + signal;
  POS sale decrements FIFO + recognises revenue once; split payment sums to
  total; insufficient stock blocked; receipt renders; RBAC (no `orders.create`
  → no POS); demo read-only.

### 2. Order channel, tags, assignee + channel/staff analytics & targets
- **Why:** BD sellers sell via Facebook page, WhatsApp, phone, website,
  showroom. Without source, ad spend and staff performance are guesswork.
- **Data model:** `orders.channel TEXT` (`facebook|whatsapp|instagram|phone|website|showroom|pos|other`, default `other`),
  `orders.tags TEXT` (JSON array, like customers), `orders.assigned_user_id`.
  `sales_targets(id, user_id, period 'YYYY-MM', target_paisa, target_orders)`.
  Seed channels; allow custom channel labels in settings (JSON list).
- **UI sketch:** channel picker + tag input + assignee on order form; filters
  on order list; reports `sales-by-channel` (orders, delivered, returned,
  return %, revenue, gross profit, avg order value) and
  `staff-performance` (orders created/assigned, delivered, revenue, target
  vs actual %). Dashboard mini-card: top channel this month.
- **Tests:** channel persists + filters; analytics exclude cancelled,
  revenue only on delivered (existing rule); return % math; target % capped
  display; BN labels; CSV export.

### 3. Delivery zone & charge rules
- **Why:** "Dhaka ৳70 / outside ৳130 / free over ৳2,000" is typed manually
  per order today.
- **Data model:** `delivery_zones(id, name_en, name_bn, charge_paisa,
  free_above_paisa NULL, weight_step_grams NULL, extra_per_step_paisa,
  is_default, active)`. `orders.delivery_zone_id` (nullable; charge still
  stored on the order as today — rule only pre-fills). Optional
  `products.weight_grams`.
- **UI sketch:** Settings → Delivery zones CRUD; order form zone picker
  auto-fills charge (editable override, override flagged); free-delivery
  hint "add ৳X more for free delivery".
- **Tests:** charge pre-fill; free-above boundary (equal = free); weight
  steps rounding; manual override not overwritten on edit; deleted zone
  doesn't break old orders.

### 4. Message templates (copy-only) + follow-up reminders
- **Why:** order confirmation, dispatch, delivery, due-reminder messages are
  re-typed into WhatsApp/Messenger all day. Copy-to-clipboard needs no API
  and makes no false "sent" claim.
- **Data model:** `message_templates(id, name, kind
  'order_confirm|dispatched|delivered|due_reminder|custom', lang 'en|bn',
  body)` with placeholders `{customer} {order_code} {total} {due}
  {tracking} {courier} {business} {phone}`. `followups(id, entity_type
  'order|customer|supplier', entity_id, due_at, note, assigned_user_id,
  done_at, created_by)`.
- **UI sketch:** "Copy message" menu on order/customer (renders template in
  current UI language, copies, toast confirms — never claims sent);
  template editor in Settings with placeholder chips + live preview;
  Follow-ups page + dashboard "due today/overdue" card + notification.
- **Tests:** placeholder substitution incl. missing tracking → blank not
  `{tracking}`; BN template rendering; follow-up due/overdue queries;
  done/reopen; assignee filter; RBAC.

### 5. Customer khata: credit limit + printable statement
- **Why:** wholesale/reseller and repeat customers buy on due (বাকি);
  LedgerBuddy/local rivals sell exactly this. Ledger report exists — print
  and limits don't.
- **Data model:** `customers.credit_limit_paisa INTEGER NULL` (NULL = no
  limit), settings flag `credit_limit_action: 'warn'|'block'`. Statement is
  a print kind (`a4-statement`) over existing orders/payments — no new
  tables. Same statement for suppliers.
- **UI sketch:** credit limit field + current due + headroom on customer
  page; order-create warning/block when due + new total exceeds limit
  (Owner override with reason → audit); statement print: opening balance,
  dated debit/credit rows, running balance, closing due, period picker.
- **Tests:** running balance reconciles with ledger report totals; COD held
  by courier excluded from due (existing rule); warn vs block; override
  audited; statement period boundaries.

### 6. Reorder → purchase draft, PO status, partial receiving
- **Why:** reorder-suggestions report already computes what to buy; sellers
  then re-type it into a purchase. Rivals (Odoo/Zoho/inFlow/Dolibarr) all
  close this loop.
- **Data model:** `purchases.status` extended: `draft|ordered|partial|received|cancelled`
  (existing rows = `received`); `purchase_items.received_qty`;
  `purchases.expected_at`, `purchases.reference`. Stock/FIFO layers created
  **only on receiving**, per received qty. Supplier payable recognised on
  receipt (not on draft/order) — state this in UI to avoid double-count.
- **UI sketch:** "Create purchase draft" from reorder report (grouped by
  supplier, suggested qty editable); Purchases list status tabs; Receive
  screen with per-line received qty (scan-box from item 1); print PO (A4).
- **Tests:** draft creates no stock/payable; partial receive creates layers
  for received qty only; over-receive blocked; cancel draft/ordered;
  payable = received value − paid; reorder suggestion excludes qty already
  on open POs.

### 7. Pick/packing list + bulk dispatch sheet
- **Why:** wrong-item/wrong-variant parcels drive returns. Print pipeline
  exists; this is two new print kinds.
- **Data model:** none required. Optional `orders.packed_at, packed_by`
  for a pack-check tick. Print kinds: `a4-picklist` (aggregate qty by
  product/variant across selected orders, with SKU/barcode + shelf note)
  and `a4-dispatch` (one row per parcel: code, customer, phone, address,
  courier, tracking, COD amount; totals + signature line).
- **UI sketch:** multi-select on orders list (status = confirmed/packed) →
  Print pick list / dispatch sheet; per-order packing slip (no prices)
  from order detail.
- **Tests:** aggregation across orders/variants; COD totals = sum of
  selected; cancelled orders excluded; print renders EN/BN; permission
  `orders.print` enforced.

### 8. Day-end closing / Z-report with cash count
- **Why:** cash + MFS + COD handled by multiple staff; owners need a daily
  "expected vs counted" number. ERPNext POS closing and Shopify cash
  tracking exist for this reason.
- **Data model:** `day_closings(id, date UNIQUE, closed_by, closed_at,
  snapshot_json, counted_cash_paisa, variance_paisa, note)`. Snapshot =
  computed totals frozen at close (sales by channel/method, payments in/out
  by account/method, expenses, settlements received, orders
  delivered/returned). Closing does **not** lock editing in v0.3 (warn if
  back-dated edits occur after close — audit flag), to avoid trapping users.
- **UI sketch:** Accounting → Day-end: today's summary, counted-cash input,
  variance highlight, Close day, print Z-report (thermal80/A4); history list.
- **Tests:** snapshot math vs payments/ledger for the date; variance =
  counted − expected cash; re-close same date blocked/updates with audit;
  back-dated payment after close flagged.

### 9. Coupon codes + automatic wholesale/retail pricing
- **Why:** Eid/campaign codes and reseller pricing are daily BD practice;
  price fields exist but staff must remember to apply them.
- **Data model:** `coupons(id, code UNIQUE, type 'percent|fixed', value,
  min_order_paisa, max_discount_paisa NULL, starts_at, ends_at,
  usage_limit NULL, used_count, active)`. `orders.coupon_code`,
  `orders.coupon_discount_paisa` (separate from manual `discount_paisa` so
  reports can tell them apart). Price application: customer category
  `wholesale` → `wholesale_price_paisa` if > 0 else selling price;
  `orders.price_tier` recorded per order.
- **UI sketch:** coupon CRUD in Settings/Products; coupon field on order +
  POS with live validation message; price tier shown on order form,
  overridable per line.
- **Tests:** expiry/limit/min-order enforcement; percent cap; used_count
  increments once (not on edit/cancel — define and test); wholesale tier
  fallback when wholesale price = 0; discount never exceeds subtotal.

### 10. Customer risk flag from own history (offline fraud screening)
- **Why:** rivals sell API-based COD fraud checks; MERQO can compute the
  same signal from the seller's own order history, offline and free.
- **Data model:** `customers.risk_flag` (`none|watch|blacklisted`),
  `customers.risk_note`. Computed stats (no storage): orders, delivered,
  returned/refused, return %, last order date — matched by customer **and
  by phone number** across customers (duplicate-phone detection exists).
- **UI sketch:** risk badge on customer + order-create (auto-lookup by
  phone as typed): "⚠ 3 of 5 past orders returned"; blacklist → strong
  warning requiring Owner/Manager override + reason (audit). Report:
  high-return customers.
- **Tests:** phone-match stats across duplicate customer rows; return %
  math; blacklist override permission + audit; new phone shows no badge.

**Quick win to bundle if time allows:** invoice payment-info block — static
bKash/Nagad/Rocket numbers + QR encoding the number as plain text, labelled
"scan to copy number" (not an official payment QR; do not imply the amount
is embedded). Effort ~1, impact 3.

## 5. Deferred, with reasons

| Feature | Reason |
|---|---|
| Courier booking/tracking APIs (Steadfast/Pathao/RedX), bKash/Nagad gateway, SMS/WhatsApp sending, auto-call verification, Facebook inbox sync | Paid/credentialed APIs + internet — excluded by product rules. Manual entry + copy-templates (item 4) is the honest offline substitute. |
| Storefront / marketplace sync (Shopify/Woo/Daraz) | Cloud + APIs; different product. CSV import/export already covers the offline path. |
| Multi-warehouse + transfers | High value but touches FIFO layers, reservations, every stock query and report. Needs its own design + migration plan; do after v0.3, not inside it. |
| Batch/expiry + FEFO, serial/warranty | Same layer redesign as multi-warehouse; do together in one inventory-model revision. Interim: expiry date in product custom fields + report is a stopgap, not a feature claim. |
| Partial delivery / backorder | Splits revenue, COGS, COD and courier receivable per shipment — accounting risk. Workaround today: split into two orders; document it. |
| Double-entry balance sheet / trial balance / chart of accounts | P&L + ledgers cover the target seller; full GL is a rewrite of accounting, not an addition. Revisit if accountant-channel sales demand it. |
| HR/payroll/attendance, EMI/installments, loans | Adjacent businesses (SolvexPOS territory); dilutes e-commerce focus. |
| Loyalty points, gift cards | Needs POS maturity first; gift-card liability accounting. After item 1 beds in. |
| Manufacturing/BOM, landed cost | Landed cost is the more valuable of the two for importers — schedule with the inventory-model revision above. |
| Mobile app, cloud backup/sync, AI features | Internet/cloud dependency; LAN + local backup is the stated model. |
| VAT/Mushak compliance formats | Needs verified current NBR requirements research before building anything labelled compliant — do not guess. |

## Sources

Bangladesh: MNR POS https://pos.virtualmnr.com/ · SolvexPOS
https://pos.solvexbd.com/ · YES SME https://yessme.com/ · LedgerBuddy
https://thriveitbd.com/products/ledgerbuddy · Nodibyte
https://www.nodibyte.com/services/store-management · UyTech
https://www.uytechltd.com/software/inventory-management-system · Afiyah
https://www.afiyahsolutions.com/ · MHN IT https://www.mhhostbd.com/software

Global: Odoo Inventory https://www.odoo.com/app/inventory-features · Zoho
Inventory https://www.zoho.com/inventory/10-years-of-zoho-inventory/ ·
inFlow https://www.inflowdevelop.com/inflow-inventory · Sortly
https://www.sortly.com/industries/retail-inventory-management-software/ ·
Shopify POS offline https://help.shopify.com/en/manual/sell-in-person/shopify-pos/selling-offline/offline-features ·
ERPNext retail/POS https://ecosire.com/blog/erpnext-retail-pos-guide ·
QuickBooks vs Wave https://www.finstackk.com/articles/quickbooks-vs-wave ·
Dolibarr https://dolibarr.arcanet.com.mt/features/ and
https://www.ksidol.io/en/dolibarr-for-retail

All competitor claims above are as advertised on those pages at research
time and were not independently verified by trial.

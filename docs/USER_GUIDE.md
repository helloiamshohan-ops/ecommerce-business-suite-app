# User Guide — Zorvian Commerce Suite

Zorvian manages a Bangladesh e-commerce business end to end, fully offline:
products, inventory, orders, customers, suppliers, purchases, couriers and
COD, payments, expenses, income, accounting, returns, reports, staff and
printing. Interface language is English; default currency is Bangladeshi
Taka (BDT / ৳). This guide walks through each module. For installation see
[INSTALLATION.md](INSTALLATION.md); for activation
[LICENSE_ACTIVATION.md](LICENSE_ACTIVATION.md); for multi-PC use
[LAN_SETUP.md](LAN_SETUP.md).

## First steps (recommended order)

1. Activate the license and complete business setup (Owner account).
2. **Settings:** business name/logo, address, phone, email, website,
   invoice header/footer and return policy, currency/date formats, print
   settings.
3. **Categories** and **expense categories** to match how you organise.
4. **Suppliers**, then **products** (or import products by CSV).
5. **Purchases** to bring in opening stock at real purchase prices — this is
   what makes inventory value and profit correct from day one.
6. **Couriers** you use, **accounts** (cash, bank, bKash/Nagad/Rocket), and
   **staff users** with role permissions.
7. Start taking **orders**.

## Dashboard

At-a-glance business health for a chosen period (daily / weekly / monthly /
yearly / custom range): total sales and orders, orders by status (pending,
processing, delivered, cancelled, returned), total products, low-stock and
out-of-stock counts, revenue, expenses, gross and net profit, courier
pending amount, customer due, supplier due, recent orders and transactions,
performance charts, and notifications (low stock, pending orders, unpaid
dues, courier pending, failed deliveries). Every figure is calculated from
your records — nothing is estimated or hardcoded. Figures you cannot see
depend on your role permissions (financial data is restricted).

## Products & inventory

Each product supports: name, multiple images, unique ID, SKU, barcode/QR
code, category/subcategory, description, purchase price, selling price,
wholesale and retail prices, supplier, purchase date, current/reserved/
minimum stock, variants (size, colour, model), custom fields, and status.

- Stock changes are tracked as movements (purchase, sale, return,
  adjustment, damage, loss) with full history per product.
- The same product purchased at different prices keeps separate FIFO cost
  layers, so cost of goods and profit stay accurate.
- Use **stock adjustment** for corrections, damaged or lost stock, always
  with a reason — adjustments are auditable.
- Low-stock / out-of-stock alerts appear on the dashboard and in
  notifications. Barcode/QR generation supports label printing and
  scanner-based lookup.

## Orders

Create orders manually with: customer (existing or new), phone and
alternative phone, address, products/quantities/unit prices/discounts,
delivery charge, advance payment, payment method, courier, tracking ID,
notes and special instructions. Totals, remaining amount and COD collection
amount are calculated for you.

- Statuses: **Pending → Confirmed → Processing → Ready to Ship → Shipped →
  In Transit → Delivered**, plus **Cancelled** and **Returned**. Stock is
  reserved/deducted and released according to status; revenue and COGS are
  recognised on delivery.
- **Duplicate detection:** if a new order closely matches an existing one
  (phone, address, products, date, amount) you get a warning listing the
  matches. Confirm only if it is genuinely a separate order; nothing is
  auto-deleted.
- Edit, duplicate, cancel, bulk status changes, bulk printing, advanced
  filters/search, and CSV export are supported. Order history is kept.

## Customers

Customer records hold name, phone/alternative phone, address, ID, notes,
tags and category (Regular, VIP, New, Risky, or custom). Each customer page
shows previous orders, purchase and payment history, total purchase value,
outstanding due and return history. Duplicate-customer detection warns when
a phone number already exists.

## Suppliers & purchases

Suppliers hold contact/company details, notes, purchase and payment history,
total purchase, paid amount and outstanding due. Record **purchase entries**
(supplier, items, prices, amount paid, method) — inventory, FIFO cost layers
and supplier payable update together. Supplier payments reduce the payable
and the paying account. Purchase returns and purchase reports are supported.

## Couriers & COD

No courier API is used — you manage couriers manually, which matches how
settlement actually works. Create each courier company once, then per
shipment record: courier, tracking ID, order, customer, delivery charge,
courier charge, delivery status, COD amount, collection/settlement/return
status and notes.

The courier views show, per courier: parcels sent/delivered/pending/
returned/failed, COD pending, receivables, payments received, charges, and
settlement differences. When a courier pays you, record a **settlement**
(amount, method, which shipments it covers). Zorvian shows expected vs
received vs outstanding, so a short payment is visible immediately instead
of being absorbed silently. Settlement history is kept.

## Payments

Manual payment methods: Cash, Bank Transfer, bKash, Nagad, Rocket, other
mobile banking, or your own custom methods. Supports full/partial advance,
COD, partial collection, multiple payments per order, refunds and
adjustments. Every payment is a transaction record against an account.
Remember the distinction Zorvian enforces: order revenue, collected cash,
and courier receivables are three different things and are reported
separately.

## Expenses, income & accounting

Record expenses by category (product purchase is handled via Purchases;
packaging, labelling, courier, delivery, salary, rent, electricity,
internet, transport, advertising/marketing, damage, returns, printing,
maintenance, other — categories are customisable) and income entries, each
against a cash/bank/mobile-banking account. Accounting views cover accounts
receivable/payable, customer due, supplier due, courier receivables,
transaction history, cash flow and **profit & loss**. Profit accounts for
product cost (FIFO), packaging, courier cost, discounts, refunds, returns,
damage and operational expenses — not just price minus purchase cost.

## Returns, refunds & exchanges

Record full/partial returns, exchanges, full/partial refunds, damaged vs
resalable returns, with reasons and history. Resalable items return to
stock; damaged items don't. Revenue/COGS reverse proportionally and refunds
hit the paying account, so reports stay correct after a return.

## Reports & analytics

Daily/weekly/monthly/yearly/custom-range sales; product-wise and
category-wise sales; purchase, inventory and stock-movement reports;
customer, supplier and courier reports; courier pending payments; COD and
advance-payment reports; expense, income, profit & loss and cash-flow
reports; customer/supplier due; return/refund reports; user/employee
activity. Reports support search, filters, sorting, date ranges and charts,
and export to CSV (openable in Excel). All figures come from your database.

## Printing

Three document types, each with print preview and printer selection:

- **Thermal shipping label** (58 mm / 80 mm / configurable): business logo
  and name, order ID, tracking ID, customer name/phone/address, courier,
  product info, **COD collection amount**, advance paid, delivery charge,
  instructions/notes, barcode or QR code.
- **A4 courier delivery slip:** full customer, courier, order and payment
  details for the courier office.
- **A4 customer invoice/memo:** branding, invoice number, order ID,
  customer, items, quantities, prices, discount, delivery charge, total,
  advance, remaining amount, footer notes, return policy, contacts.

Customise in Settings: business name, logo, header/footer text, address,
phone, email, website, font size, alignment, margins, paper size and layout
options. **Before your first real dispatch, print one label and one invoice
and check them physically** — label width, margins and scaling vary by
printer. If content is clipped, adjust paper size/margins in print settings
(see [TROUBLESHOOTING.md](TROUBLESHOOTING.md)).

## Staff, roles & permissions

Default roles: Owner, Administrator, Manager, Order Manager, Inventory
Manager, Accountant, Sales Executive, Customer Support, Warehouse Staff —
plus custom roles. Permissions are set per module and action (view, create,
edit, delete, print, export, approve, manage). Give each staff member their
own account; financial modules should be limited to trusted roles. Activity
is recorded in the audit log. Employees and salary records are managed under
staff features.

## Data import/export & search

CSV import for bulk data (e.g. products/customers) with per-row error
reporting; CSV export from lists and reports. Global search finds orders,
customers, products and tracking IDs quickly. Keyboard shortcuts and saved
filters speed up daily work.

## Notifications

Low stock, pending orders, unpaid orders, customer/supplier due, courier
pending amounts, failed deliveries and system alerts — so problems surface
before they cost money.

## Backup reminder

Your data lives on your PC (or the LAN host PC). Back up regularly to an
external drive/pen drive — see [BACKUP_RESTORE.md](BACKUP_RESTORE.md). An
offline app means no one else has a copy of your data.

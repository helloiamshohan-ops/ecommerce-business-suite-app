# Changelog

All notable changes to MERQO e-Commerce Suite (formerly Zorvian Commerce Suite) are documented here.
Format follows [Keep a Changelog](https://keepachangelog.com/); versions
follow [Semantic Versioning](https://semver.org/). Release notes for GitHub
Releases are extracted from this file (see docs/RELEASE.md).

## [Unreleased]

## [1.0.1] - 2026-12-21

Perfection fixes from owner Demo screenshots (apply to Demo + main +
Generator shared UI):
- Collapsed nav rail redesigned (centred 44px buttons, no clipping,
  fixed tooltips); topbar fluid, search expands, controls right-aligned.
- Orders table fits 100% with no horizontal scroll at 1024-1920px in
  both nav states; View/Print never clipped.
- Dashboard Sales Performance hourly chart on Today (never empty);
  Monthly goal card filled with pace chart/projection; Quick Actions
  uniform spacing both nav states; KPI semantics consistent; Courier
  COD amounts real; Top channel label fixed.
- Demo/business identity: purchaser business (demo: Nokshi Online Shop,
  NS tile) in sidebar/greeting/breadcrumbs; MERQO software identity only
  in footer/About/banner. Window title MERQO.
- Thermal print: no signature on thermal; exact 48mm/72mm printable
  widths researched per printer model (docs/THERMAL_PRINT.md); A4
  signature space retained.
- Bengali mode: Bengali digits everywhere (money/dates/counts/percent/
  charts/print), identifiers stay Latin; English fully English.
- docs/MASTER_PLAN.md: every requirement, status, evidence.

## [1.0.0] - 2026-12-21

**MERQO e-Commerce Suite 1.0.0 — A Product Of MERQO Online.**
Owner: Shohan Khan <merqoonline@gmail.com>. The Zorvian product is
rebranded MERQO; existing installs, data, ZORV1. licenses, ZDEV1. device
tokens and ZRV- tracking IDs remain valid after upgrading.

### Changed
- **Rebrand**: MERQO e-Commerce Suite everywhere (app, demo, License
  Generator, installer, print, docs); new Variant 3 "Ascending Ribbon"
  emerald/teal-to-gold flowing-ribbon M logo, optically centre-aligned,
  identical in EXE/taskbar/installer/sidebar/login/print; "Merqo ES"
  lockup; About shows MERQO Online, owner, support email and
  "A Product Of MERQO Online."
- **Sidebar identity swap**: business name/logo on top, MERQO software
  identity in the footer. **Light mode only** premium emerald/gold/ivory
  palette. **Collapsible** left navigation (persisted, Ctrl+B, tooltips).
- **Typography**: Source Serif 4 + Playfair Display (English), Hind
  Siliguri (Bengali), all bundled offline; natural Dhaka business Bengali.
- **Dashboard**: time-based greeting, live clock, today snapshot, monthly
  goal, pending actions, top products; time filter defaults to **Today**.
- Licensing issues **MERQ1.** keys / **MDEV1.** device tokens (legacy
  accepted); **license file upload** (.txt/.lic/.json, drag-and-drop) in
  the app and .txt license export from the Generator. Tracking IDs now
  **MRQ-xxxxx-c** (legacy searchable). Backups now `merqo-*`.
- Print: exact thermal/A4 geometry, centred logo, plain-text tracking ID
  primary, 20mm signature space on A4 documents.
- Performance: lazy pages, DB indexes (schema v5/v6), LAN auto-reconnect
  with latency/status and trusted-network warning.

### Added (competitor parity, all offline, no paid APIs)
- **POS / quick sale** with barcode-scan input, split payments, receipt.
- Order **channel/tags/assignee**, channel & staff analytics, sales targets.
- **Delivery zone/charge rules** with free-above and weight steps.
- **WhatsApp/SMS message templates** (copy-only EN/BN) + follow-up reminders.
- Customer **khata**: credit limits with audited override, printable
  customer/supplier statements.
- Purchase orders with **partial receiving** and reorder-to-draft.
- Pick/packing lists, bulk dispatch sheet, **day-end Z-report**.
- **Coupons**, automatic wholesale pricing, customer risk flags,
  payment-info QR on invoices.

### Initiative additions
- Data **health check** + audit/activity viewer in Settings.
- Premium **motion system** (transform/opacity only, reduced-motion and
  settings toggle respected), Alt+Q POS shortcut, demo seed guaranteeing
  delivered revenue today so the demo dashboard shows real numbers.
- Master requirements checklist with evidence
  (docs/REQUIREMENTS_CHECKLIST.md) and competitor gap analysis
  (docs/COMPETITOR_GAP.md).

## [0.2.1] - 2026-12-21

Design-perfection pass. **Pre-release: owner acceptance testing, not yet
for sale.**

### Fixed
- Golden-rule layout audit (58 defects, docs/DESIGN_AUDIT.md): equal-height
  cards, no empty voids, internal-scroll lists/tables with styled
  scrollbars, uniform spacing/controls/badges, distinct status colours,
  responsive 1920/1366/1280/1024, dark-theme and Bengali typography fixes.
- Order codes (ORD-xxxxx) shown everywhere instead of raw UUIDs
  (dashboard, orders, search, payments, purchases, couriers, reports).
- Picker, modal, palette, global-search and settings defects; dead
  settings controls (date/time format, decimals, print) now wired.
- Money formatting unified (sign before ৳, decimal policy); KPI
  percentages can no longer exceed 100%; pluralisation and
  Licence/British spelling unified.

### Added
- **Hind Siliguri** Bengali font bundled offline (main app, Licence
  Generator, embedded in print); natural Bangladeshi business Bengali
  rewrite of the full UI.
- **Tracking ID on every courier slip**: large bold plain-text tracking
  ID (primary) + barcode beneath on thermal 58/80mm and A4 slip;
  auto-generated internal ID (ZRV-00062-7) when no courier ID yet,
  stored, searchable, shown in order detail/shipments.
- Print perfection: exact paper geometry/margins (58mm→48mm content,
  80mm→72mm, A4 12mm), business logo or brand mark on every kind,
  barcode/QR quiet zones, multi-page invoice header repeat, localised
  EN/BN print labels.
- Payment methods expanded: Cash, Bank, bKash, Nagad, Rocket, **Upay,
  Card, Other MFS** across accounts, payments, orders, purchases,
  expenses, settlements, reports and demo data.
- In-app brand mark now identical to the EXE/taskbar icon
  (split-ribbon gold Z); demo indicators deduplicated.

## [0.2.0] - 2026-12-21

Ultimate upgrade. **Pre-release: owner acceptance testing, not yet for sale.**

### Added
- **Demo edition** (`Zorvian-Demo-0.2.0.exe`, portable): rich seeded sample
  business, no login/activation, strictly view-only enforced server-side
  (DEMO_READ_ONLY), separate demo database. Demo flag is build-time only;
  normal builds cannot enable it.
- **Dual language Bengali/English**: switcher in topbar, Settings and
  login/activation; full main-app + License Generator translation
  (1,200+ keys, parity-tested); input accepted in both languages
  (incl. Bengali digits), Bengali search, CSV UTF-8 BOM, Bengali printing.
- Business logo upload (validated PNG/JPG/WebP) shown in sidebar, login,
  dashboard and thermal/A4/invoice print headers; NSIS installer branding
  bitmaps and icon embedding for installer/uninstaller/shortcuts.
- Advanced reports: sales by product/category/courier, customer/supplier
  ledgers, stock aging, reorder suggestions, courier performance,
  profit by order, customer due reminders; data export pack; order
  timeline; barcode label sheet printing; invoice template variants.
- UI polish: command palette, keyboard shortcuts, bulk order status with
  undo, order draft autosave, table density/column visibility, skeletons,
  micro-interactions, animated KPIs.

### Fixed
- Courier settlement now marks orders paid; customer due no longer
  double-counts COD held/settled by courier.
- Security: password policy 10+ with stronger scrypt, fuzzy device
  matching hardened, session tokens hashed at rest with idle timeout.

## [0.1.1] - 2026-12-21

Owner test release 2. **Pre-release: for owner acceptance testing, not yet
for sale.**

### Changed
- Premium main-app UI redesign to License Generator standard: emerald/gold
  design system, grouped sidebar, executive dashboard, polished tables,
  forms, modals, settings; light and dark themes; fluid fullscreen layout.
- New split-ribbon gold Z app icon, legible at 16-256 px.

### Fixed
- "Add product" button was not clickable (overlay intercepting clicks);
  same overlay bug fixed on Expenses. All primary Add/Create buttons
  click-tested at 1920x1080 and 1280x800.

## [0.1.0] - 2026-12-21

Initial test release. **Pre-release: for owner acceptance testing, not yet
for sale or customer deployment.** Production licensing key is embedded;
full acceptance verification (real-Windows run, activation loop, printing,
LAN) is in progress per docs/RELEASE.md.

### Added

- Offline Windows desktop application (Electron + React/TypeScript) for
  Bangladesh e-commerce: dashboard, orders with duplicate detection,
  products/variants, FIFO inventory, customers, suppliers, purchases,
  courier shipments and COD settlement, manual payments (Cash, Bank,
  bKash, Nagad, Rocket), expenses, income, accounting and profit & loss,
  returns/refunds/exchanges, reports with CSV export, notifications,
  settings and About (Shohan Khan <helloiamshohan@gmail.com>).
- Printing: 58 mm / 80 mm thermal shipping labels, A4 courier delivery
  slip, A4 customer invoice/memo, with preview and customisable branding.
- Multi-PC LAN operation: host PC owns the SQLite database and serves
  clients over the local network; no internet required.
- Role-based users and permissions with audit log; passwords hashed.
- Device-based Ed25519 licensing verified offline (`ZORV1.` license keys,
  `ZDEV1.` device tokens, fuzzy hardware fingerprinting), plus the separate
  owner-only License Generator portable EXE.
- Local backup/restore with integrity verification and scheduled backups.
- English UI, BDT (৳) default currency, integer-paisa money handling,
  light/dark themes.
- GitHub Actions CI (Ubuntu + Windows: typecheck, tests, build, unsigned
  EXE packaging artifacts) and tagged release workflow with production
  public-key embedding, SHA-256 checksums and GitHub Release publication.
- Documentation: architecture, installation, user guide, license
  activation, LAN setup, backup/restore, troubleshooting, release process
  and branding.

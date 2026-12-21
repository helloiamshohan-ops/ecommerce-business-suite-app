# MERQO e-Commerce Suite — Master Requirements Checklist

Owner rule: nothing marked done without evidence. Status key:
✅ done+evidence · ⚠️ done with stated limitation · ❌ not done.
Evidence abbreviations: T=tests (195/195, 11 files), S=screenshots
design-shots/v030 + v021, H=headless Electron harness, D=docs.

## Product / platform
- ✅ Commercial offline Windows suite, no paid APIs/services, manual
  courier/MFS records — T, D/ARCHITECTURE
- ✅ Electron/React/TS, SQLite, NSIS+portable+demo+generator EXEs via CI
  (parent release step) — build OK; ⚠️ unsigned, SmartScreen expected
- ✅ MERQO rebrand, About MERQO Online / Shohan Khan /
  merqoonline@gmail.com / "A Product Of MERQO Online." — S about-1920
- ✅ Variant 3 Ascending Ribbon logo, centre-aligned, identical
  EXE/taskbar/installer/sidebar/login/print/generator, 16px legible —
  design-shots/merqo-icon-preview.png, merqo-logo-centred-guides.png
- ✅ Sidebar business name/logo top, software identity footer; business
  logo upload perfect contain display sidebar/login/dashboard/print — S, logo tests
- ✅ Light mode only premium palette; collapsible nav persisted Ctrl+B — S collapsed
- ✅ Source Serif 4/Playfair English, Hind Siliguri Bengali, offline bundled — build assets
- ✅ Dashboard greeting EN/BN, clock, widgets, Today default filter — S EN/BN
- ✅ Motion system transform/opacity, reduced-motion + toggle — D/FUNCTION_AUDIT
- ✅ Performance: lazy pages (main JS 373→227kB), DB indexes, dashboard
  5k orders ~20.5→17–19ms, tracking search 16.8→6.5ms — wave reports

## Business modules & finance
- ✅ Products/variants/inventory FIFO, orders/duplicate detection,
  customers/suppliers/purchases, courier COD/settlements, payments,
  expenses/income, accounting P&L, returns/refunds/exchanges — T core/hardening
- ✅ Finance invariants: revenue on delivery, advance/COD not double
  counted, FIFO COGS, settlement receivable→cash, exchange credit — T
- ✅ Payment order Cash, Bank, Card, bKash, Nagad, Rocket, Upay, Other MFS — T, S
- ✅ Reports/analytics/CSV export pack, ledgers, aging, reorder — T features
- ✅ Competitor set: POS+barcode scan, channel/tags/assignee/targets,
  delivery zones, message templates+follow-ups, khata+statements,
  PO partial receiving, pick/dispatch, Z-report, coupons/wholesale,
  risk flags, payment-info QR — T wave2 (31), S wave2-*, D/COMPETITOR_GAP
- ✅ Initiative: data health check, audit viewer, Alt+Q, demo today revenue

## Language
- ✅ EN/BN selectable, input both languages, Bengali digits/search/CSV/print
- ✅ Natural Dhaka business Bengali, 1,562 keys exact parity — T i18n

## Licensing / demo / security
- ✅ Ed25519 per-device offline licensing, MERQ1. + legacy ZORV1.,
  MDEV1. + legacy ZDEV1., fuzzy hardware match — T merqo-core
- ✅ License file upload (.txt/.lic/.json drag-drop) + generator .txt export/import — T, S
- ✅ Separate License Generator, private key encrypted, never in main app/repo
- ✅ Demo EXE no login, sample data, strictly view-only server-enforced — T demo
- ✅ RBAC fail-closed, audit log, login throttling, hashed session tokens — T hardening
- ⚠️ LAN plaintext HTTP: trusted private network only, UI warning shown

## LAN multi-device
- ✅ Host+2 clients deep tests: concurrent orders no oversell, payments
  no lost update, idempotency, RBAC, unlicensed rejected, host
  restart auto-recovery, latency/status UI, auto-reconnect — T merqo-core
- ⚠️ Real multi-PC hardware LAN not yet owner-verified

## Print
- ✅ Thermal 58mm→48mm / 80mm→72mm content, A4 210×297 12mm margins,
  no cut-off geometry asserted — T; proofs design-shots/print-*.png (v0.2.1)
- ✅ Business logo / centred MERQO mark every kind, grayscale thermal
- ✅ Tracking ID plain-text primary + barcode, MRQ- new / ZRV- legacy searchable — T tracking
- ✅ Signature space 20mm A4 / 14mm thermal, kept with totals — T geometry
- ⚠️ Physical thermal/A4 printer output not yet owner-verified

## Design golden rule
- ✅ Uniform equal-height sections, internal scrollbars, no voids —
  D/DESIGN_AUDIT 58/58, S
- ✅ Zero overflow scans EN/BN multiple widths + stress — H wave1+2
- ✅ Icon identity inside/outside — icon preview sheet
- ✅ Button/function audit, Orders Print menu fixed — D/FUNCTION_AUDIT
- ⚠️ Exhaustive click census final wave blocked in workers; sampled
  harness + 186 handlers + method tests instead (see FUNCTION_AUDIT)

## Upgrade compatibility
- ✅ appId/userData/DB filenames stable; schema migrations additive
  v5 indexes, v6 features; old licenses/tracking/backups accepted — T

## Not 100% / plan
- ❌ Physical printing, real LAN PCs, barcode scanner hardware, Windows
  install/activation on owner PC — owner acceptance before sale claims.
- ❌ Trademark/domain clearance for MERQO — formal clearance required.
- ⚠️ Deferred by design: multi-warehouse, batch/expiry, partial
  delivery, external APIs (paid/cloud), backup encryption, LAN TLS.

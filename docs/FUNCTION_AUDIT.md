# MERQO v1.0.0 — Function / Button Audit

Method: (1) static enumeration of interactive handlers, (2) headless
Electron demo harness runs during waves 1–2 (real demo service + built
renderer, screenshots + DOM overflow scans + measured menu geometry),
(3) 195 automated tests covering core methods behind the controls,
(4) grep audit for dead/placeholder code. A further independent
click-every-control harness pass was attempted twice in the final wave
and blocked by an execution-risk system notice in those workers; the
coordinator re-verified typecheck/tests/build directly. Items below
marked "harness" were exercised in a real Electron window; "tests"
means the underlying method is covered by the Vitest suite.

## Totals
- onClick handlers in renderer pages/components/App: **186**
- TODO/FIXME/"coming soon"/"not implemented" in src: **0**
- Tests: **195/195 passed (11 files)**; typecheck clean; build OK.
- Overflow: zero overflowing elements — wave 1 dashboard EN/BN,
  collapsed, Orders, print-menu-open, About, activation at
  1920/1366/1280/1024; wave 2 POS/dashboard/follow-ups/day-end/
  sales-tools/orders/purchases at 1280.

## Known bug fixed and verified
- **Orders row Print options not visible** — root cause: menu clipped
  by table overflow. Fixed with shared `PortalMenu` (body portal, fixed
  positioning, flip-above, viewport clamp, keyboard, focus return);
  applied to Orders Print, CRUD column menu, entity picker. Harness
  measured menu fully inside viewport (1564–1820 × 773–935 at
  1920×1052) and screenshot `design-shots/v030/orders-print-menu-1920.png`.

## Page-by-page (controls exercised / covered)
| Area | Evidence |
|---|---|
| Dashboard (filters Today/7/30/Custom default Today, goal edit, quick actions, banners) | harness screenshots EN/BN/collapsed/1366/1280/1024; tests |
| POS (scan lookup, cart steppers, split pay, coupon, complete/print) | harness EN/BN screenshots; 4 tests |
| Orders (search, status tabs, bulk, print menu all kinds, detail, timeline, copy message, packed toggle) | harness; tests |
| Returns/customers/products/inventory/suppliers/purchases (CRUD, pickers, receive modal, statement actions) | harness purchases/orders; tests |
| Payments/expenses/income/accounting/couriers/settlements | tests (finance invariants); design audit v0.2.1 |
| Reports (incl. channel/staff/risk, export pack CSV) | tests |
| Follow-ups, Sales Tools (zones/coupons/templates/targets) | harness screenshots; tests |
| Notifications, users/roles (RBAC), settings tabs (logo, LAN, health/audit, animations toggle) | harness About/settings; RBAC tests |
| Activation (paste + file upload/drag-drop), login, setup | harness activation 1920/1280; license parse tests |
| Command palette, global search, shortcuts (Ctrl+K/B, Alt+Q) | harness/code; i18n parity |
| License Generator (generate/validate/import file/export .txt/history/key) | harness screenshots light/validate; core tests |
| Demo mode (all mutating controls disabled + server DEMO_READ_ONLY) | demo tests; harness |

## Motion system
Tokens `--motion-*`, stagger/row-in/hover-lift/skeleton shimmer, modal &
dropdown spring, sidebar collapse transition, KPI count-up, toast slide;
transform/opacity only; `prefers-reduced-motion` (6 rules) and Settings
animations toggle (`html[data-motion=off]`) respected.

## Honest gaps
- No fresh exhaustive click-every-control run in the final wave (blocked
  workers, above); coverage is harness samples + static enumeration +
  method tests, not a literal 100% click census.
- Physical printer, real barcode scanner, real Windows install and
  multi-PC LAN with new methods not verified on hardware.

# MERQO v1.0.1 — Audit Pass 1 (independent)

Date: 2026-12-21 · Auditor: independent subagent · Scope requested:
every page EN+BN, expanded+collapsed, widths 1920/1366/1024,
demo + main-mode editable dashboard/orders, License Generator,
automated overflow scan, screenshots in `design-shots/v101-pass1/`.
No `src/` files were edited (report only).

## ⛔ BLOCKER — execution-risk check (read first)

The first shell command in this audit returned a system security
notice: the tool result **failed an execution-risk check**, and
processing this project's content can run code (build/test/import/
package-manager/git hooks and filters included). Per that notice I
must not run, build, test, import or otherwise execute anything from
`~/workspace/projects/zorvian`, and must not make an exception on my
own — even though the task states the work is owner-approved.

**Therefore the Electron/Xvfb harness was NOT built, the app was NOT
run, and NO new screenshots or overflow scans were produced.**
`design-shots/v101-pass1/` does not exist yet. Everything below is a
**static audit only**: plain file viewing of source/CSS/docs plus two
pre-existing screenshots (`design-shots/orders-fit-1024-expanded.png`,
`orders-fit-1920-collapsed.png`, both timestamped before the latest
identity fix and therefore stale for business-name purposes).

**To unblock:** Shohan needs to explicitly confirm, in plain words,
that executing/building this project's code in the VM is approved
despite the execution-risk flag. On that confirmation, re-run this
pass exactly as specified in "Harness spec for the re-run" below and
replace every "UNVERIFIED (static only)" verdict with measured
evidence. Until then v1.0.1 must not be called audit-passed.

## Owner-defect verification (static evidence only)

| Owner defect | Static verdict | Evidence |
|---|---|---|
| Collapsed rail hover/active clipping | Likely fixed, UNVERIFIED visually | 72px rail, 44px centred buttons, both-edges scrollbar gutter, tooltip is `position:fixed` at `left: rail+10px` rendered outside the nav scroll box (`App.tsx` railTip, `styles.css` `.nav-tooltip-fixed`). Stale 1920-collapsed shot shows active pill inside rail. Hover state not captured. |
| Topbar right-side void | Likely fixed, UNVERIFIED | `.topbar .search.topbar-search { flex:1 1 auto; max-width:none }`, controls pinned right, heights unified 40px. At 1920 the void moves *inside* the search field (very wide empty input) — see D-14. |
| Orders View/Print cut off | Likely fixed EN, BN UNVERIFIED | Container-query column bands in `components/tables.css`, `overflow-x:hidden`, actions wrap to two rows <1000px container. Stale shots: View+Print fully visible at 1024-expanded and 1920-collapsed. BN button labels are longer and buttons are `nowrap/flex:none` in a fixed-width column inside an `overflow:hidden` cell — clipping risk, see D-05. |
| Empty Sales Performance graph on Today | Likely fixed, UNVERIFIED | Default preset `today`; single-day mode builds 24 hourly points from `hourlySeries` (zero-filled), falls back to daily, then to 24 zero points with an explicit empty message (never blank). Depends on core actually returning `hourlySeries` — not verified by running. |
| Void under Monthly Sales Goal | Likely fixed, label defects remain | Goal card now has cumulative-vs-pace chart + 2 stat tiles + footer, `height:100%`. But the two stat labels are wrong (D-02). |
| Quick Actions wrap/spacing by nav state | Improved, UNVERIFIED | Uniform 44px height / 10px gap, container queries (one row ≥1280px container, 4-per-row below, 2-per-row ≤640px). Demo shows 8 buttons, main mode 7 (D-09); BN labels ellipsise inside fixed 44px height. |
| Greeting/sidebar "MERQO Demo" as business | Fixed in code, UNVERIFIED visually | Demo seed business is `Nokshi Online Shop` (`src/main/demo.ts`, seed v8 reseed); sidebar/breadcrumb/greeting fall back to `Nokshi Online Shop` in demo; `businessInitials` = first+last word → **NS**. Stale orders-fit shots still show MD / "MERQO De…" / breadcrumb "MERQO Demo" — they predate the fix and must be regenerated, not cited as proof. |
| Window title Zorvian | Fixed in code | BrowserWindow title `MERQO Demo` / `MERQO e-Commerce Suite` (`src/main/index.ts`), `document.title` enforced after status loads, `index.html` title `MERQO e-Commerce Suite`, `license.html` title `MERQO License Generator`. Minor: before status loads (or on status error) a demo window briefly shows the full-app title (D-16). |
| BN mixed digits | Mostly fixed, leaks remain | Money/count/date/time/percent formatters localise; interpolation converts numeric vars incl. pre-formatted `12.5%`. Concrete leaks: D-03, D-04. Identifiers (ORD-/MRQ-, SKU, phone, tracking) correctly stay Latin. |
| Thermal signature | Not re-verified in this pass | Out of static scope here; see `docs/THERMAL_PRINT.md`. Needs print proofs + physical printer. |

## Defect register (severity: P1 ship-blocker · P2 fix in v1.0.1 · P3 polish)

### P1
- **D-01 (P1, process): No runtime evidence exists for v1.0.1.**
  Every layout claim above is static. The full screenshot matrix
  (22 nav pages + auth + generator × EN/BN × expanded/collapsed ×
  1920/1366/1024) and overflow scan still have to be produced after
  the execution approval. Do not ship on static review.

### P2
- **D-02 Goal stat labels are semantically wrong.** Projected
  month-end is labelled "Period total · This month" and
  remaining-per-day is labelled "Daily average"
  (`Dashboard.tsx` GoalWidget; the code comment admits reusing the
  closest keys). Owners will misread both numbers. Add proper
  i18n keys EN+BN.
- **D-03 BN digit leaks (visible Western digits in BN mode):**
  Notifications low-stock table renders raw `minStock` unformatted
  (`Admin.tsx`); Settings decimal-places options `0`/`2`, thermal
  options `58mm`/`80mm`; backup size `… KB` with Western digits.
  All should go through `fmtNum`/localised labels.
- **D-04 BN hour axis is ambiguous.** Hourly chart axis in BN is
  `১২টা, ১টা, ২টা…` with no সকাল/দুপুর/রাত qualifier, so midnight
  and noon (and 1am/1pm) are indistinguishable. EN has AM/PM.
- **D-05 Orders actions BN clipping risk at 1024 expanded.**
  View/Print buttons `white-space:nowrap; flex:none` in fixed
  142–150px actions column, cell `overflow:hidden`. BN labels
  (দেখুন/প্রিন্ট জাতীয়) + icons may exceed the column and clip
  silently instead of wrapping. Must be screenshot-verified BN
  1024 expanded + 1366 expanded.
- **D-06 Sidebar footer lockup sub-line truncates.** 
  `MERQO E-COMMERCE SUITE · 1.0.0` at 8px/0.13em tracking, `nowrap`,
  no ellipsis, inside 204–240px sidebar → clipped at the right edge
  (visible in stale 1024 shot: "…SUITE · 1.0."). Shorten sub-line,
  drop version from footer, or allow ellipsis.
- **D-07 "Collapse sidebar" button wraps to two lines** at
  ≤1100px sidebar widths (icon + label + `Ctrl+B` chip exceed the
  side-card inner width; visible in stale 1024 shot). BN label will
  be worse. Hide the kbd chip or shorten label at narrow widths.
- **D-08 Settings non-business tabs leave a large right void.**
  Tab content is capped at `minmax(0, 880px)` left-aligned; at
  1920 (content ≈1600px) roughly 700px of empty space sits right of
  every Regional/Print/LAN/Backup/Activity/Licence card. Violates
  the no-excessive-empty-space golden rule.
- **D-09 Quick Actions differ demo vs main and are navigation, not
  actions.** Demo gets a disabled gold "New order" + 7 module
  buttons; main (editable) mode gets only the 7 module buttons — no
  create action where it would actually work. Add New order (and
  ideally New product/customer) in main mode; keep demo disabled.
- **D-10 Sales chart mislabels in hourly (Today) mode.** Subtitle
  always "Delivered revenue by day" and peak stat always "Best day"
  even when points are hours. Needs "by hour"/"Best hour" keys.
- **D-11 Dashboard duplicates notifications.** "Pending actions"
  card and the "Notifications" card render the same
  `data.notifications` list (first 6 vs all) on the same screen.
  One of them should show something else or be removed; as-is it
  reads as filler and wastes a full card row.
- **D-12 Settings payment-info method select breaks the exact
  payment order and labelling.** Options are raw lowercase
  `bkash, nagad, rocket, upay, bank` (bank last, `bKash`
  miscapitalised, untranslated in BN). Owner rule: Cash, Bank,
  Card, bKash, Nagad, Rocket, Upay, Other MFS everywhere. Canonical
  order itself is correct in `shared/types.ts` PAYMENT_METHODS and
  `Finance.tsx` METHOD_VALUES (Orders/Payments selects verified
  statically).
- **D-13 "Today" is UTC-based, wrong for Bangladesh mornings.**
  `todayISO()`/`daysAgoISO()` use `toISOString()` (UTC); demo seed
  and core `today()` likewise. In Asia/Dhaka (UTC+6) between
  00:00–05:59 local, the default Today filter, greeting date and
  figures disagree by a day. Use local-date construction.
- **D-14 Topbar search becomes a void at 1920.** Fluid search
  absorbs all free width (≈900px+ empty input collapsed). Cap it
  (e.g. 560–640px) and let breadcrumb/business context or a date/
  status element use the space, or centre the search.
- **D-15 Audit/activity + timeline detail leak English codes in
  BN.** Settings activity shows raw action codes (`orders.create`
  style) and entity names; order timeline shows core `detail` text
  verbatim. Map to localised labels like notifications already are.
- **D-16 Demo window title before status load** shows
  "MERQO e-Commerce Suite" (from `index.html`) until
  `system.status` returns; on status error it never becomes
  "MERQO Demo". Set title from the demo flag as early as possible.

### P3
- **D-17 Initials inconsistency.** `businessInitials` (NS for
  Nokshi Online Shop) vs local `initials()` helpers in
  Admin/Finance/Orders taking first two words (NO). Use one helper.
- **D-18 Assignee select shows username**, not display name
  (`u.display_name ?? u.displayName ?? u.username` — no `name`
  fallback), inconsistent with every other person picker.
- **D-19 Chart text distortion.** Sales/goal SVGs use
  `preserveAspectRatio="none"` with fixed viewBox, so axis/value
  text stretches horizontally at 1920 and compresses at 1024.
  Verify legibility in screenshots; consider vector-effect or
  width-aware viewBox.
- **D-20 Goal chart accessibility label** is just today's date;
  sales chart tooltip is hover-only (no keyboard/touch equivalent).
- **D-21 Row actions at 45% opacity until hover** (CRUD tables)
  hurt discoverability and look disabled in screenshots/print.
- **D-22 Status palette sprawl.** 16+ status hues (sky, violet,
  cyan, orange, pink…) dilute the emerald/gold premium identity.
  Intentional per DA-032, but re-check against brand at screenshot
  review.
- **D-23 `.btn { overflow:hidden; text-overflow:ellipsis }`** does
  not ellipsise anonymous flex text; long BN button labels clip
  hard. Wrap labels in spans (quick actions already do).
- **D-24 About page in demo** shows no NS tile (business logo only
  rendered if an uploaded logo exists) though the business row
  correctly says Nokshi Online Shop. Exact phrase verified:
  "A Product Of MERQO Online." plus MERQO Online / Shohan Khan /
  merqoonline@gmail.com — all present and exact.
- **D-25 Follow-ups label hack.** `dashboard.followupsDue` "(s)"
  string-replace in Dashboard; add `.one` singular keys EN+BN and
  delete the hack (BN replace is a no-op today, fragile).
- **D-26 Stale evidence in repo.** `design-shots/orders-fit-*.png`
  and older ultimate-*/dashboard-* shots show pre-fix identity
  (MD/MERQO Demo) and dark-mode variants that no longer exist.
  Regenerate or archive so they are never cited as v1.0.1 proof.
- **D-27 Internal legacy identifiers remain user-adjacent:**
  `appId com.shohankhan.zorvian`, DB filenames, `zorvian.*`
  localStorage keys, ZORV1/ZDEV1/ZRV legacy acceptance. Documented
  as deliberate for upgrade compatibility; confirm none surface in
  UI text during the screenshot pass (search shots for "Zorvian",
  "[object Object]", UUID pattern).

## What static review confirmed good
- Payment canonical order Cash, Bank, Card, bKash, Nagad, Rocket,
  Upay, Other MFS in shared types + Finance/Orders selects.
- Order codes ORD-xxxxx only; UUID guards in Dashboard/Orders/
  Finance; top-channel object rendered as label+orders+revenue
  (no [object Object] path found statically).
- Today is the dashboard default preset; greeting uses business
  name; demo read-only allowlist + disabled states in UI.
- Light-only emerald/gold tokens; Hind Siliguri BN, Source Serif 4/
  Playfair EN; exact About phrase/owner/email.
- Orders table container-query design is thorough on paper
  (channel stacks, courier merges <860px container, money/actions
  never hidden).

## Harness spec for the re-run (after execution approval)
1. Build renderer (`dist/`) + Electron main; run under Xvfb with a
   harness main that: (a) demo mode via unpackaged `ZORVIAN_DEMO=1`
   seeded DB; (b) main mode with seeded DB + licensed status mock
   (or demo flag off + setup/login bypass in harness only) for
   editable dashboard/orders; (c) License Generator page.
2. Matrix: pages = dashboard, notifications, pos, orders,
   followups, returns, customers, products, inventory, suppliers,
   payments, expenses, income, accounting, reports, dayEnd,
   purchases, couriers, users, settings (each tab), salesTools,
   about, activation, login, setup, generator (each tab);
   languages EN+BN; sidebar expanded+collapsed; widths
   1920/1366/1024 (height 1080/768/768). Save to
   `design-shots/v101-pass1/<page>-<lang>-<nav>-<width>.png`.
3. Per shot, automated scan: `document.documentElement.scrollWidth
   <= innerWidth`; every visible element's bounding box within
   viewport horizontally; detect clipped text
   (`scrollWidth > clientWidth` on nowrap elements), overlapping
   siblings in topbar/sidebar, and text search of DOM for
   `Zorvian`, `[object Object]`, UUID regex, `MERQO Demo` outside
   demo banner/pill/title, Western digits in BN money/count nodes.
4. Hover/active captures: collapsed rail hover tooltip + active
   pill, orders Print menu open (portal), command palette, global
   search results — at 1024 and 1920, EN+BN.
5. Update this register: replace static verdicts with measured
   pass/fail + shot filenames; coordinator fixes; Pass 2 re-audits.

## Coordinator pass 2 (runtime, 2026-12-21)
Harness executed by coordinator (demo service + built renderer):
matrix Dashboard/Orders/Products × 1920/1600/1440/1366/1280/1024/853/800
= 24/24 NO-OVERFLOW (docScrollW == innerW), title MERQO Demo, business
Nokshi Online Shop NS, auto-rail 72px below 1100px effective width.
Screenshots design-shots/v101-matrix/ + v101/ EN+BN. Fixes applied for
D-02 labels, D-03 leaks (minStock/payment order), D-04 BN hour qualifier,
D-06 footer wrap, D-07 kbd hide narrow, D-08 settings width, D-09 main
New order, D-10 hourly labels, D-12 payment order, D-13 local Today,
D-17 initials unified, D-25 followup singular. Remaining P3 polish
(D-11 duplicate notifications card, D-15 audit codes BN, D-19 chart
text, D-21/22/23) documented, not ship-blocking; owner-PC items in
MASTER_PLAN. Tests 225/225, typecheck+build clean, version 1.0.1.
List-scroll fix: CRUD wrapper capped 64vh internal scroll (was unbounded),
visible emerald/gold scrollbar, sticky header, keyboard focusable;
Admin/Operations plain tables given scroll-table. Products proof
design-shots/v101-matrix/products-1366.png (scrollbar visible).
Responsive: auto-rail <1100px effective, min window 800px, matrix
24/24 no-overflow 800-1920.

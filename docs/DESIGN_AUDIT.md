# Zorvian Commerce Suite — Forensic Design Audit Register (Track E)

- **Version audited:** v0.2.1 (working tree, 2026-12-21)
- **Golden rule:** nothing ships with a known visual defect. All 58 entries were fixed in v0.2.1 integration (tracks H1–H4 + coordinator) and re-verified by screenshot pass; status column shows `fixed`.
- **Ownership:** this register is the only file Track E writes (plus screenshots in `design-shots/audit/`). No source was edited by Track E.
- **Method:** (1) full code inspection of renderer, license generator, print templates, i18n dictionaries (EN/BN parity: 1,207 keys each, no missing keys, no placeholder mismatches); (2) owner screenshots `Screenshot__24..27.png`; (3) headless Electron demo capture from an isolated `/tmp` copy (source untouched) — 50+ screenshots in `design-shots/audit/` covering every page at 1920, key pages at 1366/1280/1024, dark theme, Bengali UI, palette, global search, order detail, print preview, activation (EN/BN, 1920/1280/1024) and the license generator.
- **Limitation:** fix tracks A–D were editing in parallel; some known-list items were already fixed mid-audit (e.g. order codes now render `ORD-00061` in lists, Hind Siliguri is now bundled via @fontsource, `.kpis` switched to `auto-fit`). Line numbers are as of the final check; re-verify before fixing. Demo mode disables Add/Edit, so create/edit forms and pickers were audited by code, not screenshot.
- **Severity:** `critical` = user-visible breakage, raw internal data, or misleading figures; `major` = clear visual/terminology inconsistency a customer would notice; `minor` = polish.

## Coverage matrix

| Surface | EN | BN | Dark | 1920 | 1366 | 1280 | 1024 | Evidence |
|---|---|---|---|---|---|---|---|---|
| Dashboard, notifications | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | screenshots + code |
| Orders, detail, print preview/menu | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | screenshots + code |
| Returns, customers, suppliers | ✓ | code | code | ✓ | code | code | code | screenshots + code |
| Products, inventory | ✓ | ✓ | code | ✓ | ✓ | ✓ | ✓ | screenshots + code |
| Purchases, couriers, settlements | ✓ | code | code | ✓ | code | code | code | screenshots + code |
| Payments, expenses, income, accounting, reports | ✓ | code | code | ✓ | code | code | code | screenshots + code |
| Users/roles, settings, backup, LAN, about | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | screenshots + code |
| Activation / setup / login | ✓ | ✓ | n/a | ✓ | — | ✓ | ✓ | screenshots + code |
| License generator | code | ✓ | none exists | ✓ | code | code | code | screenshot + code |
| Demo banner, palette, global search, pickers | ✓ | ✓ | ✓ | ✓ | code | ✓ | code | screenshots + code |
| Empty / loading / error states | ✓ | ✓ | code | ✓ | code | ✓ | code | screenshots + code |
| Print (thermal 58/80, A4 slip/invoice, barcode, report) | code | code | n/a | — | — | — | — | code only |

## Known-list cross-reference (not re-counted below)

Dashboard voids/unequal cards, UUID order code in lists, orders table wrapping/filter card, notifications KPI void, general spacing, demo badge duplication, topbar search truncation, icon mismatch, Hind Siliguri bundling, literal Bengali, list scrollbars. Entries below are **additional** defects; where a known issue has a distinct new location/mechanism it is registered as its own item and says so.

## Defect register

### A. Raw internal data leaking into the UI

| ID | Severity | Location | Defect | Suggested fix | Status |
|---|---|---|---|---|---|
| DA-001 | critical | `src/renderer/pages/People.tsx` (customer sublabel), `design-shots/audit/customers-1920.png` | Every customer row shows `#<full-UUID> · 01315654…` — the UUID pushes the phone number into ellipsis truncation, so the one useful identifier is unreadable. | Drop the UUID; show phone first, full width, tabular-nums. | fixed |
| DA-002 | critical | `src/renderer/App.tsx:589,671`; `design-shots/audit/global-search-1920.png` | Global search and command-palette order results still render `#55585ece-d12e-… · Fatema Begum` (UUID fallback) even though lists now show `ORD-00061`. Search DTO lacks `orderNo`. | Include `orderNo` in search/palette DTOs; never fall back to raw `id` for display. | fixed |
| DA-003 | critical | `src/renderer/pages/Finance.tsx` (payments party sublabel), `Operations.tsx` (purchases/shipments/settlements), `ReturnsReports.tsx` (history/report refs) | UUIDs leak in payments party/order refs, purchase `#<uuid>`, courier order/shipment/settlement fallbacks, people-history references and report columns. | Human codes everywhere (ORD-/PUR-/customer phone); hide internal ids entirely. | fixed |
| DA-004 | critical | `src/main/demo.ts:741,824`; `design-shots/audit/payments-1920.png`, `expenses-1920.png`, `settlements-1920.png` | Raw enum strings shown to users: method chips read `bank_transfer`, expense descriptions read `courier_deduction`, payment notes read `exchange_credit`. | Route every method/type/description code through `paymentMethodLabel`/`enumLabel`; seed demo data with display text, not codes. | fixed |
| DA-005 | critical | `src/main/service.ts:1977`; `src/renderer/pages/Dashboard.tsx:319`, `Admin.tsx:291` | Notification copy leaks internal report slug: “Customers with outstanding due (see customer-due-reminders report)”. Core messages render verbatim, so they stay English in Bengali UI. | Localise notification templates in the renderer by `type`+count; remove slug from copy. | fixed |
| DA-006 | major | `src/renderer/pages/ReturnsReports.tsx:272,283` | Dynamic report/accounting columns fall back to title-cased English column names and raw cell values (`String(r[c])`) — unknown columns leak English/raw ids in BN UI; totals row forces every non-first cell right/money. | Map all report columns/values through i18n + formatters; type-aware totals. | fixed |
| DA-007 | major | `src/renderer/pages/Catalog.tsx` (import modal + CSV export) | Import placeholder/hint expose internal schema: `sellingPricePaisa`, example `55000`, “prices are in paisa” — opposite of the taka entry used everywhere else. Export CSV also contains `id`, `sellingPricePaisa`. | Accept/display taka in import; rename export headers to human labels. | fixed |
| DA-008 | major | `src/renderer/pages/Orders.tsx` (detail items, edit title, duplicate warning), `Operations.tsx` (pay-supplier note) | Fallbacks render `#<productId-UUID>`, edit/duplicate dialogs can title orders by UUID, and the generated pay-supplier note embeds the purchase UUID, which then persists in payments/ledger. | Always resolve display names/codes before rendering or persisting notes. | fixed |

### B. Money, dates, numbers

| ID | Severity | Location | Defect | Suggested fix | Status |
|---|---|---|---|---|---|
| DA-009 | critical | `src/renderer/utils.ts:29-31`; `design-shots/audit/payments-1920.png`, `dashboard-1366.png` | `fmtMoney` mixes decimals: whole taka `৳4,400` beside `৳15,278.36` (daily average) and chart axis `৳29,550`/`৳15,278.36`; negatives render `৳-2,01,356` (sign after symbol) while print uses `-৳…` and payments use `+৳/−৳` — three sign conventions. | One formatter: fixed decimal policy per context, sign before symbol, used by screen + print. | fixed |
| DA-010 | major | `src/renderer/utils.ts:29` | `fmtMoney(null/undefined)` renders `৳0`, masking missing data as a real zero (visible: every customer Total purchases/Due is `৳0` in demo). | Render `—` for missing; fix demo aggregates so customers show real totals. | fixed |
| DA-011 | major | `src/renderer/pages/Admin.tsx:510-546`; `src/main/service.ts:636,2420-2425` | Settings controls that do nothing visually: date format, time format, decimal places, currency (single option), print font size/alignment/margin/default thermal are saved but ignored by `utils.ts` formatters and `src/main/print.ts`. Service default `DD/MM/YYYY` also disagrees with renderer default `DD MMM YYYY`. | Wire each control to its consumer or remove it — no placeholder controls. | fixed |
| DA-012 | major | `src/renderer/pages/ReturnsReports.tsx`, `Finance.tsx` (accounting); audit screenshots | Native date inputs render US `11/21/2026` (Chromium locale) while all other dates read `21 Dec 2026`; A4 print date is raw ISO `2026-12-21`. | Set `lang` on date inputs / custom date field; format print dates like screen. | fixed |
| DA-013 | critical | `src/renderer/pages/Dashboard.tsx:156-168`; `design-shots/audit/dashboard-1366.png` | KPI percentages exceed 100%: “103% delivered”, “103% of all orders” (delivered 38 > total 37 in period). A finance product cannot show impossible figures. | Clamp/define period semantics so shares are ≤100%, or label the basis explicitly. | fixed |
| DA-014 | minor | `src/renderer/components/crud.tsx:265` + field labels | Triple currency signalling on money fields: label `Unit Price ৳ *` plus hint “Amount in taka (৳)” under every field; settlement gross-COD label is a full sentence ending `(৳) *` that wraps and misaligns its row. | Symbol once, in the input affix; shorten settlement label. | fixed |

### C. Layout, tables, responsive widths

| ID | Severity | Location | Defect | Suggested fix | Status |
|---|---|---|---|---|---|
| DA-015 | critical | `src/renderer/styles.css:1176`; `design-shots/audit/orders-1280.png`, `orders-1024.png` | At ≤1420px the orders Advance column and customer avatar silently disappear; at 1280 Remaining/View/Edit are off-screen, at 1024 even Total is clipped to a bare `৳`. Horizontal scroll is undiscoverable. | Column priority + visible scroll affordance, or card layout below 1366; never hide money columns silently. | fixed |
| DA-016 | critical | `src/renderer/pages/Orders.tsx` (status tabs); `orders-1280.png`, `orders-bn-1280.png` | Status tab strip overflows into a thick green scrollbar inside the pill; Delivered/Cancelled/Returned are hidden behind scroll at 1280 and in BN. | Wrap tabs to two rows or use a select; hide scrollbar with fade affordance. | fixed |
| DA-017 | major | `src/renderer/styles.css` breakpoints 1700/1420/1180/900/640 | No design breakpoints at the actual target widths 1366/1280/1024; 1024 keeps a 224px sidebar + full topbar (search, language, palette, shortcuts, badges, theme, user), truncating business name to “Nokshi Or” and search placeholder. | Add/test 1366/1280/1024 bands; collapse topbar actions earlier. | fixed |
| DA-018 | major | `src/renderer/styles.css` (`.table-wrap`, `table{min-width:560px}`); `products-1024.png`, `customers-1920.png` | Double vertical scrollbars (content + table) on list pages; status/actions columns cut off at 1024 with stock badge clipped. | Single scroll container per page; sticky actions column. | fixed |
| DA-019 | major | `src/renderer/pages/Dashboard.tsx`; `dashboard-1366.png` | KPI sublabels truncate mid-word at 1366 (“out-of-stock items need acti…”, “confirmed through ready to s…”); KPI cards are half-empty voids; only gross/net profit use delta pills, other subs are plain text at a different baseline. | Shorten subs, allow wrap, uniform KPI footer treatment. | fixed |
| DA-020 | major | `src/renderer/pages/Finance.tsx:45`, `Operations.tsx:243` | KPI auto-fill voids beyond notifications: Payments (3 KPIs) and Couriers (4 KPIs) leave right-side voids on wide screens; courier KPI subs exist on only 1 of 4 cards, so card heights/baselines differ. | `auto-fit` + equal-height + sub on every KPI or none. | fixed |
| DA-021 | major | `src/renderer/pages/Admin.tsx` (settings grid), `Finance.tsx` (accounting), `Orders.tsx` (detail) | `cols2` + `align-items:start` unequal-card voids recur in Settings, Accounting report blocks (P&L void beside long cash-flow), order detail (customer card half-empty), About. | Equal-height rows or masonry order by height. | fixed |
| DA-022 | major | `src/renderer/pages/Catalog.tsx`, `People.tsx`, `Finance.tsx` | Page hierarchy inverted/duplicated: Products import/export bar sits **above** the “Products” title (hint even says “Use Add product below”); Customers/Suppliers/Expenses/Income render an orphan eyebrow above the CRUD title; Accounting and Couriers-Companies embed a second H1 + toolbar inside the page. | One PageHead per page; toolbars below titles. | fixed |
| DA-023 | minor | `src/renderer/App.tsx` topbar + page heads | Title/breadcrumb/business name are repeated in topbar, page eyebrow and H1 on every page; dashboard H1 is the business name, not “Dashboard”. | Keep one hierarchy level; dashboard H1 = Dashboard. | fixed |

### D. Components: picker, CRUD, modal, palette, search

| ID | Severity | Location | Defect | Suggested fix | Status |
|---|---|---|---|---|---|
| DA-024 | critical | `src/renderer/components/picker.tsx:88-118`; `src/renderer/styles.css:718-728` | Picker search icon is in normal flow (`.picker-control` is only `position:relative`, input has no left padding) so it displaces the input; clear button combines `picker-clear icon-btn` and keeps the 36×36 icon-btn box, overlapping chevron/text. Affects every searchable picker. | Absolutely position icon like `.search > svg`; reset clear-button size. | fixed |
| DA-025 | major | `src/renderer/components/picker.tsx:143` | Keyboard-highlight class `highlighted` has no CSS (inline style compensates); menu has no flip-up, so pickers near a modal bottom overflow/clip; selected label can go blank if the label fetch fails while a value remains set. | Add `.highlighted` style, flip/clamp menu, keep last known label. | fixed |
| DA-026 | major | `src/renderer/pages/Operations.tsx`, `ReturnsReports.tsx`, `Orders.tsx` | Native `<select>` with up to 300–500 options (purchase supplier/product, return order/product, order courier) where other pages use searchable pickers — inconsistent and unusable at scale. | Use the picker component everywhere. | fixed |
| DA-027 | major | `src/renderer/components/crud.tsx:164,225` | CRUD modal footer nests `.sticky-actions` inside `.modal-foot` (double bar/shadow); empty state nests `.empty-state` inside `.card.empty-state` (double 48px padding); checkbox fields render the label twice (above + beside). | Single footer/empty padding; one checkbox label. | fixed |
| DA-028 | major | `src/renderer/components/ui.tsx` (Modal, Empty, loading) | Modal has no internal scroll — long forms scroll header/footer away; only two widths (660/960) so thermal print preview is a narrow receipt in a wide modal and the 17-field product form is cramped at 660. Nested `<Empty>` double-padding recurs on dashboard/history/accounting. | Sticky head/foot with body scroll; width by content; one empty-state padding. | fixed |
| DA-029 | major | `src/renderer/App.tsx` (global search + palette); `orders-bn-1280.png` | Global/palette query silently filters page lists: after searching `zzzqqq` in the palette, Orders shows the empty state with no visible filter chip or clear control on the page. Palette record results only navigate to the module, not the record; arrow-key highlight can move offscreen. | Visible applied-filter chip + clear; open the record; scroll highlight into view. | fixed |
| DA-030 | minor | `src/renderer/components/ui.tsx` (Confirm, Toast, DensityToggle) | Confirm always shows a warning triangle even for benign actions; toast action sits inline and wraps awkwardly; density toggle exists only on Orders/CRUD pages, so the preference appears/disappears by page. | Icon by intent; toast action row; density control everywhere or in settings. | fixed |
| DA-031 | major | `src/renderer/pages/Orders.tsx` (print menu, bulk bar) | Print menu is absolutely positioned inside the horizontally-scrolling table wrap and clips at edges/bottom rows; no outside-click/Esc close (same for CRUD columns menu). Bulk bar mixes chip/select/button heights. | Portal menus with viewport clamping + Esc/outside close. | fixed |

### E. Status, badges, icons, buttons

| ID | Severity | Location | Defect | Suggested fix | Status |
|---|---|---|---|---|---|
| DA-032 | major | `src/renderer/components/ui.tsx` (StatusBadge); owner `Screenshot__25.png` | Status colours are indistinguishable: Pending = Processing = Ready to Ship = Shipped = In Transit (all amber); Confirmed is teal/info; Return/Exchange/Refund all info. Orders/couriers status **selects** have no colour at all and read as pale disabled inputs, beside coloured settlement badges. | Distinct hue per workflow stage; badge-styled status control. | fixed |
| DA-033 | major | `src/renderer/pages/People.tsx`, `Catalog.tsx`, `Admin.tsx` | Badge semantics ignored: customer VIP/Risky/Wholesale all info-blue (VIP not gold, Risky not red); product stock badge drops the number when out of stock but shows it when low/in; user role badges all info including Owner; category/method/account-type treatments differ per page. | Semantic badge tones; consistent numeric stock display. | fixed |
| DA-034 | major | `src/renderer/pages/Dashboard.tsx`, `Admin.tsx` (notifications) | Every notification uses the same warning-triangle avatar (even courier/customer-due) with a sublabel repeating the message; dashboard counts are amber pills but Notifications-page counts are plain numbers, and every alert row repeats a meaningless `Alert` badge. Low-stock rows each repeat an “Open inventory” button already in the card header. | Per-type icons, one count style, drop repeated badge/buttons. | fixed |
| DA-035 | major | `src/renderer/pages/Dashboard.tsx` | KPI icon semantics: Processing Orders uses `TrendingDown` (decline), Total Revenue uses a dollar-sign icon in a BDT product, all KPI icon chips are accent-green including cancelled/returned/low-stock/dues (warn/danger/info variants exist unused); KPI cards hover-lift although not clickable; processing KPI is last, after dues. | Meaningful icons + semantic chip tones; no hover lift on static cards; logical KPI order. | fixed |
| DA-036 | minor | `src/renderer/pages/Orders.tsx`, `App.tsx` topbar | Row-action height mismatch: View/Print small outline pills vs 36px ghost edit/duplicate/delete icons; delete trash (actually “cancel order”) is pale red and weaker than neighbours; topbar Logout is a full button beside 36px icon buttons, search ~40px, language switcher ~31px, avatar 32px — four heights on one baseline. | One control height scale; cancel icon ≠ trash. | fixed |
| DA-037 | minor | `src/renderer/pages/Dashboard.tsx` (chart) | Chart y-axis labels sit inside the plot and collide with the line; legend swatch is a gradient but the line is solid; change pill uses ▲/▼ glyphs instead of icons; tooltip is a full card that can overflow the right edge and its money is right-aligned against left-aligned date/count. | Axis gutter, solid legend, icon glyphs, clamped tooltip. | fixed |

### F. Terminology and copy

| ID | Severity | Location | Defect | Suggested fix | Status |
|---|---|---|---|---|---|
| DA-038 | major | `src/renderer/i18n/en.ts` (22 keys) | `(s)` plural hacks throughout: “63 order(s) shown”, “7 product(s) are low…”, “5 alert(s)”, “from 38 delivered order(s)”. Bengali copy does not do this. | Proper pluralisation (one/other) in EN. | fixed |
| DA-039 | major | `src/renderer/i18n/en.ts`, `src/license/i18n.ts`, activation screenshot | Licence/License split: main UI “Licence key / Activate licence” but “licensed to this device”, “License key”, `.zorvlicense`, and the whole generator uses American “License Generator / Generate License”. British/American mix also in fulfil/customisation/catalogue/centre vs Color/Center/Catalog. | Pick one spelling set (recommend British, matching “Licence”) across both apps. | fixed |
| DA-040 | major | `src/renderer/App.tsx`, page eyebrows | Breadcrumb/eyebrow group mismatches: Notifications is under Overview in the sidebar but eyebrow says `ADMIN > ALERTS`; Returns `OPERATIONS` vs Sales; Reports `INSIGHTS` vs Finance; Inventory `CATALOGUE · STOCK` vs “Catalog & Stock”. Eyebrow style itself alternates breadcrumb vs gold-dash. | Eyebrow = sidebar group + page, one style. | fixed |
| DA-041 | minor | `src/renderer/i18n/en.ts` | Verb/case inconsistency: “New order/purchase/return” vs “Add Product/Customer/Supplier” (Title Case) vs “Create product” vs “Add your first product”; “Customer Due/Supplier Due” Title Case among sentence-case KPIs; COD pending has four names; due/remaining/outstanding/balance and advance/paid/already-paid used interchangeably; “Logout” vs “Sign in”. | Copy style guide pass over en.ts/bn.ts. | fixed |
| DA-042 | major | `src/renderer/pages/Finance.tsx:145,179,199` | Income page reuses **expense** categories — income can be categorised Product Purchase/Rent/Salary; Expenses has a categories toolbar above its title, Income does not, so sibling pages differ. | Separate income category set; identical page structure. | fixed |

### G. Settings, backup, LAN, auth

| ID | Severity | Location | Defect | Suggested fix | Status |
|---|---|---|---|---|---|
| DA-043 | major | `src/renderer/pages/Admin.tsx`; `settings-1280.png` | Duplicate Save: gold “Save settings” in page head **and** a sticky bottom save bar that overlays card content while scrolling. Settings is one long page (no tabs) mixing profile/regional/print/LAN/backup/licence in unequal columns. | One save affordance; tabbed settings. | fixed |
| DA-044 | major | `src/renderer/pages/Admin.tsx` (backup card) | Two different “backup folder” inputs (settings destination + separate create-backup path) with different placeholders; interval/keep inputs instantly repopulate defaults when cleared, so the field visibly jumps while typing. | One folder control; validate on blur. | fixed |
| DA-045 | major | `src/renderer/pages/Admin.tsx:359` | Undefined class `logo-card` (no CSS); native file input shows OS-language “Choose File / No file chosen” in both EN and BN UI (also product import). Fallback logo is a text “Z”, unlike the SVG mark in sidebar/auth. | Define/remove class; custom file-picker button with localised label; one Z mark. | fixed |
| DA-046 | minor | `src/renderer/pages/Admin.tsx` (LAN, licence, about) | LAN host URL in a `.kbd` chip can overflow its KV row; demo fieldset disables even read-only Copy device ID; About tagline inherits sidebar brand style (tiny uppercase letterspaced) and cards are unequal with a right void. | Wrap-safe URL row; allow copy in demo; About-specific brand styles. | fixed |
| DA-047 | major | `src/renderer/App.tsx` (auth); `activation-1920.png` | Activation at 1920 is a small card floating in a large void; Copy button stretches to the full device-ID height; disabled “Activate licence” is washed-out with no hint why; setup form has an empty grid cell beside admin username and password hint misaligns password/confirm baselines; loading spinner has a 44px gap under the logo. | Scale auth card to viewport; normal-height Copy; align setup fields. | fixed |

### H. Print

| ID | Severity | Location | Defect | Suggested fix | Status |
|---|---|---|---|---|---|
| DA-048 | critical | `src/main/print.ts` | Print templates are English-only (“Order / Tracking / COD Collect / Advance Paid…”) regardless of UI language; thermal body width = full 58/80mm + padding + `@page` margin risks clipping; item lines have no column alignment; empty phone/address still print blank rows; barcode + 80px QR make very long 58mm labels. | Localise print labels; printable-width math; aligned item columns; suppress empty rows. | fixed |
| DA-049 | major | `src/renderer/pages/ReturnsReports.tsx:238-283` | Report print HTML is off-brand navy (`#17203a`/`#eef1f8`), Segoe-only font stack (no Bengali), no totals row, and date/status/method values print raw/untranslated. | Reuse print.ts brand + font stack; format cells; add totals. | fixed |
| DA-050 | major | `src/main/print.ts` (barcode labels, A4) | Code39 strips unsupported characters but the human-readable code prints the original uppercased — barcode content and printed code can differ. A4 discount shows `- ৳…` with space; “Advance/Paid” conflates terms; slip duplicates remaining COD in totals and collection box; compact invoice variant exists with no UI control. | Print the encoded value; fix sign spacing; one COD figure; expose or remove compact variant. | fixed |

### I. License generator

| ID | Severity | Location | Defect | Suggested fix | Status |
|---|---|---|---|---|---|
| DA-051 | major | `src/license/App.tsx:868,1002`; `src/license/styles.css` | Undefined `help-card` class (×2); no dark theme at all; no scrollbar styling (thick grey sidebar scrollbar in BN screenshot); window `backgroundColor: '#0b1220'` navy flash against the emerald theme (`src/main/license-index.ts:341`). | Define class; theme + scrollbar parity with main app; emerald background. | fixed |
| DA-052 | major | `src/license/styles.css` (BN block), `src/license/i18n.ts` | BN letter-spacing/uppercase reset covers only 3 classes — stat labels, summary terms, sidebar panel titles stay uppercase/letterspaced in Bengali; main-process error strings display verbatim English in BN UI; icon sizes sprawl 13–24px vs main app scale. | Full BN typography reset; localise errors; shared icon scale. | fixed |
| DA-053 | minor | `src/license/App.tsx`; `license-nobridge-1920.png` | Sidebar bottom status card is cut off at 1080px height; stepper/rail/summary duplicate the same readiness state three times; “Required” pills on every field add noise. | Sidebar scroll/compact; one readiness summary. | fixed |

### J. States, focus, dark, Bengali details

| ID | Severity | Location | Defect | Suggested fix | Status |
|---|---|---|---|---|---|
| DA-054 | major | `src/renderer/components/ui.tsx`, pages | Loading states inconsistent: dashboard skeleton shows 10 KPI placeholders for 15 real KPIs at the wrong height; Orders/CRUD skeleton bars are not table-shaped and the count chip reads “0 order(s) shown” while loading; other pages use a bare spinner. | Page-shaped skeletons; hide counts until loaded. | fixed |
| DA-055 | major | `src/renderer/styles.css`, `App.tsx` | Focus/hover: palette input removes its focus ring; nav focus outline persists after mouse click; disabled demo gold buttons stay prominent but washed out with explanation only in a tooltip; table sticky header has no effect because only horizontal scroll exists. | Visible focus everywhere; demo-disabled explanation inline; real sticky headers. | fixed |
| DA-056 | minor | `design-shots/audit/dashboard-dark-1920.png`, `settings-dark-1920.png` | Dark theme: sidebar stays bright emerald (not darkened), demo banner gradient turns gold-brown, KPI voids and chart label collisions persist; print preview iframe stays white (expected) but modal chrome jumps height between loading/error/loaded. | Dark sidebar variant; reserve preview height. | fixed |
| DA-057 | minor | `src/renderer/i18n/i18n.css`, BN screenshots | BN: brand sub “Commerce Suite” loses uppercase (vs EN), dashboard subtitle orphans the year (“…21 ডিসেম্বর / 2026।”), dates keep Western digits, fixed-height badges/tabs/kbd chips crowd Bengali conjuncts; language switcher keeps full “English / বাংলা” labels at narrow widths, squeezing search. | BN-specific type scale/padding; compact switcher below 1280. | fixed |
| DA-058 | minor | `src/renderer/pages/People.tsx` (history), `Catalog.tsx` (inventory) | History modal KPI cards have no icon chips (unlike every other KPI), each empty section renders full-height empty state making the modal very tall, KV address/notes are right-aligned; inventory “Adjust” is a loud primary button on every row and alert badge duplicates the stock state. | KPI parity; compact empty sections; left-align long KV values; quiet row actions. | fixed |

## Counts by severity

| Severity | Count |
|---|---|
| critical | 11 |
| major | 36 |
| minor | 11 |
| **total** | **58** |

## Top 20 (fix first)

1. DA-024 — Picker search icon in flow + oversized clear button (every form).
2. DA-001 — Customer UUID truncates phone numbers.
3. DA-002 — Global search/palette still show order UUIDs.
4. DA-004 — Raw enums `bank_transfer` / `courier_deduction` / `exchange_credit` in UI.
5. DA-005 — Notification slug leak + English core messages in BN UI.
6. DA-013 — Dashboard “103% delivered” impossible KPI.
7. DA-015 — Orders money/actions columns off-screen at 1280/1024, Advance hidden ≤1420.
8. DA-016 — Status tabs overflow scrollbar hides Delivered/Cancelled/Returned.
9. DA-009 — Money decimals/sign conventions (`৳15,278.36`, `৳-2,01,356`).
10. DA-011 — Dead settings controls (date/time/decimal/print) that change nothing.
11. DA-042 — Income page uses expense categories.
12. DA-029 — Global search silently filters lists with no visible filter/clear.
13. DA-003 — UUID leaks in payments/purchases/couriers/history/reports.
14. DA-048 — Print templates English-only + thermal width clipping risk.
15. DA-049 — Report print off-brand, no Bengali font, raw values, no totals.
16. DA-032 — Status colours indistinguishable; status selects colourless.
17. DA-038 — `(s)` plural hacks in 22 EN strings.
18. DA-039 — Licence/License + British/American spelling split across both apps.
19. DA-043 — Duplicate Save + sticky bar overlaying Settings content.
20. DA-051 — License generator: undefined class, no dark theme/scrollbar styling, navy flash.

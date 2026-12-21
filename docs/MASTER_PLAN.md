# MERQO e-Commerce Suite — Master Plan & Requirement Sign-off

Owner: Shohan Khan · MERQO Online · merqoonline@gmail.com ·
"A Product Of MERQO Online."
Rule: no requirement dropped; nothing Done without evidence.
Status: ✅ Done · 🔧 Fix-now (v1.0.1) · 🖥 Verify-on-owner-PC ·
⏸ Deferred-by-design (documented, owner-visible).

## Chronological requirement list (beginning → now)

### 1. Original commission (2026-12-20/21)
| Requirement | Status | Evidence |
|---|---|---|
| Commercial-grade, not prototype; sell to real BD businesses | ✅ | v1.0.0 release, 195+ tests |
| Fully offline core, no paid APIs/services, manual courier/MFS | ✅ | docs/ARCHITECTURE.md, tests |
| Windows EXEs, no dev tools for customers, unsigned OK | ✅ | Setup/Portable/Demo/Generator assets |
| Modules: products/variants/inventory, orders/duplicate detection, customers, suppliers, purchases, courier/COD/advance, payments, expenses/income, accounting P&L, returns/refunds/exchanges | ✅ | tests/core, hardening |
| Finance invariants: revenue on delivery, advance/COD/courier receivable never double-counted, FIFO COGS | ✅ | tests/core, dashboard-data |
| Thermal 58/80 + A4 slip/invoice print, preview, customization | ✅🔧 | print proofs; v1.0.1 thermal research |
| Multi-PC LAN one Host, clients never share SQLite file | ✅ | LAN deep tests (host+2 clients) |
| Multi-user RBAC, audit log | ✅ | hardening-security tests |
| Per-device offline licensing + separate Generator, private key never in app/repo | ✅ | merqo-core tests |
| Backup/restore, reports/analytics, dashboard, customization | ✅ | tests, reports |
| BDT ৳ default, BD workflows (bKash/Nagad/Rocket/courier COD) | ✅ | demo seed, payments |
| No placeholders/dead buttons/fake stats/false claims | ✅ | FUNCTION_AUDIT.md |
| GitHub-centric CI/releases, public repo approved by owner | ✅ | CI + releases v0.1.0→v1.0.0 |
| Developer About exact details | ✅ | superseded by MERQO About (below) |

### 2. Hardening & first releases
| Requirement | Status | Evidence |
|---|---|---|
| Security review fixes (LAN token replay critical, RBAC, CSV, backup purge, login throttle, hashed tokens) | ✅ | SECURITY_REVIEW.md, tests |
| Scheduled auto-backups + rotation | ✅ | hardening-core tests |
| Exchange credit accounting | ✅ | hardening-core tests |
| Searchable pickers, no raw IDs | ✅ | screenshots |
| Premium License Generator, fullscreen no void | ✅ | owner approved UI |
| Key ceremony: owner private key stays on his PC, public key embedded in release builds | ✅🖥 | activation verify on owner PC |
| Both EXEs on public release (owner decision) | ✅ | releases |

### 3. UI rounds & design golden rule
| Requirement | Status | Evidence |
|---|---|---|
| Premium emerald/gold, grouped nav, executive dashboard | ✅ | screenshots v021/v030 |
| Add Product clickable (overlay bug) + all Add buttons | ✅ | click harness |
| New split-ribbon icon legible 16–256 (later MERQO M) | ✅ | icon sheets |
| No excessive empty space; uniform equal-height sections; internal scrollbars for lists | ✅🔧 | DESIGN_AUDIT 58/58; v1.0.1 goal-card fill |
| No text break/overlap/out-of-boundary anywhere app+print | ✅🔧 | overflow scans; v1.0.1 re-audit |
| Order codes ORD-xxxxx never UUID | ✅ | screenshots |
| Demo badges deduped | ✅🔧 | v1.0.1 single pill+banner |
| Layout perfect ALL monitor sizes, both nav states | 🔧 | v1.0.1: 1024–1920 × expanded/collapsed verified Orders/topbar/rail; full re-audit pass 1+2 |

### 4. Demo EXE
| Requirement | Status | Evidence |
|---|---|---|
| Customer demo: sample data, no login/activation, strictly view-only server-enforced | ✅ | demo tests (40 mutating methods rejected) |
| Demo business = Nokshi Online Shop (sidebar/greeting/breadcrumb, NS tile); MERQO only software identity | 🔧 | v1.0.1 fix (was MERQO Demo) |
| Demo first screen sells value: greeting business, today money, pending actions, COD, profit | 🔧 | v1.0.1 dashboard; verify screenshots |
| Bilingual customer guide EN/BN | ✅ | workspace guide |

### 5. Bengali/English
| Requirement | Status | Evidence |
|---|---|---|
| User-selectable BN/EN, input both languages regardless | ✅ | i18n tests |
| Natural Dhaka business Bengali, not literal | ✅ | 1,562 keys parity |
| Hind Siliguri Bengali font bundled offline + print embedded | ✅ | dist font assets |
| BN digits ০-৯ everywhere (money/dates/counts/percent/chart/print), identifiers Latin; EN fully English | 🔧 | v1.0.1 i18n-digits tests 17/17 |
| Bengali search/CSV BOM/print | ✅ | i18n tests |

### 6. Logo & MERQO rebrand
| Requirement | Status | Evidence |
|---|---|---|
| MERQO e-Commerce Suite, product of MERQO; About MERQO Online/Shohan Khan/merqoonline@gmail.com/"A Product Of MERQO Online." | ✅ | About screenshot |
| 5 logo variants → owner chose Variant 3 Ascending Ribbon, flowing-ribbon style only, emerald/gold theme colours | ✅ | variant sheet |
| "Merqo ES" lockup below mark, optically centre-aligned | ✅ | centred guides proof |
| Icon identical EXE/taskbar/installer/sidebar/login/print/generator | ✅ | icon preview |
| Sidebar top purchaser business name+logo, software name below/footer | ✅🔧 | v1.0.1 demo identity fix |
| Business logo upload perfect (contain, sidebar/login/dashboard/print) | ✅ | logo tests |
| Light mode only premium palette; collapsible nav; serif English Source Serif 4/Playfair | ✅ | screenshots |
| Window title MERQO (not Zorvian) | 🔧 | v1.0.1 verified document.title |

### 7. Dashboard & workflow
| Requirement | Status | Evidence |
|---|---|---|
| Time greeting widgets, clock, Today default filter | ✅ | screenshots |
| Sales Performance graph visible on Today (hourly) | 🔧 | v1.0.1 hourly chart |
| Monthly goal no void: pace chart/projection/remaining-per-day | 🔧 | v1.0.1 |
| Quick Actions spacing/wrap perfect both nav states | 🔧 | v1.0.1 uniform 44px/10px |
| KPI numbers consistent, semantics labelled | 🔧 | dashboard-data tests |
| Top channel label (not [Object Object]); Courier COD real amounts | 🔧 | v1.0.1 |
| Collapsed rail hover/active premium, no clipping; topbar fluid no right void | 🔧 | v1.0.1 measured 28px padding void |
| Smooth premium animations, reduced-motion, performance | ✅ | motion system, bundle 373→227kB |
| Command palette, shortcuts, bulk undo, draft autosave | ✅ | FUNCTION_AUDIT |

### 8. Print / tracking / signature / thermal
| Requirement | Status | Evidence |
|---|---|---|
| Precise margins, nothing cut off: 58→48mm, 80→72mm, A4 12mm | ✅🔧 | geometry tests, proofs |
| Business logo in print every kind | ✅ | print proofs |
| Courier slip tracking ID plain-text primary + barcode; auto MRQ- ID if courier ID missing, searchable | ✅ | tracking tests |
| Signature generous space A4 (20mm) | ✅ | geometry tests |
| Thermal NO signature; researched printer models/paper (Xprinter/Epson/Rongta/POS58/80, 48/72mm printable, 203dpi) | 🔧 | docs/THERMAL_PRINT.md, thermal tests 8/8 |
| Physical printer output | 🖥 | owner PC thermal+A4 test |

### 9. Payments
| Requirement | Status | Evidence |
|---|---|---|
| Cash, Bank, Card, bKash, Nagad, Rocket, Upay, Other MFS — exact order everywhere | ✅ | tests, screenshots |

### 10. LAN / licensing / security
| Requirement | Status | Evidence |
|---|---|---|
| LAN deep test: concurrency no oversell, idempotency, reconnect, RBAC, unlicensed rejected, status UI | ✅ | merqo-core tests |
| Real multi-PC LAN | 🖥 | owner two-PC test; plaintext HTTP trusted-network warning |
| License file upload .txt plain-text + drag-drop; generator .txt export | ✅ | tests, screenshots |
| MERQ1. new + ZORV1. legacy accepted; upgrade data preserved | ✅ | merqo-core tests |

### 11. Competitor & initiative features (no paid APIs)
POS+barcode scan+split payment, channel/tags/assignee+analytics+targets,
delivery zones, WhatsApp/SMS copy templates+follow-ups, khata limits+
statements, PO partial receiving+reorder draft, pick/dispatch sheets,
day-end Z-report, coupons+wholesale pricing, risk flags+payment QR,
data health check, audit viewer — ✅ wave2 tests, COMPETITOR_GAP.md.
Deferred ⏸: multi-warehouse, batch/expiry, partial delivery, external
APIs, backup encryption, LAN TLS (documented limitations).

### 12. v1.0.1 screenshot defects (owner 2026-12-21)
Collapsed rail clipping 🔧 · Orders View/Print cut 🔧 (fits 1024–1920
both states, measured) · empty Today graph 🔧 · goal void 🔧 ·
Quick Actions wrap/spacing 🔧 · topbar right void 🔧 · Zorvian title 🔧 ·
MERQO Demo business name 🔧 · BN mixed digits 🔧 · thermal signature 🔧.
Audit→fix→re-audit ×2 passes, zero-defect register before definitive
v1.0.1. Both EXEs same shared UI: verify demo read-only + main editable.

## Competitor value positioning
BD e-commerce owners compare against: generic POS/inventory apps,
Excel+Facebook-page manual tracking, cloud ERPs (monthly fees, internet
dependent), local BD software with paid SMS/courier APIs.
MERQO wins at first glance: **one-time offline Windows suite** — orders+
COD+courier settlement+inventory FIFO+accounting+POS+print slips with
tracking, in **বাংলা/English**, multi-PC LAN without cloud, per-device
license, demo customers can try view-only. No monthly fee, no internet,
no paid API dependency = clear value-for-money.
First-glance selling points (demo first screen must show): greeting with
business name, today's revenue/profit, pending actions, courier COD
pending, low stock — "exactly what I need" in 5 seconds.

## Verify-on-owner-PC (cannot be claimed until done)
Windows install + activation with production key · physical 58/80mm
thermal + A4 print · real 2-PC LAN · barcode scanner hardware ·
private-key offline backups (2 places) · MERQO trademark/domain clearance.

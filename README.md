# MERQO e-Commerce Suite

**Offline-first e-commerce business management for Windows**, built for
Bangladesh e-commerce businesses: products and inventory, orders, customers,
suppliers and purchases, courier shipments and cash-on-delivery (COD)
reconciliation, advance payments (Cash, Bank, Card, bKash, Nagad, Rocket, Upay,
Other MFS — recorded manually), expenses and income, profit & loss, returns/refunds/exchanges,
thermal shipping labels, A4 courier slips and A4 invoices, multi-PC LAN
operation, role-based users, backup/restore, and device-based licensing.

- **Owner:** Shohan Khan — <merqoonline@gmail.com> · MERQO Online
- **A Product Of MERQO Online.**
- **Interface language:** English / বাংলা (user-selectable; input accepted in both). **Default currency:** Bangladeshi Taka (BDT / ৳).
- **Status:** ⚠️ **Version 1.0.0.** No production release
  has been published yet. Do not sell or deploy builds from CI artifacts;
  production builds are published only through the tagged release process in
  [docs/RELEASE.md](docs/RELEASE.md), after the licensing key ceremony.

## Why MERQO

- **Fully offline core.** Every business operation — products, orders,
  inventory, accounting, printing, users, license verification, backup —
  works with no internet connection.
- **No paid services, no external APIs.** No courier, bKash/Nagad/Rocket,
  bank, SMS or payment-gateway API is required. Courier and payment
  information is entered and reconciled manually, the way Bangladesh
  e-commerce actually operates.
- **Accounting that does not double-count.** Revenue is recognised on
  delivery; advance/COD collections are cash movements, not extra revenue;
  courier receivables convert to cash on settlement; COGS comes from FIFO
  cost layers. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
- **Multi-PC without a cloud.** One PC acts as the LAN host and owns the
  database; other PCs on the same network connect as clients. Clients never
  write to a shared SQLite file.
- **Device-based licensing.** Each PC is licensed individually with an
  Ed25519-signed license verified offline. Licenses are issued with the
  separate **MERQO License Generator** (owner-only).

## Modules

Dashboard · Orders (with duplicate detection) · Products & variants ·
Inventory (FIFO, adjustments, low-stock alerts) · Customers · Suppliers &
Purchases · Couriers & COD settlement · Payments · Expenses · Income ·
Accounting & Profit/Loss · Returns/Refunds/Exchanges · Reports & analytics
(CSV export) · Staff, roles & permissions · Notifications · Settings ·
About. Printing: 58 mm / 80 mm thermal shipping labels, A4 courier delivery
slip, A4 customer invoice/memo, with print preview and customisable business
branding.

## Technology stack

| Layer | Technology |
|---|---|
| Desktop shell | Electron (Windows x64, NSIS installer + portable EXE) |
| UI | React + TypeScript + Vite, premium light theme, Source Serif 4 / Playfair Display / Hind Siliguri |
| Data | SQLite via Node's built-in `node:sqlite` — no native modules, no database server to install |
| Money | Integer paisa end-to-end in storage and computation; taka only at display |
| Licensing | Ed25519 signatures (Node `crypto`); public key embedded in the app, private key only in the License Generator |
| LAN | Embedded HTTP host in the main process exposing the same service layer; clients proxy to it |
| Packaging / CI | electron-builder; GitHub Actions (Windows + Ubuntu) |
| Tests | Vitest |

All dependencies are free/open-source. Users do not need to install Python,
Node.js, or a database — everything ships inside the executable.

## Development setup

Requirements: Node.js 24+ and npm. (Windows is required to package the EXEs;
development and tests also run on Linux/macOS.)

```bash
npm ci            # install exact lockfile dependencies
npm run dev       # Vite dev server for the renderer
npm run build     # build renderer + Electron main process
npm start         # build, then launch the Electron app
npm run typecheck # TypeScript checks (renderer + electron configs)
npm test          # Vitest test suite
```

### Packaging Windows executables

```bash
node scripts/make-icon.mjs   # generate build/icon.ico from the MERQO Ascending Ribbon mark
npm run dist:win             # main app: NSIS installer + portable EXE -> release/
npm run dist:license:win     # License Generator portable EXE -> release-license/
```

Packaging must run on Windows (locally or in GitHub Actions). Builds are
**unsigned** — no code-signing certificate is used, so Windows SmartScreen
may warn on first run. That is expected; see
[docs/INSTALLATION.md](docs/INSTALLATION.md). Release builds publish SHA-256
checksums so downloads can be verified.

## Licensing (summary)

1. The customer app shows a **Device ID** (`MDEV1.…` token; legacy `ZDEV1.…` accepted) derived from stable hardware
   identifiers (system UUID, motherboard/BIOS serials) with fuzzy matching,
   so reinstalling Windows does not invalidate a license.
2. The owner enters that Device ID, business name and owner name into the
   **License Generator**, which signs a license with the private Ed25519 key.
3. The customer pastes the license key (`MERQ1.…`; legacy `ZORV1.…` accepted), pasted or uploaded as a plain-text license file into the app, which
   verifies the signature offline against the embedded public key and checks
   the device match.

Each PC needs its own license; PCs of one business share one Business
Identity so they can work together over LAN. Full procedure:
[docs/LICENSE_ACTIVATION.md](docs/LICENSE_ACTIVATION.md). **Key ceremony
before any production release:** generate the production keypair in the
License Generator, store the public key as the GitHub repository variable
`ZORVIAN_LICENSE_PUBLIC_KEY_PEM`, and keep the private key offline and
encrypted — it must never be committed to this repository or embedded in the
main app. See [docs/RELEASE.md](docs/RELEASE.md). Development builds use a
clearly-marked development key whose private half was discarded — no
license can activate against it — and must never be sold.

## Multi-PC LAN (summary)

Pick one always-on PC as the **host**; it owns the business database and
serves the other PCs over the local network. Clients connect by host address
and log in with their own user accounts and role permissions. No internet is
involved. Setup, firewall and backup coordination:
[docs/LAN_SETUP.md](docs/LAN_SETUP.md).

## Documentation

- [Architecture](docs/ARCHITECTURE.md) — layers, database, accounting rules, LAN host, licensing, security
- [Installation](docs/INSTALLATION.md) — Windows install, SmartScreen honesty, first-run setup
- [User guide](docs/USER_GUIDE.md) — module-by-module walkthrough
- [License activation](docs/LICENSE_ACTIVATION.md) — Device ID → generator → activation, multi-device, reactivation
- [LAN setup](docs/LAN_SETUP.md) — host PC, firewall, clients, backups
- [Backup & restore](docs/BACKUP_RESTORE.md)
- [Troubleshooting](docs/TROUBLESHOOTING.md)
- [Release process](docs/RELEASE.md) — versioning, key ceremony, tagging, verification
- [Branding](docs/BRANDING.md) — name, icon, trademark-clearance status

## Repository & contributions

Branch strategy: `main` (stable), `develop` (integration), `feature/*`,
`fix/*`, `release/*`. See [CONTRIBUTING.md](CONTRIBUTING.md). Security and
private-key handling rules: [SECURITY.md](SECURITY.md). Changes:
[CHANGELOG.md](CHANGELOG.md).

> ⚠️ **Repository visibility:** this repository contains the commercial
> source code and licensing design. It should be **private**. The License
> Generator private signing key must never be committed anywhere, public or
> private.

## About

MERQO e-Commerce Suite — **A Product Of MERQO Online.** Owner:
**Shohan Khan** (<merqoonline@gmail.com>). Proprietary commercial software;
all rights reserved. Formal trademark/domain clearance for "MERQO" is
required before sale (see [docs/BRANDING.md](docs/BRANDING.md)).
Formerly developed as "Zorvian Commerce Suite" (v0.1–v0.2); existing
installs, data, licenses (`ZORV1.`) and tracking IDs (`ZRV-`) remain valid
after upgrading.

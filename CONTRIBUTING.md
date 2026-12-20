# Contributing — Zorvian Commerce Suite

Zorvian is a commercial product by Shohan Khan <helloiamshohan@gmail.com>.
This guide is for authorised contributors working in this repository.

## Ground rules (non-negotiable)

- **Fully offline core.** No paid services/APIs, no external API dependency
  (courier, bKash/Nagad/Rocket, bank, SMS, payment gateway, cloud auth).
  Courier/payment data is manual.
- **No placeholder functionality.** No buttons that do nothing, no fake
  dashboard statistics, no hardcoded business data. If it isn't implemented
  and verified, don't claim it is.
- **Money is integer paisa** in storage and computation; taka only at
  display. Accounting must not double-count (see docs/ARCHITECTURE.md).
- **Never commit secrets:** License Generator private key, passphrases,
  tokens, customer data/databases, real `.env` files. The private signing
  key must never be in this repo or in the main app — see SECURITY.md.
- English UI only; BDT (৳) default currency.

## Branch strategy

| Branch | Purpose |
|---|---|
| `main` | Stable, production-ready, always buildable. Releases are tagged from here. |
| `develop` | Integration branch for completed features. |
| `feature/<name>` | Individual features, branched from `develop`. |
| `fix/<name>` | Bug fixes (`fix/*` from `main` for production hotfixes). |
| `release/<version>` | Release preparation: version bump, CHANGELOG, final fixes. |

Use Pull Requests for meaningful changes. Do not merge code that fails
typecheck or tests; CI (`.github/workflows/ci.yml`) runs on Ubuntu and
Windows and also packages both EXEs on Windows for verification.

## Development setup

Node.js 24+ required. Windows is required to package EXEs; development and
tests also run on Linux/macOS.

```bash
npm ci
npm run dev        # renderer dev server
npm run build      # renderer + Electron main
npm start          # build + launch app
npm run typecheck  # must pass
npm test           # must pass
node scripts/make-icon.mjs   # regenerate build/icon.ico after icon changes
npm run dist:win             # main app NSIS + portable (Windows)
npm run dist:license:win     # License Generator portable (Windows)
```

Read `docs/CONTRACT.md` before touching service/IPC code — it is the
internal interface contract (methods, permissions, accounting and licensing
rules, file ownership for parallel work).

## Code and testing expectations

- TypeScript strict; keep layers separated (renderer / preload / main
  services / data). The renderer never accesses the DB or Node directly;
  the main process enforces auth and permissions for every method.
- Add or update tests for business logic changes — especially orders,
  inventory/FIFO, payments, courier settlement, returns, profit, licensing
  and backup. A failing test is fixed, never deleted or weakened to go green.
- Database changes go through migrations; never break existing customer
  data. Preserve backward compatibility.
- Printing changes must be checked against physical dimensions (58/80 mm
  thermal, A4) with preview and, where possible, a real printer — screen
  preview alone doesn't prove print correctness.
- Update docs and `CHANGELOG.md` (Unreleased section) with user-visible
  changes.

## Releases

Only the owner cuts production releases, by tagging `vX.Y.Z` on `main` after
the key ceremony and acceptance checks in docs/RELEASE.md. Never move or
reuse a published tag, and never publish CI artifacts as a release.

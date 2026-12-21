# Changelog

All notable changes to Zorvian Commerce Suite are documented here.
Format follows [Keep a Changelog](https://keepachangelog.com/); versions
follow [Semantic Versioning](https://semver.org/). Release notes for GitHub
Releases are extracted from this file (see docs/RELEASE.md).

## [Unreleased]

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

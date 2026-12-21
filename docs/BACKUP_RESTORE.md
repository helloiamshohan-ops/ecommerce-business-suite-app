# Backup & Restore — MERQO e-Commerce Suite

MERQO is fully offline: **your business data exists only on your PC** (or
the LAN host PC). There is no cloud copy. Backups are not optional — a disk
failure, theft, ransomware or accidental deletion without a backup means the
data is gone.

## What a backup contains

A full backup includes the business database and attachments (such as
product images) needed to restore the business to the moment the backup was
taken. Backup history (date/time, location, size, verification status) is
kept in the app. New backups are named `merqo-backup-<timestamp>.db`
(automatic: `merqo-auto-backup-<timestamp>.db`); backups taken before the
MERQO rebrand (`zorvian-backup-*.db` / `zorvian-auto-backup-*.db`) restore
exactly the same way, and automatic rotation ages both prefixes together.

## Taking a backup

- **Manual:** use the backup action in Settings/backup area and choose the
  destination folder. Prefer an **external drive or pen drive**, not the
  same disk as the live data.
- **Automatic scheduled backup:** enable it in backup settings and set the
  schedule and destination. Still check periodically that scheduled backups
  are actually appearing and the destination drive is connected.
- **LAN setups:** backups are coordinated through the **host PC** — take and
  schedule them there. Clients should not copy database files themselves.
- Never copy the live database file by hand while MERQO is running; use
  the in-app backup so the copy is complete and consistent.

### Recommended routine

- Daily automatic backup to an external drive that stays connected, **plus**
- a weekly copy taken off-site (pen drive kept elsewhere), **plus**
- a manual backup before every software update, bulk import, or restore.

Keep several dated backups, not just the latest — if a problem (bad import,
accidental deletion) is noticed days later, an older clean backup is what
saves you.

## Verifying backups

MERQO verifies backup integrity, and restore checks integrity before
proceeding. Even so, a backup you have never tested is a hope, not a plan:
periodically confirm the backup files exist at the destination, have
plausible sizes/dates, and — ideally on a spare PC or after a fresh install
— that a restore actually works.

## Restoring

> ⚠️ Restore **replaces** current business data with the backup's data.
> Anything entered after the backup was taken will be lost. Restore is for
> disaster recovery and PC migration, not for undoing small mistakes.

1. If the current data has any value, **take a fresh backup of the current
   state first** and label it clearly.
2. In a LAN setup, do this on the **host PC** and have clients disconnect /
   stop work during the restore.
3. Choose the backup file; MERQO verifies its integrity before allowing
   the restore and asks for explicit confirmation. It never silently
   overwrites live data.
4. After restore, log in and sanity-check: dashboard totals, latest orders,
   stock levels, dues. Then let clients reconnect.
5. If verification fails, do not force it — try the next older backup and
   contact support (Shohan Khan, <merqoonline@gmail.com>) before
   entering new data.

## Migrating to a new PC

1. Back up on the old PC (host PC if LAN).
2. Install MERQO on the new PC. It has a new Device ID, so it needs its
   **own license** under the same Business Identity — see
   [LICENSE_ACTIVATION.md](LICENSE_ACTIVATION.md).
3. Restore the backup on the new PC (or new host), verify data, then retire
   the old PC. Keep the old backup file until the new setup has run cleanly
   for a while.

## Protect your backups

Backups contain your full business and customer data. Store drives
securely, don't leave pen drives with backups plugged into public/shared
PCs, and treat a lost backup drive as a data breach of your customer list.

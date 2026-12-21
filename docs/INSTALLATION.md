# Installation Guide — Zorvian Commerce Suite

## System requirements

- Windows 10 or Windows 11, 64-bit (x64).
- A few hundred MB of free disk space for the application, plus space for
  your business database, product images and backups.
- No internet connection required. No Python, Node.js or database software
  needs to be installed — everything is inside the executable.
- Optional: thermal label printer (58 mm or 80 mm) and/or A4 printer.
- For multi-PC use: all PCs on the same local network (LAN); see
  [LAN_SETUP.md](LAN_SETUP.md).

## Which file do I download?

From the GitHub Release page:

| File | Who it's for |
|---|---|
| `Zorvian Commerce Suite Setup <version>.exe` (NSIS installer) | **Customers** — normal installation with Start-menu/desktop shortcuts |
| `Zorvian-Portable-<version>.exe` | Customers who prefer no installation (e.g. run from a folder/pen drive) |
| `Zorvian-License-Generator-<version>.exe` | **Software owner only.** Never give this to customers |
| `SHA256SUMS.txt` | Checksums to verify your download (below) |

> Pre-release builds from CI artifacts are for verification only and must
> not be sold or deployed. Install only from a tagged GitHub Release.

## Verify your download (recommended)

Release executables are not code-signed (see below), so verifying the
checksum is how you confirm the file is exactly what was published:

1. Open PowerShell in the download folder.
2. Run `Get-FileHash .\<file>.exe -Algorithm SHA256`.
3. Compare the hash with the matching line in `SHA256SUMS.txt` from the
   same release. They must match exactly. If they don't, delete the file
   and download again.

## About the Windows SmartScreen warning (please read)

Zorvian is distributed **without a paid code-signing certificate**. Because
of that, Windows SmartScreen will likely show a blue warning —
*"Windows protected your PC"* — the first time you run the installer or the
portable EXE. This warning appears for unsigned software in general; it does
not by itself mean the file is harmful, but you should only proceed if:

- you downloaded the file from the official GitHub Release, **and**
- the SHA-256 checksum matches `SHA256SUMS.txt` (above).

To proceed: click **More info**, then **Run anyway**. We will not claim the
warning can be made to disappear without a signing certificate — it can't.
If a future release is signed, this guide will say so explicitly.

## Install (NSIS installer)

1. Run the Setup EXE (handle SmartScreen as above).
2. Choose the installation folder (you may change the default).
3. Finish the wizard; a desktop shortcut is created.
4. Launch **Zorvian Commerce Suite**.

## Portable version

Copy `Zorvian-Portable-<version>.exe` to any folder and run it. No
installation, no admin rights. Note that your business data is still stored
in the application's data folder on that PC (not inside the EXE), so moving
the EXE alone does not move your data — use
[backup/restore](BACKUP_RESTORE.md) to migrate.

## First run

1. **License activation.** The app shows this PC's **Device ID** (a `ZDEV1.…`
   token — copy it in full). Send it to
   the software owner, who issues a license key for your business and this
   device. Paste the key into the activation screen. Full walkthrough:
   [LICENSE_ACTIVATION.md](LICENSE_ACTIVATION.md). Each PC needs its own
   license.
2. **Business setup.** Enter business name, owner name, phone, address, and
   create the first administrator (Owner) username and password. Keep this
   password safe — it controls the whole system.
3. **Settings.** Add your business logo (below), invoice header/footer,
   contact details, currency/date preferences and print settings (paper
   sizes, margins).
4. **Users & roles** (optional, recommended): create accounts for staff with
   only the permissions they need.
5. **Multi-PC?** Decide which PC is the host before entering real data, and
   follow [LAN_SETUP.md](LAN_SETUP.md). The host holds the database.

## Updating

1. **Back up first** ([BACKUP_RESTORE.md](BACKUP_RESTORE.md)) and keep the
   backup somewhere other than the same disk.
2. Download the new release, verify its checksum, and install over the
   existing installation (or replace the portable EXE).
3. Launch the app; database migrations run automatically and preserve your
   data. Your license remains valid on the same PC.
4. If anything looks wrong, restore the backup and contact support before
   entering new data.

## Uninstalling

Use Windows *Settings → Apps → Zorvian Commerce Suite → Uninstall* (NSIS
installs). Uninstalling the program does not automatically delete your
business database/backups — remove those manually only if you are certain
you no longer need them, and keep a backup copy first.

## Getting help

Developer: **Shohan Khan** — <helloiamshohan@gmail.com>. See
[TROUBLESHOOTING.md](TROUBLESHOOTING.md) first for common issues.

## Your business logo

In **Settings** (Owner/Administrator accounts only) you can upload your
shop's logo. It then appears inside the app and at the top of printed
thermal labels, A4 delivery slips and A4 invoices.

- Accepted formats: **PNG, JPG or WebP**, up to **2 MB**. SVG files are not
  accepted — export a PNG from your design tool instead. A wide, transparent
  PNG usually prints best; very tall logos are automatically scaled down so
  they cannot distort labels or invoices.
- Replacing the logo removes the old one; **Remove logo** deletes it from
  this PC. The logo is stored on the host PC, so LAN client PCs and printed
  documents pick it up automatically.
- The logo does **not** change the Zorvian app icon on your desktop/Start
  menu — that icon is part of the program itself.
- Database backups do not include the logo file yet: after restoring a
  backup on a new PC, upload the logo again in Settings.

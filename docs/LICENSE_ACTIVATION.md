# License Activation — MERQO e-Commerce Suite

MERQO uses **device-based licensing that works fully offline**. There is no
activation server and no internet check. Each PC gets its own license key,
cryptographically signed by the software owner and verified inside the app.

## How it works, in one paragraph

The app computes a **Device ID** — shown as an `MDEV1.…` token (legacy
`ZDEV1.…` tokens from pre-rebrand versions are still accepted) — from stable hardware
identifiers of the PC — system UUID, motherboard serial, BIOS serial where
available — combined with fuzzy matching, so reinstalling Windows keeps the
same identity. The owner enters that Device ID into the separate **License
Generator** together with the business and owner names, and the generator
produces a signed license key (`MERQ1.…`; legacy `ZORV1.…` keys issued
before the MERQO rebrand remain fully valid — same signature, same key). The
customer pastes the key (or opens the license file) into
the app, which verifies the Ed25519 signature offline and checks that the
license belongs to this device and this business. A key copied to another
PC will not activate there.

## For customers: activating your PC

1. Install and launch MERQO ([INSTALLATION.md](INSTALLATION.md)).
2. On the activation screen, copy the full **Device ID** token shown for this PC
   (it starts with `MDEV1.`; a short display ID alone is not enough).
3. Send the Device ID to the software owner (Shohan Khan,
   <merqoonline@gmail.com>), together with your **business name** and
   **owner name** exactly as they should appear in the software.
4. You will receive a license key (a long text string starting with
   `MERQ1.`), possibly as a license file (`.merqlicense`, `.lic`, `.txt`
   or `.json`). Paste the key — or open/select the file in the activation
   screen, which extracts the key automatically — and confirm.
5. On success, continue to first-run business setup. The license is stored
   on this PC and re-verified automatically on every launch — no internet
   needed, ever.

Keep a copy of your license key with your business records. It only works on
the PC it was issued for, so sharing it does not help anyone else, but you
will want it if you reinstall.

### Lifetime vs term licenses

A license is either **lifetime** (no expiry) or **term** (expires on a set
date), as agreed at purchase. If a term license expires, contact the owner
for renewal; your business data is not deleted.

## For the owner: issuing a license (License Generator)

The License Generator is a separate portable EXE for the owner only. Never
distribute it to customers, and never share its private signing key.

1. Launch the MERQO License Generator EXE and unlock the key store
   with your passphrase. (First use: generate the production keypair — see
   the key ceremony in [RELEASE.md](RELEASE.md). Back up the encrypted key
   store offline; losing the private key means you can no longer issue
   licenses that existing apps will accept.)
2. Paste the customer's **Device ID** (`MDEV1.…` token, or a legacy
   `ZDEV1.…` token, from their app),
   **business name**, **owner name**,
   and choose **lifetime** or a **term/expiry**.
3. For an additional PC of an existing business, reuse the same **Business
   Identity** so all of that business's PCs can work together over LAN
   (below). For a new business, create a new Business Identity.
4. Generate the license, then copy/export it and send it to the customer.
   The generator keeps a license history (business, device, type, dates) so
   you can see what was issued to whom.

## Multiple PCs under one business

- **Every PC needs its own license** — a license is bound to one device.
- All PCs of the same business share one **Business Identity**. Issue each
  PC's license under that same identity.
- With matching Business Identity, the PCs can join one LAN environment
  (one host PC + clients; see [LAN_SETUP.md](LAN_SETUP.md)). A PC licensed
  to a different business cannot join your business's host.
- Each PC validates its own license independently, online or offline.

Example: Business A has three PCs → three licenses (A1, A2, A3), one
Business Identity, one shared LAN database on the host PC.

## Reactivation: reinstalls and hardware changes

- **Windows reinstall / OS corruption / boot problems:** the fingerprint is
  hardware-based with fuzzy component matching (at least 2 of the hardware
  components must match), so the same PC normally keeps its Device ID and
  the existing license key reactivates without contacting the owner. Just
  paste the same key again after reinstalling the app.
- **Major hardware change (e.g. motherboard replacement):** the Device ID
  may change and the old key may no longer match. This is expected — no
  fingerprint can honestly promise to survive a motherboard swap. Contact
  the owner with the **new Device ID**; a replacement license is issued
  under the same Business Identity. Your business database is unaffected
  (restore from [backup](BACKUP_RESTORE.md) if the disk also changed).
- **New/replacement PC:** treat as a new device — new Device ID, new
  license under the same Business Identity.

## What the app checks (and rejects)

- Invalid or tampered license keys (signature verification fails).
- A valid key issued for a **different device** (device mismatch).
- A key issued for a **different business** than the one set up / hosted.
- Unsupported license versions, and expired term licenses.

If activation fails, double-check that the whole key was copied (it is long;
partial copies are the most common cause), that it was issued for this PC's
current Device ID, and see [TROUBLESHOOTING.md](TROUBLESHOOTING.md).

## Rebrand compatibility (v0.3.0)

Existing customers do not need new licenses: `ZORV1.` keys and `ZDEV1.`
device tokens from before the MERQO rebrand verify/parse exactly as
before (the Ed25519 keypair and device fingerprint are unchanged). New
licenses are issued as `MERQ1.` and new device tokens as `MDEV1.`.

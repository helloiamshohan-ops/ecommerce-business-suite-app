# Troubleshooting — Zorvian Commerce Suite

Common problems and fixes. If your issue isn't here, contact the developer:
**Shohan Khan** — <helloiamshohan@gmail.com>. Include your Zorvian version
(About section), Windows version, what you did, and the exact error message.
**Never send your License Generator private key or its passphrase to anyone**
— support will never ask for it.

## Installation & startup

**Windows shows "Windows protected your PC" (SmartScreen).**
Expected for unsigned software — Zorvian has no paid code-signing
certificate. Only proceed if you downloaded from the official GitHub Release
and the SHA-256 checksum matches `SHA256SUMS.txt`; then *More info → Run
anyway*. See [INSTALLATION.md](INSTALLATION.md).

**Antivirus flags or quarantines the EXE.**
Unsigned, newly released executables are sometimes flagged by heuristics.
Verify the checksum first. If it matches the official release, restore the
file from quarantine and add an exception for the Zorvian folder. If the
checksum does **not** match, delete the file and re-download — do not run it.

**App won't start / closes immediately.**
Restart Windows and try again. Check you are on 64-bit Windows 10/11. If it
still fails, reinstall from a checksum-verified download (your data is
separate from the program; reinstalling does not erase it). Note any error
text for support.

**I forgot the Owner/admin password.**
There is no cloud reset — the system is offline by design. Another Owner/
Administrator account can reset it under Staff & Users. If no admin account
is accessible, contact support; recovery may require restoring a backup
from before the password was set, which loses later data. Prevent this:
keep a second admin account and store credentials safely.

## Licensing

**"Invalid license" on activation.**
Copy the **entire** key again (keys are long; a missing character is the
most common cause) and make sure no spaces/line breaks were added. Confirm
the key was issued for **this PC's current Device ID**.

**License worked before reinstalling Windows, now rejected.**
It should normally reactivate with the same key (hardware-based ID). If the
Device ID shown now differs — e.g. motherboard or other major hardware was
changed — send the new Device ID to the owner for a replacement license
under the same Business Identity. See
[LICENSE_ACTIVATION.md](LICENSE_ACTIVATION.md).

**"Device mismatch" / key works on another PC but not this one.**
Licenses are per-device by design. Each PC needs its own key; request one
for this PC's Device ID.

**Term license expired.**
Contact the owner for renewal. Your data remains intact.

## LAN multi-PC

**Client cannot connect to host.**
Check in order: host PC on and Zorvian host mode started; both PCs on the
same LAN; host IP/port entered exactly as shown on the host; Windows
Firewall on the host allows Zorvian on **Private** networks (inbound TCP
rule for the host port if needed). See [LAN_SETUP.md](LAN_SETUP.md).

**It connected before, now it can't.**
The host's IP address probably changed (router/DHCP). Set a DHCP reservation
or static IP for the host, and update the client address. Also check the
host PC didn't go to sleep.

**A PC shows different/older data than the others.**
That PC is probably running standalone with its own local database instead
of client mode. Stop entering data there, reconnect it as a client to the
host, and reconcile anything entered standalone manually — the host database
is the single source of truth.

**Login fails on a client but works on the host.**
User accounts live on the host. Confirm the username/password and that the
account isn't disabled; role permissions are enforced by the host.

## Printing

**Thermal label is clipped / text cut off / wrong size.**
Confirm the label size in Settings matches your physical labels (58 mm vs
80 mm) and that the printer's own paper size in Windows printer preferences
matches too. Reduce margins/font size in print settings, then print one test
label and check it physically before a batch.

**Label prints tiny or huge (scaling wrong).**
Set scaling to 100% / "Actual size" in the print dialog (not "Fit to
page"), and verify the selected printer is the thermal printer, not a
virtual/PDF printer.

**Barcode/QR won't scan.**
Print at the printer's native resolution, avoid scaling, ensure the label
isn't faded (thermal head/ribbon/paper quality), and keep a quiet margin
around the code. Test with your scanner on a single label first.

**A4 invoice/slip layout looks wrong.**
Check paper size (A4), orientation and margins in print settings; use print
preview. Long addresses/product names wrap — shorten header/footer text if
the layout crowds.

**Nothing prints.**
Check the printer is on, online in Windows, has paper/labels, and prints a
Windows test page. Then retry from Zorvian's preview with that printer
explicitly selected.

## Data, money & reports

**Dashboard/report totals don't match my expectation.**
First check the date range and filters. Remember: revenue counts on
**delivery**, not order creation; advance/COD collections are cash, not
extra revenue; courier money counts as receivable until **settlement** is
recorded. If a courier paid short, record the settlement as received — the
difference shows as outstanding rather than vanishing.

**Stock went negative / doesn't match the shelf.**
Look at the product's movement history: an order delivered without a
purchase entry, a return restocked incorrectly, or a manual adjustment
usually explains it. Correct with a stock adjustment (with reason), and
record purchases before selling new stock so FIFO costs are right.

**Duplicate order warning — is it real?**
Compare the matched orders (phone/address/products/amount/date). Same
customer ordering again is legitimate — override with authorisation. Same
order entered twice by two staff is the case the warning exists for: cancel
the duplicate instead.

**CSV import shows errors.**
Fix the reported rows (missing required fields, duplicate SKU/phone, bad
numbers/dates) and re-import only the failed rows. Take a backup before
large imports.

## Backup & restore

**Restore refuses the backup / integrity check fails.**
Don't force it. Use the next older verified backup. A backup copied while
incomplete, or stored on a failing drive, may be corrupt — which is why
keeping several dated backups matters. See
[BACKUP_RESTORE.md](BACKUP_RESTORE.md).

**Scheduled backups aren't appearing.**
Check the destination drive is connected, has space, and the schedule/
destination in backup settings is what you expect. Test with a manual
backup to the same destination.

## Performance

**App feels slow with a large database.**
Prefer wired Ethernet for the LAN host; close heavy applications on the
host; narrow report date ranges; avoid bulk imports during peak order
hours. If slowness persists, note database size and version for support.

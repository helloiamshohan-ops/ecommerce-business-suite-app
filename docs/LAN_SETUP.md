# Multi-PC LAN Setup — MERQO e-Commerce Suite

MERQO can run on several PCs in one office/shop **without internet**: one
PC is the **host** and owns the business database; the other PCs connect to
it over the local network (LAN) as **clients**. Everyone works on the same
live data — orders taken on one PC are visible on the others.

## How it works

- The **host PC** runs MERQO in host mode. It centrally manages the
  database, user sessions, transactions and permissions through an embedded
  server in the app.
- **Client PCs** run MERQO in client mode and send every operation to the
  host. Clients do **not** keep their own copy of the business database, and
  never open the database file over a network share (that would risk
  corruption with simultaneous writers).
- Each PC still needs **its own device license**, and all PCs must be
  licensed to the **same Business Identity** to join one business
  environment (see [LICENSE_ACTIVATION.md](LICENSE_ACTIVATION.md)).
- Each staff member logs in with their own username/password; role
  permissions are enforced by the host for every operation, local or remote.

## Before you start

1. Choose the host PC: the most reliable, always-on machine (ideally wired
   by Ethernet, not Wi-Fi, and not a laptop that leaves the shop). If the
   host is off, clients cannot work — plan around that.
2. Install MERQO on every PC and activate each PC's license.
3. Decide where backups will live (external drive/pen drive) — backups are
   taken on/coordinated through the host.
4. Make sure all PCs are on the same LAN (same router/switch) and can reach
   each other. No internet connection is needed or used.

## Step 1 — Start the host

On the host PC:

1. Complete first-run business setup if you haven't (this creates the
   business database on the host). **Enter real data only on the host**
   before clients join, or start fresh and let everyone work through the
   host from the beginning.
2. Open the LAN/host settings in MERQO and **start host mode**. Note the
   **host address and port** shown by the app (for example
   `http://192.168.1.10:47821` — 47821 is the default host port;
   use the exact address your app displays if you changed it).
3. **Windows Firewall:** the first time host mode starts, Windows may ask
   whether to allow MERQO through the firewall. Allow it on **Private**
   networks. If you dismissed the prompt, add an inbound rule manually:
   *Windows Security → Firewall & network protection → Allow an app through
   firewall* → enable MERQO for Private networks; or create an inbound
   TCP rule for the host port you configured. Do **not** expose the host
   port to the internet (no router port-forwarding) — LAN only.
4. Give the host a stable address: reserve its IP in the router (DHCP
   reservation) or set a static LAN IP, so clients don't break when the
   address changes after a restart.

## Step 2 — Connect each client

On each client PC:

1. Launch MERQO and choose client/connect mode.
2. Enter the host address (and port) exactly as shown on the host.
3. Connect, then log in with a user account created on the host (create
   staff accounts and roles on the host first — see the
   [User Guide](USER_GUIDE.md)).
4. Confirm you can see the shared data (e.g. today's orders) and that your
   role permissions look right (financial modules hidden if not authorised).

Connection status is shown in the app (connected/disconnected, host
address, round-trip latency in ms, and the last error). If the connection
drops, the client reports it clearly, retries once automatically, and
keeps probing in the background with backoff — when the host returns, the
client reconnects by itself (no re-login needed; sessions live on the
host). Operations are transaction-safe: retries carry an idempotency key,
so reconnecting or retrying must not create duplicate orders/payments —
if you are ever unsure whether an entry saved, check the list/search
before re-entering it.

## Daily operation notes

- **Host must stay on** while anyone is working, including for printing
  from clients (printers attached to a client PC still print locally; the
  data comes from the host).
- Shut down clients before shutting down the host at day end. Take the
  scheduled/manual **backup on the host** (see
  [BACKUP_RESTORE.md](BACKUP_RESTORE.md)); do not copy the live database
  file by hand while the app is running.
- Keep the host PC physically secure — it holds the entire business
  database. Use Windows user accounts/passwords and restrict who can use it.
> ⚠️ **Plaintext HTTP warning:** LAN traffic between client and host is
> **not encrypted** (there is no certificate authority on an offline shop
> network). Anyone able to sniff your LAN could see session tokens and
> business data. Run LAN mode **only on a trusted private network**:
> strong WPA2/WPA3 Wi-Fi password, no guest network for the host, no
> router port-forwarding, firewall rule limited to Private networks.
> The app shows this warning in LAN settings/status as well.

- Treat your LAN as trusted infrastructure: MERQO's LAN mode is designed
  for a private office network, not for exposure to the public internet.
  Keep the router admin password strong and don't port-forward the host.
- Mixed versions during upgrade: a MERQO (v0.3.0+) client can connect to
  a pre-rebrand host and vice versa (the internal protocol identifier is
  unchanged), but upgrade all PCs to the same version as soon as
  practical.

## Troubleshooting quick checks

| Symptom | Check |
|---|---|
| Client can't connect | Host app running and host mode started? Same LAN? Correct IP/port? Firewall allowed on Private network? |
| Connected yesterday, not today | Host IP changed (set DHCP reservation/static IP); host PC asleep/off; router restarted |
| Login rejected on client | Account exists on the **host**? Correct password? User not disabled? |
| Data looks different between PCs | A PC is running standalone with its own database instead of client mode — reconnect it as a client; don't enter data in standalone |
| Slow responses | Prefer wired Ethernet for host; check Wi-Fi signal; avoid huge imports during peak hours |

More in [TROUBLESHOOTING.md](TROUBLESHOOTING.md).

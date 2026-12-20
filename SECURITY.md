# Security Policy — Zorvian Commerce Suite

Developer/owner: Shohan Khan <helloiamshohan@gmail.com>.

## Reporting a vulnerability

Email **helloiamshohan@gmail.com** with a description, affected version,
and steps to reproduce. Please do not open a public issue for security
problems, and do not include customer data, license private keys, or
passphrases in reports — support will never ask for them. You will get an
acknowledgement and a fix timeline based on severity.

## Licensing private key — handling rules

The Ed25519 **private signing key** is the crown jewel of the licensing
system: whoever holds it can mint valid licenses for any device.

- It lives **only** in the License Generator's encrypted key store
  (passphrase-protected, scrypt + AES-256-GCM) on the owner's PC, plus
  offline encrypted backups under the owner's control.
- It must **never** be committed to this repository (public or private),
  stored in GitHub Secrets/variables, embedded in the main application,
  emailed, or shared with customers/support.
- Only the **public** key is embedded in the main app (build-time, from the
  `ZORVIAN_LICENSE_PUBLIC_KEY_PEM` repository variable via
  `scripts/embed-license-public-key.mjs`). The release workflow rejects a
  value containing `PRIVATE KEY` and refuses to release with an empty key.
- The License Generator EXE is owner-only. Do not distribute it to
  customers; if releases are public, consider keeping that asset private.
- If the private key is ever exposed: treat it as compromised immediately —
  generate a new keypair, ship an app update embedding the new public key,
  and re-issue customer licenses. Removing the leaked copy is not enough.
- Development builds use a development public key whose private half was
  discarded; no license can activate against them, and they must never be
  sold.

## Application security model (summary)

- Renderer is isolated (no Node/DB access); all operations go through named
  methods with server-side auth + role-permission enforcement in the main
  process, identically for LAN clients.
- Passwords are hashed, never stored in plain text. Sessions are
  token-based. Significant actions are audit-logged.
- Licenses are Ed25519-signed and verified offline; tampering, device
  mismatch and business-identity mismatch are rejected. Device
  fingerprinting uses multiple hardware identifiers with fuzzy matching —
  no single spoofable ID is trusted alone.
- LAN mode is for a trusted private network: the host must not be exposed
  to the internet (no port-forwarding). See docs/LAN_SETUP.md.
- Backups contain full business/customer data and must be stored securely;
  restores verify integrity and require explicit confirmation.
- Builds are unsigned (no code-signing certificate); release downloads are
  verifiable via published SHA-256 checksums. We do not claim SmartScreen
  warnings won't appear.

## Repository hygiene

- This is commercial source code; the repository should be **private**.
  Publishing source also publishes the licensing design and License
  Generator code — a conscious owner decision, never an accident.
- `.gitignore` excludes `.env*` (except `.env.example`), `*.pem`, `*.key`,
  license-private files, databases and build outputs. Keep it that way;
  review `git status` before every commit.
- Dependencies must be free/open-source; review new dependencies for
  maintenance and supply-chain risk, and keep the lockfile committed so CI
  installs exact versions (`npm ci`).

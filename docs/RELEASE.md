# Release Process — Zorvian Commerce Suite

How a production release is cut, and the licensing key ceremony that **must**
happen before the first one. Owner: Shohan Khan <helloiamshohan@gmail.com>.

## Versioning

- Semantic versioning: `vMAJOR.MINOR.PATCH` (e.g. `v1.0.0`). Pre-1.0
  development versions are `0.x.y` and are **not** production releases.
- `package.json` `version` is the source of truth; the git tag must match it
  exactly (`v` + version). The release workflow enforces this and fails on
  mismatch.
- Every release gets a `CHANGELOG.md` section (`## [x.y.z] - YYYY-MM-DD`);
  the workflow extracts it as the GitHub Release notes.

## ⚠️ Licensing key ceremony (BEFORE the first production release)

Production licensing depends on one Ed25519 keypair. The **private** key
signs customer licenses inside the License Generator; the **public** key is
embedded in the main app so it can verify licenses offline. Development
builds embed a development public key whose private half was deliberately
discarded — **no license can ever activate against a development build**, so
a production release built without this ceremony would be unsellable. The
release workflow is designed to fail rather than let that happen.

Do this once, carefully, before tagging `v1.0.0` (or the first sold version):

1. **Generate the production keypair in the License Generator** on your own
   PC (first-run key setup). Set a strong passphrase; the private key is
   stored encrypted at rest (scrypt + AES-256-GCM).
2. **Back up the encrypted key store offline** in at least two safe places
   (e.g. encrypted pen drive + offline backup). If you lose the private key
   or its passphrase, you can never issue licenses that already-shipped apps
   accept — every customer would need a new app build with a new public key.
   If the private key leaks, anyone can mint licenses; you would have to
   rotate to a new keypair and re-issue.
3. **Export the public key PEM** from the License Generator (it shows/exports
   it for exactly this purpose). It looks like:
   `-----BEGIN PUBLIC KEY----- … -----END PUBLIC KEY-----`.
4. **Set the GitHub repository variable** (not a secret — a public key is
   not confidential, and a variable keeps it auditable):
   *Repository → Settings → Secrets and variables → Actions → Variables →
   New repository variable*
   - Name: `ZORVIAN_LICENSE_PUBLIC_KEY_PEM`
   - Value: the full public key PEM.
5. **Never** put the private key in GitHub — not as a secret, variable,
   file, or commit. The release workflow explicitly rejects a value
   containing `PRIVATE KEY`. The private key lives only in your encrypted
   License Generator key store and its offline backups.
6. **Test the loop before tagging:** run the release workflow path (or a
   local build with the embed step below), install the built app on a test
   PC/VM, copy its `ZDEV1.…` Device ID into the License Generator, issue a
   license, and confirm the app activates. Also confirm a tampered key and
   a key issued for a different device are rejected.

### How the public key gets into the shipped EXE

`src/main/licensing.ts` contains an embedded public-key constant (a
development key in the repo; there is deliberately **no** runtime
environment override, so a customer machine cannot be pointed at an
attacker's keypair). The release workflow runs
**`scripts/embed-license-public-key.mjs`** before building: it
takes the PEM from the repository variable and rewrites the embedded
public-key constant in the CI checkout, failing loudly if the variable is
empty, malformed, not Ed25519, or a private key. The modified source exists
only on the CI runner and is never committed. A follow-up step verifies the
compiled output actually contains a public key. Local production-style
builds must do the same:

```bash
ZORVIAN_LICENSE_PUBLIC_KEY_PEM="$(cat public-key.pem)" node scripts/embed-license-public-key.mjs
npm run dist:win   # then revert the source change: git checkout -- src/main/licensing.ts
```

CI artifacts (`.github/workflows/ci.yml`) deliberately do **not** embed the
production key: they are unsigned verification builds that cannot activate
customer licenses and must never be sold or given to customers.

## Cutting a release

Preconditions: `main` is green in CI; acceptance checks pass (offline
operation, database/backup/restore, finance calculations, printing, LAN,
role permissions, licensing, both Windows builds); key ceremony done;
repository visibility decision made consciously (this is commercial source —
private is strongly recommended).

1. Update `package.json` version and `CHANGELOG.md` (move *Unreleased*
   entries into the new version section with the date). Commit to `main`
   (via `release/*` branch + PR per [CONTRIBUTING.md](../CONTRIBUTING.md)).
2. Tag and push:
   ```bash
   git tag v1.0.0
   git push origin v1.0.0
   ```
3. `.github/workflows/release.yml` runs on a Windows runner and:
   - fails if `ZORVIAN_LICENSE_PUBLIC_KEY_PEM` is empty/invalid/private;
   - fails if the tag doesn't match `package.json` version;
   - installs with `npm ci`, typechecks, runs the full test suite;
   - embeds the production public key (above) and builds;
   - generates `build/icon.ico` via `scripts/make-icon.mjs`;
   - packages the main app (NSIS installer + portable) and the License
     Generator (portable), unsigned;
   - generates `SHA256SUMS.txt`;
   - creates the GitHub Release with EXEs, checksums, README, and notes
     from `CHANGELOG.md`.
   A failed test or guard means **no release is published** — fix forward
   with a new version/tag; never move a published tag.
4. **Verify the published release yourself** before announcing it:
   - download the EXEs and `SHA256SUMS.txt` from the release page and check
     the hashes match;
   - install on a clean Windows PC/VM (expect the SmartScreen warning —
     unsigned build), activate with a License-Generator-issued license for
     that device, run first-run setup, create a product/order, print a
     thermal label and an A4 invoice;
   - confirm the License Generator EXE from the release opens and can issue
     a license (using your real key store — handle with care);
   - check the release notes and version shown in the app's About section.

## What a release contains

| Asset | Audience |
|---|---|
| `Zorvian Commerce Suite Setup <version>.exe` (NSIS) | Customers |
| `Zorvian-Portable-<version>.exe` | Customers |
| `Zorvian-License-Generator-<version>.exe` | **Owner only — do not distribute to customers.** Consider removing it from the public release assets and keeping the CI/release artifact privately if the repository or release is public. |
| `SHA256SUMS.txt` | Everyone (download verification) |
| `README.md` | Everyone |

Builds are unsigned (no code-signing certificate). Do not claim SmartScreen
warnings will not appear; the installation guide explains verification via
checksums instead.

## Icon generation

`build/icon.svg` is the brand source. electron-builder needs
`build/icon.ico`; `scripts/make-icon.mjs` rasterises the same mark
procedurally with Node built-ins only (no ImageMagick/Inkscape dependency on
the runner) into a multi-size (16–256 px) PNG-embedded ICO, and fails loudly
on error so CI never ships an icon-less build silently. If the SVG geometry
or colours change, mirror the change in the script constants.

## Hotfixes

Branch `fix/*` from `main`, fix, test, bump PATCH version, update
CHANGELOG, merge, tag. Never re-tag or overwrite a published release's
assets; customers verify checksums against what was published.

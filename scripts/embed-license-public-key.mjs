#!/usr/bin/env node
/**
 * Embed the production license PUBLIC key into the main app at build time.
 *
 * Why this exists: src/main/licensing.ts reads
 * process.env.ZORVIAN_LICENSE_PUBLIC_KEY_PEM at runtime and otherwise falls
 * back to a development public key whose private half was discarded — so a
 * packaged customer app (which has no such env var) could never activate any
 * license. The release workflow therefore runs this script BEFORE building:
 * it replaces the DEVELOPMENT_PUBLIC_KEY_PEM constant's PEM in
 * src/main/licensing.ts with the owner's production public key supplied via
 * the ZORVIAN_LICENSE_PUBLIC_KEY_PEM environment variable (GitHub repository
 * variable). The compiled output then carries the production key inside the
 * EXE, and customer machines need no environment configuration.
 *
 * Safety: refuses to run if the variable is empty, is not a PEM public key,
 * or contains a PRIVATE key; fails if the constant cannot be found or the
 * old PEM is still present afterwards. Never commit the modified file — CI
 * discards the checkout after the release build.
 *
 * Usage: ZORVIAN_LICENSE_PUBLIC_KEY_PEM="-----BEGIN PUBLIC KEY-----..." \
 *          node scripts/embed-license-public-key.mjs [path-to-licensing.ts]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createPublicKey } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

function fail(message) {
  console.error(`::error::embed-license-public-key: ${message}`);
  process.exit(1);
}

let pem = process.env.ZORVIAN_LICENSE_PUBLIC_KEY_PEM ?? '';
// Repository variables / shells may carry literal "\n" escapes.
if (pem.includes('\\n')) pem = pem.replace(/\\n/g, '\n');
pem = pem.trim();

if (!pem) {
  fail('ZORVIAN_LICENSE_PUBLIC_KEY_PEM is empty. Refusing to build a release ' +
    'that would embed the development key (no customer license could ever ' +
    'activate). Complete the key ceremony in docs/RELEASE.md first.');
}
if (/PRIVATE KEY/.test(pem)) {
  fail('A PRIVATE key was supplied. Remove it from GitHub immediately, treat ' +
    'it as compromised, and generate a fresh keypair (docs/RELEASE.md). ' +
    'Only the PUBLIC key belongs in the repository variable.');
}
if (!pem.includes('-----BEGIN PUBLIC KEY-----') || !pem.includes('-----END PUBLIC KEY-----')) {
  fail('ZORVIAN_LICENSE_PUBLIC_KEY_PEM does not look like a PEM public key.');
}
try {
  const key = createPublicKey(pem);
  if (key.asymmetricKeyType !== 'ed25519') {
    fail(`Expected an Ed25519 public key, got "${key.asymmetricKeyType}".`);
  }
} catch (err) {
  if (process.exitCode) throw err;
  fail(`Public key PEM could not be parsed: ${err.message}`);
}
// Normalise to a single trailing newline, as in the source constant.
pem = `${pem}\n`;

const target = resolve(
  process.argv[2] ??
    resolve(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'main', 'licensing.ts'),
);
const source = readFileSync(target, 'utf8');

// Replace the PEM inside: const DEVELOPMENT_PUBLIC_KEY_PEM = `-----BEGIN ...`;
// \r? handles Windows CRLF checkouts (GitHub windows-latest runners).
const pattern = /(const DEVELOPMENT_PUBLIC_KEY_PEM = `)-----BEGIN PUBLIC KEY-----[\s\S]*?-----END PUBLIC KEY-----\r?\n?(`;)/;
const match = source.match(pattern);
if (!match) {
  fail(`Could not find the DEVELOPMENT_PUBLIC_KEY_PEM constant in ${target}. ` +
    'The licensing source layout changed — update this script before releasing.');
}
const oldPem = match[0].slice(match[1].length, -match[2].length);
if (oldPem.trim() === pem.trim()) {
  console.log('Production public key already embedded; nothing to do.');
  process.exit(0);
}
const updated = source.replace(pattern, `$1${pem}$2`);
if (updated.includes(oldPem.trim())) {
  fail('Old (development) public key is still present after replacement.');
}
if (!updated.includes(pem.trim())) {
  fail('Production public key not present after replacement.');
}
writeFileSync(target, updated);
console.log(`Embedded production license public key into ${target}`);
console.log('Reminder: do not commit this modification; it is a CI build-time step.');

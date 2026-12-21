/**
 * MERQO e-Commerce Suite — hardware device fingerprinting.
 *
 * On Windows the fingerprint is derived from stable hardware identifiers read
 * via CIM (Win32_ComputerSystemProduct UUID, Win32_BaseBoard serial,
 * Win32_BIOS serial). Win32_Processor ProcessorId is deliberately NOT used:
 * it is identical across PCs with the same CPU model, so it is not a device
 * identifier (SECURITY_REVIEW M8). These survive Windows
 * reinstallation / OS corruption; they do NOT survive a motherboard
 * replacement, which is expected — the owner re-issues a license then.
 *
 * Each raw identifier is hashed individually (component hash) and the device
 * fingerprint is sha256 over the sorted component hashes. Keeping component
 * hashes lets licensing do fuzzy matching (>= 2 components) when one
 * identifier changes or stops being reported.
 *
 * Raw hardware identifiers never leave this module — only hashes do.
 * This module never throws: on any failure it degrades to weaker identifiers
 * and marks them as such in `sources`.
 */
import { execFile } from 'child_process';
import { createHash } from 'crypto';
import { readFile } from 'fs/promises';
import * as os from 'os';

export interface DeviceFingerprint {
  /** sha256 hex over sorted component hashes. */
  fingerprint: string;
  /** Component name -> sha256 hex of that hardware identifier. */
  components: Record<string, string>;
  /** Component name -> where it came from ('cim' | 'machine-id' | 'fallback'). */
  sources: Record<string, string>;
  /** True when only weak fallback identifiers were available. */
  weak: boolean;
}

const PLACEHOLDERS = new Set([
  '',
  'to be filled by o.e.m.',
  'to be filled by o.e.m',
  'default string',
  'none',
  'n/a',
  'na',
  'not applicable',
  'not specified',
  'unknown',
  'system serial number',
  'serial number',
  'oem',
  '0123456789',
  '123456789',
  '00000000-0000-0000-0000-000000000000',
  'ffffffff-ffff-ffff-ffff-ffffffffffff',
  '000000000000',
  'ffffffffffff',
  '0123456789abcdef',
  '1234567890',
  'to be filled by oem',
  'system manufacturer',
  'system product name',
  'invalid',
  'empty',
  'not available',
  'no serial number',
  'asset tag',
  'chassis asset tag',
]);

/** Normalise and validate a raw hardware identifier; null if placeholder/junk. */
export function sanitiseIdentifier(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim().replace(/^\{|\}$/g, '').replace(/\s+/g, ' ');
  if (value.length < 4) return null;
  const lower = value.toLowerCase();
  if (PLACEHOLDERS.has(lower)) return null;
  if (/^0+$/.test(value.replace(/[- ]/g, ''))) return null; // all-zero ids
  if (/^f+$/i.test(value.replace(/[- ]/g, ''))) return null; // all-F ids
  if (/^(.)\1+$/.test(value.replace(/[- ]/g, ''))) return null; // repeated char
  return lower;
}

// NOTE (rebrand): the 'zorvian-component:'/'zorvian-device:' hash salts are
// internal identifiers baked into every issued license's fingerprint. They
// MUST NOT change, or existing activations would stop matching their device.
function hashComponent(name: string, normalisedValue: string): string {
  return createHash('sha256').update(`zorvian-component:${name}:${normalisedValue}`).digest('hex');
}

function fingerprintFromComponents(components: Record<string, string>): string {
  const sorted = Object.keys(components)
    .sort()
    .map((name) => `${name}=${components[name]}`)
    .join('|');
  return createHash('sha256').update(`zorvian-device:${sorted}`).digest('hex');
}

function runCommand(
  file: string,
  args: string[],
  timeoutMs: number,
): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      execFile(
        file,
        args,
        { timeout: timeoutMs, windowsHide: true, maxBuffer: 1024 * 1024 },
        (err, stdout) => resolve(err ? null : stdout),
      );
    } catch {
      resolve(null);
    }
  });
}

const WINDOWS_CIM_SCRIPT = [
  "$ErrorActionPreference='SilentlyContinue'",
  '$o=[ordered]@{}',
  '$o.systemUuid=(Get-CimInstance Win32_ComputerSystemProduct).UUID',
  '$o.motherboardSerial=(Get-CimInstance Win32_BaseBoard).SerialNumber',
  '$o.biosSerial=(Get-CimInstance Win32_BIOS).SerialNumber',
  '$o | ConvertTo-Json -Compress',
].join('; ');

async function windowsComponents(): Promise<Record<string, string>> {
  const out = await runCommand(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', WINDOWS_CIM_SCRIPT],
    10000,
  );
  if (!out) return {};
  try {
    // PowerShell may emit a BOM or stray lines; take the last JSON-looking line.
    const line = out
      .split(/\r?\n/)
      .map((l) => l.trim().replace(/^﻿/, ''))
      .filter((l) => l.startsWith('{'))
      .pop();
    if (!line) return {};
    const parsed = JSON.parse(line) as Record<string, unknown>;
    const raw: Record<string, string> = {};
    for (const [name, value] of Object.entries(parsed)) {
      const clean = sanitiseIdentifier(value);
      if (clean) raw[name] = clean;
    }
    return raw;
  } catch {
    return {};
  }
}

async function posixComponents(): Promise<Record<string, string>> {
  const raw: Record<string, string> = {};
  if (process.platform === 'linux') {
    for (const path of ['/etc/machine-id', '/var/lib/dbus/machine-id']) {
      try {
        const clean = sanitiseIdentifier(await readFile(path, 'utf8'));
        if (clean) {
          raw.machineId = clean;
          break;
        }
      } catch {
        /* try next */
      }
    }
    try {
      const clean = sanitiseIdentifier(
        await readFile('/sys/class/dmi/id/product_uuid', 'utf8'),
      );
      if (clean) raw.systemUuid = clean;
    } catch {
      /* not readable without root on many systems */
    }
  } else if (process.platform === 'darwin') {
    const out = await runCommand(
      'ioreg',
      ['-rd1', '-c', 'IOPlatformExpertDevice'],
      5000,
    );
    const match = out?.match(/"IOPlatformUUID"\s*=\s*"([^"]+)"/);
    const clean = match ? sanitiseIdentifier(match[1]) : null;
    if (clean) raw.systemUuid = clean;
  }
  return raw;
}

let cached: Promise<DeviceFingerprint> | null = null;

export function getDeviceFingerprint(): Promise<DeviceFingerprint> {
  if (!cached) cached = computeDeviceFingerprint();
  return cached;
}

/** Test/refresh hook: forget the cached fingerprint. */
export function resetFingerprintCache(): void {
  cached = null;
}

async function computeDeviceFingerprint(): Promise<DeviceFingerprint> {
  const components: Record<string, string> = {};
  const sources: Record<string, string> = {};
  try {
    const raw =
      process.platform === 'win32' ? await windowsComponents() : await posixComponents();
    for (const [name, value] of Object.entries(raw)) {
      components[name] = hashComponent(name, value);
      sources[name] = process.platform === 'win32' ? 'cim' : 'machine-id';
    }
  } catch {
    /* fall through to fallback below */
  }

  let weak = false;
  if (Object.keys(components).length === 0) {
    // Last resort (non-Windows dev machines, locked-down systems). This is
    // WEAK: hostname/platform/arch are easily changed and not unique. It keeps
    // the app usable for development but must not be relied on commercially —
    // on real customer Windows PCs the CIM identifiers above are available.
    weak = true;
    const fallback = `${os.hostname()}|${process.platform}|${process.arch}`;
    components.hostFallback = hashComponent('hostFallback', fallback.toLowerCase());
    sources.hostFallback = 'fallback';
  }

  return {
    fingerprint: fingerprintFromComponents(components),
    components,
    sources,
    weak,
  };
}

// ---------------------------------------------------------------------------
// Device ID presentation / exchange format
// ---------------------------------------------------------------------------

/** Human-readable grouped fingerprint, e.g. "A1B2-C3D4-…" (first 32 hex chars). */
export function formatDeviceId(fingerprint: string): string {
  const hex = (fingerprint ?? '').replace(/[^0-9a-f]/gi, '').toUpperCase().slice(0, 32);
  return hex.replace(/(.{4})(?=.)/g, '$1-');
}

export const DEVICE_TOKEN_PREFIX = 'MDEV1';
/** Pre-rebrand device-token prefix: accepted on parse, never issued. */
export const LEGACY_DEVICE_TOKEN_PREFIX = 'ZDEV1';

/**
 * Full exchange token a customer sends the vendor. Encodes the fingerprint AND
 * component hashes so the issued license can fuzzy-match later:
 *   MDEV1.<base64url(JSON {f: fingerprint, c: components})>
 * (Legacy ZDEV1. tokens parse identically.)
 */
export function encodeDeviceId(device: {
  fingerprint: string;
  components?: Record<string, string>;
}): string {
  const payload = JSON.stringify({ f: device.fingerprint, c: device.components ?? {} });
  return `${DEVICE_TOKEN_PREFIX}.${Buffer.from(payload, 'utf8').toString('base64url')}`;
}

export interface ParsedDeviceId {
  fingerprint: string;
  components: Record<string, string>;
}

/**
 * Parse whatever the customer sent: an MDEV1 (or legacy ZDEV1) token, a bare
 * 64-hex fingerprint,
 * or a grouped display ID (rejected if truncated — a 32-char display ID is not
 * enough to bind a license). Returns null when unusable.
 */
export function parseDeviceId(input: string): ParsedDeviceId | null {
  const cleaned = (input ?? '').trim().replace(/\s+/g, '');
  if (!cleaned) return null;
  const tokenPrefix = [DEVICE_TOKEN_PREFIX, LEGACY_DEVICE_TOKEN_PREFIX]
    .find((prefix) => cleaned.startsWith(`${prefix}.`));
  if (tokenPrefix) {
    try {
      const parsed = JSON.parse(
        Buffer.from(cleaned.slice(tokenPrefix.length + 1), 'base64url').toString('utf8'),
      ) as { f?: unknown; c?: unknown };
      if (typeof parsed.f !== 'string' || !/^[0-9a-f]{64}$/i.test(parsed.f)) return null;
      const components: Record<string, string> = {};
      if (parsed.c && typeof parsed.c === 'object' && !Array.isArray(parsed.c)) {
        for (const [name, hash] of Object.entries(parsed.c as Record<string, unknown>)) {
          if (typeof hash === 'string' && /^[0-9a-f]{64}$/i.test(hash)) {
            components[name] = hash.toLowerCase();
          }
        }
      }
      return { fingerprint: parsed.f.toLowerCase(), components };
    } catch {
      return null;
    }
  }
  const hexOnly = cleaned.replace(/-/g, '');
  if (/^[0-9a-f]{64}$/i.test(hexOnly)) {
    return { fingerprint: hexOnly.toLowerCase(), components: {} };
  }
  return null;
}

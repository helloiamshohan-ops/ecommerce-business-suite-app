// Business-logo storage (Track D). The customer's own logo — distinct from
// the fixed MERQO app icon (build/icon.ico, embedded at packaging time).
//
// Flow: renderer (Settings UI) sends a data URL via settings.uploadLogo;
// this module validates it, writes the bytes to <dataDir>/branding/logo.<ext>
// and stores only the *relative* path in settings (key `logoPath`, internal:
// not writable/exposed via settings.update/get). settings.get and print
// rendering read the file back as a data URL (logoDataUrl), so LAN clients
// and print previews never need filesystem access to the host.
//
// Validation is by magic bytes, never by the declared MIME alone: PNG, JPEG
// and WebP only, max 2 MB. SVG/XML/HTML (scriptable) and everything else is
// rejected even if the data URL claims to be an image.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { randomBytes } from 'node:crypto';
import { ApiError } from './helpers';

export const LOGO_MAX_BYTES = 2 * 1024 * 1024; // 2 MB
export const LOGO_SETTING_KEY = 'logoPath'; // relative path, e.g. branding/logo.png

export type LogoKind = 'png' | 'jpeg' | 'webp';

const KIND_INFO: Record<LogoKind, { ext: string; mime: string }> = {
  png: { ext: 'png', mime: 'image/png' },
  jpeg: { ext: 'jpg', mime: 'image/jpeg' },
  webp: { ext: 'webp', mime: 'image/webp' },
};
const LOGO_EXTS = Object.values(KIND_INFO).map((i) => i.ext);

/** Sniff the real format from magic bytes; null for anything else. */
export function detectLogoKind(buf: Buffer): LogoKind | null {
  if (buf.length >= 8 &&
      buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
      buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a) return 'png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.length >= 12 &&
      buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

export interface LogoImageInfo {
  kind: LogoKind;
  width: number;
  height: number;
  /** width / height, rounded to 4dp (e.g. 2.5 for a wide wordmark). */
  aspectRatio: number;
  /** True when the file carries an alpha channel (transparent PNG/WebP). */
  hasAlpha: boolean;
  sizeBytes: number;
}

/** Sanity caps: a logo never needs to be huge; absurd declared dimensions
 *  are a decompression-bomb / corrupt-header signal. */
export const LOGO_MAX_DIMENSION = 10000;
export const LOGO_MAX_PIXELS = 40_000_000;

function pngInfo(buf: Buffer): { width: number; height: number; hasAlpha: boolean } | null {
  // IHDR is always the first chunk: length(4) 'IHDR' width(4) height(4)
  // bitDepth(1) colorType(1) ... Color types 4 (grey+alpha) and 6 (RGBA)
  // carry alpha; a tRNS chunk adds transparency to palette/grey/RGB.
  if (buf.length < 33 || buf.toString('ascii', 12, 16) !== 'IHDR') return null;
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const colorType = buf[25];
  let hasAlpha = colorType === 4 || colorType === 6;
  if (!hasAlpha) {
    let off = 8;
    while (off + 12 <= buf.length) {
      const len = buf.readUInt32BE(off);
      const type = buf.toString('ascii', off + 4, off + 8);
      if (type === 'tRNS') { hasAlpha = true; break; }
      if (type === 'IDAT' || type === 'IEND' || len > buf.length) break;
      off += 12 + len;
    }
  }
  return { width, height, hasAlpha };
}

function jpegInfo(buf: Buffer): { width: number; height: number; hasAlpha: boolean } | null {
  // Walk marker segments to a Start-Of-Frame (SOF0/1/2/3/5/6/7/9/10/11/
  // 13/14/15 — all except DHT C4, JPG C8, DAC CC): precision(1)
  // height(2) width(2). JPEG has no alpha channel.
  let off = 2; // skip SOI
  while (off + 4 <= buf.length) {
    if (buf[off] !== 0xff) return null;
    let marker = buf[off + 1];
    while (marker === 0xff && off + 2 < buf.length) { off++; marker = buf[off + 1]; }
    if (marker === 0xd9 || marker === 0xda) return null; // EOI / SOS before SOF
    const len = buf.readUInt16BE(off + 2);
    if (len < 2 || off + 2 + len > buf.length) return null;
    const isSof = marker >= 0xc0 && marker <= 0xcf &&
      marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) {
      if (len < 7) return null;
      return {
        height: buf.readUInt16BE(off + 5),
        width: buf.readUInt16BE(off + 7),
        hasAlpha: false,
      };
    }
    off += 2 + len;
  }
  return null;
}

function webpInfo(buf: Buffer): { width: number; height: number; hasAlpha: boolean } | null {
  if (buf.length < 21) return null;
  const chunk = buf.toString('ascii', 12, 16);
  if (chunk === 'VP8X') {
    // flags(1: alpha = 0x10) reserved(3) width-1(3 LE) height-1(3 LE)
    if (buf.length < 30) return null;
    const u24le = (o: number): number => buf[o] | (buf[o + 1] << 8) | (buf[o + 2] << 16);
    return {
      width: u24le(24) + 1, height: u24le(27) + 1,
      hasAlpha: (buf[20] & 0x10) !== 0,
    };
  }
  if (chunk === 'VP8L') {
    // signature(1)=0x2f, then 14-bit width-1, 14-bit height-1,
    // alpha_used(1 bit), version(3 bits), packed little-endian.
    if (buf.length < 25 || buf[20] !== 0x2f) return null;
    const bits = buf.readUInt32LE(21);
    return {
      width: (bits & 0x3fff) + 1,
      height: ((bits >> 14) & 0x3fff) + 1,
      hasAlpha: ((bits >> 28) & 1) === 1,
    };
  }
  if (chunk === 'VP8 ') {
    // Lossy: frame tag(3) start code 9d 01 2a(3) scale+width(2) scale+height(2)
    if (buf.length < 30 || buf[23] !== 0x9d || buf[24] !== 0x01 || buf[25] !== 0x2a) {
      return null;
    }
    return {
      width: buf.readUInt16LE(26) & 0x3fff,
      height: buf.readUInt16LE(28) & 0x3fff,
      hasAlpha: false, // alpha would be a separate ALPH chunk in VP8X
    };
  }
  return null;
}

/**
 * Dimensions / aspect / alpha parsed from the image HEADER (no decode).
 * Returns null when the header is missing/truncated or declares absurd
 * dimensions — such a file is not a usable logo even if its magic bytes
 * looked right.
 */
export function logoImageInfo(buf: Buffer, kind?: LogoKind): LogoImageInfo | null {
  const detected = kind ?? detectLogoKind(buf);
  if (!detected) return null;
  const info = detected === 'png' ? pngInfo(buf)
    : detected === 'jpeg' ? jpegInfo(buf) : webpInfo(buf);
  if (!info) return null;
  const { width, height } = info;
  if (!Number.isInteger(width) || !Number.isInteger(height) ||
      width < 1 || height < 1 ||
      width > LOGO_MAX_DIMENSION || height > LOGO_MAX_DIMENSION ||
      width * height > LOGO_MAX_PIXELS) return null;
  return {
    kind: detected, width, height,
    aspectRatio: Math.round((width / height) * 10000) / 10000,
    hasAlpha: info.hasAlpha,
    sizeBytes: buf.length,
  };
}

/**
 * Parse + validate an uploaded data URL. Throws ApiError with a user-facing
 * message on any problem; returns the decoded bytes and sniffed kind.
 */
export function parseLogoDataUrl(dataUrl: unknown): {
  buf: Buffer; kind: LogoKind; info: LogoImageInfo;
} {
  if (typeof dataUrl !== 'string' || !dataUrl) {
    throw new ApiError('dataUrl is required');
  }
  // Reject oversized payloads before decoding (base64 inflates by ~4/3).
  if (dataUrl.length > Math.ceil(LOGO_MAX_BYTES / 3) * 4 + 64) {
    throw new ApiError('Logo image is too large (max 2 MB).');
  }
  const m = /^data:image\/(png|jpe?g|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl.trim());
  if (!m) {
    throw new ApiError('Logo must be a PNG, JPG or WebP image (SVG is not supported).');
  }
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length === 0) throw new ApiError('Logo image is empty.');
  if (buf.length > LOGO_MAX_BYTES) throw new ApiError('Logo image is too large (max 2 MB).');
  const kind = detectLogoKind(buf);
  if (!kind) {
    throw new ApiError('Logo file is not a valid PNG, JPG or WebP image.');
  }
  const declared: LogoKind = m[1] === 'png' ? 'png' : m[1] === 'webp' ? 'webp' : 'jpeg';
  if (kind !== declared) {
    throw new ApiError('Logo image content does not match its declared type.');
  }
  const info = logoImageInfo(buf, kind);
  if (!info) {
    throw new ApiError(
      'Logo image header is unreadable or its dimensions are invalid. ' +
      'Please upload a valid PNG, JPG or WebP file.');
  }
  return { buf, kind, info };
}

/**
 * Validate a stored/legacy data URL for display or print. Returns a
 * normalised data URL, or null if it is not a safe logo image. Never throws:
 * a corrupt legacy value must not break settings.get or printing.
 */
export function validateLogoDataUrl(dataUrl: unknown): string | null {
  try {
    const { buf, kind } = parseLogoDataUrl(dataUrl);
    return `data:${KIND_INFO[kind].mime};base64,${buf.toString('base64')}`;
  } catch {
    return null;
  }
}

/** Dependencies injected by service.ts (keeps this module DB-free/testable). */
export interface BrandingDeps {
  dataDir: string;
  getSetting: (key: string) => string | null;
  setSetting: (key: string, value: string) => void;
  deleteSetting: (key: string) => void;
  /** Pre-upload-feature logo (businesses.logo / settings.logo free text).
   *  Only surfaced if it validates as a real image data URL. */
  getLegacyLogo?: () => string | null;
  /** Clear the legacy logo so removeLogo cannot resurrect it. */
  clearLegacyLogo?: () => void;
}

function brandingDir(deps: BrandingDeps): string {
  return path.join(deps.dataDir, 'branding');
}

/** Absolute path for a stored relative logo path, or null if it does not
 *  point at exactly <dataDir>/branding/logo.<known ext> (path-traversal and
 *  tampered-settings defence: the setting is never trusted as a raw path). */
function resolveStoredLogoPath(deps: BrandingDeps, rel: string | null): string | null {
  if (!rel) return null;
  const m = /^branding[\\/]logo\.(png|jpg|webp)$/.exec(rel.trim());
  if (!m) return null;
  return path.join(brandingDir(deps), `logo.${m[1]}`);
}

function deleteLogoFiles(deps: BrandingDeps, exceptExt?: string): void {
  for (const ext of LOGO_EXTS) {
    if (ext === exceptExt) continue;
    try { fs.rmSync(path.join(brandingDir(deps), `logo.${ext}`), { force: true }); }
    catch { /* a locked/missing old file must not fail the upload */ }
  }
}

/** Current logo as a data URL (uploaded file first, validated legacy second),
 *  or null. Re-validates magic bytes + size on every read so a tampered or
 *  oversized file on disk is never served to the renderer/print. */
function readStoredLogo(deps: BrandingDeps): {
  dataUrl: string; info: LogoImageInfo;
} | null {
  const file = resolveStoredLogoPath(deps, deps.getSetting(LOGO_SETTING_KEY));
  if (file) {
    try {
      const stat = fs.statSync(file);
      if (stat.isFile() && stat.size > 0 && stat.size <= LOGO_MAX_BYTES) {
        const buf = fs.readFileSync(file);
        const kind = detectLogoKind(buf);
        const info = kind ? logoImageInfo(buf, kind) : null;
        if (kind && info && KIND_INFO[kind].ext === path.extname(file).slice(1)) {
          return {
            dataUrl: `data:${KIND_INFO[kind].mime};base64,${buf.toString('base64')}`,
            info,
          };
        }
      }
    } catch { /* missing/unreadable file -> fall through to legacy/null */ }
  }
  if (deps.getLegacyLogo) {
    try {
      const { buf, kind, info } = parseLogoDataUrl(deps.getLegacyLogo());
      return {
        dataUrl: `data:${KIND_INFO[kind].mime};base64,${buf.toString('base64')}`,
        info,
      };
    } catch { return null; }
  }
  return null;
}

export function readLogoDataUrl(deps: BrandingDeps): string | null {
  return readStoredLogo(deps)?.dataUrl ?? null;
}

/** Dimensions/aspect/alpha of the current logo (null when unset/invalid),
 *  for the Settings preview. Same validation as readLogoDataUrl. */
export function readLogoInfo(deps: BrandingDeps): LogoImageInfo | null {
  return readStoredLogo(deps)?.info ?? null;
}

/** settings.uploadLogo handler body. Replaces any previous logo file. */
export function uploadLogo(deps: BrandingDeps, dataUrl: unknown): {
  logoDataUrl: string; logoInfo: LogoImageInfo;
} {
  const { buf, kind, info } = parseLogoDataUrl(dataUrl);
  const { ext, mime } = KIND_INFO[kind];
  const dir = brandingDir(deps);
  fs.mkdirSync(dir, { recursive: true });
  // Write to a temp file in the same directory, then rename over the target
  // so a crash mid-write never leaves a truncated logo in place.
  const tmp = path.join(dir, `logo.${ext}.tmp-${randomBytes(6).toString('hex')}`);
  try {
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, path.join(dir, `logo.${ext}`));
  } catch (err) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ }
    throw err;
  }
  deleteLogoFiles(deps, ext); // replace: old-format file must not linger
  deps.setSetting(LOGO_SETTING_KEY, `branding/logo.${ext}`);
  return {
    logoDataUrl: `data:${mime};base64,${buf.toString('base64')}`,
    logoInfo: info,
  };
}

/** settings.removeLogo handler body. Idempotent. */
export function removeLogo(deps: BrandingDeps): {
  logoDataUrl: null; logoInfo: null;
} {
  deleteLogoFiles(deps);
  deps.deleteSetting(LOGO_SETTING_KEY);
  deps.clearLegacyLogo?.();
  return { logoDataUrl: null, logoInfo: null };
}

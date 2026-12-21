// Business-logo storage (Track D). The customer's own logo — distinct from
// the fixed Zorvian app icon (build/icon.ico, embedded at packaging time).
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

/**
 * Parse + validate an uploaded data URL. Throws ApiError with a user-facing
 * message on any problem; returns the decoded bytes and sniffed kind.
 */
export function parseLogoDataUrl(dataUrl: unknown): { buf: Buffer; kind: LogoKind } {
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
  return { buf, kind };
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
export function readLogoDataUrl(deps: BrandingDeps): string | null {
  const file = resolveStoredLogoPath(deps, deps.getSetting(LOGO_SETTING_KEY));
  if (file) {
    try {
      const stat = fs.statSync(file);
      if (stat.isFile() && stat.size > 0 && stat.size <= LOGO_MAX_BYTES) {
        const buf = fs.readFileSync(file);
        const kind = detectLogoKind(buf);
        if (kind && KIND_INFO[kind].ext === path.extname(file).slice(1)) {
          return `data:${KIND_INFO[kind].mime};base64,${buf.toString('base64')}`;
        }
      }
    } catch { /* missing/unreadable file -> fall through to legacy/null */ }
  }
  return deps.getLegacyLogo ? validateLogoDataUrl(deps.getLegacyLogo()) : null;
}

/** settings.uploadLogo handler body. Replaces any previous logo file. */
export function uploadLogo(deps: BrandingDeps, dataUrl: unknown): { logoDataUrl: string } {
  const { buf, kind } = parseLogoDataUrl(dataUrl);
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
  return { logoDataUrl: `data:${mime};base64,${buf.toString('base64')}` };
}

/** settings.removeLogo handler body. Idempotent. */
export function removeLogo(deps: BrandingDeps): { logoDataUrl: null } {
  deleteLogoFiles(deps);
  deps.deleteSetting(LOGO_SETTING_KEY);
  deps.clearLegacyLogo?.();
  return { logoDataUrl: null };
}

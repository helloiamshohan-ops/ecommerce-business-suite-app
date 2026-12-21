// Track D: business-logo upload/remove/read, print embedding, permissions.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { ZorvianService } from '../src/main/service';
import { LOGO_MAX_BYTES, detectLogoKind, parseLogoDataUrl } from '../src/main/branding';
import type { LicensePayload } from '../src/shared/types';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

const PAYLOAD: LicensePayload = {
  v: 1, licenseId: 'lic-1', businessId: 'biz-1', businessName: 'Test Shop',
  ownerName: 'Owner', deviceFingerprint: 'fp-1', type: 'lifetime',
  issuedAt: new Date().toISOString(), expiresAt: null,
};

// Tiny fixtures generated in-test (magic bytes are what validation checks).
const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64');
// JPEG with a real SOF0 segment declaring 320x160.
const JPEG_MIN = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.from('JFIF\0', 'ascii'),
  Buffer.alloc(9),
  Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0xa0, 0x01, 0x40, 0x03]),
  Buffer.alloc(9), Buffer.from([0xff, 0xd9]),
]);
// WebP VP8X declaring 200x100 with the alpha flag set.
const WEBP_MIN = Buffer.concat([
  Buffer.from('RIFF', 'ascii'), Buffer.from([0x16, 0, 0, 0]),
  Buffer.from('WEBPVP8X', 'ascii'), Buffer.from([0x0a, 0, 0, 0]),
  Buffer.from([0x10, 0, 0, 0, 199, 0, 0, 99, 0, 0]),
]);
const dataUrl = (mime: string, buf: Buffer): string =>
  `data:${mime};base64,${buf.toString('base64')}`;
const PNG_URL = dataUrl('image/png', PNG_1PX);

let dir: string;
let svc: ZorvianService;
let token: string;

const call = (method: string, params: Any = {}, tok: string = token): Promise<Any> =>
  svc.dispatch(method, { ...params, _token: tok });
const brandingFile = (name: string): string => path.join(dir, 'branding', name);

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zorvian-logo-'));
  svc = new ZorvianService({
    dbPath: path.join(dir, 'test.db'), dataDir: dir, version: '0.1.0-test',
    verifyLicense: (key) => key === 'GOOD-KEY'
      ? { valid: true, payload: PAYLOAD } : { valid: false, reason: 'bad key' },
    getFingerprint: async () => ({ fingerprint: 'fp-1', components: { a: '1', b: '2' } }),
  });
  await svc.dispatch('system.setupBusiness', {
    businessName: 'Test Shop', ownerName: 'Owner', phone: '01700000000',
    adminUsername: 'admin', adminPassword: 'secret1234',
  });
  await svc.dispatch('system.activate', { licenseKey: 'GOOD-KEY' });
  token = (await svc.dispatch('auth.login', { username: 'admin', password: 'secret1234' }) as Any).token;
});
afterEach(() => { svc.close(); fs.rmSync(dir, { recursive: true, force: true }); });

describe('logo validation (magic bytes, not declared MIME)', () => {
  it('detects png/jpeg/webp and rejects everything else', () => {
    expect(detectLogoKind(PNG_1PX)).toBe('png');
    expect(detectLogoKind(JPEG_MIN)).toBe('jpeg');
    expect(detectLogoKind(WEBP_MIN)).toBe('webp');
    expect(detectLogoKind(Buffer.from('<svg onload=alert(1)>'))).toBeNull();
    expect(detectLogoKind(Buffer.from('GIF89a'))).toBeNull();
    expect(detectLogoKind(Buffer.alloc(0))).toBeNull();
  });

  it('rejects svg, scripts, wrong magic and type mismatches', async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    await expect(call('settings.uploadLogo', { dataUrl: dataUrl('image/svg+xml', svg) }))
      .rejects.toThrow(/PNG, JPG or WebP/);
    // SVG/script bytes disguised as PNG:
    await expect(call('settings.uploadLogo', { dataUrl: dataUrl('image/png', svg) }))
      .rejects.toThrow(/not a valid/);
    await expect(call('settings.uploadLogo', {
      dataUrl: dataUrl('image/png', Buffer.from('<script>alert(1)</script>')),
    })).rejects.toThrow(/not a valid/);
    // Real PNG declared as JPEG:
    await expect(call('settings.uploadLogo', { dataUrl: dataUrl('image/jpeg', PNG_1PX) }))
      .rejects.toThrow(/does not match/);
    await expect(call('settings.uploadLogo', { dataUrl: 'https://example.com/logo.png' }))
      .rejects.toThrow(/PNG, JPG or WebP/);
    await expect(call('settings.uploadLogo', {})).rejects.toThrow(/dataUrl is required/);
    expect(fs.existsSync(path.join(dir, 'branding'))).toBe(false);
  });

  it('rejects oversized images (>2 MB) before storing anything', async () => {
    const big = Buffer.concat([PNG_1PX, Buffer.alloc(LOGO_MAX_BYTES)]);
    expect(() => parseLogoDataUrl(dataUrl('image/png', big))).toThrow(/too large/);
    await expect(call('settings.uploadLogo', { dataUrl: dataUrl('image/png', big) }))
      .rejects.toThrow(/too large/);
    expect((await call('settings.get')).logoDataUrl).toBeNull();
  });
});

describe('logo upload / settings.get / replace / remove', () => {
  it('uploads a valid PNG to <dataDir>/branding and returns it via settings.get', async () => {
    expect((await call('settings.get')).logoDataUrl).toBeNull();
    const res = await call('settings.uploadLogo', { dataUrl: PNG_URL });
    expect(res.logoDataUrl).toBe(PNG_URL);
    expect(fs.readFileSync(brandingFile('logo.png'))).toEqual(PNG_1PX);
    const settings = await call('settings.get');
    expect(settings.logoDataUrl).toBe(PNG_URL);
    // Internal relative path is never exposed or writable via settings API.
    expect(settings.logoPath).toBeUndefined();
    await expect(call('settings.update', { data: { logoPath: 'branding/logo.png' } }))
      .rejects.toThrow(/not writable/);
  });

  it('accepts jpg and webp; replace removes the old-format file', async () => {
    await call('settings.uploadLogo', { dataUrl: PNG_URL });
    const jpg = await call('settings.uploadLogo', { dataUrl: dataUrl('image/jpeg', JPEG_MIN) });
    expect(jpg.logoDataUrl).toBe(dataUrl('image/jpeg', JPEG_MIN));
    expect(fs.existsSync(brandingFile('logo.png'))).toBe(false);
    expect(fs.existsSync(brandingFile('logo.jpg'))).toBe(true);

    const webp = await call('settings.uploadLogo', { dataUrl: dataUrl('image/webp', WEBP_MIN) });
    expect(webp.logoDataUrl.startsWith('data:image/webp;base64,')).toBe(true);
    expect(fs.existsSync(brandingFile('logo.jpg'))).toBe(false);
    expect(fs.existsSync(brandingFile('logo.webp'))).toBe(true);
    expect((await call('settings.get')).logoDataUrl).toBe(webp.logoDataUrl);
  });

  it('remove deletes file + setting and is idempotent', async () => {
    await call('settings.uploadLogo', { dataUrl: PNG_URL });
    expect(await call('settings.removeLogo'))
      .toEqual({ logoDataUrl: null, logoInfo: null });
    expect(fs.existsSync(brandingFile('logo.png'))).toBe(false);
    expect((await call('settings.get')).logoDataUrl).toBeNull();
    expect(await call('settings.removeLogo'))
      .toEqual({ logoDataUrl: null, logoInfo: null });
  });

  it('surfaces a validated legacy data-URL logo, ignores legacy paths/URLs, remove clears it', async () => {
    await call('settings.update', { data: { logo: 'https://evil.example/track.png' } });
    expect((await call('settings.get')).logoDataUrl).toBeNull();

    await call('settings.update', { data: { logo: PNG_URL } });
    expect((await call('settings.get')).logoDataUrl).toBe(PNG_URL);

    await call('settings.removeLogo');
    expect((await call('settings.get')).logoDataUrl).toBeNull();
  });

  it('a tampered logoPath setting cannot escape the branding directory', async () => {
    await call('settings.uploadLogo', { dataUrl: PNG_URL });
    (svc as Any).db.prepare(
      "UPDATE settings SET value = ? WHERE key = 'logoPath'").run('../../test.db');
    expect((await call('settings.get')).logoDataUrl).toBeNull();
  });
});

describe('logo permissions (settings.manage, fail closed)', () => {
  it('denies upload/remove to roles without settings.manage', async () => {
    await call('roles.create', {
      data: { name: 'Logo Viewer', permissions: { settings: ['view'], dashboard: ['view'] } },
    });
    await call('users.create', {
      data: { username: 'viewer', password: 'secret1234', name: 'Viewer', roleName: 'Logo Viewer' },
    });
    const t = (await svc.dispatch('auth.login', { username: 'viewer', password: 'secret1234' }) as Any).token;
    // settings.view can read (incl. logoDataUrl) but not change the logo.
    expect((await call('settings.get', {}, t)).logoDataUrl).toBeNull();
    await expect(call('settings.uploadLogo', { dataUrl: PNG_URL }, t))
      .rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(call('settings.removeLogo', {}, t))
      .rejects.toMatchObject({ code: 'FORBIDDEN' });

    await call('users.create', {
      data: { username: 'wh', password: 'secret1234', name: 'WH', roleName: 'Warehouse Staff' },
    });
    const wh = (await svc.dispatch('auth.login', { username: 'wh', password: 'secret1234' }) as Any).token;
    await expect(call('settings.uploadLogo', { dataUrl: PNG_URL }, wh))
      .rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(fs.existsSync(brandingFile('logo.png'))).toBe(false);
  });
});

describe('logo in print output', () => {
  async function makeOrder(): Promise<Any> {
    const p = await call('products.create', {
      data: { name: 'Widget', sku: 'SKU-1', purchasePricePaisa: 1000, sellingPricePaisa: 2000, currentStock: 5 },
    });
    return call('orders.create', {
      customer: { name: 'Karim', phone: '01711111111', address: 'Dhaka' },
      items: [{ productId: p.id, qty: 1, unitPricePaisa: 2000 }],
      deliveryChargePaisa: 6000, advancePaisa: 0, paymentMethod: 'cash',
    });
  }

  it('embeds the logo in thermal/A4 headers when set, omits it when unset', async () => {
    const order = await makeOrder();
    for (const kind of ['thermal58', 'thermal80', 'a4-slip', 'a4-invoice']) {
      const { html } = await call('print.render', { kind, orderId: order.id });
      expect(html).not.toContain('biz-logo" src=');
    }
    await call('settings.uploadLogo', { dataUrl: PNG_URL });
    for (const kind of ['thermal58', 'thermal80', 'a4-slip', 'a4-invoice']) {
      const { html } = await call('print.render', { kind, orderId: order.id });
      expect(html).toContain(`<img class="biz-logo" src="${PNG_URL}"`);
      expect(html).toContain('.biz-logo{'); // size-constrained CSS
    }
    await call('settings.removeLogo');
    const { html } = await call('print.render', { kind: 'a4-invoice', orderId: order.id });
    expect(html).not.toContain('biz-logo" src=');
  });

  it('never embeds a legacy external logo URL in print HTML', async () => {
    const order = await makeOrder();
    await call('settings.update', { data: { logo: 'https://evil.example/track.png' } });
    const { html } = await call('print.render', { kind: 'a4-invoice', orderId: order.id });
    expect(html).not.toContain('evil.example');
    expect(html).not.toContain('biz-logo" src=');
  });
});

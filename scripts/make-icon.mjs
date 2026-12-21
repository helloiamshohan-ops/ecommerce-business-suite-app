#!/usr/bin/env node
/**
 * Generate build/icon.ico (multi-size, PNG-embedded) from the Zorvian mark.
 *
 * Why not convert build/icon.svg with an external tool? CI must not depend on
 * ImageMagick/Inkscape being present on the runner, and no image library is in
 * package.json. This script therefore rasterises the *same geometry* as
 * build/icon.svg procedurally (rounded-square emerald tile + split-ribbon gold Z)
 * using only Node built-ins, encodes PNGs with node:zlib, and packs them into
 * a Windows ICO container. If you change the SVG geometry/colours, mirror the
 * change here — the constants below match the SVG one-for-one.
 *
 * Fails loudly (non-zero exit) on any error so CI never ships an icon-less
 * build silently. Usage: node scripts/make-icon.mjs [outputPath]
 */
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SIZES = [16, 24, 32, 48, 64, 128, 256];
const SS = 4; // supersampling factor per axis for anti-aliasing

// --- Mark geometry, in the SVG's 512x512 coordinate space -------------------
const TILE = { x: 16, y: 16, w: 480, h: 480, r: 112 };
// Hairline gold inset frame: rect x31 y31 450x450 rx98, stroke 3, opacity .38
const FRAME = { x: 31, y: 31, w: 450, h: 450, r: 98 };
// Hairline white edge frame: rect x17.5 y17.5 477x477 rx110, stroke 3, opacity .14
const EDGE = { x: 17.5, y: 17.5, w: 477, h: 477, r: 110 };
// Split-ribbon Z polygons (bar thickness 68, chamfered outer corners,
// emerald cut across the diagonal), matching the SVG paths one-for-one:
//   upper: M150 128 H362 L384 150 V196 L319 246 H219 L284 196 H128 V150 Z
//   lower: M293 266 L228 316 H384 V362 L362 384 H150 L128 362 V316 L193 266 Z
const Z_UPPER = [[150,128],[362,128],[384,150],[384,196],[319,246],[219,246],[284,196],[128,196],[128,150]];
const Z_LOWER = [[293,266],[228,316],[384,316],[384,362],[362,384],[150,384],[128,362],[128,316],[193,266]];

const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
// Gradient stops, matching the SVG <linearGradient> definitions.
const BG_STOPS = [[0, hex('#0E7A5C')], [0.45, hex('#065F46')], [0.78, hex('#04382A')], [1, hex('#02231A')]]; // diagonal
const GOLD_TOP_STOPS = [[0, hex('#FFE9A8')], [0.45, hex('#F3C94E')], [1, hex('#D99A22')]];
const GOLD_BOTTOM_STOPS = [[0, hex('#E8B33C')], [0.55, hex('#C98A1B')], [1, hex('#9A6508')]];
const FRAME_RGB = hex('#E8B33C');

function gradient(stops, t) {
  t = Math.min(1, Math.max(0, t));
  for (let i = 1; i < stops.length; i++) {
    if (t <= stops[i][0]) {
      const [t0, c0] = stops[i - 1];
      const [t1, c1] = stops[i];
      const f = (t - t0) / (t1 - t0);
      return c0.map((v, k) => v + (c1[k] - v) * f);
    }
  }
  return stops[stops.length - 1][1];
}

function insideRoundedRect(x, y, rect = TILE) {
  const { x: tx, y: ty, w, h, r } = rect;
  const cx = Math.min(Math.max(x, tx + r), tx + w - r);
  const cy = Math.min(Math.max(y, ty + r), ty + h - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r && x >= tx && x <= tx + w && y >= ty && y <= ty + h;
}

function insidePolygon(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// Stroke band test: point lies within the 3px stroke centred on rect's edge.
function onStroke(x, y, rect) {
  const inset = { x: rect.x + 1.5, y: rect.y + 1.5, w: rect.w - 3, h: rect.h - 3, r: rect.r - 1.5 };
  const outset = { x: rect.x - 1.5, y: rect.y - 1.5, w: rect.w + 3, h: rect.h + 3, r: rect.r + 1.5 };
  return insideRoundedRect(x, y, outset) && !insideRoundedRect(x, y, inset);
}

function sample(x, y) {
  // Returns [r,g,b,a] floats 0..255 for one point in 512-space, or null.
  // Paint order and gradient maths mirror the SVG exactly: gradients are
  // objectBoundingBox, so t is the projection onto the gradient vector in
  // the shape's normalised bbox coordinates.
  if (!insideRoundedRect(x, y)) return null;
  // Tile bg: gradient (0,0)->(1,1) over the tile bbox (16..496).
  let rgb = gradient(BG_STOPS, ((x - 16) / 480 + (y - 16) / 480) / 2);
  // Top sheen: white 0.18 alpha at tile top fading to 0 at 42% tile height.
  const sheen = 0.18 * Math.max(0, 1 - ((y - 16) / 480) / 0.42);
  rgb = rgb.map((v) => v + (255 - v) * sheen);
  // Hairline gold inset frame, then hairline white edge frame (SVG order).
  if (onStroke(x, y, FRAME)) rgb = rgb.map((v, k) => v + (FRAME_RGB[k] - v) * 0.38);
  if (onStroke(x, y, EDGE)) rgb = rgb.map((v) => v + (255 - v) * 0.14);
  // Split-ribbon Z facets: gradient (0,0)->(0.35,1) over each facet's bbox
  // (x 128..384, upper y 128..246 / lower y 266..384); t = projection.
  const goldT = (y0) => (((x - 128) / 256) * 0.35 + (y - y0) / 118) / (0.35 ** 2 + 1);
  if (insidePolygon(x, y, Z_UPPER)) rgb = gradient(GOLD_TOP_STOPS, goldT(128));
  else if (insidePolygon(x, y, Z_LOWER)) rgb = gradient(GOLD_BOTTOM_STOPS, goldT(266));
  return [...rgb, 255];
}

function renderPngPixels(size) {
  const rgba = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const x = ((px + (sx + 0.5) / SS) / size) * 512;
          const y = ((py + (sy + 0.5) / SS) / size) * 512;
          const s = sample(x, y);
          if (s) { r += s[0]; g += s[1]; b += s[2]; a += s[3]; }
        }
      }
      const n = SS * SS, o = (py * size + px) * 4;
      // Un-premultiply-ish: average colour over covered samples only.
      const covered = a / 255;
      rgba[o] = covered ? Math.round(r / covered) : 0;
      rgba[o + 1] = covered ? Math.round(g / covered) : 0;
      rgba[o + 2] = covered ? Math.round(b / covered) : 0;
      rgba[o + 3] = Math.round(a / n);
    }
  }
  return rgba;
}

// --- Minimal PNG encoder (RGBA, filter 0) -----------------------------------
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function encodePng(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// --- ICO container (PNG-embedded entries, supported since Windows Vista) ----
function buildIco(pngs) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(pngs.length, 4);
  let offset = 6 + pngs.length * 16;
  const entries = [], blobs = [];
  for (const { size, png } of pngs) {
    const e = Buffer.alloc(16);
    e[0] = size >= 256 ? 0 : size; // 0 means 256 in ICO
    e[1] = size >= 256 ? 0 : size;
    e.writeUInt16LE(1, 4);  // colour planes
    e.writeUInt16LE(32, 6); // bits per pixel
    e.writeUInt32LE(png.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += png.length;
    entries.push(e); blobs.push(png);
  }
  return Buffer.concat([header, ...entries, ...blobs]);
}

const out = resolve(process.argv[2] ?? resolve(dirname(fileURLToPath(import.meta.url)), '..', 'build', 'icon.ico'));
const pngs = SIZES.map((size) => ({ size, png: encodePng(size, renderPngPixels(size)) }));
for (const { size, png } of pngs) {
  if (png.length < 100 || png.readUInt32BE(16) !== size) throw new Error(`icon render failed for ${size}px`);
}
mkdirSync(dirname(out), { recursive: true });
const ico = buildIco(pngs);
writeFileSync(out, ico);
console.log(`Wrote ${out} (${ico.length} bytes, sizes: ${SIZES.join(', ')})`);

// --- NSIS installer artwork (BMP, regenerated in CI like the ICO) ---------
function writeBmp(path, w, h, pixel) {
  const row = Math.ceil((w * 3) / 4) * 4;
  const data = Buffer.alloc(54 + row * h);
  data.write('BM', 0); data.writeUInt32LE(data.length, 2); data.writeUInt32LE(54, 10);
  data.writeUInt32LE(40, 14); data.writeInt32LE(w, 18); data.writeInt32LE(h, 22);
  data.writeUInt16LE(1, 26); data.writeUInt16LE(24, 28); data.writeUInt32LE(row * h, 34);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [r, g, b] = pixel(x, h - 1 - y);
    const o = 54 + y * row + x * 3;
    data[o] = b; data[o + 1] = g; data[o + 2] = r;
  }
  writeFileSync(path, data);
  console.log(`Wrote ${path} (${w}x${h})`);
}
const lerp = (a, b, t) => Math.round(a + (b - a) * t);
function brandPixel(w, h) {
  // Emerald field with the real mark (sample() in 512-space) centred on it,
  // supersampled 3x3 so the ribbon edges stay clean at BMP sizes.
  const side = Math.min(w, h) * 0.88;
  const ox = (w - side) / 2, oy = (h - side) / 2;
  return (x, y) => {
    const t = (x / w + y / h) / 2;
    let r = lerp(14, 4, t), g = lerp(130, 36, t), b = lerp(98, 28, t);
    let sr = 0, sg = 0, sb = 0, n = 0;
    for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) {
      const mx = ((x + (i + 0.5) / 3 - ox) / side) * 512;
      const my = ((y + (j + 0.5) / 3 - oy) / side) * 512;
      const s = sample(mx, my);
      if (s) { sr += s[0]; sg += s[1]; sb += s[2]; n++; }
    }
    if (n) {
      const a = n / 9;
      r = Math.round(r * (1 - a) + (sr / n) * a);
      g = Math.round(g * (1 - a) + (sg / n) * a);
      b = Math.round(b * (1 - a) + (sb / n) * a);
    }
    return [r, g, b];
  };
}
const buildDir = dirname(out);
writeBmp(resolve(buildDir, 'installerHeader.bmp'), 150, 57, brandPixel(150, 57));
writeBmp(resolve(buildDir, 'installerSidebar.bmp'), 164, 314, brandPixel(164, 314));
writeBmp(resolve(buildDir, 'uninstallerSidebar.bmp'), 164, 314, brandPixel(164, 314));

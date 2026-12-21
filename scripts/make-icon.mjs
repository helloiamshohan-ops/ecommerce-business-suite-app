#!/usr/bin/env node
/**
 * Generate build/icon.ico (multi-size, PNG-embedded) + NSIS installer BMPs
 * from the official MERQO mark.
 *
 * Official mark (owner-selected Variant 3 — "Ascending Ribbon"): a flowing
 * ribbon M whose centreline is a Catmull-Rom spline through MARK_PTS in a
 * 512x512 box, drawn as segmented strokes with tapered/swelling width
 * (widthAt) and an emerald -> teal -> gold colour ramp along its length
 * (MARK_STOPS). Source SVGs: docs/branding/merqo-mark.svg (mark) and
 * docs/branding/merqo-lockup.svg (lockup); build/icon.svg is the same mark
 * scaled 0.78125 / translated (56,56) onto a deep-emerald rounded tile.
 * This script ports that geometry exactly (same spline sampling, segment
 * count, width and colour maths as the source generator) using only Node
 * built-ins, so CI needs no ImageMagick/Inkscape and no image library.
 *
 * Small-size simplification (identity-preserving): at <=32px the ribbon is
 * stamped slightly wider (x1.15, x1.25 at 16px) with a shallower end taper,
 * so the M stays legible in the taskbar; >=48px renders are exact.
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

// --- Official mark geometry (512 box, mirrors docs/branding/merqo-mark.svg) -
const MARK_PTS = [[96,398],[120,292],[176,196],[232,178],[266,312],[322,206],[386,120],[428,150],[414,300],[452,262],[486,196]];
const MARK_WIDTH = 68;
const MARK_STOPS = [[0,'#B2F0E4'],[0.25,'#0E9F8A'],[0.5,'#04503C'],[0.72,'#8A6D1A'],[1,'#E3B93E']];
const TILE_BG = ['#064E3B', '#032E22']; // diagonal gradient, rx 112, full-bleed
const MARK_TRANSFORM = { tx: 27.9, ty: 62.3, scale: 0.78125 }; // optically centred: mark bbox centre (289.7,245.3) shifted (-36,+8) in mark space

const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
function gradient(stops, t) {
  const rgbStops = stops.map(([p, c]) => [p, hex(c)]);
  t = Math.min(1, Math.max(0, t));
  for (let i = 1; i < rgbStops.length; i++) {
    if (t <= rgbStops[i][0]) {
      const [t0, c0] = rgbStops[i - 1];
      const [t1, c1] = rgbStops[i];
      const f = (t - t0) / (t1 - t0);
      return c0.map((v, k) => v + (c1[k] - v) * f);
    }
  }
  return rgbStops[rgbStops.length - 1][1];
}

// Catmull-Rom spline through MARK_PTS (same formulation as the source).
function catmull(pts, samples = 160) {
  const p = [pts[0], ...pts, pts[pts.length - 1]];
  const out = [];
  const segs = p.length - 3;
  for (let i = 0; i < segs; i++) {
    const [p0, p1, p2, p3] = [p[i], p[i + 1], p[i + 2], p[i + 3]];
    const n = Math.max(8, Math.floor(samples / segs));
    for (let j = 0; j < n; j++) {
      const t = j / n, t2 = t * t, t3 = t2 * t;
      out.push([
        0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
        0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
      ]);
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

function widthAt(t, small) {
  // Taper both ends, slight swell mid-ribbon (source formula). Small sizes
  // use a shallower taper so the ribbon tips do not vanish at 16px.
  const floor = small ? 0.55 : 0.28;
  const taper = Math.min(t, 1 - t) < 0.10
    ? Math.min(1, (Math.min(t, 1 - t) / 0.12) * (1 - floor) + floor)
    : 1;
  return MARK_WIDTH * taper * (0.94 + 0.10 * Math.sin(Math.PI * t));
}

// Segmented strokes as the source SVG emits them (132 vs source 44 for a smooth ramp).
function markSegments() {
  const pts = catmull(MARK_PTS, 160);
  const n = pts.length;
  const seg = 132; // 3x source segment count: same geometry, smooth ramp
  const out = [];
  for (let s = 0; s < seg; s++) {
    const i0 = Math.floor((s / seg) * (n - 1));
    const i1 = Math.floor(((s + 1) / seg) * (n - 1));
    const t = (s + 0.5) / seg;
    out.push({ points: pts.slice(i0, i1 + 1), t, color: gradient(MARK_STOPS, t) });
  }
  return out;
}
const SEGMENTS = markSegments();

function insideTile(x, y) {
  // Rounded rect 0..512, rx 112 (512-space).
  const cx = Math.min(Math.max(x, 112), 400);
  const cy = Math.min(Math.max(y, 112), 400);
  return (x - cx) ** 2 + (y - cy) ** 2 <= 112 ** 2 && x >= 0 && x <= 512 && y >= 0 && y <= 512;
}

function renderPngPixels(size) {
  const small = size <= 32;
  const widthScale = size <= 16 ? 1.25 : size <= 32 ? 1.15 : 1;
  const W = size * SS;
  const buf = new Float32Array(W * W * 4); // r,g,b,a (a = coverage count)
  const toPx = (v) => (v / 512) * W;
  // Tile background.
  const [bg0, bg1] = [hex(TILE_BG[0]), hex(TILE_BG[1])];
  for (let py = 0; py < W; py++) {
    for (let px = 0; px < W; px++) {
      const x = ((px + 0.5) / W) * 512;
      const y = ((py + 0.5) / W) * 512;
      if (!insideTile(x, y)) continue;
      const t = (x / 512 + y / 512) / 2;
      const o = (py * W + px) * 4;
      buf[o] = bg0[0] + (bg1[0] - bg0[0]) * t;
      buf[o + 1] = bg0[1] + (bg1[1] - bg0[1]) * t;
      buf[o + 2] = bg0[2] + (bg1[2] - bg0[2]) * t;
      buf[o + 3] = 1;
    }
  }
  // Ribbon: stamp discs along each segment polyline (round caps/joins),
  // in path order, exactly covering the segmented strokes of the SVG.
  const { tx, ty, scale } = MARK_TRANSFORM;
  for (const seg of SEGMENTS) {
    const radius = toPx((widthAt(seg.t, small) * widthScale * scale) / 2);
    const pts = seg.points.map(([x, y]) => [toPx(x * scale + tx), toPx(y * scale + ty)]);
    const stamp = (cx, cy) => {
      const x0 = Math.max(0, Math.floor(cx - radius));
      const x1 = Math.min(W - 1, Math.ceil(cx + radius));
      const y0 = Math.max(0, Math.floor(cy - radius));
      const y1 = Math.min(W - 1, Math.ceil(cy + radius));
      for (let py = y0; py <= y1; py++) {
        for (let px = x0; px <= x1; px++) {
          if ((px + 0.5 - cx) ** 2 + (py + 0.5 - cy) ** 2 > radius * radius) continue;
          const o = (py * W + px) * 4;
          if (buf[o + 3] === 0) continue; // never paint outside the tile
          buf[o] = seg.color[0]; buf[o + 1] = seg.color[1]; buf[o + 2] = seg.color[2];
        }
      }
    };
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, ay] = pts[i];
      const [bx, by] = pts[i + 1];
      const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 1.5));
      for (let j = 0; j <= steps; j++) stamp(ax + ((bx - ax) * j) / steps, ay + ((by - ay) * j) / steps);
    }
    if (pts.length === 1) stamp(pts[0][0], pts[0][1]);
  }
  // Downsample SSxSS -> size.
  const rgba = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const o = ((py * SS + sy) * W + (px * SS + sx)) * 4;
          if (buf[o + 3]) { r += buf[o]; g += buf[o + 1]; b += buf[o + 2]; a += 1; }
        }
      }
      const o = (py * size + px) * 4;
      rgba[o] = a ? Math.round(r / a) : 0;
      rgba[o + 1] = a ? Math.round(g / a) : 0;
      rgba[o + 2] = a ? Math.round(b / a) : 0;
      rgba[o + 3] = Math.round((a / (SS * SS)) * 255);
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
const rendered = new Map(SIZES.map((size) => [size, renderPngPixels(size)]));
const pngs = SIZES.map((size) => ({ size, png: encodePng(size, rendered.get(size)) }));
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
  // Deep-emerald gradient field with the real icon tile (rendered above at
  // 256px) centred on it, bilinearly sampled, alpha-composited.
  const icon = rendered.get(256);
  const side = Math.min(w, h) * 0.88;
  const ox = (w - side) / 2, oy = (h - side) / 2;
  return (x, y) => {
    const t = (x / w + y / h) / 2;
    let r = lerp(6, 3, t), g = lerp(78, 46, t), b = lerp(59, 34, t);
    const u = (x - ox) / side, v = (y - oy) / side;
    if (u >= 0 && u < 1 && v >= 0 && v < 1) {
      const ix = Math.min(255, Math.floor(u * 256));
      const iy = Math.min(255, Math.floor(v * 256));
      const o = (iy * 256 + ix) * 4;
      const a = icon[o + 3] / 255;
      r = Math.round(r * (1 - a) + icon[o] * a);
      g = Math.round(g * (1 - a) + icon[o + 1] * a);
      b = Math.round(b * (1 - a) + icon[o + 2] * a);
    }
    return [r, g, b];
  };
}
const buildDir = dirname(out);
writeBmp(resolve(buildDir, 'installerHeader.bmp'), 150, 57, brandPixel(150, 57));
writeBmp(resolve(buildDir, 'installerSidebar.bmp'), 164, 314, brandPixel(164, 314));
writeBmp(resolve(buildDir, 'uninstallerSidebar.bmp'), 164, 314, brandPixel(164, 314));

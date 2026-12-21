// Print HTML generation: thermal 58/80mm shipping labels, A4 courier slip,
// A4 customer invoice (+compact variant), A4 barcode label sheet.
// Inline CSS only (offline). Barcode = Code 39 SVG with spec quiet zones,
// QR = data-URL PNG from the `qrcode` package (main-process safe).
// Geometry (v0.2.1): thermal content is fixed to the printer printable
// width (58mm paper -> 48mm, 80mm paper -> 72mm) and centred with
// @page margin 0, so nothing falls in the non-printable edge bands even
// if the driver/dialog adds its own margins. A4 uses @page margins
// (12mm, compact invoice 10mm, barcode sheet 10mm). The business logo
// (settings.logoDataUrl) prints in every kind; without one, the Zorvian
// split-ribbon brand mark (build/icon.svg geometry) is the fallback.
// Font (v0.2.1): Hind Siliguri first, embedded as base64 @font-face
// (weights 400/700, Bengali + Latin subsets) read at runtime from the
// Vite build output (dist/assets/hind-siliguri-*.woff2, shipped via
// electron-builder "dist/**"), so Bengali names/addresses/product
// names print identically on PCs without Bengali fonts installed.
// If the assets are missing (e.g. tests before a renderer build) it
// falls back to the installed-font stack, Hind Siliguri first.
import * as fs from 'node:fs';
import * as path from 'node:path';
import QRCode from 'qrcode';
import { escapeHtml } from './helpers';
import { validateLogoDataUrl } from './branding';
import { formatBDT } from '../shared/money';


// Hind Siliguri (OFL-1.1, bundled via @fontsource in the renderer).
// Print HTML is a standalone document (iframe srcDoc / print window),
// so the renderer's @font-face rules do not apply — embed the font
// here. Only 400/700 are embedded (print uses normal + bold); the
// unicode-ranges mirror @fontsource so Latin labels and Bengali
// content each use their subset. Result is cached after first read.
const PRINT_FONT_STACK =
  "'Hind Siliguri', 'Nirmala UI', 'Noto Sans Bengali', 'Segoe UI', Arial, sans-serif";
const PRINT_FONT_SUBSETS: { file: RegExp; weight: number; range: string }[] = [
  { file: /^hind-siliguri-bengali-400-normal-.*\.woff2$/, weight: 400,
    range: 'U+0951-0952,U+0964-0965,U+0980-09FE,U+1CD0,U+1CD2,U+1CD5-1CD6,U+1CD8,U+1CE1,U+1CEA,U+1CED,U+1CF2,U+1CF5-1CF7,U+200C-200D,U+20B9,U+25CC,U+A8F1' },
  { file: /^hind-siliguri-bengali-700-normal-.*\.woff2$/, weight: 700,
    range: 'U+0951-0952,U+0964-0965,U+0980-09FE,U+1CD0,U+1CD2,U+1CD5-1CD6,U+1CD8,U+1CE1,U+1CEA,U+1CED,U+1CF2,U+1CF5-1CF7,U+200C-200D,U+20B9,U+25CC,U+A8F1' },
  { file: /^hind-siliguri-latin-400-normal-.*\.woff2$/, weight: 400,
    range: 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD' },
  { file: /^hind-siliguri-latin-700-normal-.*\.woff2$/, weight: 700,
    range: 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD' },
];
let printFontCssCache: string | null = null;
function printFontCss(): string {
  if (printFontCssCache !== null) return printFontCssCache;
  printFontCssCache = '';
  try {
    // dist-electron/main/print.js -> ../../dist/assets (packaged, in
    // asar) and src/main/print.ts -> ../../dist/assets (dev/tests);
    // cwd fallback covers other launch layouts.
    const candidates = [
      path.join(__dirname, '..', '..', 'dist', 'assets'),
      path.join(process.cwd(), 'dist', 'assets'),
    ];
    for (const dir of candidates) {
      let names: string[];
      try { names = fs.readdirSync(dir); } catch { continue; }
      const rules: string[] = [];
      for (const subset of PRINT_FONT_SUBSETS) {
        const name = names.find((n) => subset.file.test(n));
        if (!name) continue;
        const b64 = fs.readFileSync(path.join(dir, name)).toString('base64');
        rules.push(
          `@font-face{font-family:'Hind Siliguri';font-style:normal;` +
          `font-weight:${subset.weight};font-display:swap;` +
          `src:url(data:font/woff2;base64,${b64}) format('woff2');` +
          `unicode-range:${subset.range}}`);
      }
      if (rules.length) { printFontCssCache = rules.join('\n'); break; }
    }
  } catch { printFontCssCache = ''; }
  return printFontCssCache;
}

export type PrintKind = 'thermal58' | 'thermal80' | 'a4-slip' | 'a4-invoice' | 'barcode-labels';
export type PrintLang = 'en' | 'bn';

/**
 * Print labels (DA-048). Bengali follows the app's natural business-Bengali
 * glossary (কাস্টমার, ডেলিভারি, COD kept as the trade term couriers use).
 * User-entered text (business header/footer, return policy, notes) prints
 * as entered in either language.
 */
const PRINT_LABELS = {
  en: {
    order: 'Order', trackingId: 'TRACKING ID', trackingIdInline: 'Tracking ID',
    internalId: 'Internal ID', courier: 'Courier', phone: 'Phone',
    address: 'Address', customer: 'Customer', subtotal: 'Subtotal',
    discount: 'Discount', deliveryCharge: 'Delivery Charge',
    grandTotal: 'Grand Total', paid: 'Paid', remainingCod: 'Remaining (COD)',
    codCollect: 'COD Collect', codCollectionAmount: 'COD Collection Amount',
    instructions: 'Instructions', deliveryInstructions: 'Delivery Instructions',
    note: 'Note', invoiceTitle: 'INVOICE / MEMO', slipTitle: 'COURIER DELIVERY SLIP',
    invoiceNo: 'Invoice No', orderNo: 'Order No', date: 'Date',
    product: 'Product', qty: 'Qty', unitPrice: 'Unit Price', total: 'Total',
    returnPolicy: 'Return Policy',
    generatedBy: 'Generated by Zorvian Commerce Suite',
    receivedBy: 'Received by (customer signature & date)',
    authorized: 'Authorized signature',
    receiverSig: "Receiver's signature & date",
    deliveredBy: 'Delivered by (courier signature)',
  },
  bn: {
    order: 'অর্ডার', trackingId: 'ট্র্যাকিং আইডি', trackingIdInline: 'ট্র্যাকিং আইডি',
    internalId: 'অভ্যন্তরীণ আইডি', courier: 'কুরিয়ার', phone: 'ফোন',
    address: 'ঠিকানা', customer: 'কাস্টমার', subtotal: 'সাবটোটাল',
    discount: 'ডিসকাউন্ট', deliveryCharge: 'ডেলিভারি চার্জ',
    grandTotal: 'সর্বমোট', paid: 'পরিশোধিত', remainingCod: 'বাকি (COD)',
    codCollect: 'COD আদায়', codCollectionAmount: 'COD আদায়ের পরিমাণ',
    instructions: 'নির্দেশনা', deliveryInstructions: 'ডেলিভারি নির্দেশনা',
    note: 'নোট', invoiceTitle: 'ইনভয়েস / মেমো', slipTitle: 'কুরিয়ার ডেলিভারি স্লিপ',
    invoiceNo: 'ইনভয়েস নং', orderNo: 'অর্ডার নং', date: 'তারিখ',
    product: 'পণ্য', qty: 'পরিমাণ', unitPrice: 'একক দাম', total: 'মোট',
    returnPolicy: 'রিটার্ন পলিসি',
    generatedBy: 'Zorvian Commerce Suite দিয়ে তৈরি',
    receivedBy: 'গ্রহণকারী (কাস্টমারের স্বাক্ষর ও তারিখ)',
    authorized: 'অনুমোদিত স্বাক্ষর',
    receiverSig: 'গ্রহণকারীর স্বাক্ষর ও তারিখ',
    deliveredBy: 'ডেলিভারি দিয়েছেন (কুরিয়ারের স্বাক্ষর)',
  },
} as const;
type PrintLabels = Record<keyof (typeof PRINT_LABELS)['en'], string>;

/** Print settings consumed from Settings (DA-011): font size, alignment
 *  and margin. Unset/invalid values fall back to the designed defaults so
 *  existing installs print exactly as before. */
interface PrintOptions {
  fontSizePx: number | null;
  align: 'left' | 'center' | 'right';
  marginMm: number | null;
}
function printOptions(settings: Record<string, unknown>): PrintOptions {
  const fs = Number(settings.printFontSize);
  const mg = Number(settings.printMarginMm);
  const align = settings.printAlignment;
  return {
    fontSizePx: Number.isFinite(fs) && fs >= 8 && fs <= 20 ? fs : null,
    align: align === 'left' || align === 'right' ? align : 'center',
    marginMm: Number.isFinite(mg) && mg >= 0 && mg <= 25 ? mg : null,
  };
}

/** Order date in the configured format (DA-011/DA-012: never raw ISO
 *  unless the user picked YYYY-MM-DD). Month names localise with lang. */
function formatPrintDate(
  raw: unknown, settings: Record<string, unknown>, lang: PrintLang,
): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(raw ?? ''));
  if (!m) return '';
  const [, y, mo, d] = m;
  const months = lang === 'bn'
    ? ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই',
       'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর']
    : ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep',
       'Oct', 'Nov', 'Dec'];
  switch (String(settings.dateFormat ?? 'DD MMM YYYY')) {
    case 'DD/MM/YYYY': return `${d}/${mo}/${y}`;
    case 'MM/DD/YYYY': return `${mo}/${d}/${y}`;
    case 'YYYY-MM-DD': return `${y}-${mo}-${d}`;
    default: return `${Number(d)} ${months[Number(mo) - 1] ?? mo} ${y}`;
  }
}

// Code 39 patterns: 9 elements (bar/space alternating), n=narrow w=wide.
const CODE39: Record<string, string> = {
  '0': 'nnnwwnwnn', '1': 'wnnwnnnnw', '2': 'nnwwnnnnw', '3': 'wnwwnnnnn',
  '4': 'nnnwwnnnw', '5': 'wnnwwnnnn', '6': 'nnwwwnnnn', '7': 'nnnwnnwnw',
  '8': 'wnnwnnwnn', '9': 'nnwwnnwnn', 'A': 'wnnnnwnnw', 'B': 'nnwnnwnnw',
  'C': 'wnwnnwnnn', 'D': 'nnnnwwnnw', 'E': 'wnnnwwnnn', 'F': 'nnwnwwnnn',
  'G': 'nnnnnwwnw', 'H': 'wnnnnwwnn', 'I': 'nnwnnwwnn', 'J': 'nnnnwwwnn',
  'K': 'wnnnnnnww', 'L': 'nnwnnnnww', 'M': 'wnwnnnnwn', 'N': 'nnnnwnnww',
  'O': 'wnnnwnnwn', 'P': 'nnwnwnnwn', 'Q': 'nnnnnnwww', 'R': 'wnnnnnwwn',
  'S': 'nnwnnnwwn', 'T': 'nnnnwnwwn', 'U': 'wwnnnnnnw', 'V': 'nwwnnnnnw',
  'W': 'wwwnnnnnn', 'X': 'nwnnwnnnw', 'Y': 'wwnnwnnnn', 'Z': 'nwwnwnnnn',
  '-': 'nwnnnnwnw', '.': 'wwnnnnwnn', ' ': 'nwwnnnwnn', '*': 'nwnnwnwnn',
  '$': 'nwnwnwnnn', '/': 'nwnwnnnwn', '+': 'nwnnnwnwn', '%': 'nnnwnwnwn',
};
/** The exact value a Code 39 symbol encodes for `text` (uppercased,
 *  unsupported characters dropped). Human-readable text under a barcode
 *  must print THIS, never the original, or scan and print disagree
 *  (DA-050). */
export function code39Clean(text: string): string {
  return text.toUpperCase().split('').filter((c) => CODE39[c]).join('') || '0';
}
export function code39Svg(text: string, height = 44): string {
  const clean = code39Clean(text);
  const full = `*${clean}*`;
  const narrow = 2, wide = 5;
  // Quiet zone: Code 39 requires >=10 narrow modules of blank space on
  // each side or scanners reject the symbol. Baked into the SVG so no
  // surrounding border/text can encroach on it. CSS sizes the SVG to an
  // exact mm width/height (preserveAspectRatio="none" only stretches
  // vertically, which does not affect decodability).
  const quiet = 10 * narrow;
  let x = quiet; const rects: string[] = [];
  for (const ch of full) {
    const pattern = CODE39[ch];
    for (let i = 0; i < 9; i++) {
      const w = pattern[i] === 'w' ? wide : narrow;
      if (i % 2 === 0) rects.push(`<rect x="${x}" y="0" width="${w}" height="${height}" fill="#000"/>`);
      x += w;
    }
    x += narrow; // inter-character gap
  }
  const width = x - narrow + quiet;
  return `<svg class="barcode-svg" xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none">${rects.join('')}</svg>`;
}

/**
 * Zorvian split-ribbon brand mark: inline SVG with the exact geometry
 * and colours of build/icon.svg (512 viewBox, emerald tile, sheen,
 * hairline frames, gold Z ribbons). The ribbons use solid fills sampled
 * from the icon's gold gradients (#F3C94E upper, #C98A1B lower) because
 * Chromium's print compositor renders those objectBoundingBox gradients
 * dark green in print/PDF (verified by proof render; screen is fine),
 * which would make the Z nearly invisible on paper. Printed as the fallback
 * identity in every print kind when the business has no logo uploaded,
 * so documents never ship with a blank header. `suffix` keeps gradient
 * ids unique when the mark repeats (barcode label sheet).
 */
export function brandMarkSvg(suffix = ''): string {
  const p = `zp${suffix}-`;
  return `<svg class="brand-mark-svg" viewBox="0 0 512 512" role="img" aria-label="Zorvian Commerce Suite">` +
    `<defs>` +
    `<linearGradient id="${p}bg" x1="0" y1="0" x2="1" y2="1">` +
    `<stop offset="0" stop-color="#0E7A5C"/><stop offset="0.45" stop-color="#065F46"/>` +
    `<stop offset="0.78" stop-color="#04382A"/><stop offset="1" stop-color="#02231A"/></linearGradient>` +
    `<linearGradient id="${p}sheen" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0" stop-color="#FFFFFF" stop-opacity="0.18"/>` +
    `<stop offset="0.42" stop-color="#FFFFFF" stop-opacity="0"/></linearGradient></defs>` +
    `<rect x="16" y="16" width="480" height="480" rx="112" fill="url(#${p}bg)"/>` +
    `<rect x="16" y="16" width="480" height="480" rx="112" fill="url(#${p}sheen)"/>` +
    `<rect x="31" y="31" width="450" height="450" rx="98" fill="none" stroke="#E8B33C" stroke-opacity="0.38" stroke-width="3"/>` +
    `<rect x="17.5" y="17.5" width="477" height="477" rx="110" fill="none" stroke="#FFFFFF" stroke-opacity="0.14" stroke-width="3"/>` +
    `<path d="M150 128 H362 L384 150 V196 L319 246 H219 L284 196 H128 V150 Z" fill="#F3C94E"/>` +
    `<path d="M293 266 L228 316 H384 V362 L362 384 H150 L128 362 V316 L193 266 Z" fill="#C98A1B"/>` +
    `</svg>`;
}

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export async function renderPrintHtml(
  kind: PrintKind, order: Row, items: Row[], business: Row | null,
  settings: Record<string, unknown>, customer: Row | null, courier: Row | null,
  lang: PrintLang = 'en',
): Promise<string> {
  const L: PrintLabels = PRINT_LABELS[lang === 'bn' ? 'bn' : 'en'];
  const opts = printOptions(settings);
  const bizName = escapeHtml(business?.name ?? 'Zorvian Business');
  const headerText = escapeHtml(settings.printHeader ?? '');
  const footerText = escapeHtml(settings.printFooter ?? 'Thank you for your order.');
  const returnPolicy = escapeHtml(settings.returnPolicy ?? '');
  // Business logo (Track D): only a validated image data URL from
  // settings.logoDataUrl is embedded — never a raw path/URL from the
  // business row, so print output stays offline and script-free. The
  // .biz-logo CSS below constrains size per paper kind (no layout breakage
  // from wide/tall logos: object-fit contain, capped height and width).
  const logoDataUrl = validateLogoDataUrl(settings.logoDataUrl);
  // No uploaded logo -> Zorvian split-ribbon brand mark, never a blank
  // header. Per-kind CSS sizes .biz-logo / .brand-mark.
  const logo = logoDataUrl
    ? `<img class="biz-logo" src="${escapeHtml(logoDataUrl)}" alt=""/>`
    : `<span class="brand-mark">${brandMarkSvg()}</span>`;
  const cod = Math.max(0, Number(order.total_paisa) - Number(order.paid_paisa));
  const qrText = `${L.order} ${order.code} | ${bizName} | COD ${formatBDT(cod)} | ${order.phone ?? ''}`;
  let qrImg = '';
  // margin: 4 = the QR spec quiet zone (4 modules); CSS sets exact mm size.
  try { qrImg = `<img class="qr-img" src="${await QRCode.toDataURL(qrText, { margin: 4, width: 320 })}" alt="QR"/>`; }
  catch { qrImg = `<div class="qr-fallback">${escapeHtml(qrText)}</div>`; }
  // Tracking presentation (owner contract): the prominent Tracking ID is
  // the courier tracking_id when present, otherwise the always-present
  // internal_tracking_id (ZRV-00062-7). When both exist and differ, both
  // print, labelled 'Tracking ID' + 'Internal ID'. The order code
  // (ORD-xxxxx) is shown separately and is never passed off as tracking;
  // the internal UUID never prints.
  const courierTracking = String(order.tracking_id ?? '').trim();
  const internalTracking = String(order.internal_tracking_id ?? '').trim();
  const displayTracking = courierTracking || internalTracking;
  const showInternal = Boolean(courierTracking && internalTracking &&
    courierTracking !== internalTracking);
  // Barcode encodes the displayed Tracking ID. Code 39 charset is
  // A-Z 0-9 - . space $ / + % (hyphen in ZRV-…/courier ids is fine;
  // lowercase uppercases losslessly). If a courier id contains other
  // characters, encoding it would silently drop them and scan back as
  // a different id — fall back to encoding the internal id (or order
  // code) while still displaying the original courier text.
  const code39Safe = (s: string) => s.length > 0 &&
    s.toUpperCase().split('').every((c) => CODE39[c]);
  const barcodeValue = code39Safe(displayTracking) ? displayTracking
    : code39Safe(internalTracking) ? internalTracking
    : String(order.code ?? '');
  const barcode = code39Svg(barcodeValue);
  const barcodeText = displayTracking || String(order.code ?? '');
  // Plain-text Tracking ID is the PRIMARY identifier (large, bold,
  // letter-spaced); the barcode is secondary, directly beneath it.
  // Long courier ids scale down by length and wrap (overflow-wrap:
  // anywhere) instead of truncating — critical at 58mm/48mm printable.
  const trackingLen = displayTracking.length;
  const trackingEm = trackingLen <= 14 ? 1.55 : trackingLen <= 20 ? 1.32
    : trackingLen <= 28 ? 1.15 : 1.0;
  const trackingPx = trackingLen <= 16 ? 21 : trackingLen <= 24 ? 19
    : trackingLen <= 34 ? 16 : 14;
  const itemRows = items.map((it, i) => `<tr><td class="c-num">${i + 1}</td><td class="c-name">${escapeHtml(it.product_name)}</td>` +
    `<td class="r">${it.qty}</td><td class="r">${formatBDT(it.unit_price_paisa)}</td>` +
    `<td class="r">${formatBDT(it.discount_paisa)}</td><td class="r">${formatBDT(it.total_paisa)}</td></tr>`).join('');
  const itemLines = items.map((it) =>
    `<div class="item"><span class="nm">${escapeHtml(it.product_name)} × ${it.qty}</span>` +
    `<span class="amt">${formatBDT(it.total_paisa)}</span></div>`).join('');
  const dateStr = escapeHtml(formatPrintDate(order.date, settings, lang));
  const custName = escapeHtml(customer?.name ?? order.customer_name ?? '');
  const addr = escapeHtml(order.address ?? customer?.address ?? '');

  if (kind === 'thermal58' || kind === 'thermal80') {
    // Paper vs printable width: 58mm roll prints ~48mm, 80mm roll ~72mm.
    // Content is fixed to the printable width and centred on the paper
    // (@page margin 0) so the non-printable edge bands stay blank.
    // @page length is an explicit 297mm (the standard 58/80x297 roll
    // paper definition): Chromium ignores `size: 58mm auto` entirely
    // and falls back to Letter, while the roll driver cuts at job end.
    const paperMm = kind === 'thermal58' ? 58 : 80;
    const contentMm = kind === 'thermal58' ? 48 : 72;
    const sideMm = (paperMm - contentMm) / 2;
    // DA-011: configured font size/margin/alignment are consumed. Margin
    // pads inside the printable width (side padding capped so a large A4
    // margin cannot crush a 58mm label); alignment drives the header,
    // customer and footer blocks (money rows stay label/amount split).
    const font = `${opts.fontSizePx ?? (kind === 'thermal58' ? 11 : 13)}px`;
    const padVMm = opts.marginMm ?? 3;
    const padHMm = opts.marginMm === null ? 0 : Math.min(opts.marginMm, 6);
    const moneyRow = (label: string, paisa: unknown, bold = false) =>
      `<div class="row${bold ? ' b' : ''}"><span>${label}</span>` +
      `<span class="amt">${formatBDT(Number(paisa ?? 0))}</span></div>`;
    return `<!DOCTYPE html><html lang="${lang}"><head><meta charset="utf-8"><style>
${printFontCss()}
@page { size: ${paperMm}mm 297mm; margin: 0; }
* { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { font-family: ${PRINT_FONT_STACK}; line-height: 1.5; font-size: ${font}; color: #000;
  margin: 0 auto; width: ${contentMm}mm; padding: ${padVMm}mm ${padHMm}mm;
  overflow-wrap: anywhere; }
@media screen { body { width: ${paperMm}mm;
  padding: ${padVMm}mm ${sideMm + padHMm}mm;
  box-shadow: 0 0 0 1px #ccc; background: #fff; } }
.c { text-align: center; } .b { font-weight: bold; }
.biz-head, .cust-block, .foot { text-align: ${opts.align}; }
${opts.align === 'left' ? '.biz-logo, .brand-mark { margin-left: 0; margin-right: auto; }'
  : opts.align === 'right' ? '.biz-logo, .brand-mark { margin-left: auto; margin-right: 0; }' : ''}
.big { font-size: 1.35em; line-height: 1.35; }
.hr { border-top: 1px dashed #000; margin: 1.3mm 0; }
.row, .item { display: flex; justify-content: space-between; gap: 3mm; }
.item .nm { flex: 1; min-width: 0; } .amt { white-space: nowrap; }
.cod { border: 2px solid #000; padding: 1.6mm 1mm; text-align: center;
  font-size: 1.45em; font-weight: bold; line-height: 1.35; margin: 1.6mm 0;
  break-inside: avoid; page-break-inside: avoid; }
.tracking { text-align: center; break-inside: avoid; page-break-inside: avoid; }
.tracking .lbl { font-size: 0.78em; letter-spacing: 2px; }
html[lang="bn"] .tracking .lbl, html[lang="bn"] .track-band .lbl { letter-spacing: normal; }
.tracking .val { font-weight: bold; letter-spacing: 1px; line-height: 1.3;
  overflow-wrap: anywhere; }
.internal-id { text-align: center; font-weight: bold; }
.barcode-block { text-align: center; margin-top: 1.2mm;
  break-inside: avoid; page-break-inside: avoid; }
.barcode-svg { display: block; width: 100%; height: ${kind === 'thermal58' ? 12 : 13}mm; }
.barcode-text { font-weight: bold; letter-spacing: 1.5px; margin-top: 1mm; }
.qr-img { display: block; margin: 2mm auto 0;
  width: ${kind === 'thermal58' ? 20 : 24}mm; height: ${kind === 'thermal58' ? 20 : 24}mm;
  image-rendering: pixelated; }
.biz-logo{ display: block; margin: 0 auto 1.5mm; max-width: 84%;
  max-height: 12mm; object-fit: contain; filter: grayscale(100%) contrast(1.05); }
.brand-mark { display: block; margin: 0 auto 1.5mm; width: 11mm; height: 11mm;
  filter: grayscale(100%) contrast(1.05); }
.brand-mark-svg { display: block; width: 100%; height: 100%; }
.foot { margin-top: 2mm; }
.gen { text-align: center; font-size: 9px; margin-top: 1mm; }
</style></head><body>
<div class="biz-head">${logo}<div class="b big">${bizName}</div>${headerText ? `<div>${headerText}</div>` : ''}
${business?.phone ? `<div>${escapeHtml(business.phone)}</div>` : ''}</div><div class="hr"></div>
<div class="row"><span>${L.order}: <b>${escapeHtml(order.code)}</b></span>${dateStr ? `<span>${dateStr}</span>` : ''}</div>
${displayTracking ? `<div class="tracking"><div class="lbl">${L.trackingId}</div><div class="val" style="font-size:${trackingEm}em">${escapeHtml(displayTracking)}</div></div>
<div class="barcode-block">${barcode}<div class="barcode-text">${escapeHtml(barcodeText)}</div></div>` : ''}
${showInternal ? `<div class="internal-id">${L.internalId}: ${escapeHtml(internalTracking)}</div>` : ''}
${courier ? `<div class="c">${L.courier}: <b>${escapeHtml(courier.name)}</b></div>` : ''}
<div class="hr"></div>
<div class="cust-block">${custName ? `<div class="b">${custName}</div>` : ''}
${order.phone ? `<div>${L.phone}: ${escapeHtml(order.phone)}${order.alt_phone ? ' / ' + escapeHtml(order.alt_phone) : ''}</div>` : ''}
${addr ? `<div>${addr}</div>` : ''}</div><div class="hr"></div>${itemLines}<div class="hr"></div>
${moneyRow(L.subtotal, order.subtotal_paisa)}
${Number(order.discount_paisa ?? 0) > 0 ? moneyRow(L.discount, -Number(order.discount_paisa)) : ''}
${moneyRow(L.deliveryCharge, order.delivery_charge_paisa)}
${moneyRow(L.grandTotal, order.total_paisa, true)}
${moneyRow(L.paid, order.paid_paisa)}
<div class="cod">${L.codCollect}: ${formatBDT(cod)}</div>
${order.instructions ? `<div><b>${L.instructions}:</b> ${escapeHtml(order.instructions)}</div>` : ''}
${order.notes ? `<div><b>${L.note}:</b> ${escapeHtml(order.notes)}</div>` : ''}
${displayTracking ? qrImg : `<div class="barcode-block">${barcode}<div class="barcode-text">${escapeHtml(barcodeText)}</div>${qrImg}</div>`}
<div class="foot">${footerText}</div>
<div class="gen">${L.generatedBy}</div></body></html>`;
  }

  const isInvoice = kind === 'a4-invoice';
  // Invoice template variant (settings.invoiceTemplate): 'compact' is a
  // denser memo layout (smaller type/margins, no QR block) for shops that
  // print many invoices per day; anything else is the standard layout.
  const compact = isInvoice && settings.invoiceTemplate === 'compact';
  const title = isInvoice ? L.invoiceTitle : L.slipTitle;
  // DA-011: configured margin/font size/alignment consumed (defaults keep
  // the designed geometry: 12mm standard, 10mm compact).
  const pageMarginMm = opts.marginMm ?? (compact ? 10 : 12);
  const baseFontPx = opts.fontSizePx ?? 13;
  // DA-050: exactly one COD figure — the courier slip gets the prominent
  // collection box (and no Remaining row); the invoice keeps the
  // Remaining row in totals (and no duplicate box).
  const codBox = !isInvoice
    ? `<div class="cod">${L.codCollectionAmount}: ${formatBDT(cod)}</div>` : '';
  return `<!DOCTYPE html><html lang="${lang}"><head><meta charset="utf-8"><style>
${printFontCss()}
@page { size: A4; margin: ${pageMarginMm}mm; }
* { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { font-family: ${PRINT_FONT_STACK}; line-height: 1.55; font-size: ${baseFontPx}px; color: #111;
  margin: 0; overflow-wrap: anywhere; }
@media screen { body { max-width: 210mm; margin: 0 auto; padding: ${pageMarginMm}mm;
  box-shadow: 0 0 0 1px #ccc; background: #fff; } }
.head { display: flex; justify-content: space-between; align-items: flex-start;
  gap: 6mm; border-bottom: 2px solid #111; padding-bottom: 3mm;
  break-inside: avoid; page-break-inside: avoid; }
.head-main { display: flex; align-items: flex-start; gap: 3mm; flex: 1; min-width: 0; }
.biz-text { min-width: 0; }
.head-meta { flex: 0 0 auto; max-width: 60mm; text-align: right; }
.head-meta .title { font-size: 18px; font-weight: bold; line-height: 1.35; }
.head-meta .tracking-id { font-size: 18px; font-weight: bold; letter-spacing: 1px; }
.track-band { display: flex; gap: 6mm; align-items: flex-start; border: 2px solid #111;
  padding: 2mm 3mm; margin-top: 3mm;
  break-inside: avoid; page-break-inside: avoid; }
.track-band .tb-main { flex: 1; min-width: 0; }
.track-band .lbl { font-size: 10px; letter-spacing: 2px; }
.track-band .val { font-weight: bold; letter-spacing: 1.5px; line-height: 1.3;
  overflow-wrap: anywhere; }
.track-band .barcode-block { text-align: left; margin-top: 1.5mm; }
.track-band .barcode-svg { width: 62mm; height: 10.5mm; }
h1 { font-size: 19px; margin: 0; line-height: 1.35; }
.r { text-align: right; } .b { font-weight: bold; }
.biz-logo{ display: block; flex: none; max-width: 36mm; max-height: 15mm; margin-top: 1mm;
  object-fit: contain; object-position: left center; }
.brand-mark { display: block; flex: none; width: 13mm; height: 13mm; margin-top: 0.5mm; }
.brand-mark-svg { display: block; width: 100%; height: 100%; }
.cust { margin: 3mm 0 0; text-align: left; }
.biz-text { text-align: ${opts.align === 'center' ? 'left' : opts.align}; }
table.items { width: 100%; border-collapse: collapse; table-layout: fixed; margin: 2.5mm 0; }
table.items thead { display: table-header-group; }
table.items tr { break-inside: avoid; page-break-inside: avoid; }
table.items th, table.items td { border: 1px solid #999; padding: 1.4mm 2mm;
  text-align: left; vertical-align: top; }
table.items th { background: #eee; }
table.items td.r, table.items th.r { text-align: right; white-space: nowrap; }
table.items td.c-num { text-align: center; }
.totals-wrap { break-inside: avoid; page-break-inside: avoid; }
table.totals { margin-left: auto; width: 82mm; max-width: 100%;
  border-collapse: collapse; table-layout: fixed; }
table.totals td { border: none; padding: 0.8mm 2mm; vertical-align: top; }
table.totals td.r { text-align: right; white-space: nowrap; }
table.totals tr.grand td { border-top: 1.5px solid #111; font-weight: bold; }
table.totals tr.remaining td { font-weight: bold; font-size: 15px; }
.cod { border: 2px solid #111; padding: 2.2mm; font-size: 17px; font-weight: bold;
  text-align: center; margin: 3mm 0; line-height: 1.4;
  break-inside: avoid; page-break-inside: avoid; }
.codes { display: flex; justify-content: space-between; align-items: flex-end;
  gap: 8mm; margin-top: 4mm; break-inside: avoid; page-break-inside: avoid; }
.barcode-block { text-align: center; }
.barcode-svg { display: block; width: 62mm; height: 14mm; }
.barcode-text { font-weight: bold; letter-spacing: 2px; margin-top: 1mm; }
.qr-img { display: block; width: 24mm; height: 24mm; image-rendering: pixelated; }
.sign { display: flex; gap: 18mm; margin-top: 6mm;
  break-inside: avoid; page-break-inside: avoid; }
.sign .sig { flex: 1; min-width: 0; }
.sign .line { border-top: 1px solid #111; padding-top: 1.5mm; font-size: 11px; color: #333; }
.foot { margin-top: 3mm; border-top: 1px solid #999; padding-top: 2.5mm; color: #333;
  break-inside: avoid; page-break-inside: avoid; }
${compact ? `body { font-size: ${Math.max(9, baseFontPx - 2)}px; } h1 { font-size: 16px; }
.head { padding-bottom: 2mm; } .head-meta .title { font-size: 15px; }
.head-meta .tracking-id { font-size: 13px; }
.biz-logo{ max-width: 32mm; max-height: 11mm; }
.brand-mark { width: 10mm; height: 10mm; }
.cust { margin: 2.5mm 0 0; }
table.items { margin: 2mm 0; } table.items th, table.items td { padding: 1mm 1.5mm; }
.cod { font-size: 14px; padding: 1.8mm; margin: 2.5mm 0; }
.codes { margin-top: 3mm; } .barcode-svg { width: 54mm; height: 12mm; }
.sign { margin-top: 10mm; } .foot { margin-top: 4mm; }` : ''}
</style></head><body class="${compact ? 'compact' : 'standard'}">
<div class="head"><div class="head-main">${logo}<div class="biz-text"><h1>${bizName}</h1>
${business?.address ? `<div>${escapeHtml(business.address)}</div>` : ''}
<div>${escapeHtml(business?.phone ?? '')}${business?.email ? ' · ' + escapeHtml(business.email) : ''}</div>
${headerText ? `<div>${headerText}</div>` : ''}</div></div>
<div class="head-meta"><div class="title">${title}</div>
<div>${isInvoice ? L.invoiceNo : L.orderNo}: <b>${escapeHtml(order.code)}</b></div>
${dateStr ? `<div>${L.date}: ${dateStr}</div>` : ''}
${isInvoice && displayTracking ? `<div>${L.trackingIdInline}: <span class="tracking-id">${escapeHtml(displayTracking)}</span></div>` : ''}
${isInvoice && showInternal ? `<div>${L.internalId}: <b>${escapeHtml(internalTracking)}</b></div>` : ''}
${isInvoice && courier ? `<div>${L.courier}: <b>${escapeHtml(courier.name)}</b></div>` : ''}</div></div>
${!isInvoice && displayTracking ? `<div class="track-band"><div class="tb-main"><div class="lbl">${L.trackingIdInline}</div><div class="val" style="font-size:${trackingPx}px">${escapeHtml(displayTracking)}</div>${showInternal || courier ? `<div>${showInternal ? `${L.internalId}: <b>${escapeHtml(internalTracking)}</b>` : ''}${showInternal && courier ? ' · ' : ''}${courier ? `${L.courier}: <b>${escapeHtml(courier.name)}</b>` : ''}</div>` : ''}<div class="barcode-block">${barcode}<div class="barcode-text">${escapeHtml(barcodeText)}</div></div></div><div>${qrImg}</div></div>` : ''}
<div class="cust">${custName ? `<span class="b">${L.customer}:</span> ${custName}<br/>` : ''}${order.phone ? `${L.phone}: ${escapeHtml(order.phone)}${order.alt_phone ? ' / ' + escapeHtml(order.alt_phone) : ''}<br/>` : ''}${addr ? `${L.address}: ${addr}` : ''}</div>
<table class="items"><colgroup><col style="width:5%"/><col style="width:44%"/>
<col style="width:7%"/><col style="width:14%"/><col style="width:12%"/>
<col style="width:18%"/></colgroup>
<thead><tr><th>#</th><th>${L.product}</th><th class="r">${L.qty}</th><th class="r">${L.unitPrice}</th><th class="r">${L.discount}</th><th class="r">${L.total}</th></tr></thead>
<tbody>${itemRows}</tbody></table>
<div class="totals-wrap"><table class="totals"><colgroup><col style="width:55%"/>
<col style="width:45%"/></colgroup>
<tr><td>${L.subtotal}</td><td class="r">${formatBDT(order.subtotal_paisa)}</td></tr>
<tr><td>${L.discount}</td><td class="r">${formatBDT(-Number(order.discount_paisa ?? 0))}</td></tr>
<tr><td>${L.deliveryCharge}</td><td class="r">${formatBDT(order.delivery_charge_paisa)}</td></tr>
<tr class="grand"><td>${L.grandTotal}</td><td class="r">${formatBDT(order.total_paisa)}</td></tr>
<tr><td>${L.paid}</td><td class="r">${formatBDT(order.paid_paisa)}</td></tr>
${isInvoice ? `<tr class="remaining"><td>${L.remainingCod}</td><td class="r">${formatBDT(cod)}</td></tr>` : ''}</table>
${codBox}</div>
${order.instructions ? `<div><b>${L.deliveryInstructions}:</b> ${escapeHtml(order.instructions)}</div>` : ''}
${order.notes ? `<div><b>${L.note}:</b> ${escapeHtml(order.notes)}</div>` : ''}
${isInvoice || !displayTracking ? `<div class="codes"><div class="barcode-block">${barcode}<div class="barcode-text">${escapeHtml(barcodeText)}</div></div>${compact ? '' : `<div>${qrImg}</div>`}</div>` : ''}
<div class="sign"><div class="sig"><div class="line">${escapeHtml(isInvoice ? L.receivedBy : L.receiverSig)}</div></div>
<div class="sig"><div class="line">${escapeHtml(isInvoice ? L.authorized : L.deliveredBy)}</div></div></div>
<div class="foot"><div>${footerText}</div>${returnPolicy ? `<div>${L.returnPolicy}: ${returnPolicy}</div>` : ''}
<div>${L.generatedBy}</div></div></body></html>`;
}

export interface BarcodeLabelItem {
  name: string; sku?: string | null; barcode?: string | null;
  pricePaisa?: number | null; qty?: number;
}

/**
 * A4 sheet of product barcode labels (Code 39, same SVG as order labels).
 * Grid layout prints on plain A4 and on common 3-column label stock; each
 * label carries the business logo (or Zorvian brand-mark fallback),
 * business name, product name, SKU, selling price and the barcode value
 * in human-readable form under the bars.
 */
export function renderBarcodeLabelsHtml(
  items: BarcodeLabelItem[], business: Row | null,
  settings: Record<string, unknown>, lang: PrintLang = 'en',
): string {
  const opts = printOptions(settings);
  const sheetMarginMm = opts.marginMm ?? 10;
  const bizName = escapeHtml(business?.name ?? settings.businessName ?? 'Zorvian Business');
  // Business logo in every label; Zorvian split-ribbon mark as fallback
  // (unique gradient-id suffix per label instance).
  const logoDataUrl = validateLogoDataUrl(settings.logoDataUrl);
  const labels: string[] = [];
  let seq = 0;
  for (const item of items) {
    const qty = Math.max(1, Math.min(500, Math.floor(Number(item.qty ?? 1)) || 1));
    const code = String(item.barcode || item.sku || item.name || '0');
    const price = item.pricePaisa !== null && item.pricePaisa !== undefined
      ? `<div class="price">${formatBDT(Number(item.pricePaisa))}</div>` : '';
    for (let i = 0; i < qty; i++) {
      const logo = logoDataUrl
        ? `<img class="biz-logo" src="${escapeHtml(logoDataUrl)}" alt=""/>`
        : `<span class="brand-mark">${brandMarkSvg(String(seq))}</span>`;
      seq++;
      labels.push(`<div class="label">${logo}<div class="biz">${bizName}</div>` +
        `<div class="name">${escapeHtml(item.name)}</div>` +
        (item.sku ? `<div class="sku">SKU: ${escapeHtml(item.sku)}</div>` : '') +
        price + `<div class="bars">${code39Svg(code, 40)}</div>` +
        // DA-050: print the encoded value, not the original code.
        `<div class="code">${escapeHtml(code39Clean(code))}</div></div>`);
    }
  }
  // A4, 10mm margins -> 190mm content; 3 x 60mm labels + 2 x 4mm gaps
  // = 188mm. Fixed 48mm label height keeps rows aligned on label stock
  // and the barcode bottom-anchored; long names clamp to 2 lines
  // instead of pushing the barcode out of the label.
  return `<!DOCTYPE html><html lang="${lang}"><head><meta charset="utf-8"><style>
${printFontCss()}
@page { size: A4; margin: ${sheetMarginMm}mm; }
* { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { font-family: ${PRINT_FONT_STACK}; line-height: 1.45; color: #000; margin: 0; }
@media screen { body { max-width: 210mm; margin: 0 auto; padding: ${sheetMarginMm}mm;
  box-shadow: 0 0 0 1px #ccc; background: #fff; } }
.sheet { display: flex; flex-wrap: wrap; gap: 4mm; }
.label { width: 60mm; height: 48mm; border: 1px dashed #999; padding: 2.2mm 3mm;
  text-align: center; overflow: hidden; display: flex; flex-direction: column;
  align-items: center; break-inside: avoid; page-break-inside: avoid; }
.label > * { flex: none; }
.biz-logo{ display: block; max-width: 32mm; max-height: 7mm; object-fit: contain;
  margin-bottom: 0.8mm; }
.brand-mark { display: block; width: 7mm; height: 7mm; margin-bottom: 0.8mm; }
.brand-mark-svg { display: block; width: 100%; height: 100%; }
.biz { font-size: 9.5px; line-height: 1.4; font-weight: bold; max-width: 100%; overflow: hidden;
  display: -webkit-box; -webkit-line-clamp: 1; -webkit-box-orient: vertical; }
.name { font-size: 11.5px; line-height: 1.4; font-weight: bold; max-width: 100%; overflow: hidden;
  overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 2;
  -webkit-box-orient: vertical; }
.sku { font-size: 9.5px; max-width: 100%; overflow-wrap: anywhere; }
.price { font-size: 12px; font-weight: bold; white-space: nowrap; }
.bars { margin-top: auto; width: 100%; }
.barcode-svg { display: block; width: 100%; height: 10mm; }
.code { font-size: 10.5px; font-weight: bold; letter-spacing: 1.5px;
  max-width: 100%; overflow-wrap: anywhere; margin-top: 0.8mm; }
</style></head><body><div class="sheet">${labels.join('')}</div></body></html>`;
}

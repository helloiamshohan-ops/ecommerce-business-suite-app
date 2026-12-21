// Print HTML generation: thermal 58/80mm shipping labels, A4 courier slip,
// A4 customer invoice (+compact variant), A4 barcode label sheet.
// Inline CSS only (offline). Barcode = Code 39 SVG with spec quiet zones,
// QR = data-URL PNG from the `qrcode` package (main-process safe).
// Geometry (v0.2.1, re-verified v0.3.0; Track D thermal audit): thermal
// kinds carry NO signature provision (owner rule) — signature space is
// A4-only. Thermal content is fixed to
// the printer printable width (58mm paper -> 48mm, 80mm paper -> 72mm)
// and centred with @page margin 0, so nothing falls in the
// non-printable edge bands even if the driver/dialog adds its own
// margins. @page width is exactly the paper width; height is the
// standard 297mm roll definition (Chromium ignores `size: 58mm auto`
// and falls back to Letter; the roll driver cuts at job end, and body
// height is auto). A4 is explicit 210mm x 297mm with @page margins
// (12mm, compact invoice 10mm, barcode sheet 10mm). The business logo
// (settings.logoDataUrl) prints in every kind; without one, the MERQO
// "M" brand mark (brandMarkSvg below) is the fallback.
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
/** Headings/business name: Source Serif 4 first (Latin display serif),
 *  Hind Siliguri next so Bengali glyphs in a business name still render
 *  in the bundled Bengali face, then system serifs. */
const PRINT_SERIF_STACK =
  "'Source Serif 4', 'Hind Siliguri', 'Nirmala UI', Georgia, 'Times New Roman', serif";
const PRINT_FONT_SUBSETS: {
  family: string; file: RegExp; weight: number; range: string;
}[] = [
  { family: 'Hind Siliguri', file: /^hind-siliguri-bengali-400-normal-.*\.woff2$/, weight: 400,
    range: 'U+0951-0952,U+0964-0965,U+0980-09FE,U+1CD0,U+1CD2,U+1CD5-1CD6,U+1CD8,U+1CE1,U+1CEA,U+1CED,U+1CF2,U+1CF5-1CF7,U+200C-200D,U+20B9,U+25CC,U+A8F1' },
  { family: 'Hind Siliguri', file: /^hind-siliguri-bengali-700-normal-.*\.woff2$/, weight: 700,
    range: 'U+0951-0952,U+0964-0965,U+0980-09FE,U+1CD0,U+1CD2,U+1CD5-1CD6,U+1CD8,U+1CE1,U+1CEA,U+1CED,U+1CF2,U+1CF5-1CF7,U+200C-200D,U+20B9,U+25CC,U+A8F1' },
  { family: 'Hind Siliguri', file: /^hind-siliguri-latin-400-normal-.*\.woff2$/, weight: 400,
    range: 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD' },
  { family: 'Hind Siliguri', file: /^hind-siliguri-latin-700-normal-.*\.woff2$/, weight: 700,
    range: 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD' },
  // Source Serif 4 (headings): embedded the same way when the renderer
  // build bundles it (@fontsource/source-serif-4 or the variable font);
  // absent assets simply fall back to the serif stack above.
  { family: 'Source Serif 4', file: /^source-serif-4-latin-400-normal-.*\.woff2$/, weight: 400,
    range: 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD' },
  { family: 'Source Serif 4', file: /^source-serif-4-latin-600-normal-.*\.woff2$/, weight: 600,
    range: 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD' },
  { family: 'Source Serif 4', file: /^source-serif-4-latin-700-normal-.*\.woff2$/, weight: 700,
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
          `@font-face{font-family:'${subset.family}';font-style:normal;` +
          `font-weight:${subset.weight};font-display:swap;` +
          `src:url(data:font/woff2;base64,${b64}) format('woff2');` +
          `unicode-range:${subset.range}}`);
      }
      if (rules.length) { printFontCssCache = rules.join('\n'); break; }
    }
  } catch { printFontCssCache = ''; }
  return printFontCssCache;
}


const METHOD_LABELS: Record<string, string> = {
  cash: 'Cash', bank: 'Bank', card: 'Card', bkash: 'bKash', nagad: 'Nagad',
  rocket: 'Rocket', upay: 'Upay', other_mfs: 'Other MFS', cod: 'COD',
  exchange: 'Exchange', exchange_credit: 'Exchange credit',
};
export const methodLabelPrint = (m: unknown): string =>
  METHOD_LABELS[String(m ?? '').toLowerCase()] ?? String(m ?? '');

export type PrintKind = 'thermal58' | 'thermal80' | 'a4-slip' | 'a4-invoice'
  | 'barcode-labels' | 'a4-statement' | 'a4-picklist' | 'a4-dispatch'
  | 'a4-zreport' | 'thermal80-zreport' | 'a4-purchase-order';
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
    generatedBy: 'MERQO E-COMMERCE SUITE · A Product Of MERQO Online.',
    receivedBy: 'Received by (customer signature & date)',
    authorized: 'Authorized signature',
    receiverSig: "Receiver's signature & date",
    signReceived: 'Received by (signature & date)',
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
    generatedBy: 'MERQO E-COMMERCE SUITE দিয়ে তৈরি · A Product Of MERQO Online.',
    receivedBy: 'গ্রহণকারী (কাস্টমারের স্বাক্ষর ও তারিখ)',
    authorized: 'অনুমোদিত স্বাক্ষর',
    receiverSig: 'গ্রহণকারীর স্বাক্ষর ও তারিখ',
    signReceived: 'গ্রহণকারী (স্বাক্ষর ও তারিখ)',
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

// --- Print digit rule (Track G) ------------------------------------------
// BN print: Bengali digits (০-৯) for amounts, quantities, counts and
// dates, Bengali month names. Identifiers stay Latin/Western: order
// code, invoice no, SKU/barcode, phone, tracking ID, coupon code, and
// the machine-readable QR payload. EN print is unchanged. CSS geometry
// numbers are never converted (they are not display text).
const PRINT_BN_DIGITS = '০১২৩৪৫৬৭৮৯';
export function printDigits(lang: PrintLang, v: string | number): string {
  return lang === 'bn'
    ? String(v).replace(/[0-9]/g, (d) => PRINT_BN_DIGITS[Number(d)])
    : String(v);
}
/** Visible money amount in print digits (formatBDT grouping/decimals
 *  unchanged; only the digit glyphs localise). */
export function fmtPrintMoney(lang: PrintLang, paisa: unknown): string {
  return printDigits(lang, formatBDT(Number(paisa ?? 0)));
}
/** Visible count/qty/index in print digits. */
export function fmtPrintNum(lang: PrintLang, n: unknown): string {
  const v = Number(n ?? 0);
  return printDigits(lang, Number.isFinite(v) ? v.toLocaleString('en-IN') : '0');
}

/** Order date in the configured format (DA-011/DA-012: never raw ISO
 *  unless the user picked YYYY-MM-DD). Month names and digits localise
 *  with lang (BN: "২১ ডিসেম্বর ২০২৬" / "২১/১২/২০২৬"). */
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
  let out: string;
  switch (String(settings.dateFormat ?? 'DD MMM YYYY')) {
    case 'DD/MM/YYYY': out = `${d}/${mo}/${y}`; break;
    case 'MM/DD/YYYY': out = `${mo}/${d}/${y}`; break;
    case 'YYYY-MM-DD': out = `${y}-${mo}-${d}`; break;
    default: out = `${Number(d)} ${months[Number(mo) - 1] ?? mo} ${y}`;
  }
  return printDigits(lang, out);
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
 * MERQO brand mark — OWNER-SELECTED Variant 3 "Ascending Ribbon"
 * (~/workspace/merqo-logos/ribbon/v3-mark.svg geometry, embedded
 * verbatim below as stroke segments: mint/emerald ascending to gold).
 * A4 / barcode sheets print the gradient segments as designed;
 * thermal kinds print the identical geometry in solid near-black
 * (grayscale-safe: thermal heads are 1-bit, gradients dither).
 * Lockup text beside the mark is the business name, falling back to
 * "Merqo ES"; footer carries "A Product Of MERQO Online."
 */
const RIBBON_V3_SEGMENTS: [string, string, number][] = [["M 96.0 398.0 L 96.8 394.3 L 97.6 389.8 L 98.6 384.5", "rgb(171, 236, 224)", 22.3], ["M 98.6 384.5 L 99.6 378.7 L 100.7 372.4 L 101.8 365.6 L 103.1 358.4", "rgb(156, 229, 216)", 31.3], ["M 103.1 358.4 L 104.5 351.0 L 106.0 343.4 L 107.6 335.7", "rgb(141, 222, 208)", 40.4], ["M 107.6 335.7 L 109.3 327.9 L 111.2 320.3 L 113.2 312.8 L 115.3 305.5", "rgb(126, 214, 199)", 49.7], ["M 115.3 305.5 L 117.6 298.5 L 120.0 292.0 L 122.6 285.6 L 125.5 279.0", "rgb(111, 207, 191)", 66.1], ["M 125.5 279.0 L 128.5 272.3 L 131.8 265.5 L 135.1 258.6", "rgb(96, 200, 183)", 66.5], ["M 135.1 258.6 L 138.7 251.8 L 142.3 245.1 L 146.0 238.5 L 149.8 232.1", "rgb(81, 192, 175)", 67.0], ["M 149.8 232.1 L 153.6 225.8 L 157.4 219.9 L 161.2 214.3 L 165.0 209.0", "rgb(66, 185, 167)", 67.4], ["M 165.0 209.0 L 168.8 204.2 L 172.4 199.8 L 176.0 196.0", "rgb(51, 177, 158)", 67.8], ["M 176.0 196.0 L 179.5 192.5 L 183.2 189.0 L 186.8 185.6 L 190.5 182.5", "rgb(36, 170, 150)", 68.2], ["M 190.5 182.5 L 194.2 179.5 L 198.0 176.9 L 201.7 174.5 L 205.4 172.6", "rgb(21, 163, 142)", 68.6], ["M 205.4 172.6 L 209.0 171.2 L 212.6 170.2 L 216.1 169.8", "rgb(14, 155, 134)", 68.9], ["M 216.1 169.8 L 219.5 170.0 L 222.9 170.9 L 226.1 172.4 L 229.1 174.8", "rgb(13, 148, 127)", 69.2], ["M 229.1 174.8 L 232.0 178.0 L 234.7 182.6 L 237.2 189.1", "rgb(12, 141, 120)", 69.5], ["M 237.2 189.1 L 239.4 197.1 L 241.5 206.4 L 243.5 216.7 L 245.4 227.7", "rgb(11, 134, 113)", 69.8], ["M 245.4 227.7 L 247.2 239.0 L 249.0 250.5 L 250.8 261.8 L 252.6 272.6", "rgb(10, 127, 106)", 70.0], ["M 252.6 272.6 L 254.5 282.7 L 256.5 291.8 L 258.6 299.6", "rgb(9, 120, 99)", 70.2], ["M 258.6 299.6 L 260.8 305.7 L 263.3 309.9 L 266.0 312.0 L 268.9 311.9", "rgb(8, 112, 92)", 70.4], ["M 268.9 311.9 L 271.9 310.1 L 275.0 306.7 L 278.3 301.9 L 281.6 295.9", "rgb(7, 105, 85)", 70.5], ["M 281.6 295.9 L 285.0 288.9 L 288.5 281.2 L 292.1 272.8", "rgb(6, 98, 78)", 70.6], ["M 292.1 272.8 L 295.8 263.9 L 299.4 254.8 L 303.2 245.7 L 306.9 236.7", "rgb(5, 91, 71)", 70.7], ["M 306.9 236.7 L 310.7 228.1 L 314.5 219.9 L 318.2 212.5 L 322.0 206.0", "rgb(4, 84, 64)", 70.7], ["M 322.0 206.0 L 325.8 199.9 L 329.8 193.5 L 333.8 187.0", "rgb(11, 81, 58)", 70.7], ["M 333.8 187.0 L 338.0 180.4 L 342.1 173.8 L 346.4 167.2 L 350.6 160.7", "rgb(25, 84, 55)", 70.7], ["M 350.6 160.7 L 354.9 154.5 L 359.1 148.5 L 363.3 142.9", "rgb(39, 87, 51)", 70.6], ["M 363.3 142.9 L 367.4 137.6 L 371.4 132.9 L 375.2 128.7 L 379.0 125.1", "rgb(52, 90, 48)", 70.5], ["M 379.0 125.1 L 382.6 122.2 L 386.0 120.0 L 389.3 118.5 L 392.7 117.4", "rgb(66, 93, 44)", 70.4], ["M 392.7 117.4 L 396.0 116.7 L 399.4 116.5 L 402.6 116.8", "rgb(80, 96, 41)", 70.2], ["M 402.6 116.8 L 405.8 117.5 L 408.9 118.6 L 411.9 120.2 L 414.7 122.3", "rgb(94, 99, 37)", 70.0], ["M 414.7 122.3 L 417.3 124.9 L 419.7 127.9 L 422.0 131.3 L 423.9 135.3", "rgb(108, 102, 34)", 69.8], ["M 423.9 135.3 L 425.6 139.7 L 427.0 144.6 L 428.0 150.0", "rgb(122, 105, 30)", 69.5], ["M 428.0 150.0 L 428.6 156.4 L 428.6 164.3 L 428.1 173.4 L 427.2 183.5", "rgb(136, 108, 27)", 69.2], ["M 427.2 183.5 L 426.0 194.3 L 424.6 205.7 L 423.0 217.4 L 421.2 229.2", "rgb(144, 114, 28)", 68.9], ["M 421.2 229.2 L 419.5 240.9 L 417.9 252.2 L 416.4 263.0", "rgb(151, 120, 31)", 68.6], ["M 416.4 263.0 L 415.2 272.9 L 414.2 281.8 L 413.6 289.4 L 413.5 295.6", "rgb(158, 126, 34)", 68.2], ["M 413.5 295.6 L 414.0 300.0 L 415.0 302.8 L 416.3 304.4", "rgb(166, 133, 37)", 67.8], ["M 416.3 304.4 L 418.0 304.9 L 419.9 304.4 L 422.2 302.9 L 424.6 300.8", "rgb(173, 139, 40)", 67.4], ["M 424.6 300.8 L 427.2 297.9 L 430.0 294.5 L 432.9 290.7 L 435.8 286.6", "rgb(180, 145, 43)", 67.0], ["M 435.8 286.6 L 438.7 282.3 L 441.6 277.9 L 444.4 273.5", "rgb(187, 151, 46)", 66.5], ["M 444.4 273.5 L 447.1 269.4 L 449.6 265.5 L 452.0 262.0 L 454.3 258.5", "rgb(194, 157, 49)", 66.1], ["M 454.3 258.5 L 456.7 254.6 L 459.1 250.4 L 461.6 245.9 L 464.1 241.2", "rgb(202, 163, 52)", 49.7], ["M 464.1 241.2 L 466.5 236.4 L 469.0 231.5 L 471.4 226.6", "rgb(209, 170, 55)", 40.4], ["M 471.4 226.6 L 473.7 221.8 L 475.9 217.1 L 478.0 212.7 L 480.0 208.5", "rgb(216, 176, 58)", 31.3], ["M 480.0 208.5 L 481.8 204.7 L 483.4 201.3 L 484.8 198.4 L 486.0 196.0", "rgb(223, 182, 61)", 22.3]];
export function brandMarkSvg(
  suffix = '', variant: 'color' | 'mono' = 'color',
): string {
  void suffix; // no ids needed: segments carry explicit stroke colours
  const paths = RIBBON_V3_SEGMENTS.map(([d, stroke, width]) =>
    `<path d="${d}" fill="none" stroke="${variant === 'mono' ? '#111827' : stroke}"` +
    ` stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`).join('');
  // Optical centring: centreline x96..486 (centre ~291 vs canvas 256).
  return `<svg class="brand-mark-svg" viewBox="0 0 512 512" role="img" aria-label="MERQO"><g transform="translate(-36 8)">${paths}</g></svg>`;
}

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export async function renderPrintHtml(
  kind: PrintKind, order: Row, items: Row[], business: Row | null,
  settings: Record<string, unknown>, customer: Row | null, courier: Row | null,
  lang: PrintLang = 'en',
): Promise<string> {
  const L: PrintLabels = PRINT_LABELS[lang === 'bn' ? 'bn' : 'en'];
  const opts = printOptions(settings);
  const bizName = escapeHtml(business?.name ?? 'Merqo ES');
  const headerText = escapeHtml(settings.printHeader ?? '');
  const footerText = escapeHtml(settings.printFooter ?? 'Thank you for your order.');
  const returnPolicy = escapeHtml(settings.returnPolicy ?? '');
  // Business logo (Track D): only a validated image data URL from
  // settings.logoDataUrl is embedded — never a raw path/URL from the
  // business row, so print output stays offline and script-free. The
  // .biz-logo CSS below constrains size per paper kind (no layout breakage
  // from wide/tall logos: object-fit contain, capped height and width).
  const logoDataUrl = validateLogoDataUrl(settings.logoDataUrl);
  // No uploaded logo -> MERQO M brand mark, never a blank
  // header. Per-kind CSS sizes .biz-logo / .brand-mark.
  const isThermal = kind === 'thermal58' || kind === 'thermal80';
  const logo = logoDataUrl
    ? `<img class="biz-logo" src="${escapeHtml(logoDataUrl)}" alt=""/>`
    : `<span class="brand-mark">${brandMarkSvg('', isThermal ? 'mono' : 'color')}</span>`;
  const cod = Math.max(0, Number(order.total_paisa) - Number(order.paid_paisa));
  const qrText = `${L.order} ${order.code} | ${bizName} | COD ${formatBDT(cod)} | ${order.phone ?? ''}`;
  let qrImg = '';
  // margin: 4 = the QR spec quiet zone (4 modules); CSS sets exact mm size.
  try { qrImg = `<img class="qr-img" src="${await QRCode.toDataURL(qrText, { margin: 4, width: 320 })}" alt="QR"/>`; }
  catch { qrImg = `<div class="qr-fallback">${escapeHtml(qrText)}</div>`; }
  // Wave-2: static payment-info block (invoice only). The QR encodes the
  // plain number text for copying; it is explicitly labelled as NOT an
  // official/dynamic payment QR.
  const W = wave2Labels(lang);
  const payMethod = String(settings.paymentInfoMethod ?? '').trim();
  const payNumber = String(settings.paymentInfoNumber ?? '').trim();
  const payName = String(settings.paymentInfoName ?? '').trim();
  let paymentInfoHtml = '';
  if (kind === 'a4-invoice' && payNumber) {
    const payText = `${payMethod ? payMethod + ': ' : ''}${payNumber}` +
      (payName ? ` (${payName})` : '');
    let payQr = '';
    try {
      payQr = `<img class="qr-img" src="${await QRCode.toDataURL(payText, { margin: 4, width: 320 })}" alt="QR"/>`;
    } catch { payQr = ''; }
    paymentInfoHtml = `<div class="pay-info"><div><b>${W.paymentInfo}:</b> ` +
      `${escapeHtml(payText)}</div><div class="pay-note">${W.paymentInfoNote}</div>` +
      `${payQr}</div>`;
  }
  const splitPayments: Row[] = Array.isArray(order.payments)
    ? (order.payments as Row[]).filter((x) => x.direction === 'in' &&
        x.method !== 'exchange_credit') : [];
  const couponDiscount = Number(order.coupon_discount_paisa ?? 0);
  // Tracking presentation (owner contract): the prominent Tracking ID is
  // the courier tracking_id when present, otherwise the always-present
  // internal_tracking_id (MRQ-00062-9; legacy ZRV-… on older orders).
  // When both exist and differ, both
  // print, labelled 'Tracking ID' + 'Internal ID'. The order code
  // (ORD-xxxxx) is shown separately and is never passed off as tracking;
  // the internal UUID never prints.
  const courierTracking = String(order.tracking_id ?? '').trim();
  const internalTracking = String(order.internal_tracking_id ?? '').trim();
  const displayTracking = courierTracking || internalTracking;
  const showInternal = Boolean(courierTracking && internalTracking &&
    courierTracking !== internalTracking);
  // Barcode encodes the displayed Tracking ID. Code 39 charset is
  // A-Z 0-9 - . space $ / + % (hyphen in MRQ-…/courier ids is fine;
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
  const itemRows = items.map((it, i) => `<tr><td class="c-num">${fmtPrintNum(lang, i + 1)}</td><td class="c-name">${escapeHtml(it.product_name)}</td>` +
    `<td class="r">${fmtPrintNum(lang, it.qty)}</td><td class="r">${fmtPrintMoney(lang, it.unit_price_paisa)}</td>` +
    `<td class="r">${fmtPrintMoney(lang, it.discount_paisa)}</td><td class="r">${fmtPrintMoney(lang, it.total_paisa)}</td></tr>`).join('');
  const itemLines = items.map((it) =>
    `<div class="item"><span class="nm">${escapeHtml(it.product_name)} × ${fmtPrintNum(lang, it.qty)}</span>` +
    `<span class="amt">${fmtPrintMoney(lang, it.total_paisa)}</span></div>`).join('');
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
    // 1mm internal safe padding inside the printable width guards against
    // driver/paper-guide offset; box-sizing keeps body exactly 48/72mm.
    const padHMm = opts.marginMm === null ? 1 : Math.min(Math.max(opts.marginMm, 1), 6);
    const moneyRow = (label: string, paisa: unknown, bold = false) =>
      `<div class="row${bold ? ' b' : ''}"><span>${label}</span>` +
      `<span class="amt">${fmtPrintMoney(lang, Number(paisa ?? 0))}</span></div>`;
    return `<!DOCTYPE html><html lang="${lang}"><head><meta charset="utf-8"><title>MERQO ${escapeHtml(order.code)}</title><style>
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
.big { font-size: 1.35em; line-height: 1.35; font-family: ${PRINT_SERIF_STACK}; }
.hr { border-top: 1px dashed #000; margin: 1.3mm 0; }
.row, .item { display: flex; justify-content: space-between; gap: 3mm; }
.row > span:first-child, .item .nm { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.amt { flex: none; white-space: nowrap; text-align: right; }
img, svg { max-width: 100%; }
.cod { border: 2px solid #000; padding: 1.6mm 1mm; text-align: center; overflow-wrap: anywhere;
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
.barcode-text { font-weight: bold; letter-spacing: 1.5px; margin-top: 1mm; overflow-wrap: anywhere; }
.qr-img { display: block; margin: 2mm auto 0;
  width: ${kind === 'thermal58' ? 20 : 24}mm; height: ${kind === 'thermal58' ? 20 : 24}mm;
  image-rendering: pixelated; }
.biz-logo{ display: block; margin: 0 auto 1.5mm; max-width: 84%;
  width: auto; height: auto; max-height: 12mm; object-fit: contain; image-rendering: auto; filter: grayscale(100%) contrast(1.05); }
.brand-mark { display: block; margin: 0 auto 1.5mm; width: 11mm; height: 11mm;
  filter: grayscale(100%) contrast(1.05); }
.brand-mark-svg { display: block; width: 100%; height: 100%; }
.foot { margin-top: 2mm; }
.gen { text-align: center; font-size: 9px; margin-top: 1mm; overflow-wrap: anywhere; }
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
${couponDiscount > 0 ? moneyRow(`${W.coupon}${order.coupon_code ? ' ' + escapeHtml(order.coupon_code) : ''}`, -couponDiscount) : ''}
${moneyRow(L.deliveryCharge, order.delivery_charge_paisa)}
${moneyRow(L.grandTotal, order.total_paisa, true)}
${moneyRow(L.paid, order.paid_paisa)}
${splitPayments.length > 1 ? splitPayments.map((x) =>
  moneyRow(`${W.splitPaid}: ${escapeHtml(methodLabelPrint(x.method))}`, x.amount_paisa)).join('') : ''}
<div class="cod">${L.codCollect}: ${fmtPrintMoney(lang, cod)}</div>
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
    ? `<div class="cod">${L.codCollectionAmount}: ${fmtPrintMoney(lang, cod)}</div>` : '';
  return `<!DOCTYPE html><html lang="${lang}"><head><meta charset="utf-8"><title>MERQO ${title} ${escapeHtml(order.code)}</title><style>
${printFontCss()}
@page { size: 210mm 297mm; margin: ${pageMarginMm}mm; }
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
.head-meta .title { font-size: 18px; font-weight: bold; line-height: 1.35; font-family: ${PRINT_SERIF_STACK}; }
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
h1 { font-size: 19px; margin: 0; line-height: 1.35; font-family: ${PRINT_SERIF_STACK}; }
.r { text-align: right; } .b { font-weight: bold; }
.biz-logo{ display: block; flex: none; max-width: 36mm; max-height: 15mm; margin-top: 1mm;
  width: auto; height: auto; object-fit: contain; object-position: left center; image-rendering: auto; }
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
.pay-info { border: 1.5px solid #111; padding: 2.5mm 3mm; margin-top: 3mm; break-inside: avoid; page-break-inside: avoid; }
.pay-info .pay-note { font-size: 11px; color: #333; }
.pay-info .qr-img { margin-top: 2mm; }
.codes { display: flex; justify-content: space-between; align-items: flex-end;
  gap: 8mm; margin-top: 4mm; break-inside: avoid; page-break-inside: avoid; }
.barcode-block { text-align: center; }
.barcode-svg { display: block; width: 62mm; height: 14mm; }
.barcode-text { font-weight: bold; letter-spacing: 2px; margin-top: 1mm; }
.qr-img { display: block; width: 24mm; height: 24mm; image-rendering: pixelated; }
.totals-sign-keep { break-inside: avoid; page-break-inside: avoid; }
.sign { display: flex; gap: 18mm; margin-top: 4mm;
  break-inside: avoid; page-break-inside: avoid; }
/* Owner requirement: 20mm clear signing space above the line. */
.sign .sig { flex: 1; min-width: 0; padding-top: 20mm; }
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
.sign { margin-top: 3mm; } .sign .sig { padding-top: 18mm; } .foot { margin-top: 4mm; }` : ''}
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
<div class="totals-sign-keep"><div class="totals-wrap"><table class="totals"><colgroup><col style="width:55%"/>
<col style="width:45%"/></colgroup>
<tr><td>${L.subtotal}</td><td class="r">${fmtPrintMoney(lang, order.subtotal_paisa)}</td></tr>
<tr><td>${L.discount}</td><td class="r">${fmtPrintMoney(lang, -Number(order.discount_paisa ?? 0))}</td></tr>
${couponDiscount > 0 ? `<tr><td>${W.coupon}${order.coupon_code ? ' (' + escapeHtml(order.coupon_code) + ')' : ''}</td><td class="r">${fmtPrintMoney(lang, -couponDiscount)}</td></tr>` : ''}
<tr><td>${L.deliveryCharge}</td><td class="r">${fmtPrintMoney(lang, order.delivery_charge_paisa)}</td></tr>
<tr class="grand"><td>${L.grandTotal}</td><td class="r">${fmtPrintMoney(lang, order.total_paisa)}</td></tr>
<tr><td>${L.paid}</td><td class="r">${fmtPrintMoney(lang, order.paid_paisa)}</td></tr>
${splitPayments.length > 1 ? splitPayments.map((x) =>
  `<tr><td>${W.splitPaid}: ${escapeHtml(methodLabelPrint(x.method))}</td><td class="r">${fmtPrintMoney(lang, Number(x.amount_paisa))}</td></tr>`).join('') : ''}
${isInvoice ? `<tr class="remaining"><td>${L.remainingCod}</td><td class="r">${fmtPrintMoney(lang, cod)}</td></tr>` : ''}</table>
${codBox}</div>
${order.instructions ? `<div><b>${L.deliveryInstructions}:</b> ${escapeHtml(order.instructions)}</div>` : ''}
${order.notes ? `<div><b>${L.note}:</b> ${escapeHtml(order.notes)}</div>` : ''}
${paymentInfoHtml}
${isInvoice || !displayTracking ? `<div class="codes"><div class="barcode-block">${barcode}<div class="barcode-text">${escapeHtml(barcodeText)}</div></div>${compact ? '' : `<div>${qrImg}</div>`}</div>` : ''}
<div class="sign"><div class="sig"><div class="line">${escapeHtml(isInvoice ? L.receivedBy : L.receiverSig)}</div></div>
<div class="sig"><div class="line">${escapeHtml(isInvoice ? L.authorized : L.deliveredBy)}</div></div></div></div>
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
 * label carries the business logo (or MERQO brand-mark fallback),
 * business name, product name, SKU, selling price and the barcode value
 * in human-readable form under the bars.
 */
export function renderBarcodeLabelsHtml(
  items: BarcodeLabelItem[], business: Row | null,
  settings: Record<string, unknown>, lang: PrintLang = 'en',
): string {
  const opts = printOptions(settings);
  const sheetMarginMm = opts.marginMm ?? 10;
  const bizName = escapeHtml(business?.name ?? settings.businessName ?? 'Merqo ES');
  // Business logo in every label; MERQO M mark as fallback.
  const logoDataUrl = validateLogoDataUrl(settings.logoDataUrl);
  const labels: string[] = [];
  let seq = 0;
  for (const item of items) {
    const qty = Math.max(1, Math.min(500, Math.floor(Number(item.qty ?? 1)) || 1));
    const code = String(item.barcode || item.sku || item.name || '0');
    const price = item.pricePaisa !== null && item.pricePaisa !== undefined
      ? `<div class="price">${fmtPrintMoney(lang, Number(item.pricePaisa))}</div>` : '';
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
  return `<!DOCTYPE html><html lang="${lang}"><head><meta charset="utf-8"><title>MERQO barcode labels</title><style>
${printFontCss()}
@page { size: 210mm 297mm; margin: ${sheetMarginMm}mm; }
* { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { font-family: ${PRINT_FONT_STACK}; line-height: 1.45; color: #000; margin: 0; }
@media screen { body { max-width: 210mm; margin: 0 auto; padding: ${sheetMarginMm}mm;
  box-shadow: 0 0 0 1px #ccc; background: #fff; } }
.sheet { display: flex; flex-wrap: wrap; gap: 4mm; }
.label { width: 60mm; height: 48mm; border: 1px dashed #999; padding: 2.2mm 3mm;
  text-align: center; overflow: hidden; display: flex; flex-direction: column;
  align-items: center; break-inside: avoid; page-break-inside: avoid; }
.label > * { flex: none; }
.biz-logo{ display: block; width: auto; height: auto; max-width: 32mm; max-height: 7mm; object-fit: contain; image-rendering: auto;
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

// ---------------------------------------------------------------------------
// Wave-2 print kinds: khata statement, pick list, dispatch sheet, Z-report,
// purchase order. Same A4 geometry/branding/signature rules as invoices:
// business logo (or MERQO mark), 20mm clear signing space, MERQO footer.
// ---------------------------------------------------------------------------

const WAVE2_LABELS = {
  en: {
    statement: 'STATEMENT / KHATA', opening: 'Opening balance',
    closing: 'Closing balance (due)', debit: 'Debit', credit: 'Credit',
    balance: 'Balance', reference: 'Reference', type: 'Type',
    pickList: 'PICK / PACKING LIST', dispatch: 'DISPATCH SHEET',
    zReport: 'DAY-END Z-REPORT', purchaseOrder: 'PURCHASE ORDER',
    supplier: 'Supplier', expected: 'Expected date', orders: 'Orders',
    parcels: 'Parcels', codTotal: 'Total COD to collect',
    revenue: 'Revenue (delivered)', paymentsIn: 'Payments received',
    paymentsOut: 'Payments made', expenses: 'Expenses', income: 'Other income',
    settlements: 'Courier settlements received',
    countedCash: 'Counted cash', expectedCash: 'Expected cash',
    variance: 'Variance', openingCash: 'Opening cash',
    netCash: 'Net cash movement', delivered: 'Delivered',
    returned: 'Returned', posSales: 'POS sales', channel: 'Channel',
    method: 'Method', received: 'Received', ordered: 'Ordered',
    preparedBy: 'Prepared by (signature & date)',
    handedOver: 'Handed over by (signature & date)',
    courierSign: 'Received by courier (signature & date)',
    checkedBy: 'Checked by (signature & date)',
    sku: 'SKU', barcode: 'Barcode', tick: '✓',
    paymentInfo: 'Pay to (copy this number)',
    paymentInfoNote: 'Static number QR for copying — not an official payment QR. Please send to the number above and share the TrxID.',
    coupon: 'Coupon', splitPaid: 'Paid by',
  },
  bn: {
    statement: 'স্টেটমেন্ট / খাতা', opening: 'শুরুর ব্যালান্স',
    closing: 'শেষ ব্যালান্স (বাকি)', debit: 'ডেবিট', credit: 'ক্রেডিট',
    balance: 'ব্যালান্স', reference: 'রেফারেন্স', type: 'ধরন',
    pickList: 'পিক / প্যাকিং লিস্ট', dispatch: 'ডিসপ্যাচ শিট',
    zReport: 'দিন শেষের Z-রিপোর্ট', purchaseOrder: 'পারচেজ অর্ডার',
    supplier: 'সাপ্লায়ার', expected: 'সম্ভাব্য তারিখ', orders: 'অর্ডার',
    parcels: 'পার্সেল', codTotal: 'মোট COD আদায়',
    revenue: 'বিক্রি (ডেলিভারি হয়েছে)', paymentsIn: 'পেমেন্ট পেয়েছি',
    paymentsOut: 'পেমেন্ট দিয়েছি', expenses: 'খরচ', income: 'অন্য আয়',
    settlements: 'কুরিয়ার সেটেলমেন্ট পেয়েছি',
    countedCash: 'গোনা ক্যাশ', expectedCash: 'হিসাব অনুযায়ী ক্যাশ',
    variance: 'কম-বেশি', openingCash: 'শুরুর ক্যাশ',
    netCash: 'ক্যাশের নিট চলাচল', delivered: 'ডেলিভারি',
    returned: 'রিটার্ন', posSales: 'POS বিক্রি', channel: 'চ্যানেল',
    method: 'মাধ্যম', received: 'পেয়েছি', ordered: 'অর্ডার করা',
    preparedBy: 'তৈরি করেছেন (স্বাক্ষর ও তারিখ)',
    handedOver: 'বুঝিয়ে দিয়েছেন (স্বাক্ষর ও তারিখ)',
    courierSign: 'কুরিয়ার বুঝে পেয়েছেন (স্বাক্ষর ও তারিখ)',
    checkedBy: 'যাচাই করেছেন (স্বাক্ষর ও তারিখ)',
    sku: 'SKU', barcode: 'বারকোড', tick: '✓',
    paymentInfo: 'পেমেন্ট পাঠান (নম্বরটি কপি করুন)',
    paymentInfoNote: 'নম্বর কপি করার জন্য স্ট্যাটিক QR — এটি অফিসিয়াল পেমেন্ট QR নয়। উপরের নম্বরে পাঠিয়ে TrxID জানান।',
    coupon: 'কুপন', splitPaid: 'পরিশোধের মাধ্যম',
  },
} as const;
type Wave2Labels = Record<keyof (typeof WAVE2_LABELS)['en'], string>;
const wave2Labels = (lang: PrintLang): Wave2Labels =>
  WAVE2_LABELS[lang === 'bn' ? 'bn' : 'en'];

function a4Shell(opts: {
  title: string; lang: PrintLang; business: Row | null;
  settings: Record<string, unknown>; metaHtml: string; bodyHtml: string;
  signLabels: [string, string];
}): string {
  const L = PRINT_LABELS[opts.lang === 'bn' ? 'bn' : 'en'];
  const printOpts = printOptions(opts.settings);
  const pageMarginMm = printOpts.marginMm ?? 12;
  const bizName = escapeHtml(opts.business?.name ?? 'Merqo ES');
  const logoDataUrl = validateLogoDataUrl(opts.settings.logoDataUrl);
  const logo = logoDataUrl
    ? `<img class="biz-logo" src="${escapeHtml(logoDataUrl)}" alt=""/>`
    : `<span class="brand-mark">${brandMarkSvg()}</span>`;
  return `<!DOCTYPE html><html lang="${opts.lang}"><head><meta charset="utf-8"><title>MERQO ${escapeHtml(opts.title)}</title><style>
${printFontCss()}
@page { size: 210mm 297mm; margin: ${pageMarginMm}mm; }
* { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { font-family: ${PRINT_FONT_STACK}; line-height: 1.55; font-size: ${printOpts.fontSizePx ?? 13}px; color: #111; margin: 0; overflow-wrap: anywhere; }
@media screen { body { max-width: 210mm; margin: 0 auto; padding: ${pageMarginMm}mm; box-shadow: 0 0 0 1px #ccc; background: #fff; } }
.head { display: flex; justify-content: space-between; align-items: flex-start; gap: 6mm; border-bottom: 2px solid #111; padding-bottom: 3mm; break-inside: avoid; page-break-inside: avoid; }
.head-main { display: flex; align-items: flex-start; gap: 3mm; flex: 1; min-width: 0; }
.biz-text { min-width: 0; }
.head-meta { flex: 0 0 auto; max-width: 70mm; text-align: right; }
.head-meta .title { font-size: 18px; font-weight: bold; line-height: 1.35; font-family: ${PRINT_SERIF_STACK}; }
h1 { font-size: 19px; margin: 0; line-height: 1.35; font-family: ${PRINT_SERIF_STACK}; }
.biz-logo { display: block; flex: none; max-width: 36mm; max-height: 15mm; margin-top: 1mm; width: auto; height: auto; object-fit: contain; object-position: left center; }
.brand-mark { display: block; flex: none; width: 13mm; height: 13mm; margin-top: 0.5mm; }
.brand-mark-svg { display: block; width: 100%; height: 100%; }
.r { text-align: right; } .b { font-weight: bold; } .c { text-align: center; }
table.items { width: 100%; border-collapse: collapse; table-layout: fixed; margin: 2.5mm 0; }
table.items thead { display: table-header-group; }
table.items tr { break-inside: avoid; page-break-inside: avoid; }
table.items th, table.items td { border: 1px solid #999; padding: 1.4mm 2mm; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
table.items th { background: #eee; }
table.items td.r, table.items th.r { text-align: right; white-space: nowrap; }
table.items td.c, table.items th.c { text-align: center; }
table.totals { margin-left: auto; width: 88mm; max-width: 100%; border-collapse: collapse; table-layout: fixed; }
table.totals td { padding: 0.8mm 2mm; vertical-align: top; }
table.totals td.r { text-align: right; white-space: nowrap; }
table.totals tr.grand td { border-top: 1.5px solid #111; font-weight: bold; font-size: 15px; }
.kv { margin: 3mm 0; }
.sign { display: flex; gap: 18mm; margin-top: 4mm; break-inside: avoid; page-break-inside: avoid; }
/* Owner requirement: 20mm clear signing space above the line. */
.sign .sig { flex: 1; min-width: 0; padding-top: 20mm; }
.sign .line { border-top: 1px solid #111; padding-top: 1.5mm; font-size: 11px; color: #333; }
.foot { margin-top: 3mm; border-top: 1px solid #999; padding-top: 2.5mm; color: #333; break-inside: avoid; page-break-inside: avoid; }
</style></head><body>
<div class="head"><div class="head-main">${logo}<div class="biz-text"><h1>${bizName}</h1>
${opts.business?.address ? `<div>${escapeHtml(opts.business.address)}</div>` : ''}
<div>${escapeHtml(opts.business?.phone ?? '')}${opts.business?.email ? ' · ' + escapeHtml(opts.business.email) : ''}</div>
</div></div>
<div class="head-meta"><div class="title">${escapeHtml(opts.title)}</div>${opts.metaHtml}</div></div>
${opts.bodyHtml}
<div class="sign"><div class="sig"><div class="line">${escapeHtml(opts.signLabels[0])}</div></div>
<div class="sig"><div class="line">${escapeHtml(opts.signLabels[1])}</div></div></div>
<div class="foot"><div>${L.generatedBy}</div></div></body></html>`;
}

export interface StatementPrintData {
  kind: 'customer' | 'supplier'; party: Row; from: string; to: string;
  openingBalancePaisa: number;
  rows: { date: string; type: string; reference: string;
    debitPaisa: number; creditPaisa: number; balancePaisa: number }[];
  totalDebitPaisa: number; totalCreditPaisa: number;
  closingBalancePaisa: number;
}
export function renderStatementHtml(
  data: StatementPrintData, business: Row | null,
  settings: Record<string, unknown>, lang: PrintLang = 'en',
): string {
  const W = wave2Labels(lang);
  const L = PRINT_LABELS[lang === 'bn' ? 'bn' : 'en'];
  const party = data.party ?? {};
  const rows = data.rows.map((r, i) =>
    `<tr><td class="c">${fmtPrintNum(lang, i + 1)}</td>` +
    `<td class="nowrap">${escapeHtml(formatPrintDate(r.date, settings, lang))}</td>` +
    `<td>${escapeHtml(r.type.replace(/_/g, ' '))}</td>` +
    `<td>${escapeHtml(r.reference)}</td>` +
    `<td class="r">${r.debitPaisa ? fmtPrintMoney(lang, r.debitPaisa) : '—'}</td>` +
    `<td class="r">${r.creditPaisa ? fmtPrintMoney(lang, r.creditPaisa) : '—'}</td>` +
    `<td class="r b">${fmtPrintMoney(lang, r.balancePaisa)}</td></tr>`).join('');
  const body = `
<div class="kv"><span class="b">${data.kind === 'customer' ? L.customer : W.supplier}:</span>
${escapeHtml(party.name ?? '')}${party.phone ? ` · ${L.phone}: ${escapeHtml(party.phone)}` : ''}
${party.address ? `<br/>${L.address}: ${escapeHtml(party.address)}` : ''}</div>
<table class="items"><colgroup><col style="width:5%"/><col style="width:14%"/>
<col style="width:16%"/><col style="width:17%"/><col style="width:16%"/>
<col style="width:16%"/><col style="width:16%"/></colgroup>
<thead><tr><th class="c">#</th><th>${L.date}</th><th>${W.type}</th>
<th>${W.reference}</th><th class="r">${W.debit}</th><th class="r">${W.credit}</th>
<th class="r">${W.balance}</th></tr></thead>
<tbody><tr><td></td><td></td><td colspan="2"><b>${W.opening}</b></td>
<td></td><td></td><td class="r b">${fmtPrintMoney(lang, data.openingBalancePaisa)}</td></tr>
${rows}</tbody></table>
<table class="totals"><colgroup><col style="width:55%"/><col style="width:45%"/></colgroup>
<tr><td>${W.debit}</td><td class="r">${fmtPrintMoney(lang, data.totalDebitPaisa)}</td></tr>
<tr><td>${W.credit}</td><td class="r">${fmtPrintMoney(lang, data.totalCreditPaisa)}</td></tr>
<tr class="grand"><td>${W.closing}</td><td class="r">${fmtPrintMoney(lang, data.closingBalancePaisa)}</td></tr>
</table>`;
  return a4Shell({ title: W.statement, lang, business, settings,
    metaHtml: `<div>${escapeHtml(formatPrintDate(data.from, settings, lang))} – ${escapeHtml(formatPrintDate(data.to, settings, lang))}</div>`,
    bodyHtml: body,
    signLabels: [L.receivedBy, L.authorized] });
}

export interface PickDispatchData {
  orders: Row[]; pickRows: Row[]; codTotalPaisa: number; excluded: number;
}
export function renderPickDispatchHtml(
  kind: 'a4-picklist' | 'a4-dispatch', data: PickDispatchData,
  business: Row | null, settings: Record<string, unknown>,
  lang: PrintLang = 'en',
): string {
  const W = wave2Labels(lang);
  const L = PRINT_LABELS[lang === 'bn' ? 'bn' : 'en'];
  const dateStr = escapeHtml(formatPrintDate(
    new Date().toISOString().slice(0, 10), settings, lang));
  if (kind === 'a4-picklist') {
    const rows = data.pickRows.map((r, i) =>
      `<tr><td class="c">${fmtPrintNum(lang, i + 1)}</td><td>${escapeHtml(r.product_name)}</td>` +
      `<td>${escapeHtml(r.sku ?? '')}</td><td>${escapeHtml(r.barcode ?? '')}</td>` +
      `<td class="r b">${fmtPrintNum(lang, r.qty)}</td><td class="c">${W.tick}</td></tr>`).join('');
    const body = `
<div class="kv">${W.orders}: <b>${fmtPrintNum(lang, data.orders.length)}</b> · ${dateStr}</div>
<table class="items"><colgroup><col style="width:5%"/><col style="width:41%"/>
<col style="width:16%"/><col style="width:20%"/><col style="width:10%"/>
<col style="width:8%"/></colgroup>
<thead><tr><th class="c">#</th><th>${L.product}</th><th>${W.sku}</th>
<th>${W.barcode}</th><th class="r">${L.qty}</th><th class="c">${W.tick}</th></tr></thead>
<tbody>${rows}</tbody></table>`;
    return a4Shell({ title: W.pickList, lang, business, settings,
      metaHtml: `<div>${dateStr}</div>`, bodyHtml: body,
      signLabels: [W.preparedBy, W.checkedBy] });
  }
  const rows = data.orders.map((o, i) =>
    `<tr><td class="c">${fmtPrintNum(lang, i + 1)}</td><td><b>${escapeHtml(o.code)}</b></td>` +
    `<td>${escapeHtml(o.customer_name ?? '')}<br/>${escapeHtml(o.phone ?? '')}</td>` +
    `<td>${escapeHtml(o.address ?? '')}</td>` +
    `<td>${escapeHtml(o.courier_name ?? '')}<br/><b>${escapeHtml(o.tracking_id ?? o.internal_tracking_id ?? '')}</b></td>` +
    `<td class="r b">${fmtPrintMoney(lang, Number(o.cod_paisa ?? 0))}</td></tr>`).join('');
  const body = `
<div class="kv">${W.parcels}: <b>${fmtPrintNum(lang, data.orders.length)}</b> · ${dateStr}</div>
<table class="items"><colgroup><col style="width:5%"/><col style="width:13%"/>
<col style="width:22%"/><col style="width:28%"/><col style="width:18%"/>
<col style="width:14%"/></colgroup>
<thead><tr><th class="c">#</th><th>${L.orderNo}</th><th>${L.customer}</th>
<th>${L.address}</th><th>${L.courier} / ${L.trackingIdInline}</th>
<th class="r">${L.codCollect}</th></tr></thead>
<tbody>${rows}</tbody></table>
<table class="totals"><colgroup><col style="width:55%"/><col style="width:45%"/></colgroup>
<tr class="grand"><td>${W.codTotal}</td><td class="r">${fmtPrintMoney(lang, data.codTotalPaisa)}</td></tr>
</table>`;
  return a4Shell({ title: W.dispatch, lang, business, settings,
    metaHtml: `<div>${dateStr}</div>`, bodyHtml: body,
    signLabels: [W.handedOver, W.courierSign] });
}

export function renderDayEndHtml(
  summary: Row, business: Row | null,
  settings: Record<string, unknown>, lang: PrintLang = 'en',
  thermal = false,
): string {
  const W = wave2Labels(lang);
  const L = PRINT_LABELS[lang === 'bn' ? 'bn' : 'en'];
  const dateStr = escapeHtml(formatPrintDate(summary.date, settings, lang));
  const closing = (summary.closing ?? null) as Row | null;
  const counted = summary.countedCashPaisa ?? closing?.counted_cash_paisa;
  const expected = summary.expectedCashPaisa ?? closing?.expected_cash_paisa;
  const variance = summary.variancePaisa ?? closing?.variance_paisa;
  const channels = (Array.isArray(summary.salesByChannel)
    ? summary.salesByChannel as Row[] : [])
    .map((r) => `<tr><td>${escapeHtml(r.channel)}</td>` +
      `<td class="r">${fmtPrintNum(lang, r.orders)}</td>` +
      `<td class="r">${fmtPrintMoney(lang, Number(r.revenuePaisa ?? r.revenue_paisa ?? 0))}</td></tr>`)
    .join('');
  const methods = (Array.isArray(summary.paymentsByMethod)
    ? summary.paymentsByMethod as Row[] : [])
    .map((r) => `<tr><td>${escapeHtml(r.method)}</td>` +
      `<td class="r">${fmtPrintMoney(lang, Number(r.inPaisa ?? r.in_paisa ?? 0))}</td>` +
      `<td class="r">${fmtPrintMoney(lang, Number(r.outPaisa ?? r.out_paisa ?? 0))}</td></tr>`)
    .join('');
  const money = (label: string, value: unknown, grand = false) =>
    `<tr${grand ? ' class="grand"' : ''}><td>${label}</td>` +
    `<td class="r">${fmtPrintMoney(lang, Number(value ?? 0))}</td></tr>`;
  const body = `
<div class="kv">${L.date}: <b>${dateStr}</b> · ${W.delivered}: <b>${fmtPrintNum(lang, summary.deliveredOrders ?? 0)}</b>
· ${W.returned}: <b>${fmtPrintNum(lang, summary.returnedOrders ?? 0)}</b>
· ${W.posSales}: <b>${fmtPrintNum(lang, summary.posSales ?? 0)}</b></div>
<h3>${W.channel}</h3>
<table class="items"><thead><tr><th>${W.channel}</th><th class="r">${W.orders}</th>
<th class="r">${W.revenue}</th></tr></thead><tbody>${channels}</tbody></table>
<h3>${W.method}</h3>
<table class="items"><thead><tr><th>${W.method}</th><th class="r">${W.paymentsIn}</th>
<th class="r">${W.paymentsOut}</th></tr></thead><tbody>${methods}</tbody></table>
<table class="totals"><colgroup><col style="width:55%"/><col style="width:45%"/></colgroup>
${money(W.revenue, summary.revenuePaisa)}
${money(W.paymentsIn, summary.paymentsInPaisa)}
${money(W.paymentsOut, summary.paymentsOutPaisa)}
${money(W.expenses, summary.expensesPaisa)}
${money(W.income, summary.incomePaisa)}
${money(W.settlements, summary.settlementsPaisa)}
${money(W.netCash, summary.netCashMovementPaisa)}
${counted !== undefined && counted !== null ? money(W.expectedCash, expected) : ''}
${counted !== undefined && counted !== null ? money(W.countedCash, counted) : ''}
${variance !== undefined && variance !== null ? money(W.variance, variance, true) : ''}
</table>`;
  if (!thermal) {
    return a4Shell({ title: W.zReport, lang, business, settings,
      metaHtml: `<div>${dateStr}</div>`, bodyHtml: body,
      signLabels: [W.preparedBy, W.checkedBy] });
  }
  // Thermal 80mm Z-report: same figures, 72mm printable width.
  const bizName = escapeHtml(business?.name ?? 'Merqo ES');
  const line = (label: string, value: unknown, bold = false) =>
    `<div class="row${bold ? ' b' : ''}"><span>${label}</span>` +
    `<span class="amt">${fmtPrintMoney(lang, Number(value ?? 0))}</span></div>`;
  const channelLines = (Array.isArray(summary.salesByChannel)
    ? summary.salesByChannel as Row[] : [])
    .map((r) => line(`${escapeHtml(r.channel)} (${fmtPrintNum(lang, r.orders)})`,
      r.revenuePaisa ?? r.revenue_paisa)).join('');
  const methodLines = (Array.isArray(summary.paymentsByMethod)
    ? summary.paymentsByMethod as Row[] : [])
    .map((r) => line(`${escapeHtml(r.method)} +`,
      r.inPaisa ?? r.in_paisa) +
      line(`${escapeHtml(r.method)} -`, r.outPaisa ?? r.out_paisa)).join('');
  return `<!DOCTYPE html><html lang="${lang}"><head><meta charset="utf-8"><title>MERQO ${W.zReport}</title><style>
${printFontCss()}
@page { size: 80mm 297mm; margin: 0; }
* { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { font-family: ${PRINT_FONT_STACK}; line-height: 1.5; font-size: 13px; color: #000; margin: 0 auto; width: 72mm; padding: 3mm 1mm; overflow-wrap: anywhere; }
@media screen { body { width: 80mm; padding: 3mm 5mm; box-shadow: 0 0 0 1px #ccc; background: #fff; } }
.c { text-align: center; } .b { font-weight: bold; }
.big { font-size: 1.3em; font-family: ${PRINT_SERIF_STACK}; }
.hr { border-top: 1px dashed #000; margin: 1.3mm 0; }
.row { display: flex; justify-content: space-between; gap: 3mm; }
.row > span:first-child { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.amt { flex: none; white-space: nowrap; text-align: right; }
img, svg { max-width: 100%; }
.brand-mark { display: block; margin: 0 auto 1.5mm; width: 11mm; height: 11mm; filter: grayscale(100%) contrast(1.05); }
.brand-mark-svg { display: block; width: 100%; height: 100%; }
.gen { text-align: center; font-size: 9px; margin-top: 2mm; }
</style></head><body>
<div class="c"><span class="brand-mark">${brandMarkSvg('', 'mono')}</span>
<div class="b big">${bizName}</div><div class="b">${W.zReport}</div>
<div>${dateStr}</div></div><div class="hr"></div>
${line(W.revenue, summary.revenuePaisa, true)}${channelLines}<div class="hr"></div>
${methodLines}<div class="hr"></div>
${line(W.expenses, summary.expensesPaisa)}
${line(W.income, summary.incomePaisa)}
${line(W.settlements, summary.settlementsPaisa)}
${line(W.netCash, summary.netCashMovementPaisa, true)}
${counted !== undefined && counted !== null ? line(W.expectedCash, expected) : ''}
${counted !== undefined && counted !== null ? line(W.countedCash, counted) : ''}
${variance !== undefined && variance !== null ? line(W.variance, variance, true) : ''}
<div class="gen">${L.generatedBy}</div></body></html>`;
}

export function renderPurchaseOrderHtml(
  purchase: Row, items: Row[], business: Row | null,
  settings: Record<string, unknown>, lang: PrintLang = 'en',
): string {
  const W = wave2Labels(lang);
  const L = PRINT_LABELS[lang === 'bn' ? 'bn' : 'en'];
  const rows = items.map((it, i) =>
    `<tr><td class="c">${fmtPrintNum(lang, i + 1)}</td><td>${escapeHtml(it.product_name)}</td>` +
    `<td class="r">${fmtPrintNum(lang, it.qty)}</td>` +
    `<td class="r">${fmtPrintNum(lang, it.received_qty ?? 0)}</td>` +
    `<td class="r">${fmtPrintMoney(lang, Number(it.unit_cost_paisa))}</td>` +
    `<td class="r">${fmtPrintMoney(lang, Number(it.total_paisa))}</td></tr>`).join('');
  const body = `
<div class="kv"><span class="b">${W.supplier}:</span> ${escapeHtml(purchase.supplier_name ?? '—')}
${purchase.reference ? `<br/>${W.reference}: ${escapeHtml(purchase.reference)}` : ''}
${purchase.expected_at ? `<br/>${W.expected}: ${escapeHtml(formatPrintDate(purchase.expected_at, settings, lang))}` : ''}
<br/>${L.date}: ${escapeHtml(formatPrintDate(purchase.date, settings, lang))}</div>
<table class="items"><colgroup><col style="width:5%"/><col style="width:35%"/>
<col style="width:12%"/><col style="width:12%"/><col style="width:18%"/>
<col style="width:18%"/></colgroup>
<thead><tr><th class="c">#</th><th>${L.product}</th><th class="r">${W.ordered}</th>
<th class="r">${W.received}</th><th class="r">${L.unitPrice}</th>
<th class="r">${L.total}</th></tr></thead><tbody>${rows}</tbody></table>
<table class="totals"><colgroup><col style="width:55%"/><col style="width:45%"/></colgroup>
<tr><td>${L.subtotal}</td><td class="r">${fmtPrintMoney(lang, Number(purchase.subtotal_paisa))}</td></tr>
<tr><td>${L.discount}</td><td class="r">${fmtPrintMoney(lang, -Number(purchase.discount_paisa ?? 0))}</td></tr>
<tr class="grand"><td>${L.grandTotal}</td><td class="r">${fmtPrintMoney(lang, Number(purchase.total_paisa))}</td></tr>
</table>`;
  return a4Shell({ title: W.purchaseOrder, lang, business, settings,
    metaHtml: `<div>${escapeHtml(formatPrintDate(purchase.date, settings, lang))}</div>`,
    bodyHtml: body, signLabels: [W.preparedBy, L.authorized] });
}

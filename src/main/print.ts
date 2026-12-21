// Print HTML generation: thermal 58/80mm shipping labels, A4 courier slip,
// A4 customer invoice. Inline CSS only (offline). Barcode = Code 39 SVG,
// QR = data-URL PNG from the `qrcode` package (main-process safe).
// Font stack includes Nirmala UI / Hind Siliguri so Bengali customer
// names, addresses and product names render on thermal + A4 (Track E1).
import QRCode from 'qrcode';
import { escapeHtml } from './helpers';
import { validateLogoDataUrl } from './branding';
import { formatBDT } from '../shared/money';

export type PrintKind = 'thermal58' | 'thermal80' | 'a4-slip' | 'a4-invoice' | 'barcode-labels';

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
export function code39Svg(text: string, height = 44): string {
  const clean = text.toUpperCase().split('').filter((c) => CODE39[c]).join('') || '0';
  const full = `*${clean}*`;
  const narrow = 2, wide = 5;
  let x = 0; const rects: string[] = [];
  for (const ch of full) {
    const pattern = CODE39[ch];
    for (let i = 0; i < 9; i++) {
      const w = pattern[i] === 'w' ? wide : narrow;
      if (i % 2 === 0) rects.push(`<rect x="${x}" y="0" width="${w}" height="${height}" fill="#000"/>`);
      x += w;
    }
    x += narrow; // inter-character gap
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${x}" height="${height}" viewBox="0 0 ${x} ${height}">${rects.join('')}</svg>`;
}

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export async function renderPrintHtml(
  kind: PrintKind, order: Row, items: Row[], business: Row | null,
  settings: Record<string, unknown>, customer: Row | null, courier: Row | null,
): Promise<string> {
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
  const logo = logoDataUrl
    ? `<img class="biz-logo" src="${escapeHtml(logoDataUrl)}" alt=""/>` : '';
  const cod = Math.max(0, Number(order.total_paisa) - Number(order.paid_paisa));
  const qrText = `Order ${order.code} | ${bizName} | COD ${formatBDT(cod)} | ${order.phone ?? ''}`;
  let qrImg = '';
  try { qrImg = `<img src="${await QRCode.toDataURL(qrText, { margin: 1, width: 160 })}" style="width:80px;height:80px" alt="QR"/>`; }
  catch { qrImg = `<div>${escapeHtml(qrText)}</div>`; }
  const barcode = code39Svg(String(order.tracking_id || order.code));
  const itemRows = items.map((it, i) => `<tr><td>${i + 1}</td><td>${escapeHtml(it.product_name)}</td>` +
    `<td class="r">${it.qty}</td><td class="r">${formatBDT(it.unit_price_paisa)}</td>` +
    `<td class="r">${formatBDT(it.discount_paisa)}</td><td class="r">${formatBDT(it.total_paisa)}</td></tr>`).join('');
  const itemLines = items.map((it) => `<div>${escapeHtml(it.product_name)} × ${it.qty} — ${formatBDT(it.total_paisa)}</div>`).join('');
  const custName = escapeHtml(customer?.name ?? order.customer_name ?? '');
  const addr = escapeHtml(order.address ?? customer?.address ?? '');

  if (kind === 'thermal58' || kind === 'thermal80') {
    const width = kind === 'thermal58' ? '58mm' : '80mm';
    const font = kind === 'thermal58' ? '11px' : '13px';
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
@page { size: ${width} auto; margin: 2mm; }
* { box-sizing: border-box; } body { font-family: 'Segoe UI', 'Nirmala UI', 'Hind Siliguri', Arial, sans-serif; font-size: ${font}; color:#000; margin:0; width:${width}; padding:2mm; }
.c{text-align:center}.b{font-weight:bold}.big{font-size:1.5em}.hr{border-top:1px dashed #000;margin:4px 0}
.cod{border:2px solid #000;padding:4px;text-align:center;font-size:1.4em;font-weight:bold}
svg{max-width:100%;height:auto} div{word-break:break-word}
.biz-logo{display:block;margin:0 auto 2px;max-width:70%;max-height:40px;object-fit:contain}
</style></head><body>
<div class="c">${logo}<div class="b big">${bizName}</div>${headerText ? `<div>${headerText}</div>` : ''}
<div>${escapeHtml(business?.phone ?? '')}</div></div><div class="hr"></div>
<div>Order: <b>${escapeHtml(order.code)}</b></div>
${order.tracking_id ? `<div>Tracking: <b>${escapeHtml(order.tracking_id)}</b></div>` : ''}
${courier ? `<div>Courier: <b>${escapeHtml(courier.name)}</b></div>` : ''}
<div class="hr"></div>
<div class="b">${custName}</div><div>Phone: ${escapeHtml(order.phone ?? '')}${order.alt_phone ? ' / ' + escapeHtml(order.alt_phone) : ''}</div>
<div>${addr}</div><div class="hr"></div>${itemLines}<div class="hr"></div>
<div>Total: ${formatBDT(order.total_paisa)} (Delivery ${formatBDT(order.delivery_charge_paisa)})</div>
<div>Advance Paid: ${formatBDT(order.advance_paisa)}</div>
<div class="cod">COD Collect: ${formatBDT(cod)}</div>
${order.instructions ? `<div>Instructions: ${escapeHtml(order.instructions)}</div>` : ''}
${order.notes ? `<div>Note: ${escapeHtml(order.notes)}</div>` : ''}
<div class="c" style="margin-top:6px">${barcode}<div>${escapeHtml(order.tracking_id || order.code)}</div>${qrImg}</div>
<div class="c">${footerText}</div></body></html>`;
  }

  const isInvoice = kind === 'a4-invoice';
  // Invoice template variant (settings.invoiceTemplate): 'compact' is a
  // denser memo layout (smaller type/margins, no QR block) for shops that
  // print many invoices per day; anything else is the standard layout.
  const compact = isInvoice && settings.invoiceTemplate === 'compact';
  const title = isInvoice ? 'INVOICE / MEMO' : 'COURIER DELIVERY SLIP';
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
@page { size: A4; margin: 14mm; }
* { box-sizing: border-box; } body { font-family: 'Segoe UI', 'Nirmala UI', 'Hind Siliguri', Arial, sans-serif; font-size: 13px; color:#111; margin:0; }
.head{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #111;padding-bottom:10px}
h1{font-size:20px;margin:0}.r{text-align:right}.b{font-weight:bold}
table{width:100%;border-collapse:collapse;margin:14px 0} th,td{border:1px solid #999;padding:6px;text-align:left}
th{background:#eee}.totals{margin-left:auto;width:300px}.totals td{border:none;padding:3px 6px}
.cod{border:2px solid #111;padding:8px;font-size:16px;font-weight:bold;text-align:center;margin:10px 0}
.foot{margin-top:24px;border-top:1px solid #999;padding-top:8px;color:#333}
svg{max-width:260px;height:auto}
.biz-logo{display:block;margin-bottom:4px;max-width:200px;max-height:56px;object-fit:contain}
${compact ? `body{font-size:11px} h1{font-size:16px} table{margin:8px 0} th,td{padding:3px 4px}
.head{padding-bottom:6px} .foot{margin-top:12px} .biz-logo{max-height:36px}` : ''}
</style></head><body class="${compact ? 'compact' : 'standard'}">
<div class="head"><div>${logo}<h1>${bizName}</h1>
<div>${escapeHtml(business?.address ?? '')}</div>
<div>${escapeHtml(business?.phone ?? '')}${business?.email ? ' · ' + escapeHtml(business.email) : ''}</div>
${headerText ? `<div>${headerText}</div>` : ''}</div>
<div class="r"><div class="b" style="font-size:18px">${title}</div>
<div>${isInvoice ? 'Invoice' : 'Order'} No: <b>${escapeHtml(order.code)}</b></div>
<div>Date: ${escapeHtml(String(order.date).slice(0, 10))}</div>
${order.tracking_id ? `<div>Tracking: <b>${escapeHtml(order.tracking_id)}</b></div>` : ''}
${courier ? `<div>Courier: <b>${escapeHtml(courier.name)}</b></div>` : ''}</div></div>
<div style="margin-top:12px"><span class="b">Customer:</span> ${custName}<br/>
Phone: ${escapeHtml(order.phone ?? '')}${order.alt_phone ? ' / ' + escapeHtml(order.alt_phone) : ''}<br/>Address: ${addr}</div>
<table><thead><tr><th>#</th><th>Product</th><th class="r">Qty</th><th class="r">Unit Price</th><th class="r">Discount</th><th class="r">Total</th></tr></thead>
<tbody>${itemRows}</tbody></table>
<table class="totals">
<tr><td>Subtotal</td><td class="r">${formatBDT(order.subtotal_paisa)}</td></tr>
<tr><td>Discount</td><td class="r">- ${formatBDT(order.discount_paisa)}</td></tr>
<tr><td>Delivery Charge</td><td class="r">${formatBDT(order.delivery_charge_paisa)}</td></tr>
<tr class="b"><td>Grand Total</td><td class="r">${formatBDT(order.total_paisa)}</td></tr>
<tr><td>Advance / Paid</td><td class="r">${formatBDT(order.paid_paisa)}</td></tr>
<tr class="b"><td>Remaining (COD)</td><td class="r">${formatBDT(cod)}</td></tr></table>
${!isInvoice ? `<div class="cod">COD Collection Amount: ${formatBDT(cod)}</div>` : ''}
${order.instructions ? `<div><b>Delivery Instructions:</b> ${escapeHtml(order.instructions)}</div>` : ''}
${order.notes ? `<div><b>Note:</b> ${escapeHtml(order.notes)}</div>` : ''}
<div style="display:flex;justify-content:space-between;align-items:flex-end;margin-top:16px">
<div>${barcode}<div>${escapeHtml(order.tracking_id || order.code)}</div></div>${compact ? '' : `<div>${qrImg}</div>`}</div>
<div class="foot"><div>${footerText}</div>${returnPolicy ? `<div>Return Policy: ${returnPolicy}</div>` : ''}
<div>Generated by Zorvian Commerce Suite</div></div></body></html>`;
}

export interface BarcodeLabelItem {
  name: string; sku?: string | null; barcode?: string | null;
  pricePaisa?: number | null; qty?: number;
}

/**
 * A4 sheet of product barcode labels (Code 39, same SVG as order labels).
 * Grid layout prints on plain A4 and on common 3-column label stock; each
 * label carries business name, product name, SKU, selling price and the
 * barcode value in human-readable form under the bars.
 */
export function renderBarcodeLabelsHtml(
  items: BarcodeLabelItem[], business: Row | null,
  settings: Record<string, unknown>,
): string {
  const bizName = escapeHtml(business?.name ?? settings.businessName ?? 'Zorvian Business');
  const labels: string[] = [];
  for (const item of items) {
    const qty = Math.max(1, Math.min(500, Math.floor(Number(item.qty ?? 1)) || 1));
    const code = String(item.barcode || item.sku || item.name || '0');
    const price = item.pricePaisa !== null && item.pricePaisa !== undefined
      ? `<div class="price">${formatBDT(Number(item.pricePaisa))}</div>` : '';
    const label = `<div class="label"><div class="biz">${bizName}</div>` +
      `<div class="name">${escapeHtml(item.name)}</div>` +
      (item.sku ? `<div class="sku">SKU: ${escapeHtml(item.sku)}</div>` : '') +
      price + `<div class="bars">${code39Svg(code, 40)}</div>` +
      `<div class="code">${escapeHtml(code.toUpperCase())}</div></div>`;
    for (let i = 0; i < qty; i++) labels.push(label);
  }
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
@page { size: A4; margin: 10mm; }
* { box-sizing: border-box; } body { font-family: 'Segoe UI', 'Nirmala UI', 'Hind Siliguri', Arial, sans-serif; color:#000; margin:0; }
.sheet{display:flex;flex-wrap:wrap;gap:4mm}
.label{width:60mm;border:1px dashed #999;padding:3mm;text-align:center;page-break-inside:avoid;overflow:hidden}
.biz{font-size:10px;font-weight:bold}.name{font-size:12px;font-weight:bold;word-break:break-word}
.sku{font-size:10px}.price{font-size:13px;font-weight:bold}
.bars svg{max-width:100%;height:auto}.code{font-size:11px;letter-spacing:2px}
</style></head><body><div class="sheet">${labels.join('')}</div></body></html>`;
}

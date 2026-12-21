import { useState } from 'react';
import { BarChart3, Download, Plus, Printer, RotateCcw, X } from 'lucide-react';
import { call } from '../api';
import { Empty, ErrorBox, Field, Modal, PageHead, SearchInput, Spinner, StatusBadge, useAction, useLoad, useUi } from '../components/ui';
import { useApp } from '../context';
import { columnLabel, enumLabel, formatDateLang, pnlItemLabel, statusLabel, useI18n, type TranslationKey } from '../i18n';
import { EntityPicker } from '../components/picker';
import { MethodBadge, expenseCatLabel, humanNote, methodLabel } from './Finance';
import type { Row } from '../types';
import { asRows, daysAgoISO, downloadText, fmtMoney, fmtNum, nameOf, parseQty, rowsToCsv, todayISO, toPaisa, v } from '../utils';

/* ---------------- Returns ---------------- */
interface RLine { productId: string; qty: string }

export function Returns() {
  const { t, lang } = useI18n();
  const { can, globalSearch, demo, readOnly } = useApp();
  const locked = demo || readOnly;
  const { run, busy } = useAction();
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(false);
  const [orderId, setOrderId] = useState('');
  const [type, setType] = useState('return');
  const [refund, setRefund] = useState('');
  const [restock, setRestock] = useState(true);
  const [reason, setReason] = useState('');
  const [lines, setLines] = useState<RLine[]>([{ productId: '', qty: '1' }]);
  const [formError, setFormError] = useState('');
  const effective = search || globalSearch;
  const { data, error, loading, reload } = useLoad(
    () => call('returns.list', { search: effective || undefined, limit: 200 }), [effective]);
  const rows = asRows(data);

  async function create() {
    if (!orderId) return setFormError(t('returns.selectOrder'));
    if (!lines.some((l) => l.productId && parseQty(l.qty) > 0))
      return setFormError(t('returns.addProduct'));
    setFormError('');
    const ok = await run(async () => {
      await call('returns.create', {
        orderId, type, refundPaisa: toPaisa(refund), restock, reason,
        items: lines.filter((l) => l.productId).map((l) => ({
          productId: l.productId, qty: parseQty(l.qty) })),
      });
      reload();
    }, t('returns.recorded'));
    if (ok) { setOpen(false); setLines([{ productId: '', qty: '1' }]); setRefund(''); setReason(''); }
  }

  return (
    <div>
      <PageHead eyebrow={t('returns.eyebrow')} title={t('returns.title')} sub={t('returns.sub')}>
        {(can('returns', 'create') || locked) && (
          <button className="btn gold" disabled={locked} title={locked ? t('demo.disabled') : undefined}
            onClick={() => setOpen(true)}><Plus size={16} /> {t('returns.new')}</button>)}
      </PageHead>
      <div className="toolbar filter-bar">
        <SearchInput value={search} onChange={setSearch} placeholder={t('returns.searchPlaceholder')} />
        <span className="grow" />
        {!loading && !error && <>
          <span className="chip"><RotateCcw size={14} /> {t('returns.shown', { count: rows.length })}</span>
          <span className="chip">{t('returns.refundsShown')} <b className="money">
            {fmtMoney(rows.reduce((s, r) => s + Number(v(r, 'refundPaisa', 'refund_paisa') ?? 0), 0))}</b></span>
        </>}
      </div>
      {loading && <Spinner />}
      {error && <ErrorBox msg={error} onRetry={reload} />}
      {!loading && !error && (rows.length === 0
        ? <div className="card"><Empty msg={t('returns.noneYet')} /></div>
        : (
          <div className="table-wrap scroll-table"><table>
            <thead><tr><th>{t('common.date')}</th><th>{t('orders.order')}</th><th>{t('common.type')}</th><th>{t('common.reason')}</th><th>{t('returns.restocked')}</th><th className="right">{t('returns.refund')}</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id}>
                <td className="nowrap">{formatDateLang(lang, v(r, 'createdAt', 'created_at', 'date'))}</td>
                <td className="num nowrap"><b>#{v(r, 'orderCode', 'order_code', 'code') ?? '—'}</b></td>
                <td><StatusBadge status={v(r, 'type') ?? 'return'} /></td>
                <td className="muted">{r.reason ?? '—'}</td>
                <td>{v(r, 'restock')
                  ? <span className="badge ok"><span className="pill-dot" />{t('returns.restocked')}</span>
                  : <span className="badge warn"><span className="pill-dot" />{t('returns.notRestocked')}</span>}</td>
                <td className="right money"><b>{fmtMoney(v(r, 'refundPaisa', 'refund_paisa'))}</b></td>
              </tr>))}
            </tbody>
            <tfoot><tr>
              <td colSpan={5}>{t('returns.shownRefunds', { count: rows.length })}</td>
              <td className="right money">{fmtMoney(rows.reduce((s, r) =>
                s + Number(v(r, 'refundPaisa', 'refund_paisa') ?? 0), 0))}</td>
            </tr></tfoot>
          </table></div>
        ))}
      {open && (
        <Modal wide title={t('returns.modalTitle')} onClose={() => setOpen(false)}
          footer={<><button className="btn" onClick={() => setOpen(false)}>{t('common.cancel')}</button>
            <button className="btn primary" disabled={busy || locked} title={locked ? t('demo.disabled') : undefined} onClick={create}>{t('returns.record')}</button></>}>
          {formError && <div className="error-box" style={{ marginBottom: 12 }}>{formError}</div>}
          <h3 className="section-title">{t('returns.details')}</h3>
          <div className="grid cols2 form-grid">
            <Field label={`${t('returns.originalOrder')} *`}>
              <EntityPicker entity="orders" value={orderId}
                placeholder={t('returns.selectOrderPlaceholder')} emptyLabel={t('returns.selectOrderPlaceholder')}
                labelOf={(o) => `#${v(o, 'code', 'orderCode', 'order_code') ?? '—'} — ${v(o, 'customerName', 'customer_name') ?? ''}`}
                subOf={(o) => fmtMoney(v(o, 'totalPaisa', 'total_paisa'))}
                onChange={(id) => setOrderId(id)} /></Field>
            <Field label={t('common.type')}><select value={type} onChange={(e) => setType(e.target.value)}>
              <option value="return">{t('returns.return')}</option><option value="exchange">{t('returns.exchange')}</option>
              <option value="refund">{t('returns.refundOnly')}</option></select></Field>
            <Field label={`${t('returns.refundAmount')} ৳`}><input type="text" inputMode="decimal" value={refund}
              onChange={(e) => setRefund(e.target.value)} /></Field>
            <Field label={t('common.reason')}><input value={reason} placeholder={t('returns.reasonPlaceholder')}
              onChange={(e) => setReason(e.target.value)} /></Field>
          </div>
          <div className="banner" style={{ marginTop: 14 }}>
            <label className="check">
              <input type="checkbox" checked={restock} onChange={(e) => setRestock(e.target.checked)} />
              {t('returns.restockLabel')}
            </label>
          </div>
          <h3 className="section-title" style={{ marginTop: 20 }}>{t('returns.returnedItems')}</h3>
          {lines.map((l, i) => (
            <div className="row" key={i} style={{ marginBottom: 9, alignItems: 'flex-end' }}>
              <div className="grow"><label>{t('products.product')}</label>
                <EntityPicker entity="products" value={l.productId}
                  placeholder={t('returns.selectProduct')} emptyLabel={t('returns.selectProduct')}
                  labelOf={(r) => `${nameOf(r)}${v(r, 'sku') ? ` (${v(r, 'sku')})` : ''}`}
                  onChange={(id) => setLines(lines.map((x, j) => j === i ? { ...x, productId: id } : x))} /></div>
              <div style={{ width: 90 }}><label>{t('common.qty')}</label><input type="text" inputMode="numeric" value={l.qty}
                onChange={(e) => setLines(lines.map((x, j) => j === i ? { ...x, qty: e.target.value } : x))} /></div>
              <button className="icon-btn ghost" aria-label={t('common.removeLine')} disabled={lines.length === 1}
                onClick={() => setLines(lines.filter((_, j) => j !== i))}><X size={16} /></button>
            </div>
          ))}
          <button className="btn sm outline" onClick={() => setLines([...lines, { productId: '', qty: '1' }])}>
            <Plus size={14} /> {t('orders.addItem')}</button>
        </Modal>
      )}
    </div>
  );
}

/* ---------------- Reports ---------------- */
export const REPORTS: { name: string; labelKey: TranslationKey }[] = [
  { name: 'sales', labelKey: 'reports.sales' },
  { name: 'daily-sales', labelKey: 'reports.dailySales' },
  { name: 'weekly-sales', labelKey: 'reports.weeklySales' },
  { name: 'monthly-sales', labelKey: 'reports.monthlySales' },
  { name: 'yearly-sales', labelKey: 'reports.yearlySales' },
  { name: 'sales-by-product', labelKey: 'reports.salesByProduct' },
  { name: 'sales-by-category', labelKey: 'reports.categorySales' },
  { name: 'sales-by-courier', labelKey: 'reports.salesByCourier' },
  { name: 'purchases', labelKey: 'reports.purchase' },
  { name: 'inventory', labelKey: 'reports.inventory' },
  { name: 'stock-movement', labelKey: 'reports.stockMovement' },
  { name: 'stock-aging', labelKey: 'reports.stockAging' },
  { name: 'reorder-suggestions', labelKey: 'reports.reorderSuggestions' },
  { name: 'customers', labelKey: 'reports.customer' },
  { name: 'customer-ledger', labelKey: 'reports.customerLedger' },
  { name: 'customer-due-reminders', labelKey: 'reports.customerDueReminders' },
  { name: 'suppliers', labelKey: 'reports.supplier' },
  { name: 'supplier-ledger', labelKey: 'reports.supplierLedger' },
  { name: 'couriers', labelKey: 'reports.courier' },
  { name: 'courier-performance', labelKey: 'reports.courierPerformance' },
  { name: 'courier-pending', labelKey: 'reports.courierPendingPayments' },
  { name: 'cod', labelKey: 'reports.cod' },
  { name: 'advance-payments', labelKey: 'reports.advancePayment' },
  { name: 'expenses', labelKey: 'reports.expense' },
  { name: 'income', labelKey: 'reports.income' },
  { name: 'profit-loss', labelKey: 'reports.profitLoss' },
  { name: 'profit-by-order', labelKey: 'reports.profitByOrder' },
  { name: 'cash-flow', labelKey: 'reports.cashFlow' },
  { name: 'customer-due', labelKey: 'reports.customerDue' },
  { name: 'supplier-due', labelKey: 'reports.supplierDue' },
  { name: 'returns', labelKey: 'reports.return' },
  { name: 'refunds', labelKey: 'reports.refund' },
  { name: 'user-activity', labelKey: 'reports.userActivity' },
  { name: 'sales-by-channel', labelKey: 'reports.salesByChannel' },
  { name: 'staff-performance', labelKey: 'reports.staffPerformance' },
  { name: 'high-return-customers', labelKey: 'reports.highReturnCustomers' },
];

export function Reports() {
  const { t, lang } = useI18n();
  const { can } = useApp();
  const { run } = useAction();
  const { toast } = useUi();
  const [name, setName] = useState('sales');
  const [from, setFrom] = useState(daysAgoISO(29));
  const [to, setTo] = useState(todayISO());
  const [search, setSearch] = useState('');
  const { data, error, loading, reload } = useLoad<Row>(
    () => call('reports.run', { name, from, to }), [name, from, to]);
  const columns: string[] = data?.columns ?? (data?.rows?.[0] ? Object.keys(data.rows[0]) : []);
  const allRows: Row[] = Array.isArray(data?.rows) ? data.rows : [];
  const rows = search
    ? allRows.filter((r) => columns.some((c) => String(r[c] ?? '').toLowerCase().includes(search.toLowerCase())))
    : allRows;
  const labelKey = REPORTS.find((r) => r.name === name)?.labelKey;
  const label = labelKey ? t(labelKey) : name;

  async function exportCsv() {
    await run(async () => {
      try {
        const res = await call('reports.exportCsv', { name, from, to });
        downloadText(`${name}-${from}-to-${to}.csv`, typeof res === 'string' ? res : res?.csv ?? '');
      } catch {
        downloadText(`${name}-${from}-to-${to}.csv`, rowsToCsv(columns, rows));
      }
    }, t('reports.exported'));
  }

  /** Full data pack via reports.exportPack (Track C): one CSV per entity.
   *  Read/export action — stays enabled in demo. Falls back to the current
   *  report CSV with a translated note if the method is unavailable. */
  async function exportPack() {
    try {
      const res = await call('reports.exportPack', { from, to });
      const files: Record<string, string> = res?.files ?? {};
      const names = Object.keys(files);
      if (!names.length) throw new Error('empty pack');
      for (const fileName of names) downloadText(fileName, String(files[fileName]));
      toast(t('reports.exportPackDone', { count: names.length }));
    } catch {
      downloadText(`${name}-${from}-to-${to}.csv`, rowsToCsv(columns, rows));
      toast(t('reports.exportPackFallback'), 'error');
    }
  }

  const cellText = (c: string, val: any): string =>
    /paisa/i.test(c) ? fmtMoney(val)
    : c === 'item' ? pnlItemLabel(lang, val)
    : c === 'method' ? methodLabel(lang, val)
    : /status$/i.test(c) && val ? statusLabel(lang, val)
    : c === 'type' && val ? enumLabel(lang, val)
    : /category/i.test(c) && val ? expenseCatLabel(lang, val)
    : /date|_at$/i.test(c) && val ? formatDateLang(lang, val)
    : /(_id$|^id$)/i.test(c) ? '—'
    : typeof val === 'number' && !/code|phone|sku|tracking/i.test(c) ? fmtNum(val)
    : humanNote(lang, val);
  const isMoneyCol = (c: string) => /paisa|amount|total|balance|due/i.test(c);

  function printReport() {
    const esc = (x: any) => String(x ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
    const totals = data?.totals;
    const html = `<!DOCTYPE html><html lang="${lang}"><head><meta charset="utf-8"><title>${esc(label)}</title><style>
      body{font-family:'Hind Siliguri','Noto Sans Bengali','Segoe UI',Arial,sans-serif;padding:28px;color:#10201a}
      h2{color:#065f46;border-bottom:3px solid #e8b33c;padding-bottom:8px}
      table{width:100%;border-collapse:collapse;font-size:13px}
      th,td{border:1px solid #cfe3da;padding:7px 10px;text-align:left}
      th{background:#e6f4ee;color:#065f46}
      td.money,th.money{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
      tfoot td{font-weight:700;background:#fdf6e0}</style></head><body>
      <h2>MERQO e-Commerce Suite — ${esc(label)}</h2><p>${esc(formatDateLang(lang, from))} – ${esc(formatDateLang(lang, to))}</p>
      <table><thead><tr>${columns.map((c) => `<th class="${isMoneyCol(c) ? 'money' : ''}">${esc(columnLabel(lang, c))}</th>`).join('')}</tr></thead>
      <tbody>${rows.map((r) => `<tr>${columns.map((c) => `<td class="${isMoneyCol(c) ? 'money' : ''}">${esc(cellText(c, r[c]))}</td>`).join('')}</tr>`).join('')}</tbody>
      ${totals ? `<tfoot><tr>${columns.map((c, i) => `<td class="${isMoneyCol(c) ? 'money' : ''}">${
        i === 0 ? esc(t('common.total'))
        : totals[c] !== undefined && /paisa|amount|total|balance|qty|count/i.test(c)
          ? esc(/paisa/i.test(c) ? fmtMoney(totals[c]) : fmtNum(totals[c])) : ''}</td>`).join('')}</tr></tfoot>` : ''}
      </table>
      <script>window.onload=()=>window.print()<\/script></body></html>`;
    const w = window.open('', '_blank');
    if (w) { w.document.write(html); w.document.close(); }
  }

  return (
    <div>
      <PageHead eyebrow={t('reports.eyebrow')} title={t('reports.title')} sub={t('reports.sub')}>
        {can('reports', 'export') && <button className="btn outline" onClick={exportCsv}><Download size={16} /> {t('common.exportCsv')}</button>}
        {can('reports', 'export') && <button className="btn outline" onClick={exportPack}><Download size={16} /> {t('reports.exportPack')}</button>}
        {can('reports', 'print') && <button className="btn gold" onClick={printReport}><Printer size={16} /> {t('reports.printPdf')}</button>}
      </PageHead>
      <div className="toolbar filter-bar">
        <BarChart3 size={17} />
        <select value={name} onChange={(e) => setName(e.target.value)} style={{ minWidth: 230 }} aria-label={t('reports.reportLabel')}>
          {REPORTS.map((r) => <option key={r.name} value={r.name}>{t(r.labelKey)}</option>)}
        </select>
        <label style={{ margin: 0 }}>{t('common.from')}</label>
        <input type="date" lang={lang === 'bn' ? 'bn-BD' : 'en-GB'} value={from} onChange={(e) => setFrom(e.target.value)} style={{ width: 'auto' }} />
        <span className="muted">{t('common.to').toLowerCase()}</span>
        <input type="date" lang={lang === 'bn' ? 'bn-BD' : 'en-GB'} value={to} onChange={(e) => setTo(e.target.value)} style={{ width: 'auto' }} />
        <SearchInput value={search} onChange={setSearch} placeholder={t('reports.filterRows')} />
        <span className="grow" />
        {!loading && !error && <span className="chip">{t('reports.rows', { count: rows.length })}</span>}
      </div>
      {loading && <Spinner />}
      {error && <ErrorBox msg={error} onRetry={reload} />}
      {!loading && !error && (rows.length === 0
        ? <div className="card"><Empty msg={t('reports.noData', { report: label })} /></div>
        : (
          <div className="table-wrap scroll-table"><table>
            <thead><tr>{columns.map((c) => (
              <th key={c} className={/paisa|amount|total|balance|due/i.test(c) ? 'right' : ''}>{columnLabel(lang, c)}</th>))}</tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>{columns.map((c) => (
                  <td key={c} className={isMoneyCol(c) ? 'right nowrap money' : ''}>
                    {c === 'method' ? <MethodBadge lang={lang} method={r[c]} /> : cellText(c, r[c])}</td>))}
                </tr>))}
            </tbody>
            {data?.totals && (
              <tfoot><tr>{columns.map((c, i) => (
                <td key={c} className={isMoneyCol(c) ? 'right nowrap money' : ''}>
                  {i === 0 ? t('common.total') : data.totals[c] !== undefined && /paisa|amount|total|balance|qty|count/i.test(c)
                    ? (/paisa/i.test(c) ? fmtMoney(data.totals[c]) : String(data.totals[c])) : ''}</td>))}
              </tr></tfoot>)}
          </table></div>
        ))}
    </div>
  );
}

import { useEffect, useState } from 'react';
import { BarChart3, Download, Plus, Printer, RotateCcw, X } from 'lucide-react';
import { call } from '../api';
import { Empty, ErrorBox, Field, Modal, PageHead, SearchInput, Spinner, StatusBadge, useAction, useLoad } from '../components/ui';
import { useApp } from '../context';
import type { Row } from '../types';
import { asRows, daysAgoISO, downloadText, fmtDate, fmtMoney, nameOf, rowsToCsv, titleCase, todayISO, toPaisa, v } from '../utils';

/* ---------------- Returns ---------------- */
interface RLine { productId: string; qty: string }

export function Returns() {
  const { can, globalSearch } = useApp();
  const { run, busy } = useAction();
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(false);
  const [orders, setOrders] = useState<Row[]>([]);
  const [products, setProducts] = useState<Row[]>([]);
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

  useEffect(() => {
    if (!open) return;
    call('orders.list', { limit: 300 }).then((d) => setOrders(asRows(d))).catch(() => {});
    call('products.list', { limit: 500 }).then((d) => setProducts(asRows(d))).catch(() => {});
  }, [open]);

  async function create() {
    if (!orderId) return setFormError('Select the original order.');
    if (!lines.some((l) => l.productId && (parseInt(l.qty) || 0) > 0))
      return setFormError('Add at least one returned product.');
    setFormError('');
    const ok = await run(async () => {
      await call('returns.create', {
        orderId, type, refundPaisa: toPaisa(refund), restock, reason,
        items: lines.filter((l) => l.productId).map((l) => ({
          productId: l.productId, qty: parseInt(l.qty) || 0 })),
      });
      reload();
    }, 'Return recorded — inventory and finances updated.');
    if (ok) { setOpen(false); setLines([{ productId: '', qty: '1' }]); setRefund(''); setReason(''); }
  }

  return (
    <div>
      <PageHead eyebrow="Operations · Returns" title="Returns" sub="Full / partial returns, exchanges and refunds linked to orders, stock and the ledger.">
        {can('returns', 'create') && (
          <button className="btn gold" onClick={() => setOpen(true)}><Plus size={16} /> New return</button>)}
      </PageHead>
      <div className="toolbar filter-bar">
        <SearchInput value={search} onChange={setSearch} placeholder="Search returns…" />
        <span className="grow" />
        <span className="chip"><RotateCcw size={14} /> <span className="num">{rows.length}</span> return(s) shown</span>
        <span className="chip">Refunds (shown) <b className="money">
          {fmtMoney(rows.reduce((s, r) => s + Number(v(r, 'refundPaisa', 'refund_paisa') ?? 0), 0))}</b></span>
      </div>
      {loading && <Spinner />}
      {error && <ErrorBox msg={error} onRetry={reload} />}
      {!loading && !error && (rows.length === 0
        ? <div className="card"><Empty msg="No returns recorded yet." /></div>
        : (
          <div className="table-wrap"><table>
            <thead><tr><th>Date</th><th>Order</th><th>Type</th><th>Reason</th><th>Restocked</th><th className="right">Refund</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id}>
                <td className="nowrap">{fmtDate(v(r, 'createdAt', 'created_at', 'date'))}</td>
                <td className="num"><b>#{v(r, 'orderId', 'order_id') ?? '—'}</b></td>
                <td><StatusBadge status={v(r, 'type') ?? 'return'} /></td>
                <td className="muted">{r.reason ?? '—'}</td>
                <td>{v(r, 'restock')
                  ? <span className="badge ok"><span className="pill-dot" />Restocked</span>
                  : <span className="badge warn"><span className="pill-dot" />Not restocked</span>}</td>
                <td className="right money"><b>{fmtMoney(v(r, 'refundPaisa', 'refund_paisa'))}</b></td>
              </tr>))}
            </tbody>
            <tfoot><tr>
              <td colSpan={5}><span className="num">{rows.length}</span> return(s) shown · total refunds</td>
              <td className="right money">{fmtMoney(rows.reduce((s, r) =>
                s + Number(v(r, 'refundPaisa', 'refund_paisa') ?? 0), 0))}</td>
            </tr></tfoot>
          </table></div>
        ))}
      {open && (
        <Modal wide title="New return / exchange / refund" onClose={() => setOpen(false)}
          footer={<><button className="btn" onClick={() => setOpen(false)}>Cancel</button>
            <button className="btn primary" disabled={busy} onClick={create}>Record return</button></>}>
          {formError && <div className="error-box" style={{ marginBottom: 12 }}>{formError}</div>}
          <h3 className="section-title">Return details</h3>
          <div className="grid cols2 form-grid">
            <Field label="Original order *"><select value={orderId} onChange={(e) => setOrderId(e.target.value)}>
              <option value="">Select order…</option>
              {orders.map((o) => <option key={o.id} value={o.id}>
                #{v(o, 'orderNo', 'id')} — {v(o, 'customerName') ?? ''} ({fmtMoney(v(o, 'totalPaisa'))})</option>)}
            </select></Field>
            <Field label="Type"><select value={type} onChange={(e) => setType(e.target.value)}>
              <option value="return">Return</option><option value="exchange">Exchange</option>
              <option value="refund">Refund only</option></select></Field>
            <Field label="Refund amount ৳"><input type="number" min="0" step="0.01" value={refund}
              onChange={(e) => setRefund(e.target.value)} /></Field>
            <Field label="Reason"><input value={reason} placeholder="e.g. Damaged, wrong size, customer refused"
              onChange={(e) => setReason(e.target.value)} /></Field>
          </div>
          <div className="banner" style={{ marginTop: 14 }}>
            <label className="check">
              <input type="checkbox" checked={restock} onChange={(e) => setRestock(e.target.checked)} />
              Products are resalable — restock into inventory (uncheck for damaged items)
            </label>
          </div>
          <h3 className="section-title" style={{ marginTop: 20 }}>Returned items</h3>
          {lines.map((l, i) => (
            <div className="row" key={i} style={{ marginBottom: 9, alignItems: 'flex-end' }}>
              <div className="grow"><label>Product</label>
                <select value={l.productId} onChange={(e) =>
                  setLines(lines.map((x, j) => j === i ? { ...x, productId: e.target.value } : x))}>
                  <option value="">Select product…</option>
                  {products.map((p) => <option key={p.id} value={p.id}>{nameOf(p)}</option>)}
                </select></div>
              <div style={{ width: 90 }}><label>Qty</label><input type="number" min="1" value={l.qty}
                onChange={(e) => setLines(lines.map((x, j) => j === i ? { ...x, qty: e.target.value } : x))} /></div>
              <button className="icon-btn ghost" aria-label="Remove line" disabled={lines.length === 1}
                onClick={() => setLines(lines.filter((_, j) => j !== i))}><X size={16} /></button>
            </div>
          ))}
          <button className="btn sm outline" onClick={() => setLines([...lines, { productId: '', qty: '1' }])}>
            <Plus size={14} /> Add item</button>
        </Modal>
      )}
    </div>
  );
}

/* ---------------- Reports ---------------- */
export const REPORTS = [
  { name: 'sales', label: 'Sales report' },
  { name: 'daily-sales', label: 'Daily sales' },
  { name: 'weekly-sales', label: 'Weekly sales' },
  { name: 'monthly-sales', label: 'Monthly sales' },
  { name: 'yearly-sales', label: 'Yearly sales' },
  { name: 'product-sales', label: 'Product-wise sales' },
  { name: 'category-sales', label: 'Category-wise sales' },
  { name: 'purchases', label: 'Purchase report' },
  { name: 'inventory', label: 'Inventory report' },
  { name: 'stock-movement', label: 'Stock movement' },
  { name: 'customers', label: 'Customer report' },
  { name: 'suppliers', label: 'Supplier report' },
  { name: 'couriers', label: 'Courier report' },
  { name: 'courier-pending', label: 'Courier pending payments' },
  { name: 'cod', label: 'COD report' },
  { name: 'advance-payments', label: 'Advance payment report' },
  { name: 'expenses', label: 'Expense report' },
  { name: 'income', label: 'Income report' },
  { name: 'profit-loss', label: 'Profit & loss' },
  { name: 'cash-flow', label: 'Cash flow' },
  { name: 'customer-due', label: 'Customer due' },
  { name: 'supplier-due', label: 'Supplier due' },
  { name: 'returns', label: 'Return report' },
  { name: 'refunds', label: 'Refund report' },
  { name: 'user-activity', label: 'User activity' },
];

export function Reports() {
  const { can } = useApp();
  const { run } = useAction();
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
  const label = REPORTS.find((r) => r.name === name)?.label ?? name;

  async function exportCsv() {
    await run(async () => {
      try {
        const res = await call('reports.exportCsv', { name, from, to });
        downloadText(`${name}-${from}-to-${to}.csv`, typeof res === 'string' ? res : res?.csv ?? '');
      } catch {
        downloadText(`${name}-${from}-to-${to}.csv`, rowsToCsv(columns, rows));
      }
    }, 'Report exported.');
  }

  function printReport() {
    const esc = (x: any) => String(x ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const cell = (c: string, val: any) => /paisa/i.test(c) ? fmtMoney(val) : esc(val);
    const html = `<!DOCTYPE html><html><head><title>${esc(label)}</title><style>
      body{font-family:Segoe UI,Arial,sans-serif;padding:28px;color:#17203a}
      table{width:100%;border-collapse:collapse}th,td{border:1px solid #dde3f0;padding:7px 10px;text-align:left}
      th{background:#eef1f8}</style></head><body>
      <h2>Zorvian Commerce Suite — ${esc(label)}</h2><p>${from} to ${to}</p>
      <table><thead><tr>${columns.map((c) => `<th>${esc(titleCase(c))}</th>`).join('')}</tr></thead>
      <tbody>${rows.map((r) => `<tr>${columns.map((c) => `<td>${cell(c, r[c])}</td>`).join('')}</tr>`).join('')}</tbody></table>
      <script>window.onload=()=>window.print()<\/script></body></html>`;
    const w = window.open('', '_blank');
    if (w) { w.document.write(html); w.document.close(); }
  }

  return (
    <div>
      <PageHead eyebrow="Insights · Reports" title="Reports" sub="Every report is calculated from your actual database records.">
        {can('reports', 'export') && <button className="btn outline" onClick={exportCsv}><Download size={16} /> Export CSV</button>}
        {can('reports', 'print') && <button className="btn gold" onClick={printReport}><Printer size={16} /> Print / PDF</button>}
      </PageHead>
      <div className="toolbar filter-bar">
        <BarChart3 size={17} />
        <select value={name} onChange={(e) => setName(e.target.value)} style={{ minWidth: 230 }} aria-label="Report">
          {REPORTS.map((r) => <option key={r.name} value={r.name}>{r.label}</option>)}
        </select>
        <label style={{ margin: 0 }}>From</label>
        <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} style={{ width: 'auto' }} />
        <span className="muted">to</span>
        <input type="date" value={to} onChange={(e) => setTo(e.target.value)} style={{ width: 'auto' }} />
        <SearchInput value={search} onChange={setSearch} placeholder="Filter rows…" />
        <span className="grow" />
        <span className="chip"><span className="num">{rows.length}</span> row(s)</span>
      </div>
      {loading && <Spinner />}
      {error && <ErrorBox msg={error} onRetry={reload} />}
      {!loading && !error && (rows.length === 0
        ? <div className="card"><Empty msg={`No ${label.toLowerCase()} data for this period.`} /></div>
        : (
          <div className="table-wrap"><table>
            <thead><tr>{columns.map((c) => (
              <th key={c} className={/paisa|amount|total|balance|due/i.test(c) ? 'right' : ''}>{titleCase(c)}</th>))}</tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>{columns.map((c) => (
                  <td key={c} className={/paisa|amount|total|balance|due/i.test(c) ? 'right nowrap money' : ''}>
                    {/paisa/i.test(c) ? fmtMoney(r[c]) : String(r[c] ?? '—')}</td>))}
                </tr>))}
            </tbody>
            {data?.totals && (
              <tfoot><tr>{columns.map((c, i) => (
                <td key={c} className={i > 0 ? 'right nowrap money' : ''}>
                  {i === 0 ? 'Total' : data.totals[c] !== undefined
                    ? (/paisa/i.test(c) ? fmtMoney(data.totals[c]) : String(data.totals[c])) : ''}</td>))}
              </tr></tfoot>)}
          </table></div>
        ))}
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from 'react';
import { Copy, Download, Eye, Pencil, Plus, Printer, ShoppingBag, Trash2, X } from 'lucide-react';
import { ApiError, call } from '../api';
import { Empty, ErrorBox, Field, Modal, PageHead, SearchInput, Spinner, StatusBadge, useAction, useLoad, useUi } from '../components/ui';
import { EntityPicker } from '../components/picker';
import { useApp } from '../context';
import { ORDER_STATUSES, PAYMENT_METHODS, type Row } from '../types';
import { asRows, downloadText, fmtDate, fmtMoney, nameOf, titleCase, toPaisa, toTaka, v } from '../utils';

const PRINT_KINDS = [
  { kind: 'thermal58', label: 'Thermal label 58mm' },
  { kind: 'thermal80', label: 'Thermal label 80mm' },
  { kind: 'a4-slip', label: 'A4 courier delivery slip' },
  { kind: 'a4-invoice', label: 'A4 customer invoice / memo' },
];

interface Line { productId: string; qty: string; unitPrice: string; discount: string }
const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';

export function PrintPreview({ orderId, kind, onClose }: { orderId: any; kind: string; onClose: () => void }) {
  const { data, error, loading } = useLoad(() => call('print.render', { kind, orderId }), [orderId, kind]);
  const frame = useRef<HTMLIFrameElement>(null);
  const html = typeof data === 'string' ? data : data?.html;
  return (
    <Modal wide title={`Print preview — ${PRINT_KINDS.find((p) => p.kind === kind)?.label ?? kind}`} onClose={onClose}
      footer={<>
        <button className="btn" onClick={onClose}>Close</button>
        <button className="btn gold" disabled={!html}
          onClick={() => { frame.current?.contentWindow?.focus(); frame.current?.contentWindow?.print(); }}>
          <Printer size={16} /> Print</button>
      </>}>
      {loading && <Spinner />}
      {error && <ErrorBox msg={error} />}
      {html && <iframe ref={frame} className="print-frame" title="Print preview" srcDoc={html} />}
    </Modal>
  );
}

function OrderForm({ initial, onClose, onSaved }: { initial?: Row | null; onClose: () => void; onSaved: () => void }) {
  const { toast, confirm } = useUi();
  const { run, busy } = useAction();
  const editing = !!initial?.id;
  const [couriers, setCouriers] = useState<Row[]>([]);
  const [f, setF] = useState({
    customerId: String(v(initial, 'customerId', 'customer_id') ?? ''),
    customerName: String(v(initial, 'customerName', 'customer_name') ?? ''),
    phone: String(v(initial, 'phone', 'customerPhone') ?? ''),
    altPhone: String(v(initial, 'altPhone', 'alt_phone') ?? ''),
    address: String(v(initial, 'address') ?? ''),
    deliveryCharge: String(toTaka(v(initial, 'deliveryChargePaisa', 'delivery_charge_paisa')) || ''),
    advance: String(toTaka(v(initial, 'advancePaisa', 'advance_paisa')) || ''),
    paymentMethod: String(v(initial, 'paymentMethod', 'payment_method') ?? 'Cash'),
    courierId: String(v(initial, 'courierId', 'courier_id') ?? ''),
    trackingId: String(v(initial, 'trackingId', 'tracking_id') ?? ''),
    notes: String(v(initial, 'notes') ?? ''),
  });
  const [lines, setLines] = useState<Line[]>(() => {
    const items = initial?.items;
    if (Array.isArray(items) && items.length) return items.map((i: Row) => ({
      productId: String(v(i, 'productId', 'product_id') ?? ''), qty: String(v(i, 'qty', 'quantity') ?? 1),
      unitPrice: String(toTaka(v(i, 'unitPricePaisa', 'unit_price_paisa'))),
      discount: String(toTaka(v(i, 'discountPaisa', 'discount_paisa')) || ''),
    }));
    return [{ productId: '', qty: '1', unitPrice: '', discount: '' }];
  });
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    call('couriers.list', { limit: 200 }).then((d) => setCouriers(asRows(d))).catch(() => {});
  }, []);

  const totals = useMemo(() => {
    const subtotal = lines.reduce((s, l) => s + toPaisa(l.unitPrice) * (parseInt(l.qty) || 0) - toPaisa(l.discount), 0);
    const total = subtotal + toPaisa(f.deliveryCharge);
    return { subtotal, total, remaining: total - toPaisa(f.advance) };
  }, [lines, f.deliveryCharge, f.advance]);

  const setLine = (i: number, patch: Partial<Line>) =>
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const pickProduct = (i: number, productId: string, p: Row | null) => {
    setLine(i, { productId, unitPrice: p ? String(toTaka(v(p, 'sellingPricePaisa', 'selling_price_paisa', 'retailPricePaisa'))) : lines[i].unitPrice });
  };
  const pickCustomer = (customerId: string, c: Row | null) => {
    setF((s) => ({ ...s, customerId,
      phone: c ? String(v(c, 'phone') ?? s.phone) : s.phone,
      altPhone: c ? String(v(c, 'altPhone', 'alt_phone') ?? s.altPhone) : s.altPhone,
      address: c ? String(v(c, 'address') ?? s.address) : s.address }));
  };

  async function submit(allowDuplicate = false) {
    const e: Record<string, string> = {};
    if (!f.customerId && !f.customerName.trim()) e.customer = 'Choose an existing customer or enter a new customer name.';
    if (!f.phone.trim()) e.phone = 'Customer phone is required.';
    if (!lines.some((l) => l.productId && (parseInt(l.qty) || 0) > 0)) e.items = 'Add at least one product with quantity.';
    setErrors(e);
    if (Object.keys(e).length) return;
    const payload: Row = {
      items: lines.filter((l) => l.productId).map((l) => ({
        productId: l.productId, qty: parseInt(l.qty) || 0,
        unitPricePaisa: toPaisa(l.unitPrice), discountPaisa: toPaisa(l.discount),
      })),
      deliveryChargePaisa: toPaisa(f.deliveryCharge), advancePaisa: toPaisa(f.advance),
      paymentMethod: f.paymentMethod, courierId: f.courierId || null,
      trackingId: f.trackingId || null, notes: f.notes, address: f.address,
      phone: f.phone, altPhone: f.altPhone, allowDuplicate,
    };
    if (f.customerId) payload.customerId = f.customerId;
    else payload.customer = { name: f.customerName, phone: f.phone, altPhone: f.altPhone, address: f.address };
    try {
      if (editing) await call('orders.update', { id: initial!.id, data: payload });
      else await call('orders.create', payload);
      toast(editing ? 'Order updated.' : 'Order created.');
      onSaved(); onClose();
    } catch (err: any) {
      if (err instanceof ApiError && err.code === 'DUPLICATE_WARNING' && !allowDuplicate) {
        const matches = Array.isArray(err.matches) ? err.matches : [];
        const detail = matches.length
          ? matches.map((m: Row) => `#${v(m, 'orderNo', 'id')} — ${v(m, 'customerName', 'phone') ?? ''} ${fmtMoney(v(m, 'totalPaisa'))} (${fmtDate(v(m, 'createdAt', 'date'))})`).join('\n')
          : err.message;
        if (await confirm('Possible duplicate order',
          `A similar order may already exist:\n\n${detail}\n\nCreate this order anyway?`, { okLabel: 'Create anyway' }))
          submit(true);
        return;
      }
      toast(err?.message || 'Could not save order', 'error');
    }
  }

  return (
    <Modal wide title={editing ? `Edit order #${v(initial, 'orderNo', 'id')}` : 'New order'} onClose={onClose}
      footer={<>
        <div className="grow row wrap">
          <span className="chip">Subtotal <b className="money">{fmtMoney(totals.subtotal)}</b></span>
          <span className="chip">Total <b className="money">{fmtMoney(totals.total)}</b></span>
          <span className="chip">Remaining (COD) <b className="money">{fmtMoney(Math.max(totals.remaining, 0))}</b></span>
        </div>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={busy} onClick={() => run(() => submit())}>
          {editing ? 'Save changes' : 'Create order'}</button>
      </>}>
      <h3 className="section-title">Customer</h3>
      <div className="grid cols2 form-grid">
        <Field label="Existing customer" error={errors.customer}>
          <EntityPicker entity="customers" value={f.customerId} placeholder="Search name or phone…"
            emptyLabel="— New customer below —" onChange={pickCustomer} /></Field>
        <Field label="New customer name">
          <input value={f.customerName} disabled={!!f.customerId} placeholder="Full name"
            onChange={(e) => setF({ ...f, customerName: e.target.value })} /></Field>
        <Field label="Phone *" error={errors.phone}>
          <input value={f.phone} placeholder="01XXXXXXXXX" onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <Field label="Alternative phone">
          <input value={f.altPhone} onChange={(e) => setF({ ...f, altPhone: e.target.value })} /></Field>
      </div>
      <div style={{ marginTop: 12 }}>
        <Field label="Delivery address">
          <textarea value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
      </div>
      <h3 className="section-title" style={{ marginTop: 20 }}>Products</h3>
      {errors.items && <div className="field-err" style={{ marginBottom: 8 }}>{errors.items}</div>}
      {lines.map((l, i) => (
        <div className="row" key={i} style={{ marginBottom: 9, alignItems: 'flex-end' }}>
          <div className="grow"><label>Product</label>
            <EntityPicker entity="products" value={l.productId} placeholder="Search name, SKU, barcode…"
              emptyLabel="— No product —"
              labelOf={(p) => `${nameOf(p)}${v(p, 'sku') ? ` (${v(p, 'sku')})` : ''}`}
              subOf={(p) => `stock ${v(p, 'stock', 'currentStock', 'current_stock') ?? 0}`}
              onChange={(id, row) => pickProduct(i, id, row)} /></div>
          <div style={{ width: 76 }}><label>Qty</label>
            <input type="number" min="1" value={l.qty} onChange={(e) => setLine(i, { qty: e.target.value })} /></div>
          <div style={{ width: 120 }}><label>Unit price ৳</label>
            <input type="number" min="0" step="0.01" value={l.unitPrice} onChange={(e) => setLine(i, { unitPrice: e.target.value })} /></div>
          <div style={{ width: 110 }}><label>Discount ৳</label>
            <input type="number" min="0" step="0.01" value={l.discount} onChange={(e) => setLine(i, { discount: e.target.value })} /></div>
          <div style={{ width: 120 }} className="right"><label>Line total</label>
            <div className="money" style={{ padding: '8px 0', fontWeight: 700 }}>
              {fmtMoney(toPaisa(l.unitPrice) * (parseInt(l.qty) || 0) - toPaisa(l.discount))}</div></div>
          <button className="icon-btn ghost" aria-label="Remove line" disabled={lines.length === 1}
            onClick={() => setLines(lines.filter((_, j) => j !== i))}><X size={16} /></button>
        </div>
      ))}
      <button className="btn sm outline" onClick={() => setLines([...lines, { productId: '', qty: '1', unitPrice: '', discount: '' }])}>
        <Plus size={14} /> Add product</button>
      <h3 className="section-title" style={{ marginTop: 20 }}>Delivery & payment</h3>
      <div className="grid cols3 form-grid">
        <Field label="Delivery charge ৳"><input type="number" min="0" step="0.01" value={f.deliveryCharge}
          onChange={(e) => setF({ ...f, deliveryCharge: e.target.value })} /></Field>
        <Field label="Advance paid ৳"><input type="number" min="0" step="0.01" value={f.advance}
          onChange={(e) => setF({ ...f, advance: e.target.value })} /></Field>
        <Field label="Payment method"><select value={f.paymentMethod}
          onChange={(e) => setF({ ...f, paymentMethod: e.target.value })}>
          {PAYMENT_METHODS.map((m) => <option key={m}>{m}</option>)}</select></Field>
        <Field label="Courier"><select value={f.courierId} onChange={(e) => setF({ ...f, courierId: e.target.value })}>
          <option value="">No courier yet</option>
          {couriers.map((c) => <option key={c.id} value={c.id}>{nameOf(c)}</option>)}</select></Field>
        <Field label="Tracking ID"><input value={f.trackingId}
          onChange={(e) => setF({ ...f, trackingId: e.target.value })} /></Field>
        <Field label="Notes / instructions"><input value={f.notes}
          onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}

export default function Orders() {
  const { can, globalSearch, newOrderSignal } = useApp();
  const { confirm } = useUi();
  const { run } = useAction();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [selected, setSelected] = useState<Set<any>>(new Set());
  const [bulkStatus, setBulkStatus] = useState('confirmed');
  const [form, setForm] = useState<{ open: boolean; order?: Row | null }>({ open: false });
  const [print, setPrint] = useState<{ orderId: any; kind: string } | null>(null);
  const [menuFor, setMenuFor] = useState<any>(null);
  const [detail, setDetail] = useState<Row | null>(null);

  const effectiveSearch = search || globalSearch;
  const { data, error, loading, reload } = useLoad(
    () => call('orders.list', { search: effectiveSearch || undefined, limit: 200,
      filters: status === 'all' ? undefined : { status } }),
    [effectiveSearch, status]);
  const orders = asRows(data);

  useEffect(() => { if (newOrderSignal > 0 && can('orders', 'create')) setForm({ open: true }); },
    [newOrderSignal]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (id: any) => setSelected((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });

  async function exportCsv() {
    await run(async () => {
      const res = await call('orders.exportCsv', { search: effectiveSearch || undefined,
        filters: status === 'all' ? undefined : { status } });
      downloadText(`orders-${new Date().toISOString().slice(0, 10)}.csv`,
        typeof res === 'string' ? res : res?.csv ?? '');
    }, 'Orders exported.');
  }

  return (
    <div>
      <PageHead eyebrow="Sales · Orders" title="Orders" sub="Create, fulfil, print and track every order.">
        {can('orders', 'export') && <button className="btn outline" onClick={exportCsv}><Download size={16} /> Export CSV</button>}
        {can('orders', 'create') && <button className="btn gold" onClick={() => setForm({ open: true })}>
          <Plus size={16} /> New order <span className="kbd">Ctrl+N</span></button>}
      </PageHead>
      <div className="toolbar filter-bar">
        <SearchInput value={search} onChange={setSearch} placeholder="Search order, customer, phone, tracking…" />
        <div className="tabs">
          {['all', ...ORDER_STATUSES].map((s) => (
            <button key={s} className={status === s ? 'active' : ''} onClick={() => setStatus(s)}>{titleCase(s)}</button>))}
        </div>
        <span className="grow" />
        <span className="chip"><ShoppingBag size={14} /> <span className="num">{orders.length}</span> order(s) shown</span>
      </div>
      {selected.size > 0 && can('orders', 'edit') && (
        <div className="toolbar filter-bar">
          <span className="chip"><b className="num">{selected.size}</b> selected</span>
          <select value={bulkStatus} onChange={(e) => setBulkStatus(e.target.value)}>
            {ORDER_STATUSES.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
          </select>
          <button className="btn primary sm" onClick={() => run(async () => {
            await call('orders.bulkStatus', { ids: [...selected], status: bulkStatus });
            setSelected(new Set()); reload();
          }, 'Orders updated.')}>Apply status</button>
          <button className="btn sm outline" onClick={() => setSelected(new Set())}>Clear</button>
        </div>
      )}
      {loading && <Spinner />}
      {error && <ErrorBox msg={error} onRetry={reload} />}
      {!loading && !error && (orders.length === 0
        ? <div className="card"><Empty msg="No orders match. Create your first order to get started." /></div>
        : (
          <div className="table-wrap"><table>
            <thead><tr><th></th><th>Order</th><th>Customer</th><th>Status</th><th>Courier / Tracking</th>
              <th className="right">Total</th><th className="right">Advance</th><th className="right">Remaining</th><th></th></tr></thead>
            <tbody>{orders.map((o) => {
              const total = Number(v(o, 'totalPaisa', 'total_paisa', 'total') ?? 0);
              const advance = Number(v(o, 'advancePaisa', 'advance_paisa', 'paidPaisa') ?? 0);
              const remaining = Number(v(o, 'remainingPaisa', 'remaining_paisa') ?? total - advance);
              return (
                <tr key={o.id}>
                  <td><input type="checkbox" style={{ width: 'auto' }} checked={selected.has(o.id)}
                    onChange={() => toggle(o.id)} aria-label="Select order" /></td>
                  <td><b>#{v(o, 'orderNo', 'order_no', 'id')}</b>
                    <div className="muted small">{fmtDate(v(o, 'createdAt', 'created_at', 'date'))}</div></td>
                  <td><div className="row">
                    <span className="avatar" aria-hidden>{initials(String(v(o, 'customerName', 'customer_name') ?? '?'))}</span>
                    <div>{v(o, 'customerName', 'customer_name') ?? '—'}
                      <div className="muted small">{v(o, 'phone', 'customerPhone') ?? ''}</div></div>
                  </div></td>
                  <td>{can('orders', 'edit')
                    ? <select value={o.status} style={{ width: 'auto' }} aria-label="Order status"
                        onChange={(e) => run(async () => {
                          await call('orders.setStatus', { id: o.id, status: e.target.value }); reload();
                        }, 'Order status updated.')}>
                        {ORDER_STATUSES.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
                      </select>
                    : <StatusBadge status={o.status} />}</td>
                  <td>{v(o, 'courierName', 'courier_name') ?? '—'}
                    <div className="muted small">{v(o, 'trackingId', 'tracking_id') ?? ''}</div></td>
                  <td className="right nowrap money">{fmtMoney(total)}</td>
                  <td className="right nowrap money muted">{fmtMoney(advance)}</td>
                  <td className="right nowrap money"><b>{fmtMoney(remaining)}</b></td>
                  <td className="nowrap right">
                    <button className="btn sm outline" title="View order details" onClick={() => run(async () =>
                      setDetail(await call('orders.get', { id: o.id })))}><Eye size={15} /> View</button>{' '}
                    {can('orders', 'edit') && <button className="icon-btn ghost" title="Edit" onClick={() => run(async () =>
                      setForm({ open: true, order: await call('orders.get', { id: o.id }) }))}><Pencil size={16} /></button>}
                    {can('orders', 'create') && <button className="icon-btn ghost" title="Duplicate"
                      onClick={() => run(async () => { await call('orders.duplicate', { id: o.id }); reload(); }, 'Order duplicated.')}>
                      <Copy size={16} /></button>}
                    {can('orders', 'print') && (
                      <span className="menu-wrap">
                        <button className="btn sm outline" title="Print label, slip or invoice"
                          onClick={() => setMenuFor(menuFor === o.id ? null : o.id)}><Printer size={15} /> Print</button>
                        {menuFor === o.id && (
                          <div className="menu">
                            {PRINT_KINDS.map((p) => (
                              <button key={p.kind} onClick={() => { setMenuFor(null); setPrint({ orderId: o.id, kind: p.kind }); }}>
                                <Printer size={15} /> {p.label}</button>))}
                          </div>)}
                      </span>)}
                    {can('orders', 'delete') && o.status !== 'cancelled' && (
                      <button className="icon-btn ghost" title="Cancel order" onClick={async () => {
                        if (await confirm('Cancel this order?', `Order #${v(o, 'orderNo', 'id')} will be cancelled and reserved stock released.`,
                          { danger: true, okLabel: 'Cancel order' }))
                          run(async () => { await call('orders.cancel', { id: o.id }); reload(); }, 'Order cancelled.');
                      }}><Trash2 size={16} color="var(--danger)" /></button>)}
                  </td>
                </tr>);
            })}</tbody>
            <tfoot><tr>
              <td colSpan={5}><span className="num">{orders.length}</span> order(s) shown</td>
              <td className="right nowrap money">{fmtMoney(orders.reduce((s, o) => s + Number(v(o, 'totalPaisa', 'total_paisa', 'total') ?? 0), 0))}</td>
              <td className="right nowrap money">{fmtMoney(orders.reduce((s, o) => s + Number(v(o, 'advancePaisa', 'advance_paisa', 'paidPaisa') ?? 0), 0))}</td>
              <td className="right nowrap money">{fmtMoney(orders.reduce((s, o) => {
                const t = Number(v(o, 'totalPaisa', 'total_paisa', 'total') ?? 0);
                const a = Number(v(o, 'advancePaisa', 'advance_paisa', 'paidPaisa') ?? 0);
                return s + Number(v(o, 'remainingPaisa', 'remaining_paisa') ?? t - a);
              }, 0))}</td>
              <td />
            </tr></tfoot>
          </table></div>
        ))}
      {form.open && <OrderForm initial={form.order} onClose={() => setForm({ open: false })} onSaved={reload} />}
      {print && <PrintPreview orderId={print.orderId} kind={print.kind} onClose={() => setPrint(null)} />}
      {detail && (
        <Modal wide title={`Order #${v(detail, 'orderNo', 'id')}`} onClose={() => setDetail(null)}
          footer={<button className="btn" onClick={() => setDetail(null)}>Close</button>}>
          <div className="grid cols2" style={{ alignItems: 'start' }}>
            <div className="card">
              <div className="card-head"><span className="avatar" aria-hidden>
                {initials(String(v(detail, 'customerName', 'customer_name') ?? '?'))}</span>
                <div><b>{v(detail, 'customerName', 'customer_name') ?? '—'}</b>
                  <div className="muted small">{v(detail, 'phone') ?? ''}</div></div></div>
              <div className="kv">
                {v(detail, 'altPhone', 'alt_phone') && <><span className="kv-k">Alternative phone</span><span className="kv-v">{v(detail, 'altPhone', 'alt_phone')}</span></>}
                <span className="kv-k">Delivery address</span><span className="kv-v">{v(detail, 'address') ?? '—'}</span>
              </div>
            </div>
            <div className="card">
              <div className="kv">
                <span className="kv-k">Status</span><span className="kv-v"><StatusBadge status={detail.status} /></span>
                <span className="kv-k">Courier</span><span className="kv-v">{v(detail, 'courierName') ?? '—'}</span>
                <span className="kv-k">Tracking ID</span><span className="kv-v">{v(detail, 'trackingId', 'tracking_id') ?? '—'}</span>
                <span className="kv-k">Payment method</span><span className="kv-v">{v(detail, 'paymentMethod', 'payment_method') ?? '—'}</span>
                <span className="kv-k">Order date</span><span className="kv-v">{fmtDate(v(detail, 'createdAt', 'created_at', 'date'))}</span>
              </div>
            </div>
          </div>
          {can('orders', 'print') && (
            <div className="row wrap" style={{ marginTop: 16 }}>
              <span className="muted small"><b>Print:</b></span>
              {PRINT_KINDS.map((p) => (
                <button key={p.kind} className="btn sm outline"
                  onClick={() => setPrint({ orderId: detail.id, kind: p.kind })}>
                  <Printer size={14} /> {p.label}</button>))}
            </div>)}
          <h3 className="section-title" style={{ marginTop: 18 }}>Items</h3>
          {Array.isArray(detail.items) && detail.items.length ? (
            <table style={{ minWidth: 0 }}><thead><tr><th>Product</th><th className="right">Qty</th><th className="right">Unit price</th><th className="right">Discount</th><th className="right">Line total</th></tr></thead>
              <tbody>{detail.items.map((i: Row, ix: number) => (
                <tr key={ix}><td>{v(i, 'productName', 'name') ?? `#${v(i, 'productId', 'product_id')}`}</td>
                  <td className="right num">{v(i, 'qty', 'quantity')}</td>
                  <td className="right money">{fmtMoney(v(i, 'unitPricePaisa', 'unit_price_paisa'))}</td>
                  <td className="right money muted">{fmtMoney(v(i, 'discountPaisa', 'discount_paisa'))}</td>
                  <td className="right money"><b>{fmtMoney(
                    Number(v(i, 'unitPricePaisa', 'unit_price_paisa') ?? 0) * Number(v(i, 'qty', 'quantity') ?? 0)
                    - Number(v(i, 'discountPaisa', 'discount_paisa') ?? 0))}</b></td></tr>))}
              </tbody></table>
          ) : <Empty msg="No item details returned for this order." />}
          <div className="divider" />
          <div className="kv" style={{ maxWidth: 440, marginLeft: 'auto' }}>
            <span className="kv-k">Delivery charge</span>
            <span className="kv-v money">{fmtMoney(v(detail, 'deliveryChargePaisa', 'delivery_charge_paisa'))}</span>
            <span className="kv-k">Total</span>
            <span className="kv-v money kv-total">{fmtMoney(v(detail, 'totalPaisa', 'total_paisa'))}</span>
            <span className="kv-k">Advance paid</span>
            <span className="kv-v money">{fmtMoney(v(detail, 'advancePaisa', 'advance_paisa'))}</span>
            <span className="kv-k">Remaining (COD)</span>
            <span className="kv-v money kv-total">{fmtMoney(v(detail, 'remainingPaisa', 'remaining_paisa'))}</span>
          </div>
          {detail.notes && <div className="banner" style={{ marginTop: 14 }}><span><b>Notes:</b> {detail.notes}</span></div>}
        </Modal>
      )}
    </div>
  );
}

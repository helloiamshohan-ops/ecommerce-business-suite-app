import { useEffect, useMemo, useRef, useState } from 'react';
import { Copy, Download, Eye, Pencil, Plus, Printer, Trash2, X } from 'lucide-react';
import { ApiError, call } from '../api';
import { Empty, ErrorBox, Field, Modal, PageHead, SearchInput, Spinner, StatusBadge, useAction, useLoad, useUi } from '../components/ui';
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

export function PrintPreview({ orderId, kind, onClose }: { orderId: any; kind: string; onClose: () => void }) {
  const { data, error, loading } = useLoad(() => call('print.render', { kind, orderId }), [orderId, kind]);
  const frame = useRef<HTMLIFrameElement>(null);
  const html = typeof data === 'string' ? data : data?.html;
  return (
    <Modal wide title={`Print preview — ${PRINT_KINDS.find((p) => p.kind === kind)?.label ?? kind}`} onClose={onClose}
      footer={<>
        <button className="btn" onClick={onClose}>Close</button>
        <button className="btn primary" disabled={!html}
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
  const [customers, setCustomers] = useState<Row[]>([]);
  const [products, setProducts] = useState<Row[]>([]);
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
    Promise.all([
      call('customers.list', { limit: 500 }).then((d) => setCustomers(asRows(d))).catch(() => {}),
      call('products.list', { limit: 500 }).then((d) => setProducts(asRows(d))).catch(() => {}),
      call('couriers.list', { limit: 200 }).then((d) => setCouriers(asRows(d))).catch(() => {}),
    ]);
  }, []);

  const totals = useMemo(() => {
    const subtotal = lines.reduce((s, l) => s + toPaisa(l.unitPrice) * (parseInt(l.qty) || 0) - toPaisa(l.discount), 0);
    const total = subtotal + toPaisa(f.deliveryCharge);
    return { subtotal, total, remaining: total - toPaisa(f.advance) };
  }, [lines, f.deliveryCharge, f.advance]);

  const setLine = (i: number, patch: Partial<Line>) =>
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const pickProduct = (i: number, productId: string) => {
    const p = products.find((x) => String(x.id) === productId);
    setLine(i, { productId, unitPrice: p ? String(toTaka(v(p, 'sellingPricePaisa', 'selling_price_paisa', 'retailPricePaisa'))) : lines[i].unitPrice });
  };
  const pickCustomer = (customerId: string) => {
    const c = customers.find((x) => String(x.id) === customerId);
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
        <div className="grow small muted">Subtotal {fmtMoney(totals.subtotal)} · Total <b>{fmtMoney(totals.total)}</b> ·
          Remaining (COD) <b>{fmtMoney(Math.max(totals.remaining, 0))}</b></div>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={busy} onClick={() => run(() => submit())}>
          {editing ? 'Save changes' : 'Create order'}</button>
      </>}>
      <div className="grid cols2">
        <Field label="Existing customer" error={errors.customer}>
          <select value={f.customerId} onChange={(e) => pickCustomer(e.target.value)}>
            <option value="">— New customer below —</option>
            {customers.map((c) => <option key={c.id} value={c.id}>{nameOf(c)} ({v(c, 'phone') ?? ''})</option>)}
          </select></Field>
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
      <h3 style={{ margin: '18px 0 10px' }}>Products</h3>
      {errors.items && <div className="field-err" style={{ marginBottom: 8 }}>{errors.items}</div>}
      {lines.map((l, i) => (
        <div className="row" key={i} style={{ marginBottom: 9, alignItems: 'flex-end' }}>
          <div className="grow"><label>Product</label>
            <select value={l.productId} onChange={(e) => pickProduct(i, e.target.value)}>
              <option value="">Select product…</option>
              {products.map((p) => <option key={p.id} value={p.id}>
                {nameOf(p)}{v(p, 'sku') ? ` (${v(p, 'sku')})` : ''} — stock {v(p, 'stock', 'currentStock', 'current_stock') ?? 0}</option>)}
            </select></div>
          <div style={{ width: 76 }}><label>Qty</label>
            <input type="number" min="1" value={l.qty} onChange={(e) => setLine(i, { qty: e.target.value })} /></div>
          <div style={{ width: 120 }}><label>Unit price ৳</label>
            <input type="number" min="0" step="0.01" value={l.unitPrice} onChange={(e) => setLine(i, { unitPrice: e.target.value })} /></div>
          <div style={{ width: 110 }}><label>Discount ৳</label>
            <input type="number" min="0" step="0.01" value={l.discount} onChange={(e) => setLine(i, { discount: e.target.value })} /></div>
          <div style={{ width: 110 }} className="right"><label>Line total</label>
            <div style={{ padding: '8px 0', fontWeight: 700 }}>
              {fmtMoney(toPaisa(l.unitPrice) * (parseInt(l.qty) || 0) - toPaisa(l.discount))}</div></div>
          <button className="btn ghost icon" aria-label="Remove line" disabled={lines.length === 1}
            onClick={() => setLines(lines.filter((_, j) => j !== i))}><X size={16} /></button>
        </div>
      ))}
      <button className="btn sm" onClick={() => setLines([...lines, { productId: '', qty: '1', unitPrice: '', discount: '' }])}>
        <Plus size={14} /> Add product</button>
      <div className="grid cols3" style={{ marginTop: 16 }}>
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
      <PageHead title="Orders" sub="Create, fulfil, print and track every order.">
        {can('orders', 'export') && <button className="btn" onClick={exportCsv}><Download size={16} /> Export CSV</button>}
        {can('orders', 'create') && <button className="btn primary" onClick={() => setForm({ open: true })}>
          <Plus size={16} /> New order (Ctrl+N)</button>}
      </PageHead>
      <div className="toolbar">
        <SearchInput value={search} onChange={setSearch} placeholder="Search order, customer, phone, tracking…" />
        <div className="tabs">
          {['all', ...ORDER_STATUSES].map((s) => (
            <button key={s} className={status === s ? 'active' : ''} onClick={() => setStatus(s)}>{titleCase(s)}</button>))}
        </div>
      </div>
      {selected.size > 0 && can('orders', 'edit') && (
        <div className="toolbar card" style={{ padding: 12 }}>
          <b>{selected.size} selected</b>
          <select value={bulkStatus} onChange={(e) => setBulkStatus(e.target.value)}>
            {ORDER_STATUSES.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
          </select>
          <button className="btn primary sm" onClick={() => run(async () => {
            await call('orders.bulkStatus', { ids: [...selected], status: bulkStatus });
            setSelected(new Set()); reload();
          }, 'Orders updated.')}>Apply status</button>
          <button className="btn sm" onClick={() => setSelected(new Set())}>Clear</button>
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
                  <td>{v(o, 'customerName', 'customer_name') ?? '—'}
                    <div className="muted small">{v(o, 'phone', 'customerPhone') ?? ''}</div></td>
                  <td>{can('orders', 'edit')
                    ? <select value={o.status} style={{ width: 'auto', padding: '5px 8px' }}
                        onChange={(e) => run(async () => {
                          await call('orders.setStatus', { id: o.id, status: e.target.value }); reload();
                        }, 'Order status updated.')}>
                        {ORDER_STATUSES.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
                      </select>
                    : <StatusBadge status={o.status} />}</td>
                  <td>{v(o, 'courierName', 'courier_name') ?? '—'}
                    <div className="muted small">{v(o, 'trackingId', 'tracking_id') ?? ''}</div></td>
                  <td className="right nowrap">{fmtMoney(total)}</td>
                  <td className="right nowrap">{fmtMoney(advance)}</td>
                  <td className="right nowrap"><b>{fmtMoney(remaining)}</b></td>
                  <td className="nowrap">
                    <button className="btn ghost icon" title="View" onClick={() => run(async () =>
                      setDetail(await call('orders.get', { id: o.id })))}><Eye size={16} /></button>
                    {can('orders', 'edit') && <button className="btn ghost icon" title="Edit" onClick={() => run(async () =>
                      setForm({ open: true, order: await call('orders.get', { id: o.id }) }))}><Pencil size={16} /></button>}
                    {can('orders', 'create') && <button className="btn ghost icon" title="Duplicate"
                      onClick={() => run(async () => { await call('orders.duplicate', { id: o.id }); reload(); }, 'Order duplicated.')}>
                      <Copy size={16} /></button>}
                    {can('orders', 'print') && (
                      <span className="menu-wrap">
                        <button className="btn ghost icon" title="Print"
                          onClick={() => setMenuFor(menuFor === o.id ? null : o.id)}><Printer size={16} /></button>
                        {menuFor === o.id && (
                          <div className="menu">
                            {PRINT_KINDS.map((p) => (
                              <button key={p.kind} onClick={() => { setMenuFor(null); setPrint({ orderId: o.id, kind: p.kind }); }}>
                                <Printer size={15} /> {p.label}</button>))}
                          </div>)}
                      </span>)}
                    {can('orders', 'delete') && o.status !== 'cancelled' && (
                      <button className="btn ghost icon" title="Cancel order" onClick={async () => {
                        if (await confirm('Cancel this order?', `Order #${v(o, 'orderNo', 'id')} will be cancelled and reserved stock released.`,
                          { danger: true, okLabel: 'Cancel order' }))
                          run(async () => { await call('orders.cancel', { id: o.id }); reload(); }, 'Order cancelled.');
                      }}><Trash2 size={16} color="var(--danger)" /></button>)}
                  </td>
                </tr>);
            })}</tbody>
          </table></div>
        ))}
      {form.open && <OrderForm initial={form.order} onClose={() => setForm({ open: false })} onSaved={reload} />}
      {print && <PrintPreview orderId={print.orderId} kind={print.kind} onClose={() => setPrint(null)} />}
      {detail && (
        <Modal wide title={`Order #${v(detail, 'orderNo', 'id')}`} onClose={() => setDetail(null)}
          footer={<button className="btn" onClick={() => setDetail(null)}>Close</button>}>
          <div className="grid cols2">
            <div><label>Customer</label>{v(detail, 'customerName', 'customer_name') ?? '—'} · {v(detail, 'phone') ?? ''}
              <div className="muted">{v(detail, 'address') ?? ''}</div></div>
            <div><label>Status</label><StatusBadge status={detail.status} />
              <div className="muted small" style={{ marginTop: 6 }}>
                Courier: {v(detail, 'courierName') ?? '—'} · Tracking: {v(detail, 'trackingId', 'tracking_id') ?? '—'} ·
                Payment: {v(detail, 'paymentMethod', 'payment_method') ?? '—'}</div></div>
          </div>
          <h3 style={{ margin: '16px 0 8px' }}>Items</h3>
          {Array.isArray(detail.items) && detail.items.length ? (
            <table style={{ minWidth: 0 }}><thead><tr><th>Product</th><th>Qty</th><th className="right">Unit price</th><th className="right">Discount</th></tr></thead>
              <tbody>{detail.items.map((i: Row, ix: number) => (
                <tr key={ix}><td>{v(i, 'productName', 'name') ?? `#${v(i, 'productId', 'product_id')}`}</td>
                  <td>{v(i, 'qty', 'quantity')}</td>
                  <td className="right">{fmtMoney(v(i, 'unitPricePaisa', 'unit_price_paisa'))}</td>
                  <td className="right">{fmtMoney(v(i, 'discountPaisa', 'discount_paisa'))}</td></tr>))}
              </tbody></table>
          ) : <Empty msg="No item details returned for this order." />}
          <div className="right" style={{ marginTop: 14, lineHeight: 1.9 }}>
            Delivery: {fmtMoney(v(detail, 'deliveryChargePaisa', 'delivery_charge_paisa'))}<br />
            <b>Total: {fmtMoney(v(detail, 'totalPaisa', 'total_paisa'))}</b><br />
            Advance: {fmtMoney(v(detail, 'advancePaisa', 'advance_paisa'))} ·
            Remaining: <b>{fmtMoney(v(detail, 'remainingPaisa', 'remaining_paisa'))}</b>
          </div>
          {detail.notes && <p className="muted">Notes: {detail.notes}</p>}
        </Modal>
      )}
    </div>
  );
}

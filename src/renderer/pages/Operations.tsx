import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock, HandCoins, PackageCheck, Plus, RotateCcw, Truck, X } from 'lucide-react';
import { call } from '../api';
import { CrudPage } from '../components/crud';
import { Empty, ErrorBox, Field, Modal, PageHead, SearchInput, Spinner, StatusBadge, useAction, useLoad } from '../components/ui';
import { useApp } from '../context';
import { PAYMENT_METHODS, type Row } from '../types';
import { asRows, fmtDate, fmtMoney, nameOf, titleCase, toPaisa, v } from '../utils';

const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';

/* ---------------- Purchases ---------------- */
interface PLine { productId: string; qty: string; unitCost: string }

export function Purchases() {
  const { can, globalSearch } = useApp();
  const { run, busy } = useAction();
  const [search, setSearch] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [payFor, setPayFor] = useState<Row | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState('Cash');
  const effective = search || globalSearch;
  const { data, error, loading, reload } = useLoad(
    () => call('purchases.list', { search: effective || undefined, limit: 200 }), [effective]);
  const purchases = asRows(data);
  const totalDue = purchases.reduce((s, p) => s + Math.max(
    Number(v(p, 'totalPaisa', 'total_paisa') ?? 0) - Number(v(p, 'paidPaisa', 'paid_paisa') ?? 0), 0), 0);

  const [suppliers, setSuppliers] = useState<Row[]>([]);
  const [products, setProducts] = useState<Row[]>([]);
  const [supplierId, setSupplierId] = useState('');
  const [paid, setPaid] = useState('');
  const [method, setMethod] = useState('Cash');
  const [note, setNote] = useState('');
  const [lines, setLines] = useState<PLine[]>([{ productId: '', qty: '1', unitCost: '' }]);
  const [formError, setFormError] = useState('');

  useEffect(() => {
    if (!formOpen) return;
    call('suppliers.list', { limit: 500 }).then((d) => setSuppliers(asRows(d))).catch(() => {});
    call('products.list', { limit: 500 }).then((d) => setProducts(asRows(d))).catch(() => {});
  }, [formOpen]);

  const total = useMemo(() => lines.reduce(
    (s, l) => s + toPaisa(l.unitCost) * (parseInt(l.qty) || 0), 0), [lines]);

  async function create() {
    if (!supplierId) return setFormError('Select a supplier.');
    if (!lines.some((l) => l.productId && (parseInt(l.qty) || 0) > 0))
      return setFormError('Add at least one product with quantity.');
    setFormError('');
    const ok = await run(async () => {
      await call('purchases.create', {
        supplierId,
        items: lines.filter((l) => l.productId).map((l) => ({
          productId: l.productId, qty: parseInt(l.qty) || 0, unitCostPaisa: toPaisa(l.unitCost),
        })),
        paidPaisa: toPaisa(paid), method, note,
      });
      reload();
    }, 'Purchase recorded — stock and supplier due updated.');
    if (ok) { setFormOpen(false); setLines([{ productId: '', qty: '1', unitCost: '' }]); setPaid(''); setNote(''); }
  }

  return (
    <div>
      <PageHead eyebrow="Operations · Purchases" title="Purchases" sub="Stock purchases, supplier payments and dues.">
        {can('purchases', 'create') && (
          <button className="btn gold" onClick={() => setFormOpen(true)}><Plus size={16} /> New purchase</button>)}
      </PageHead>
      <div className="toolbar filter-bar">
        <SearchInput value={search} onChange={setSearch} placeholder="Search purchases…" />
        <span className="grow" />
        <span className="chip"><span className="num">{purchases.length}</span> purchase(s) shown</span>
        <span className="chip">Supplier due (shown) <b className="money">{fmtMoney(totalDue)}</b></span>
      </div>
      {!loading && !error && totalDue > 0 && (
        <div className="banner warn" style={{ marginBottom: 14 }}><AlertTriangle size={16} />
          <span><b className="money">{fmtMoney(totalDue)}</b> is still owed to suppliers on the purchases shown below.</span></div>)}
      {loading && <Spinner />}
      {error && <ErrorBox msg={error} onRetry={reload} />}
      {!loading && !error && (purchases.length === 0
        ? <div className="card"><Empty msg="No purchases yet." /></div>
        : (
          <div className="table-wrap"><table>
            <thead><tr><th>Purchase</th><th>Supplier</th><th className="right">Total</th>
              <th className="right">Paid</th><th className="right">Due</th><th></th></tr></thead>
            <tbody>{purchases.map((p) => {
              const t = Number(v(p, 'totalPaisa', 'total_paisa') ?? 0);
              const paidAmt = Number(v(p, 'paidPaisa', 'paid_paisa') ?? 0);
              return (
                <tr key={p.id}>
                  <td><b>#{v(p, 'purchaseNo', 'id')}</b>
                    <div className="muted small">{fmtDate(v(p, 'createdAt', 'created_at', 'date'))}</div></td>
                  <td><div className="row">
                    <span className="avatar" aria-hidden>{initials(String(v(p, 'supplierName', 'supplier_name') ?? '?'))}</span>
                    <span>{v(p, 'supplierName', 'supplier_name') ?? (v(p, 'supplierId', 'supplier_id') ? `#${v(p, 'supplierId', 'supplier_id')}` : '—')}</span>
                  </div></td>
                  <td className="right money">{fmtMoney(t)}</td>
                  <td className="right money muted">{fmtMoney(paidAmt)}</td>
                  <td className="right">{t - paidAmt > 0
                    ? <span className="badge warn"><span className="pill-dot" /><span className="money">{fmtMoney(t - paidAmt)}</span></span>
                    : <span className="badge ok"><span className="pill-dot" />Paid in full</span>}</td>
                  <td className="nowrap right">{can('purchases', 'create') && t - paidAmt > 0 && (
                    <button className="btn sm outline" onClick={() => { setPayFor(p); setPayAmount(''); }}>
                      <HandCoins size={14} /> Pay supplier</button>)}</td>
                </tr>);
            })}</tbody>
            <tfoot><tr>
              <td colSpan={2}><span className="num">{purchases.length}</span> purchase(s) shown</td>
              <td className="right money">{fmtMoney(purchases.reduce((s, p) => s + Number(v(p, 'totalPaisa', 'total_paisa') ?? 0), 0))}</td>
              <td className="right money">{fmtMoney(purchases.reduce((s, p) => s + Number(v(p, 'paidPaisa', 'paid_paisa') ?? 0), 0))}</td>
              <td className="right money">{fmtMoney(totalDue)}</td>
              <td />
            </tr></tfoot>
          </table></div>
        ))}
      {formOpen && (
        <Modal wide title="New purchase" onClose={() => setFormOpen(false)}
          footer={<><div className="grow row wrap">
            <span className="chip">Total <b className="money">{fmtMoney(total)}</b></span>
            <span className="chip">Due after payment <b className="money">{fmtMoney(Math.max(total - toPaisa(paid), 0))}</b></span>
          </div>
            <button className="btn" onClick={() => setFormOpen(false)}>Cancel</button>
            <button className="btn primary" disabled={busy} onClick={create}>Record purchase</button></>}>
          {formError && <div className="error-box" style={{ marginBottom: 12 }}>{formError}</div>}
          <h3 className="section-title">Supplier</h3>
          <div className="grid cols2 form-grid">
            <Field label="Supplier *"><select value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
              <option value="">Select supplier…</option>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{nameOf(s)}</option>)}</select></Field>
            <Field label="Note"><input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          </div>
          <h3 className="section-title" style={{ marginTop: 20 }}>Items</h3>
          {lines.map((l, i) => (
            <div className="row" key={i} style={{ marginBottom: 9, alignItems: 'flex-end' }}>
              <div className="grow"><label>Product</label>
                <select value={l.productId} onChange={(e) => {
                  const p = products.find((x) => String(x.id) === e.target.value);
                  setLines(lines.map((x, j) => j === i ? { ...x, productId: e.target.value,
                    unitCost: p ? String((Number(v(p, 'purchasePricePaisa', 'purchase_price_paisa') ?? 0)) / 100) : x.unitCost } : x));
                }}>
                  <option value="">Select product…</option>
                  {products.map((p) => <option key={p.id} value={p.id}>{nameOf(p)}</option>)}
                </select></div>
              <div style={{ width: 80 }}><label>Qty</label><input type="number" min="1" value={l.qty}
                onChange={(e) => setLines(lines.map((x, j) => j === i ? { ...x, qty: e.target.value } : x))} /></div>
              <div style={{ width: 140 }}><label>Unit cost ৳</label><input type="number" min="0" step="0.01" value={l.unitCost}
                onChange={(e) => setLines(lines.map((x, j) => j === i ? { ...x, unitCost: e.target.value } : x))} /></div>
              <div style={{ width: 120 }} className="right"><label>Line total</label>
                <div className="money" style={{ padding: '8px 0', fontWeight: 700 }}>{fmtMoney(toPaisa(l.unitCost) * (parseInt(l.qty) || 0))}</div></div>
              <button className="icon-btn ghost" aria-label="Remove line" disabled={lines.length === 1}
                onClick={() => setLines(lines.filter((_, j) => j !== i))}><X size={16} /></button>
            </div>
          ))}
          <button className="btn sm outline" onClick={() => setLines([...lines, { productId: '', qty: '1', unitCost: '' }])}>
            <Plus size={14} /> Add item</button>
          <h3 className="section-title" style={{ marginTop: 20 }}>Payment</h3>
          <div className="grid cols2 form-grid">
            <Field label="Paid now ৳"><input type="number" min="0" step="0.01" value={paid}
              onChange={(e) => setPaid(e.target.value)} /></Field>
            <Field label="Payment method"><select value={method} onChange={(e) => setMethod(e.target.value)}>
              {PAYMENT_METHODS.map((m) => <option key={m}>{m}</option>)}</select></Field>
          </div>
        </Modal>
      )}
      {payFor && (
        <Modal title={`Pay supplier — purchase #${v(payFor, 'purchaseNo', 'id')}`} onClose={() => setPayFor(null)}
          footer={<><button className="btn" onClick={() => setPayFor(null)}>Cancel</button>
            <button className="btn primary" disabled={busy || !payAmount} onClick={() => run(async () => {
              await call('purchases.pay', {
                id: payFor.id, purchaseId: payFor.id,
                amountPaisa: toPaisa(payAmount), method: payMethod,
                note: `Supplier payment for purchase #${payFor.id}`,
              });
              setPayFor(null); reload();
            }, 'Supplier payment recorded.')}>Record payment</button></>}>
          <div className="kv">
            <span className="kv-k">Purchase total</span>
            <span className="kv-v money">{fmtMoney(v(payFor, 'totalPaisa', 'total_paisa'))}</span>
            <span className="kv-k">Already paid</span>
            <span className="kv-v money">{fmtMoney(v(payFor, 'paidPaisa', 'paid_paisa'))}</span>
            <span className="kv-k">Outstanding due</span>
            <span className="kv-v money kv-total">{fmtMoney(Math.max(Number(v(payFor, 'totalPaisa', 'total_paisa') ?? 0)
              - Number(v(payFor, 'paidPaisa', 'paid_paisa') ?? 0), 0))}</span>
          </div>
          <div className="divider" />
          <div className="grid cols2 form-grid">
            <Field label="Amount ৳"><input type="number" min="0" step="0.01" value={payAmount}
              onChange={(e) => setPayAmount(e.target.value)} /></Field>
            <Field label="Method"><select value={payMethod} onChange={(e) => setPayMethod(e.target.value)}>
              {PAYMENT_METHODS.map((m) => <option key={m}>{m}</option>)}</select></Field>
          </div>
        </Modal>
      )}
    </div>
  );
}

/* ---------------- Couriers ---------------- */
export function Couriers() {
  const { can } = useApp();
  const { run, busy } = useAction();
  const [tab, setTab] = useState<'shipments' | 'settlements' | 'companies'>('shipments');
  const shipments = useLoad(() => call('courierShipments.list', { limit: 300 }), [tab]);
  const settlements = useLoad(() => call('settlements.list', { limit: 200 }), [tab]);
  const [settleOpen, setSettleOpen] = useState(false);
  const [couriers, setCouriers] = useState<Row[]>([]);
  const [courierId, setCourierId] = useState('');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('Bank Transfer');
  const [note, setNote] = useState('');
  const [picked, setPicked] = useState<Set<any>>(new Set());

  useEffect(() => {
    if (settleOpen) call('couriers.list', { limit: 200 }).then((d) => setCouriers(asRows(d))).catch(() => {});
  }, [settleOpen]);

  const shipRows = asRows(shipments.data);
  const pendingCod = shipRows
    .filter((s) => !/settled|collected/i.test(String(v(s, 'collectionStatus', 'settlementStatus', 'status') ?? '')))
    .reduce((sum, s) => sum + Number(v(s, 'codPaisa', 'cod_paisa', 'codAmountPaisa') ?? 0), 0);
  const unsettled = shipRows.filter((s) =>
    String(v(s, 'courierId', 'courier_id') ?? '') === courierId &&
    !/settled/i.test(String(v(s, 'settlementStatus', 'status') ?? '')));

  return (
    <div>
      <PageHead eyebrow="Operations · Couriers & COD" title="Couriers" sub="Shipments, COD collection and settlement reconciliation (all manual — no courier API needed).">
        {can('couriers', 'create') && (
          <button className="btn gold" onClick={() => { setSettleOpen(true); setPicked(new Set()); }}>
            <Plus size={16} /> Record settlement</button>)}
      </PageHead>
      <div className="kpis" style={{ marginBottom: 16 }}>
        <div className="kpi"><div className="ic"><Clock size={19} /></div>
          <div className="val money">{fmtMoney(pendingCod)}</div><div className="lbl">COD pending collection</div>
          <div className="stat-delta">Receivable from couriers, not yet cash</div></div>
        <div className="kpi"><div className="ic"><Truck size={19} /></div>
          <div className="val num">{shipRows.length}</div><div className="lbl">Shipments shown</div></div>
        <div className="kpi"><div className="ic"><PackageCheck size={19} /></div>
          <div className="val num">{shipRows.filter((s) => /delivered/i.test(String(s.status ?? ''))).length}</div>
          <div className="lbl">Delivered</div></div>
        <div className="kpi"><div className="ic"><RotateCcw size={19} /></div>
          <div className="val num">{shipRows.filter((s) => /returned|failed/i.test(String(s.status ?? ''))).length}</div>
          <div className="lbl">Returned / failed</div></div>
      </div>
      <div className="toolbar filter-bar"><div className="tabs">
        {(['shipments', 'settlements', 'companies'] as const).map((t) => (
          <button key={t} className={tab === t ? 'active' : ''} onClick={() => setTab(t)}>
            {t === 'companies' ? 'Courier companies' : titleCase(t)}</button>))}
      </div></div>

      {tab === 'companies' && (
        <CrudPage entity="couriers" module="couriers" title="Couriers" sub="Courier companies you work with."
          columns={[
            { label: 'Courier', render: (c) => (
              <div className="row"><span className="avatar" aria-hidden>{initials(nameOf(c))}</span>
                <div><b>{nameOf(c)}</b><div className="muted small">{v(c, 'phone') ?? ''}</div></div></div>) },
            { label: 'Address', render: (c) => <span className="muted">{v(c, 'address') ?? '—'}</span> },
            { label: 'Pending COD', right: true, render: (c) => {
              const pending = Number(v(c, 'pendingCodPaisa', 'receivablePaisa', 'pendingPaisa') ?? 0);
              return pending > 0
                ? <span className="badge warn"><span className="pill-dot" /><span className="money">{fmtMoney(pending)}</span></span>
                : <span className="money muted">{fmtMoney(pending)}</span>;
            } },
            { label: 'Notes', render: (c) => <span className="muted">{c.notes ?? '—'}</span> },
          ]}
          fields={[
            { key: 'name', label: 'Courier company name', required: true, placeholder: 'e.g. Pathao, Steadfast, RedX' },
            { key: 'phone', label: 'Phone' },
            { key: 'address', label: 'Address' },
            { key: 'notes', label: 'Notes', type: 'textarea' },
          ]} />
      )}

      {tab === 'shipments' && (
        shipments.loading ? <Spinner /> : shipments.error
          ? <ErrorBox msg={shipments.error} onRetry={shipments.reload} />
          : shipRows.length === 0
            ? <div className="card"><Empty msg="No shipments yet. Shipments are created from orders with a courier." /></div>
            : (
              <div className="table-wrap"><table>
                <thead><tr><th>Tracking</th><th>Order</th><th>Courier</th><th>Status</th>
                  <th className="right">COD</th><th className="right">Courier charge</th><th>Settlement</th><th></th></tr></thead>
                <tbody>{shipRows.map((s) => (
                  <tr key={s.id}>
                    <td><b>{v(s, 'trackingId', 'tracking_id') ?? `#${s.id}`}</b>
                      <div className="muted small">{fmtDate(v(s, 'createdAt', 'created_at', 'date'))}</div></td>
                    <td className="num">#{v(s, 'orderId', 'order_id') ?? '—'}</td>
                    <td><div className="row">
                      <span className="avatar" aria-hidden>{initials(String(v(s, 'courierName', 'courier_name') ?? '?'))}</span>
                      <span>{v(s, 'courierName', 'courier_name') ?? '—'}</span></div></td>
                    <td>{can('couriers', 'edit')
                      ? <select value={String(s.status ?? 'pending')} style={{ width: 'auto' }} aria-label="Shipment status"
                          onChange={(e) => run(async () => {
                            await call('courierShipments.update', { id: s.id, data: { status: e.target.value } });
                            shipments.reload();
                          }, 'Shipment updated.')}>
                          {['pending', 'shipped', 'in_transit', 'delivered', 'returned', 'failed'].map((x) =>
                            <option key={x} value={x}>{titleCase(x)}</option>)}
                        </select>
                      : <StatusBadge status={s.status} />}</td>
                    <td className="right money"><b>{fmtMoney(v(s, 'codPaisa', 'cod_paisa', 'codAmountPaisa'))}</b></td>
                    <td className="right money muted">{fmtMoney(v(s, 'courierChargePaisa', 'chargePaisa', 'courier_charge_paisa'))}</td>
                    <td><StatusBadge status={v(s, 'settlementStatus', 'collectionStatus') ?? 'pending'} /></td>
                    <td></td>
                  </tr>))}
                </tbody>
              </table></div>
            )
      )}

      {tab === 'settlements' && (
        settlements.loading ? <Spinner /> : settlements.error
          ? <ErrorBox msg={settlements.error} onRetry={settlements.reload} />
          : asRows(settlements.data).length === 0
            ? <div className="card"><Empty msg="No settlements recorded yet." /></div>
            : (
              <div className="table-wrap"><table>
                <thead><tr><th>Date</th><th>Courier</th><th>Method</th><th>Note</th><th className="right">Amount received</th></tr></thead>
                <tbody>{asRows(settlements.data).map((s) => (
                  <tr key={s.id}>
                    <td className="nowrap">{fmtDate(v(s, 'createdAt', 'created_at', 'date'))}</td>
                    <td><div className="row">
                      <span className="avatar" aria-hidden>{initials(String(v(s, 'courierName', 'courier_name') ?? '?'))}</span>
                      <span>{v(s, 'courierName', 'courier_name') ?? `#${v(s, 'courierId', 'courier_id') ?? '—'}`}</span></div></td>
                    <td>{v(s, 'method') ? <span className="chip">{v(s, 'method')}</span> : '—'}</td>
                    <td className="muted">{s.note ?? '—'}</td>
                    <td className="right money"><b>{fmtMoney(v(s, 'amountPaisa', 'amount_paisa'))}</b></td>
                  </tr>))}
                </tbody>
              </table></div>
            )
      )}

      {settleOpen && (
        <Modal wide title="Record courier settlement" onClose={() => setSettleOpen(false)}
          footer={<><button className="btn" onClick={() => setSettleOpen(false)}>Cancel</button>
            <button className="btn primary" disabled={busy || !courierId || !amount} onClick={() => run(async () => {
              await call('settlements.create', {
                courierId, amountPaisa: toPaisa(amount), method,
                shipmentIds: [...picked], note,
              });
              setSettleOpen(false); shipments.reload(); settlements.reload();
            }, 'Settlement recorded — receivable converted to cash.')}>Record settlement</button></>}>
          <div className="banner" style={{ marginBottom: 14 }}><CheckCircle2 size={16} />
            <span>Enter the gross COD amount before courier charges — any difference from the selected
              shipments is recorded by the system.</span></div>
          <div className="grid cols3 form-grid">
            <Field label="Courier *"><select value={courierId} onChange={(e) => { setCourierId(e.target.value); setPicked(new Set()); }}>
              <option value="">Select courier…</option>
              {couriers.map((c) => <option key={c.id} value={c.id}>{nameOf(c)}</option>)}</select></Field>
            <Field label="Amount received — gross COD before courier charges (৳) *"><input type="number" min="0" step="0.01" value={amount}
              onChange={(e) => setAmount(e.target.value)} /></Field>
            <Field label="Method"><select value={method} onChange={(e) => setMethod(e.target.value)}>
              {PAYMENT_METHODS.map((m) => <option key={m}>{m}</option>)}</select></Field>
          </div>
          <div style={{ marginTop: 12 }}><Field label="Note">
            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Weekly COD settlement" /></Field></div>
          {courierId && (
            <>
              <h3 className="section-title" style={{ marginTop: 20 }}>Unsettled shipments for this courier</h3>
              {unsettled.length === 0 ? <Empty msg="No unsettled shipments found for this courier." /> : (
                <table style={{ minWidth: 0 }}><thead><tr><th></th><th>Tracking</th><th>Order</th><th>Status</th><th className="right">COD</th></tr></thead>
                  <tbody>{unsettled.map((s) => (
                    <tr key={s.id}>
                      <td><input type="checkbox" style={{ width: 'auto' }} checked={picked.has(s.id)}
                        onChange={() => setPicked((p) => { const n = new Set(p); n.has(s.id) ? n.delete(s.id) : n.add(s.id); return n; })} /></td>
                      <td>{v(s, 'trackingId', 'tracking_id') ?? `#${s.id}`}</td>
                      <td>#{v(s, 'orderId', 'order_id') ?? '—'}</td>
                      <td><StatusBadge status={s.status} /></td>
                      <td className="right money"><b>{fmtMoney(v(s, 'codPaisa', 'cod_paisa', 'codAmountPaisa'))}</b></td>
                    </tr>))}
                  </tbody></table>)}
              {picked.size > 0 && (
                <div className="banner ok" style={{ marginTop: 12 }}><CheckCircle2 size={16} />
                  <span><span className="num">{picked.size}</span> shipment(s) selected · COD total{' '}
                    <b className="money">{fmtMoney(unsettled.filter((s) => picked.has(s.id))
                      .reduce((sum, s) => sum + Number(v(s, 'codPaisa', 'cod_paisa', 'codAmountPaisa') ?? 0), 0))}</b>
                    {' '}— any difference from the amount received is recorded by the system.</span></div>)}
            </>
          )}
        </Modal>
      )}
    </div>
  );
}

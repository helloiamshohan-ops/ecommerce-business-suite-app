import { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock, HandCoins, PackageCheck, Plus, RotateCcw, Truck, X } from 'lucide-react';
import { call } from '../api';
import { CrudPage } from '../components/crud';
import { EntityPicker } from '../components/picker';
import { METHOD_VALUES, MethodBadge, humanNote, methodLabel } from './Finance';
import { Empty, ErrorBox, Field, Modal, PageHead, SearchInput, Spinner, StatusBadge, useAction, useLoad } from '../components/ui';
import { useApp } from '../context';
import { enumLabel, formatDateLang, statusLabel, useI18n } from '../i18n';
import type { Row } from '../types';
import { asRows, fmtMoney, fmtNum, nameOf, parseQty, toPaisa, v } from '../utils';
import { PrintModal } from './Wave2';
import { PURCHASE_STATUSES } from '../types';

const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';

/* ---------------- Purchases ---------------- */
interface PLine { productId: string; qty: string; unitCost: string }

export function Purchases() {
  const { t, lang } = useI18n();
  const { can, globalSearch, demo, readOnly } = useApp();
  const locked = demo || readOnly;
  const { run, busy } = useAction();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [receiveFor, setReceiveFor] = useState<Row | null>(null);
  const [receiveLines, setReceiveLines] = useState<Record<string, string>>({});
  const [poPrint, setPoPrint] = useState<Row | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [payFor, setPayFor] = useState<Row | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState('cash');
  const effective = search || globalSearch;
  const { data, error, loading, reload } = useLoad(
    () => call('purchases.list', { search: effective || undefined, limit: 200,
      status: statusFilter === 'all' ? undefined : statusFilter }), [effective, statusFilter]);
  const purchases = asRows(data);
  const dueOf = (p: Row) => Math.max(Number(v(p, 'duePaisa', 'due_paisa')
    ?? (Number(v(p, 'receivedTotalPaisa', 'received_total_paisa') ?? 0)
      - Number(v(p, 'paidPaisa', 'paid_paisa') ?? 0))), 0);
  const totalDue = purchases.reduce((s, p) => s + dueOf(p), 0);

  const [supplierId, setSupplierId] = useState('');
  const [paid, setPaid] = useState('');
  const [method, setMethod] = useState('cash');
  const [note, setNote] = useState('');
  const [createMode, setCreateMode] = useState<'received' | 'draft' | 'ordered'>('received');
  const [expectedAt, setExpectedAt] = useState('');
  const [reference, setReference] = useState('');
  const [lines, setLines] = useState<PLine[]>([{ productId: '', qty: '1', unitCost: '' }]);
  const [formError, setFormError] = useState('');

  const total = useMemo(() => lines.reduce(
    (s, l) => s + toPaisa(l.unitCost) * (parseQty(l.qty) || 0), 0), [lines]);

  async function create() {
    if (!supplierId) return setFormError(t('purchases.selectSupplier'));
    if (!lines.some((l) => l.productId && parseQty(l.qty) > 0))
      return setFormError(t('purchases.addProductQty'));
    setFormError('');
    const ok = await run(async () => {
      const items = lines.filter((l) => l.productId).map((l) => ({
        productId: l.productId, qty: parseQty(l.qty), unitCostPaisa: toPaisa(l.unitCost),
      }));
      if (createMode === 'received') {
        await call('purchases.create', { supplierId, items,
          paidPaisa: toPaisa(paid), method, note,
          expectedAt: expectedAt || undefined, reference: reference || undefined });
      } else {
        await call('purchases.createDraft', { supplierId, items, note,
          status: createMode, expectedAt: expectedAt || undefined,
          reference: reference || undefined });
      }
      reload();
    }, t('purchases.recorded'));
    if (ok) { setFormOpen(false); setLines([{ productId: '', qty: '1', unitCost: '' }]); setPaid(''); setNote(''); }
  }

  return (
    <div>
      <PageHead eyebrow={t('purchases.eyebrow')} title={t('purchases.title')} sub={t('purchases.sub')}>
        {(can('purchases', 'create') || locked) && <>
          <button className="btn outline" disabled={locked} title={locked ? t('demo.disabled') : undefined}
            onClick={() => run(async () => {
              const res = await call('purchases.reorderDraft', {});
              reload();
              if (!res?.count) throw new Error(t('purchases.noLowStock'));
            }, t('purchases.reorderDone'))}>{t('purchases.reorderLowStock')}</button>
          <button className="btn gold" disabled={locked} title={locked ? t('demo.disabled') : undefined}
            onClick={() => setFormOpen(true)}><Plus size={16} /> {t('purchases.new')}</button></>}
      </PageHead>
      <div className="toolbar filter-bar">
        <SearchInput value={search} onChange={setSearch} placeholder={t('purchases.searchPlaceholder')} />
        <div className="tabs">
          {['all', ...PURCHASE_STATUSES].map((st) => (
            <button key={st} className={statusFilter === st ? 'active' : ''}
              onClick={() => setStatusFilter(st)}>
              {st === 'all' ? t('common.all') : statusLabel(lang, st)}</button>))}
        </div>
        <span className="grow" />
        {!loading && !error && <span className="chip">{t('purchases.shown', { count: purchases.length })}</span>}
        <span className="chip">{t('purchases.supplierDueShown')} <b className="money">{fmtMoney(totalDue)}</b></span>
      </div>
      {!loading && !error && totalDue > 0 && (
        <div className="banner warn" style={{ marginBottom: 14 }}><AlertTriangle size={16} />
          <span>{t('purchases.owedBanner', { amount: fmtMoney(totalDue) })}</span></div>)}
      {loading && <Spinner />}
      {error && <ErrorBox msg={error} onRetry={reload} />}
      {!loading && !error && (purchases.length === 0
        ? <div className="card"><Empty msg={t('purchases.noneYet')} /></div>
        : (
          <div className="table-wrap scroll-table"><table>
            <thead><tr><th>{t('purchases.purchase')}</th><th>{t('suppliers.supplier')}</th><th className="right">{t('common.total')}</th>
              <th className="right">{t('common.paid')}</th><th className="right">{t('common.due')}</th><th></th></tr></thead>
            <tbody>{purchases.map((p) => {
              const totalAmt = Number(v(p, 'totalPaisa', 'total_paisa') ?? 0);
              const paidAmt = Number(v(p, 'paidPaisa', 'paid_paisa') ?? 0);
              return (
                <tr key={p.id}>
                  <td className="nowrap"><b>{formatDateLang(lang, v(p, 'date', 'createdAt', 'created_at'))}</b>
                    <div className="muted small">{statusLabel(lang, v(p, 'status'))}</div></td>
                  <td><div className="row">
                    <span className="avatar" aria-hidden>{initials(String(v(p, 'supplierName', 'supplier_name') ?? '?'))}</span>
                    <span>{v(p, 'supplierName', 'supplier_name') ?? '—'}</span>
                  </div></td>
                  <td className="right money">{fmtMoney(totalAmt)}
                    {Number(v(p, 'receivedTotalPaisa', 'received_total_paisa') ?? 0) !== totalAmt &&
                      <div className="muted small">{t('purchases.receivedValue')}: {fmtMoney(v(p, 'receivedTotalPaisa', 'received_total_paisa'))}</div>}</td>
                  <td className="right money muted">{fmtMoney(paidAmt)}</td>
                  <td className="right">{dueOf(p) > 0
                    ? <span className="badge warn"><span className="pill-dot" /><span className="money">{fmtMoney(dueOf(p))}</span></span>
                    : <span className="badge ok"><span className="pill-dot" />{t('orders.paidInFull')}</span>}</td>
                  <td className="nowrap right">
                    {['draft', 'ordered', 'partial'].includes(String(p.status)) && (can('purchases', 'edit') || locked) && (
                      <button className="btn sm outline" disabled={locked} title={locked ? t('demo.disabled') : undefined}
                        onClick={() => run(async () => {
                          const full = await call('purchases.get', { id: p.id });
                          setReceiveFor(full);
                          setReceiveLines(Object.fromEntries((full.items ?? []).map((it: Row) =>
                            [it.id, String(Math.max(0, Number(it.qty) - Number(it.received_qty ?? it.receivedQty ?? 0)))])));
                        })}><PackageCheck size={14} /> {t('purchases.receive')}</button>)}
                    {p.status === 'draft' && (can('purchases', 'edit') || locked) && (
                      <button className="btn sm outline" disabled={locked} title={locked ? t('demo.disabled') : undefined}
                        onClick={() => run(async () => {
                          await call('purchases.setStatus', { id: p.id, status: 'ordered' }); reload();
                        }, t('purchases.markedOrdered'))}>{t('purchases.markOrdered')}</button>)}
                    {['draft', 'ordered'].includes(String(p.status)) && (can('purchases', 'edit') || locked) && (
                      <button className="btn sm outline" disabled={locked} title={locked ? t('demo.disabled') : undefined}
                        onClick={() => run(async () => {
                          await call('purchases.setStatus', { id: p.id, status: 'cancelled' }); reload();
                        }, t('purchases.cancelledPo'))}>{t('common.cancel')}</button>)}
                    <button className="btn sm outline" onClick={() => setPoPrint(p)}>
                      {t('purchases.printPo')}</button>
                    {(can('purchases', 'create') || locked) && dueOf(p) > 0 && (
                    <button className="btn sm outline" disabled={locked} title={locked ? t('demo.disabled') : undefined}
                      onClick={() => { setPayFor(p); setPayAmount(''); }}>
                      <HandCoins size={14} /> {t('purchases.paySupplier')}</button>)}</td>
                </tr>);
            })}</tbody>
            <tfoot><tr>
              <td colSpan={2}>{t('purchases.shown', { count: purchases.length })}</td>
              <td className="right money">{fmtMoney(purchases.reduce((s, p) => s + Number(v(p, 'totalPaisa', 'total_paisa') ?? 0), 0))}</td>
              <td className="right money">{fmtMoney(purchases.reduce((s, p) => s + Number(v(p, 'paidPaisa', 'paid_paisa') ?? 0), 0))}</td>
              <td className="right money">{fmtMoney(totalDue)}</td>
              <td />
            </tr></tfoot>
          </table></div>
        ))}
      {formOpen && (
        <Modal wide title={t('purchases.new')} onClose={() => setFormOpen(false)}
          footer={<><div className="grow row wrap">
            <span className="chip">{t('common.total')} <b className="money">{fmtMoney(total)}</b></span>
            <span className="chip">{t('orders.dueAfterPayment')} <b className="money">{fmtMoney(Math.max(total - toPaisa(paid), 0))}</b></span>
          </div>
            <button className="btn" onClick={() => setFormOpen(false)}>{t('common.cancel')}</button>
            <button className="btn primary" disabled={busy || locked} title={locked ? t('demo.disabled') : undefined} onClick={create}>{t('purchases.record')}</button></>}>
          {formError && <div className="error-box" style={{ marginBottom: 12 }}>{formError}</div>}
          <h3 className="section-title">{t('suppliers.supplier')}</h3>
          <div className="grid cols2 form-grid">
            <Field label={`${t('suppliers.supplier')} *`}>
              <EntityPicker entity="suppliers" value={supplierId}
                placeholder={t('purchases.selectSupplierPlaceholder')}
                emptyLabel={t('purchases.selectSupplierPlaceholder')}
                subOf={(r) => String(v(r, 'phone') ?? '')}
                onChange={(id) => setSupplierId(id)} /></Field>
            <Field label={t('common.note')}><input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
            <Field label={t('purchases.createMode')}><select value={createMode}
              onChange={(e) => setCreateMode(e.target.value as typeof createMode)}>
              <option value="received">{t('purchases.modeReceived')}</option>
              <option value="ordered">{t('purchases.modeOrdered')}</option>
              <option value="draft">{t('purchases.modeDraft')}</option>
            </select></Field>
            <Field label={t('purchases.expectedAt')}><input type="date" value={expectedAt}
              onChange={(e) => setExpectedAt(e.target.value)} /></Field>
            <Field label={t('purchases.reference')}><input value={reference}
              onChange={(e) => setReference(e.target.value)} /></Field>
          </div>
          {createMode !== 'received' && <div className="banner" style={{ marginTop: 10 }}>
            {t('purchases.draftHint')}</div>}
          <h3 className="section-title" style={{ marginTop: 20 }}>{t('orders.items')}</h3>
          {lines.map((l, i) => (
            <div className="row" key={i} style={{ marginBottom: 9, alignItems: 'flex-end' }}>
              <div className="grow"><label>{t('products.product')}</label>
                <EntityPicker entity="products" value={l.productId}
                  placeholder={t('purchases.selectProduct')} emptyLabel={t('purchases.selectProduct')}
                  labelOf={(r) => `${nameOf(r)}${v(r, 'sku') ? ` (${v(r, 'sku')})` : ''}`}
                  onChange={(id, row) => setLines(lines.map((x, j) => j === i ? { ...x, productId: id,
                    unitCost: row ? String((Number(v(row, 'purchasePricePaisa', 'purchase_price_paisa') ?? 0)) / 100) : x.unitCost } : x))} /></div>
              <div style={{ width: 80 }}><label>{t('common.qty')}</label><input type="text" inputMode="numeric" value={l.qty}
                onChange={(e) => setLines(lines.map((x, j) => j === i ? { ...x, qty: e.target.value } : x))} /></div>
              <div style={{ width: 140 }}><label>{t('purchases.unitCost')} ৳</label><input type="text" inputMode="decimal" value={l.unitCost}
                onChange={(e) => setLines(lines.map((x, j) => j === i ? { ...x, unitCost: e.target.value } : x))} /></div>
              <div style={{ width: 120 }} className="right"><label>{t('orders.lineTotal')}</label>
                <div className="money" style={{ padding: '8px 0', fontWeight: 700 }}>{fmtMoney(toPaisa(l.unitCost) * (parseQty(l.qty) || 0))}</div></div>
              <button className="icon-btn ghost" aria-label={t('common.removeLine')} disabled={lines.length === 1}
                onClick={() => setLines(lines.filter((_, j) => j !== i))}><X size={16} /></button>
            </div>
          ))}
          <button className="btn sm outline" onClick={() => setLines([...lines, { productId: '', qty: '1', unitCost: '' }])}>
            <Plus size={14} /> {t('orders.addItem')}</button>
          <h3 className="section-title" style={{ marginTop: 20 }}>{t('payments.payment')}</h3>
          <div className="grid cols2 form-grid">
            <Field label={`${t('purchases.paidNow')} ৳`}><input type="text" inputMode="decimal" value={paid}
              disabled={createMode !== 'received'}
              onChange={(e) => setPaid(e.target.value)} /></Field>
            <Field label={t('orders.paymentMethod')}><select value={method} onChange={(e) => setMethod(e.target.value)}>
              {METHOD_VALUES.map((m) => <option key={m} value={m}>{methodLabel(lang, m)}</option>)}</select></Field>
          </div>
        </Modal>
      )}
      {receiveFor && (
        <Modal wide title={t('purchases.receiveTitle')} onClose={() => setReceiveFor(null)}
          footer={<><button className="btn" onClick={() => setReceiveFor(null)}>{t('common.cancel')}</button>
            <button className="btn primary" disabled={busy || locked} title={locked ? t('demo.disabled') : undefined}
              onClick={() => run(async () => {
                await call('purchases.receive', { id: receiveFor.id,
                  items: (receiveFor.items ?? []).map((it: Row) => ({
                    itemId: it.id, qty: parseQty(receiveLines[it.id] ?? '0') }))
                    .filter((x: Row) => x.qty > 0) });
                setReceiveFor(null); reload();
              }, t('purchases.received'))}>{t('purchases.receive')}</button></>}>
          <div className="table-wrap scroll-table" tabIndex={0}><table>
            <thead><tr><th>{t('products.product')}</th><th className="right">{t('purchases.ordered')}</th>
              <th className="right">{t('purchases.receivedSoFar')}</th><th className="right">{t('purchases.receiveNow')}</th></tr></thead>
            <tbody>{(receiveFor.items ?? []).map((it: Row) => (
              <tr key={it.id}><td>{it.product_name ?? it.productName ?? it.name ?? '—'}</td>
                <td className="right">{fmtNum(it.qty)}</td>
                <td className="right">{it.received_qty ?? it.receivedQty ?? 0}</td>
                <td className="right" style={{ width: 110 }}>
                  <input type="text" inputMode="numeric" value={receiveLines[it.id] ?? ''}
                    onChange={(e) => setReceiveLines({ ...receiveLines, [it.id]: e.target.value })} /></td></tr>))}
            </tbody></table></div>
          <p className="muted small">{t('purchases.receiveHint')}</p>
        </Modal>
      )}
      {poPrint && <PrintModal title={t('purchases.printPo')}
        params={{ kind: 'a4-purchase-order', purchaseId: poPrint.id }}
        onClose={() => setPoPrint(null)} />}
      {payFor && (
        <Modal title={t('purchases.payTitle', { no: v(payFor, 'supplierName', 'supplier_name') ?? formatDateLang(lang, v(payFor, 'date', 'createdAt', 'created_at')) })} onClose={() => setPayFor(null)}
          footer={<><button className="btn" onClick={() => setPayFor(null)}>{t('common.cancel')}</button>
            <button className="btn primary" disabled={busy || !payAmount || locked} title={locked ? t('demo.disabled') : undefined} onClick={() => run(async () => {
              await call('purchases.pay', {
                id: payFor.id, purchaseId: payFor.id,
                amountPaisa: toPaisa(payAmount), method: payMethod,
                note: t('purchases.paymentNote', { id: v(payFor, 'supplierName', 'supplier_name') ?? formatDateLang(lang, v(payFor, 'date', 'createdAt', 'created_at')) }),
              });
              setPayFor(null); reload();
            }, t('purchases.paymentRecorded'))}>{t('payments.record')}</button></>}>
          <div className="kv">
            <span className="kv-k">{t('purchases.total')}</span>
            <span className="kv-v money">{fmtMoney(v(payFor, 'totalPaisa', 'total_paisa'))}</span>
            <span className="kv-k">{t('purchases.alreadyPaid')}</span>
            <span className="kv-v money">{fmtMoney(v(payFor, 'paidPaisa', 'paid_paisa'))}</span>
            <span className="kv-k">{t('purchases.outstandingDue')}</span>
            <span className="kv-v money kv-total">{fmtMoney(dueOf(payFor))}</span>
          </div>
          <div className="divider" />
          <div className="grid cols2 form-grid">
            <Field label={`${t('common.amount')} ৳`}><input type="text" inputMode="decimal" value={payAmount}
              onChange={(e) => setPayAmount(e.target.value)} /></Field>
            <Field label={t('common.method')}><select value={payMethod} onChange={(e) => setPayMethod(e.target.value)}>
              {METHOD_VALUES.map((m) => <option key={m} value={m}>{methodLabel(lang, m)}</option>)}</select></Field>
          </div>
        </Modal>
      )}
    </div>
  );
}

/* ---------------- Couriers ---------------- */
export function Couriers() {
  const { t, lang } = useI18n();
  const { can, demo, readOnly } = useApp();
  const locked = demo || readOnly;
  const { run, busy } = useAction();
  const [tab, setTab] = useState<'shipments' | 'settlements' | 'companies'>('shipments');
  const shipments = useLoad(() => call('courierShipments.list', { limit: 300 }), [tab]);
  const settlements = useLoad(() => call('settlements.list', { limit: 200 }), [tab]);
  const [settleOpen, setSettleOpen] = useState(false);
  const [courierId, setCourierId] = useState('');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('bank');
  const [note, setNote] = useState('');
  const [picked, setPicked] = useState<Set<any>>(new Set());

  const shipRows = asRows(shipments.data);
  const pendingCod = shipRows
    .filter((s) => !/settled|collected/i.test(String(v(s, 'collectionStatus', 'settlementStatus', 'status') ?? '')))
    .reduce((sum, s) => sum + Number(v(s, 'codPaisa', 'cod_paisa', 'codAmountPaisa', 'cod_amount_paisa') ?? 0), 0);
  const unsettled = shipRows.filter((s) =>
    String(v(s, 'courierId', 'courier_id') ?? '') === courierId &&
    !/settled/i.test(String(v(s, 'settlementStatus', 'status') ?? '')));

  return (
    <div>
      <PageHead eyebrow={t('couriers.eyebrow')} title={t('couriers.title')} sub={t('couriers.sub')}>
        {(can('couriers', 'create') || locked) && (
          <button className="btn gold" disabled={locked} title={locked ? t('demo.disabled') : undefined}
            onClick={() => { setSettleOpen(true); setPicked(new Set()); }}>
            <Plus size={16} /> {t('couriers.recordSettlement')}</button>)}
      </PageHead>
      <div className="kpis kpis-4" style={{ marginBottom: 16 }}>
        <div className="kpi"><div className="ic warn"><Clock size={19} /></div>
          <div className="val money">{fmtMoney(pendingCod)}</div><div className="lbl">{t('dashboard.codPending')}</div>
          <div className="stat-delta">{t('couriers.codPendingHint')}</div></div>
        <div className="kpi"><div className="ic info"><Truck size={19} /></div>
          <div className="val num">{fmtNum(shipRows.length)}</div><div className="lbl">{t('couriers.shipmentsShown')}</div>
          <div className="stat-delta">{t('couriers.shipmentsTab')}</div></div>
        <div className="kpi"><div className="ic"><PackageCheck size={19} /></div>
          <div className="val num">{fmtNum(shipRows.filter((s) => /delivered/i.test(String(s.status ?? ''))).length)}</div>
          <div className="lbl">{t('status.delivered')}</div>
          <div className="stat-delta">{t('couriers.settlementsTab')}</div></div>
        <div className="kpi"><div className="ic danger"><RotateCcw size={19} /></div>
          <div className="val num">{fmtNum(shipRows.filter((s) => /returned|failed/i.test(String(s.status ?? ''))).length)}</div>
          <div className="lbl">{t('couriers.returnedFailed')}</div>
          <div className="stat-delta">{t('status.returned')}</div></div>
      </div>
      <div className="toolbar filter-bar"><div className="tabs">
        {(['shipments', 'settlements', 'companies'] as const).map((x) => (
          <button key={x} className={tab === x ? 'active' : ''} onClick={() => setTab(x)}>
            {x === 'companies' ? t('couriers.companiesTab')
              : x === 'shipments' ? t('couriers.shipmentsTab') : t('couriers.settlementsTab')}</button>))}
      </div></div>

      {tab === 'companies' && (
        <CrudPage entity="couriers" module="couriers" hideHead title={t('couriers.companiesTab')}
          singular={t('couriers.courier')} sub={t('couriers.companiesSub')}
          columns={[
            { label: t('couriers.courier'), render: (c) => (
              <div className="row"><span className="avatar" aria-hidden>{initials(nameOf(c))}</span>
                <div><b>{nameOf(c)}</b><div className="muted small">{v(c, 'phone') ?? ''}</div></div></div>) },
            { label: t('common.address'), render: (c) => <span className="muted">{v(c, 'address') ?? '—'}</span> },
            { label: t('couriers.pendingCod'), right: true, render: (c) => {
              const pending = Number(v(c, 'pendingCodPaisa', 'receivablePaisa', 'pendingPaisa') ?? 0);
              return pending > 0
                ? <span className="badge warn"><span className="pill-dot" /><span className="money">{fmtMoney(pending)}</span></span>
                : <span className="money muted">{fmtMoney(pending)}</span>;
            } },
            { label: t('common.notes'), render: (c) => <span className="muted">{c.notes ?? '—'}</span> },
          ]}
          fields={[
            { key: 'name', label: t('couriers.name'), required: true, placeholder: t('couriers.namePlaceholder') },
            { key: 'phone', label: t('common.phone') },
            { key: 'address', label: t('common.address') },
            { key: 'notes', label: t('common.notes'), type: 'textarea' },
          ]} />
      )}

      {tab === 'shipments' && (
        shipments.loading ? <Spinner /> : shipments.error
          ? <ErrorBox msg={shipments.error} onRetry={shipments.reload} />
          : shipRows.length === 0
            ? <div className="card"><Empty msg={t('couriers.noShipments')} /></div>
            : (
              <div className="table-wrap scroll-table"><table>
                <thead><tr><th>{t('couriers.tracking')}</th><th>{t('orders.order')}</th><th>{t('couriers.courier')}</th><th>{t('common.status')}</th>
                  <th className="right">{t('orders.cod')}</th><th className="right">{t('couriers.charge')}</th><th>{t('couriers.settlement')}</th><th></th></tr></thead>
                <tbody>{shipRows.map((s) => (
                  <tr key={s.id}>
                    <td className="nowrap"><b>{v(s, 'trackingId', 'tracking_id') ?? v(s, 'internalTrackingId', 'internal_tracking_id') ?? '—'}</b>
                      {v(s, 'trackingId', 'tracking_id') && v(s, 'internalTrackingId', 'internal_tracking_id')
                        && String(v(s, 'trackingId', 'tracking_id')) !== String(v(s, 'internalTrackingId', 'internal_tracking_id'))
                        && <div className="muted small">{t('orders.internalTrackingId')}: {v(s, 'internalTrackingId', 'internal_tracking_id')}</div>}
                      <div className="muted small">{formatDateLang(lang, v(s, 'createdAt', 'created_at', 'date'))}</div></td>
                    <td className="num nowrap"><b>#{v(s, 'orderCode', 'order_code', 'code') ?? '—'}</b></td>
                    <td><div className="row">
                      <span className="avatar" aria-hidden>{initials(String(v(s, 'courierName', 'courier_name') ?? '?'))}</span>
                      <span>{v(s, 'courierName', 'courier_name') ?? '—'}</span></div></td>
                    <td>{can('couriers', 'edit') || locked
                      ? <select value={String(s.status ?? 'pending')} data-status={String(s.status ?? 'pending')} style={{ width: 'auto' }} aria-label={t('couriers.shipmentStatus')}
                          disabled={locked} title={locked ? t('demo.disabled') : undefined}
                          onChange={(e) => run(async () => {
                            await call('courierShipments.update', { id: s.id, data: { status: e.target.value } });
                            shipments.reload();
                          }, t('couriers.shipmentUpdated'))}>
                          {['pending', 'shipped', 'in_transit', 'delivered', 'returned', 'failed'].map((x) =>
                            <option key={x} value={x}>{statusLabel(lang, x)}</option>)}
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
            ? <div className="card"><Empty msg={t('couriers.noSettlements')} /></div>
            : (
              <div className="table-wrap scroll-table"><table>
                <thead><tr><th>{t('common.date')}</th><th>{t('couriers.courier')}</th><th>{t('common.method')}</th><th>{t('common.note')}</th><th className="right">{t('couriers.amountReceived')}</th></tr></thead>
                <tbody>{asRows(settlements.data).map((s) => (
                  <tr key={s.id}>
                    <td className="nowrap">{formatDateLang(lang, v(s, 'createdAt', 'created_at', 'date'))}</td>
                    <td><div className="row">
                      <span className="avatar" aria-hidden>{initials(String(v(s, 'courierName', 'courier_name') ?? '?'))}</span>
                      <span>{v(s, 'courierName', 'courier_name') ?? '—'}</span></div></td>
                    <td><MethodBadge lang={lang} method={v(s, 'method')} /></td>
                    <td className="muted">{humanNote(lang, s.note)}</td>
                    <td className="right money"><b>{fmtMoney(v(s, 'amountPaisa', 'amount_paisa'))}</b></td>
                  </tr>))}
                </tbody>
              </table></div>
            )
      )}

      {settleOpen && (
        <Modal wide title={t('couriers.settleTitle')} onClose={() => setSettleOpen(false)}
          footer={<><button className="btn" onClick={() => setSettleOpen(false)}>{t('common.cancel')}</button>
            <button className="btn primary" disabled={busy || !courierId || !amount || locked} title={locked ? t('demo.disabled') : undefined} onClick={() => run(async () => {
              await call('settlements.create', {
                courierId, amountPaisa: toPaisa(amount), method,
                shipmentIds: [...picked], note,
              });
              setSettleOpen(false); shipments.reload(); settlements.reload();
            }, t('couriers.settlementRecorded'))}>{t('couriers.recordSettlement')}</button></>}>
          <div className="banner" style={{ marginBottom: 14 }}><CheckCircle2 size={16} />
            <span>{t('couriers.settleBanner')}</span></div>
          <div className="grid cols3 form-grid">
            <Field label={`${t('couriers.courier')} *`}>
              <EntityPicker entity="couriers" value={courierId}
                placeholder={t('couriers.selectCourier')} emptyLabel={t('couriers.selectCourier')}
                subOf={(r) => String(v(r, 'phone') ?? '')}
                onChange={(id) => { setCourierId(id); setPicked(new Set()); }} /></Field>
            <Field label={`${t('couriers.amountReceived')} ৳ *`}><input type="text" inputMode="decimal" value={amount}
              onChange={(e) => setAmount(e.target.value)} /></Field>
            <Field label={t('common.method')}><select value={method} onChange={(e) => setMethod(e.target.value)}>
              {METHOD_VALUES.map((m) => <option key={m} value={m}>{methodLabel(lang, m)}</option>)}</select></Field>
          </div>
          <div style={{ marginTop: 12 }}><Field label={t('common.note')}>
            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('couriers.settleNotePlaceholder')} /></Field></div>
          {courierId && (
            <>
              <h3 className="section-title" style={{ marginTop: 20 }}>{t('couriers.unsettledForCourier')}</h3>
              {unsettled.length === 0 ? <Empty msg={t('couriers.noUnsettled')} /> : (
                <div className="table-wrap scroll-table"><table style={{ minWidth: 0 }}><thead><tr><th></th><th>{t('couriers.tracking')}</th><th>{t('orders.order')}</th><th>{t('common.status')}</th><th className="right">{t('orders.cod')}</th></tr></thead>
                  <tbody>{unsettled.map((s) => (
                    <tr key={s.id}>
                      <td><input type="checkbox" style={{ width: 'auto' }} checked={picked.has(s.id)}
                        onChange={() => setPicked((p) => { const n = new Set(p); n.has(s.id) ? n.delete(s.id) : n.add(s.id); return n; })} /></td>
                      <td className="nowrap">{v(s, 'trackingId', 'tracking_id') ?? v(s, 'internalTrackingId', 'internal_tracking_id') ?? '—'}</td>
                      <td className="nowrap"><b>#{v(s, 'orderCode', 'order_code', 'code') ?? '—'}</b></td>
                      <td><StatusBadge status={s.status} /></td>
                      <td className="right money"><b>{fmtMoney(v(s, 'codPaisa', 'cod_paisa', 'codAmountPaisa'))}</b></td>
                    </tr>))}
                  </tbody></table></div>)}
              {picked.size > 0 && (
                <div className="banner ok" style={{ marginTop: 12 }}><CheckCircle2 size={16} />
                  <span>{t('couriers.selectedCod', { count: picked.size,
                    amount: fmtMoney(unsettled.filter((s) => picked.has(s.id))
                      .reduce((sum, s) => sum + Number(v(s, 'codPaisa', 'cod_paisa', 'codAmountPaisa', 'cod_amount_paisa') ?? 0), 0)) })}</span></div>)}
            </>
          )}
        </Modal>
      )}
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, Barcode, Check, Copy, MessageCircle, Minus, Plus,
  Printer, ScanBarcode, Trash2, X,
} from 'lucide-react';
import { call } from '../api';
import {
  Empty, ErrorBox, Field, Modal, PageHead, Spinner, useAction, useLoad, useUi,
} from '../components/ui';
import { CrudPage } from '../components/crud';
import { EntityPicker } from '../components/picker';
import { useApp } from '../context';
import { formatDateLang, useI18n, type TranslationKey } from '../i18n';
import { METHOD_VALUES, methodLabel } from './Finance';
import type { Row } from '../types';
import {
  asRows, fmtMoney, fmtNum, nameOf, parseQty, toPaisa, toTaka, todayISO, v,
} from '../utils';
import './wave2.css';

export const CHANNELS = [
  'facebook', 'whatsapp', 'instagram', 'phone', 'website', 'shop', 'pos', 'other',
] as const;
export const channelLabelKey = (channel: string): TranslationKey =>
  (`channel.${CHANNELS.includes(channel as never) ? channel : 'other'}`) as TranslationKey;

/** Generic print preview for any print.render kind/params (statement,
 *  pick list, dispatch, Z-report, PO, receipt). */
export function PrintModal({ title, params, onClose }: {
  title: string; params: Row; onClose: () => void;
}) {
  const { t, lang } = useI18n();
  const { data, error, loading } = useLoad(
    () => call('print.render', { ...params, lang }),
    [JSON.stringify(params), lang]);
  const frame = useRef<HTMLIFrameElement>(null);
  const html = typeof data === 'string' ? data : data?.html;
  return (
    <Modal wide title={title} onClose={onClose}
      footer={<>
        <button className="btn" onClick={onClose}>{t('common.close')}</button>
        <button className="btn gold" disabled={!html}
          onClick={() => { frame.current?.contentWindow?.focus(); frame.current?.contentWindow?.print(); }}>
          <Printer size={16} /> {t('common.print')}</button>
      </>}>
      {loading && <Spinner />}
      {error && <ErrorBox msg={error} />}
      {html && <iframe ref={frame} className="print-frame"
        title={t('orders.printPreviewLabel')} srcDoc={html} />}
    </Modal>
  );
}

/** Copy-only message menu: renders a template server-side, copies the
 *  text, optionally offers a wa.me link. Never claims anything was sent. */
export function CopyMessageButton({ orderId, customerId }: {
  orderId?: string; customerId?: string;
}) {
  const { t, lang } = useI18n();
  const { toast } = useUi();
  const { run } = useAction();
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<Row | null>(null);
  const kinds: [string, TranslationKey][] = [
    ['order_confirm', 'msg.orderConfirm'], ['dispatched', 'msg.dispatched'],
    ['delivered', 'msg.delivered'], ['due_reminder', 'msg.dueReminder'],
  ];
  const render = (kind: string) => run(async () => {
    const res = await call('templates.render', { kind, lang, orderId, customerId });
    setPreview(res);
  });
  return (
    <>
      <button className="btn sm outline" onClick={() => setOpen(true)}>
        <MessageCircle size={15} /> {t('orders.copyMessage')}</button>
      {open && (
        <Modal title={t('orders.copyMessage')} onClose={() => { setOpen(false); setPreview(null); }}
          footer={<button className="btn" onClick={() => { setOpen(false); setPreview(null); }}>
            {t('common.close')}</button>}>
          <div className="row wrap" style={{ marginBottom: 12 }}>
            {kinds.map(([kind, labelKey]) => (
              <button key={kind} className="btn sm outline" onClick={() => render(kind)}>
                {t(labelKey)}</button>))}
          </div>
          {preview && (<>
            <textarea readOnly value={String(preview.text ?? '')}
              style={{ minHeight: 110, width: '100%' }} />
            <div className="row wrap" style={{ marginTop: 10 }}>
              <button className="btn primary sm" onClick={async () => {
                await navigator.clipboard?.writeText(String(preview.text ?? ''));
                toast(t('orders.messageCopied'));
              }}><Copy size={15} /> {t('orders.copyMessage')}</button>
              {preview.waLink && (
                <a className="btn outline sm" href={String(preview.waLink)}
                  target="_blank" rel="noreferrer">
                  <MessageCircle size={15} /> {t('orders.openWhatsApp')}</a>)}
            </div>
          </>)}
        </Modal>)}
    </>
  );
}

export function RiskBadge({ risk, flag }: { risk?: Row | null; flag?: string }) {
  const { t } = useI18n();
  const f = String(flag ?? risk?.riskFlag ?? 'none');
  if (f === 'blacklisted') {
    return <span className="badge danger"><span className="pill-dot" />
      <AlertTriangle size={12} /> {t('risk.blacklisted')}</span>;
  }
  if (risk && Number(risk.finished ?? 0) > 0 && Number(risk.returned ?? 0) > 0) {
    const tone = Number(risk.returnPct ?? 0) >= 50 ? 'danger' : 'warn';
    return <span className={`badge ${tone}`}><span className="pill-dot" />
      {t('risk.badge', { returned: fmtNum(risk.returned),
        finished: fmtNum(risk.finished), pct: fmtNum(risk.returnPct ?? 0) })}</span>;
  }
  if (f === 'watch') {
    return <span className="badge warn"><span className="pill-dot" />{t('risk.watch')}</span>;
  }
  return null;
}

/* ---------------- POS / quick sale ---------------- */
interface CartLine {
  productId: string; name: string; sku: string; qty: number;
  unitPricePaisa: number; stock: number;
  retailPaisa: number; wholesalePaisa: number;
}
interface PayLine { method: string; amount: string }

export function Pos() {
  const { t, lang } = useI18n();
  const { can, demo, readOnly } = useApp();
  const locked = demo || readOnly;
  const { toast, confirm } = useUi();
  const { run, busy } = useAction();
  const scanRef = useRef<HTMLInputElement>(null);
  const [scan, setScan] = useState('');
  const [miss, setMiss] = useState(false);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [customerId, setCustomerId] = useState('');
  const [customerCategory, setCustomerCategory] = useState('regular');
  const [discount, setDiscount] = useState('');
  const [couponCode, setCouponCode] = useState('');
  const [coupon, setCoupon] = useState<Row | null>(null);
  const [payments, setPayments] = useState<PayLine[]>([{ method: 'cash', amount: '' }]);
  const [tendered, setTendered] = useState('');
  const [receipt, setReceipt] = useState<Row | null>(null);
  const [overrideReason, setOverrideReason] = useState('');
  const [overrideNeeded, setOverrideNeeded] = useState('');

  useEffect(() => { scanRef.current?.focus(); }, []);

  const subtotal = cart.reduce((s, l) => s + l.qty * l.unitPricePaisa, 0);
  const manualDiscount = toPaisa(discount);
  const couponDiscount = coupon?.valid ? Number(coupon.discountPaisa ?? 0) : 0;
  const total = Math.max(0, subtotal - manualDiscount - couponDiscount);
  const paid = payments.reduce((s, p) => s + toPaisa(p.amount), 0);
  const cashPaid = payments.filter((p) => p.method === 'cash')
    .reduce((s, p) => s + toPaisa(p.amount), 0);
  const change = Math.max(0, toPaisa(tendered) - cashPaid);

  const priceFor = (p: Row) => {
    const wholesale = Number(v(p, 'wholesalePricePaisa', 'wholesale_price_paisa') ?? 0);
    const selling = Number(v(p, 'sellingPricePaisa', 'selling_price_paisa') ?? 0);
    const retail = Number(v(p, 'retailPricePaisa', 'retail_price_paisa') ?? 0);
    return customerCategory === 'wholesale' && wholesale > 0 ? wholesale
      : selling > 0 ? selling : retail;
  };
  const addProduct = (p: Row) => {
    const productId = String(p.id);
    const stock = Number(v(p, 'availableStock', 'currentStock', 'current_stock') ?? 0);
    setCart((lines) => {
      const existing = lines.find((l) => l.productId === productId);
      if (existing) {
        return lines.map((l) => l.productId === productId
          ? { ...l, qty: l.qty + 1, stock } : l);
      }
      const selling = Number(v(p, 'sellingPricePaisa', 'selling_price_paisa') ?? 0);
      const retail = Number(v(p, 'retailPricePaisa', 'retail_price_paisa') ?? 0);
      return [...lines, { productId, name: nameOf(p),
        sku: String(v(p, 'sku', 'barcode') ?? ''), qty: 1,
        unitPricePaisa: priceFor(p), stock,
        retailPaisa: selling > 0 ? selling : retail,
        wholesalePaisa: Number(v(p, 'wholesalePricePaisa', 'wholesale_price_paisa') ?? 0) }];
    });
    toast(t('pos.added', { name: nameOf(p) }));
  };
  const doScan = async () => {
    const code = scan.trim();
    if (!code) return;
    setScan('');
    try {
      const res = await call('pos.lookup', { code });
      if (res?.found && res.product) {
        setMiss(false);
        addProduct(res.product);
      } else {
        setMiss(true);
        toast(t('pos.notFound', { code }), 'error');
        setTimeout(() => setMiss(false), 1600);
      }
    } catch (e: any) {
      toast(e?.message || t('pos.notFound', { code }), 'error');
    } finally {
      scanRef.current?.focus();
    }
  };
  const applyCoupon = () => run(async () => {
    const res = await call('coupons.validate', {
      code: couponCode, basisPaisa: Math.max(0, subtotal - manualDiscount) });
    setCoupon(res);
    if (res?.valid) {
      toast(t('pos.couponApplied', { code: res.code, amount: fmtMoney(res.discountPaisa) }));
    } else {
      toast(String(res?.reason ?? t('pos.notFound', { code: couponCode })), 'error');
    }
  });
  const reset = () => {
    setCart([]); setDiscount(''); setCouponCode(''); setCoupon(null);
    setPayments([{ method: 'cash', amount: '' }]); setTendered('');
    setOverrideReason(''); setOverrideNeeded('');
    scanRef.current?.focus();
  };
  const complete = async (printAfter: boolean) => {
    if (!cart.length || locked) return;
    const payLines = payments.filter((p) => toPaisa(p.amount) > 0);
    if (paid !== total) {
      toast(`${t('pos.remaining')}: ${fmtMoney(total - paid)}`, 'error');
      return;
    }
    try {
      const order = await call('pos.complete', {
        items: cart.map((l) => ({ productId: l.productId, qty: l.qty,
          unitPricePaisa: l.unitPricePaisa })),
        customerId: customerId || undefined,
        discountPaisa: manualDiscount,
        couponCode: coupon?.valid ? couponCode : undefined,
        payments: payLines.map((p) => ({ method: p.method, amountPaisa: toPaisa(p.amount) })),
        tenderedPaisa: tendered ? toPaisa(tendered) : undefined,
        creditOverrideReason: overrideReason || undefined,
      });
      toast(t('pos.saleDone', { code: String(order.code ?? '') }));
      if (printAfter) setReceipt(order);
      reset();
    } catch (e: any) {
      if (['CREDIT_LIMIT_WARNING', 'CREDIT_LIMIT_BLOCKED', 'CUSTOMER_BLACKLISTED']
        .includes(String(e?.code ?? ''))) {
        setOverrideNeeded(e.message);
      }
      toast(e?.message || t('common.actionFailed'), 'error');
    }
  };

  return (
    <div>
      <PageHead eyebrow={t('nav.group.sales')} title={t('pos.title')} sub={t('pos.sub')}>
        <button className="btn outline" disabled={!cart.length}
          onClick={async () => {
            if (await confirm(t('pos.clearCart'), t('pos.cartEmpty'))) reset();
          }}>{t('pos.clearCart')}</button>
      </PageHead>
      {locked && <div className="banner warn" style={{ marginBottom: 14 }}>
        <AlertTriangle size={16} /><span>{t('demo.disabled')}</span></div>}
      <div className="pos-grid motion-stagger">
        <div className="card">
          <Field label={t('pos.scanPlaceholder')} hint={t('pos.scanHint')}>
            <input ref={scanRef} className={`pos-scan${miss ? ' miss' : ''}`}
              value={scan} autoFocus placeholder={t('pos.scanPlaceholder')}
              onChange={(e) => setScan(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); doScan(); } }} />
          </Field>
          <div style={{ marginTop: 12 }}>
            <label>{t('pos.searchProduct')}</label>
            <EntityPicker entity="products" value="" placeholder={t('pos.searchProduct')}
              emptyLabel={t('orders.noProduct')}
              labelOf={(p) => `${nameOf(p)}${v(p, 'sku') ? ` (${v(p, 'sku')})` : ''}`}
              subOf={(p) => t('pos.stockLeft', {
                count: fmtNum(v(p, 'currentStock', 'current_stock') ?? 0) })}
              onChange={(_id, row) => { if (row) addProduct(row); }} />
          </div>
          <h3 className="section-title" style={{ marginTop: 18 }}>
            <ScanBarcode size={16} /> {t('pos.cart')}</h3>
          {cart.length === 0
            ? <Empty icon={<Barcode size={30} />} msg={t('pos.cartEmpty')} />
            : <div className="pos-cart-list">{cart.map((l) => (
              <div className="pos-line motion-row-in" key={l.productId}>
                <div className="nm">{l.name}
                  <div className="muted small">
                    {l.sku} · {l.stock > 0
                      ? t('pos.stockLeft', { count: fmtNum(l.stock) })
                      : t('pos.outOfStock')} · {fmtMoney(l.unitPricePaisa)}</div>
                </div>
                <span className="pos-qty">
                  <button className="icon-btn ghost" aria-label="-"
                    onClick={() => setCart(cart.map((x) => x.productId === l.productId
                      ? { ...x, qty: Math.max(1, x.qty - 1) } : x))}><Minus size={15} /></button>
                  <input type="text" inputMode="numeric" value={l.qty}
                    onChange={(e) => setCart(cart.map((x) => x.productId === l.productId
                      ? { ...x, qty: Math.max(1, parseQty(e.target.value) || 1) } : x))} />
                  <button className="icon-btn ghost" aria-label="+"
                    onClick={() => setCart(cart.map((x) => x.productId === l.productId
                      ? { ...x, qty: x.qty + 1 } : x))}><Plus size={15} /></button>
                </span>
                <b className="money nowrap">{fmtMoney(l.qty * l.unitPricePaisa)}</b>
                <button className="icon-btn ghost" aria-label={t('common.removeLine')}
                  onClick={() => setCart(cart.filter((x) => x.productId !== l.productId))}>
                  <Trash2 size={16} /></button>
              </div>))}</div>}
        </div>
        <div className="card">
          <Field label={t('pos.customerOptional')}>
            <EntityPicker entity="customers" value={customerId}
              placeholder={t('pos.walkIn')} emptyLabel={t('pos.walkIn')}
              onChange={(id, row) => {
                setCustomerId(id);
                const cat = String(v(row, 'category') ?? 'regular').toLowerCase();
                setCustomerCategory(cat);
                // Reprice the existing cart for the customer's tier.
                setCart((lines) => lines.map((l) => ({ ...l,
                  unitPricePaisa: cat === 'wholesale' && l.wholesalePaisa > 0
                    ? l.wholesalePaisa : l.retailPaisa })));
                setCoupon(null);
              }} />
          </Field>
          {customerCategory === 'wholesale' && (
            <div className="banner" style={{ margin: '10px 0' }}>
              <span>{t('orders.priceTierWholesale')}</span></div>)}
          <div className="grid cols2 form-grid" style={{ marginTop: 12 }}>
            <Field label={t('pos.discount')}>
              <input type="text" inputMode="decimal" value={discount}
                onChange={(e) => { setDiscount(e.target.value); setCoupon(null); }} /></Field>
            <Field label={t('pos.coupon')}>
              <div className="row">
                <input value={couponCode} onChange={(e) => setCouponCode(e.target.value)}
                  style={{ flex: 1, minWidth: 0 }} />
                <button className="btn sm outline" disabled={!couponCode.trim() || busy}
                  onClick={applyCoupon}>{t('pos.applyCoupon')}</button>
              </div>
            </Field>
          </div>
          <div className="kv" style={{ marginTop: 12 }}>
            <span className="kv-k">{t('common.subtotal')}</span>
            <span className="kv-v money">{fmtMoney(subtotal)}</span>
            {manualDiscount > 0 && <><span className="kv-k">{t('common.discount')}</span>
              <span className="kv-v money">−{fmtMoney(manualDiscount)}</span></>}
            {couponDiscount > 0 && <><span className="kv-k">{t('pos.coupon')}</span>
              <span className="kv-v money">−{fmtMoney(couponDiscount)}</span></>}
            <span className="kv-k">{t('common.total')}</span>
            <span className="kv-v money pos-total">{fmtMoney(total)}</span>
          </div>
          <h3 className="section-title" style={{ marginTop: 16 }}>{t('pos.payment')}</h3>
          <p className="muted small">{t('pos.splitHint')}</p>
          {payments.map((p, i) => (
            <div className="pos-pay-row" key={i}>
              <Field label={t('orders.paymentMethod')}>
                <select value={p.method} onChange={(e) => setPayments(
                  payments.map((x, j) => j === i ? { ...x, method: e.target.value } : x))}>
                  {METHOD_VALUES.map((m) => (
                    <option key={m} value={m}>{methodLabel(lang, m)}</option>))}
                </select></Field>
              <Field label={`${t('common.amount')} ৳`}>
                <input type="text" inputMode="decimal" value={p.amount}
                  placeholder={i === 0 ? String(toTaka(total)) : ''}
                  onChange={(e) => setPayments(
                    payments.map((x, j) => j === i ? { ...x, amount: e.target.value } : x))} />
              </Field>
              <button className="icon-btn ghost" aria-label={t('common.removeLine')}
                disabled={payments.length === 1}
                onClick={() => setPayments(payments.filter((_, j) => j !== i))}>
                <X size={16} /></button>
            </div>))}
          {payments.length < 4 && (
            <button className="btn sm outline" onClick={() =>
              setPayments([...payments, { method: 'bkash', amount: '' }])}>
              <Plus size={14} /> {t('pos.addPayment')}</button>)}
          <div className="grid cols2 form-grid" style={{ marginTop: 12 }}>
            <Field label={t('pos.tendered')}>
              <input type="text" inputMode="decimal" value={tendered}
                onChange={(e) => setTendered(e.target.value)} /></Field>
            <Field label={t('pos.change')}>
              <div className="money" style={{ padding: '9px 0', fontWeight: 800 }}>
                {fmtMoney(change)}</div></Field>
          </div>
          <div className="kv">
            <span className="kv-k">{t('pos.paidTotal')}</span>
            <span className="kv-v money">{fmtMoney(paid)}</span>
            <span className="kv-k">{t('pos.remaining')}</span>
            <span className="kv-v money"><b>{fmtMoney(total - paid)}</b></span>
          </div>
          {overrideNeeded && (
            <div className="banner warn" style={{ margin: '10px 0' }}>
              <AlertTriangle size={16} /><span>{overrideNeeded}</span></div>)}
          {overrideNeeded && (
            <Field label={t('orders.creditOverride')} hint={t('orders.creditOverrideHint')}>
              <input value={overrideReason}
                onChange={(e) => setOverrideReason(e.target.value)} /></Field>)}
          <div className="row wrap pos-actions" style={{ marginTop: 14 }}>
            <button className="btn primary grow" disabled={busy || locked || !cart.length || !can('orders', 'create')}
              title={locked ? t('demo.disabled') : undefined}
              onClick={() => complete(false)}>{t('pos.complete')}</button>
            <button className="btn gold grow" disabled={busy || locked || !cart.length || !can('orders', 'create')}
              title={locked ? t('demo.disabled') : undefined}
              onClick={() => complete(true)}>
              <Printer size={16} /> {t('pos.completePrint')}</button>
          </div>
        </div>
      </div>
      {receipt && (
        <PrintModal title={`${t('pos.receipt')} ${String(receipt.code ?? '')}`}
          params={{ kind: 'thermal', orderId: receipt.id }}
          onClose={() => setReceipt(null)} />)}
    </div>
  );
}

/* ---------------- Follow-ups ---------------- */
export function Followups() {
  const { t, lang } = useI18n();
  const { can, demo, readOnly } = useApp();
  const locked = demo || readOnly;
  const { run, busy } = useAction();
  const [formOpen, setFormOpen] = useState(false);
  const [entityType, setEntityType] = useState('order');
  const [entityId, setEntityId] = useState('');
  const [dueAt, setDueAt] = useState(todayISO());
  const [note, setNote] = useState('');
  const { data, error, loading, reload } = useLoad(
    () => call('followups.list', { limit: 300 }), []);
  const rows = asRows(data);
  const today = todayISO();
  const groups: [TranslationKey, Row[]][] = [
    ['followups.overdue', rows.filter((r) => !r.doneAt && !r.done_at &&
      String(v(r, 'dueAt', 'due_at')).slice(0, 10) < today)],
    ['followups.dueToday', rows.filter((r) => !r.doneAt && !r.done_at &&
      String(v(r, 'dueAt', 'due_at')).slice(0, 10) === today)],
    ['followups.upcoming', rows.filter((r) => !r.doneAt && !r.done_at &&
      String(v(r, 'dueAt', 'due_at')).slice(0, 10) > today)],
    ['followups.done', rows.filter((r) => r.doneAt || r.done_at)],
  ];
  const entityLabel = (r: Row) => {
    const type = String(v(r, 'entityType', 'entity_type') ?? 'order');
    return type === 'customer' ? t('followups.forCustomer')
      : type === 'supplier' ? t('followups.forSupplier') : t('followups.forOrder');
  };
  return (
    <div>
      <PageHead eyebrow={t('nav.group.sales')} title={t('followups.title')}
        sub={t('followups.sub')}>
        {(can('orders', 'create') || locked) && (
          <button className="btn gold" disabled={locked}
            title={locked ? t('demo.disabled') : undefined}
            onClick={() => setFormOpen(true)}>
            <Plus size={16} /> {t('followups.new')}</button>)}
      </PageHead>
      {loading && <Spinner />}
      {error && <ErrorBox msg={error} onRetry={reload} />}
      {!loading && !error && rows.length === 0 && (
        <div className="card"><Empty msg={t('followups.none')} /></div>)}
      {groups.filter(([, list]) => list.length > 0).map(([labelKey, list]) => (
        <div className="card" key={labelKey} style={{ marginBottom: 14 }}>
          <div className="card-head"><h3>{t(labelKey)}</h3>
            <span className="chip">{fmtNum(list.length)}</span></div>
          <div className="wave2-scroll">
            {list.map((r) => {
              const done = Boolean(r.doneAt || r.done_at);
              return (
                <div className="list-row" key={r.id}>
                  <span className={`badge ${done ? 'ok' : labelKey === 'followups.overdue' ? 'danger' : 'warn'}`}>
                    <span className="pill-dot" />
                    {formatDateLang(lang, v(r, 'dueAt', 'due_at'))}</span>
                  <span className="grow" style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                    <b>{String(v(r, 'note') ?? '—')}</b>
                    <span className="muted small" style={{ display: 'block' }}>
                      {entityLabel(r)}</span>
                  </span>
                  <button className="btn sm outline" disabled={busy || locked}
                    title={locked ? t('demo.disabled') : undefined}
                    onClick={() => run(async () => {
                      await call('followups.complete', { id: r.id, done: !done });
                      reload();
                    }, done ? undefined : t('followups.completed'))}>
                    <Check size={15} /> {done ? t('followups.reopen') : t('followups.done')}
                  </button>
                </div>);
            })}
          </div>
        </div>))}
      {formOpen && (
        <Modal title={t('followups.new')} onClose={() => setFormOpen(false)}
          footer={<>
            <button className="btn" onClick={() => setFormOpen(false)}>{t('common.cancel')}</button>
            <button className="btn primary" disabled={busy || locked || !note.trim()}
              onClick={async () => {
                const ok = await run(async () => {
                  await call('followups.create', { data: {
                    entityType, entityId: entityId || null, dueAt, note } });
                  reload();
                }, t('followups.created'));
                if (ok) { setFormOpen(false); setNote(''); setEntityId(''); }
              }}>{t('followups.new')}</button>
          </>}>
          <div className="grid cols2 form-grid">
            <Field label={t('tools.templateKind')}>
              <select value={entityType} onChange={(e) => { setEntityType(e.target.value); setEntityId(''); }}>
                <option value="order">{t('followups.forOrder')}</option>
                <option value="customer">{t('followups.forCustomer')}</option>
                <option value="supplier">{t('followups.forSupplier')}</option>
              </select></Field>
            <Field label={t('followups.dueDate')}>
              <input type="date" value={dueAt} onChange={(e) => setDueAt(e.target.value)} /></Field>
          </div>
          <div style={{ marginTop: 12 }}>
            <Field label={entityType === 'order' ? t('followups.forOrder')
              : entityType === 'customer' ? t('followups.forCustomer')
              : t('followups.forSupplier')}>
              <EntityPicker
                entity={entityType === 'order' ? 'orders'
                  : entityType === 'customer' ? 'customers' : 'suppliers'}
                value={entityId} placeholder={t('common.search')}
                emptyLabel={t('common.noneYet', { item: '' })}
                labelOf={entityType === 'order'
                  ? (r) => `#${String(v(r, 'code') ?? r.id)} · ${String(v(r, 'customerName', 'customer_name', 'phone') ?? '')}`
                  : undefined}
                onChange={(id) => setEntityId(id)} /></Field>
          </div>
          <div style={{ marginTop: 12 }}>
            <Field label={t('followups.note')} required>
              <textarea value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          </div>
        </Modal>)}
    </div>
  );
}

/* ---------------- Day-end closing ---------------- */
export function DayEnd() {
  const { t, lang } = useI18n();
  const { can, demo, readOnly } = useApp();
  const locked = demo || readOnly;
  const { run, busy } = useAction();
  const [date, setDate] = useState(todayISO());
  const [opening, setOpening] = useState('');
  const [counted, setCounted] = useState('');
  const [printKind, setPrintKind] = useState<string | null>(null);
  const summary = useLoad<Row>(() => call('dayEnd.summary', { date }), [date]);
  const history = useLoad(() => call('dayEnd.list', { limit: 60 }), []);
  const d = summary.data;
  const closing = d?.closing as Row | null | undefined;
  const expected = toPaisa(opening) + Number(d?.netCashMovementPaisa ?? 0);
  const variance = counted === '' ? null : toPaisa(counted) - expected;
  const channelRows: Row[] = Array.isArray(d?.salesByChannel) ? d.salesByChannel : [];
  const methodRows: Row[] = Array.isArray(d?.paymentsByMethod) ? d.paymentsByMethod : [];
  return (
    <div>
      <PageHead eyebrow={t('nav.group.finance')} title={t('dayEnd.title')}
        sub={t('dayEnd.sub')}>
        {can('orders', 'print') && (<>
          <button className="btn outline" onClick={() => setPrintKind('a4-zreport')}>
            <Printer size={16} /> {t('dayEnd.printZ')}</button>
          <button className="btn outline" onClick={() => setPrintKind('thermal80-zreport')}>
            <Printer size={16} /> {t('dayEnd.printZThermal')}</button>
        </>)}
      </PageHead>
      <div className="toolbar filter-bar">
        <Field label={t('dayEnd.date')}>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        {d && <span className="chip">{t('dayEnd.deliveredReturned', {
          delivered: fmtNum(d.deliveredOrders ?? 0),
          returned: fmtNum(d.returnedOrders ?? 0),
          pos: fmtNum(d.posSales ?? 0) })}</span>}
      </div>
      {summary.loading && <Spinner />}
      {summary.error && <ErrorBox msg={summary.error} onRetry={summary.reload} />}
      {d && (<>
        {closing && <div className="banner" style={{ marginBottom: 14 }}>
          <Check size={16} /><span>{t('dayEnd.alreadyClosed')} · {t('dayEnd.variance')}:{' '}
            <b className="money">{fmtMoney(v(closing, 'variancePaisa', 'variance_paisa'))}</b></span></div>}
        {d.changedSinceClose && <div className="banner warn" style={{ marginBottom: 14 }}>
          <AlertTriangle size={16} /><span>{t('dayEnd.changedSinceClose')}</span></div>}
        <div className="grid cols2 equal-row">
          <div className="card">
            <div className="card-head"><h3>{t('dayEnd.byChannel')}</h3></div>
            <div className="kv">
              <span className="kv-k">{t('dayEnd.revenue')}</span>
              <span className="kv-v money"><b>{fmtMoney(d.revenuePaisa)}</b></span>
              {channelRows.map((r) => (
                <span key={String(r.channel)} style={{ display: 'contents' }}>
                  <span className="kv-k">{t(channelLabelKey(String(r.channel)))}
                    {' '}({fmtNum(r.orders)})</span>
                  <span className="kv-v money">
                    {fmtMoney(v(r, 'revenuePaisa', 'revenue_paisa'))}</span>
                </span>))}
            </div>
            <div className="divider" />
            <div className="kv">
              <span className="kv-k">{t('dayEnd.expenses')}</span>
              <span className="kv-v money">{fmtMoney(d.expensesPaisa)}</span>
              <span className="kv-k">{t('dayEnd.income')}</span>
              <span className="kv-v money">{fmtMoney(d.incomePaisa)}</span>
              <span className="kv-k">{t('dayEnd.settlements')}</span>
              <span className="kv-v money">{fmtMoney(d.settlementsPaisa)}</span>
            </div>
          </div>
          <div className="card">
            <div className="card-head"><h3>{t('dayEnd.byMethod')}</h3></div>
            <div className="table-wrap scroll-table"><table style={{ minWidth: 0 }}>
              <thead><tr><th>{t('orders.paymentMethod')}</th>
                <th className="right">{t('pos.paidTotal')}</th>
                <th className="right">{t('dayEnd.expenses')}</th></tr></thead>
              <tbody>{methodRows.map((r) => (
                <tr key={String(r.method)}>
                  <td>{methodLabel(lang, r.method)}</td>
                  <td className="right money">{fmtMoney(v(r, 'inPaisa', 'in_paisa'))}</td>
                  <td className="right money">{fmtMoney(v(r, 'outPaisa', 'out_paisa'))}</td>
                </tr>))}</tbody>
            </table></div>
            <div className="kv" style={{ marginTop: 12 }}>
              <span className="kv-k">{t('dayEnd.netCash')}</span>
              <span className="kv-v money"><b>{fmtMoney(d.netCashMovementPaisa)}</b></span>
            </div>
          </div>
        </div>
        <div className="card" style={{ marginTop: 14 }}>
          <div className="grid cols3 form-grid">
            <Field label={t('dayEnd.openingCash')}>
              <input type="text" inputMode="decimal" value={opening}
                onChange={(e) => setOpening(e.target.value)} /></Field>
            <Field label={t('dayEnd.countedCash')}>
              <input type="text" inputMode="decimal" value={counted}
                onChange={(e) => setCounted(e.target.value)} /></Field>
            <Field label={`${t('dayEnd.expectedCash')} / ${t('dayEnd.variance')}`}>
              <div className="money" style={{ padding: '9px 0' }}>
                {fmtMoney(expected)}
                {variance !== null && <> · <b style={{
                  color: variance === 0 ? undefined : 'var(--danger)' }}>
                  {fmtMoney(variance)}</b></>}
              </div></Field>
          </div>
          <div className="row wrap" style={{ marginTop: 12 }}>
            <button className="btn gold" disabled={busy || locked || counted === '' ||
              !can('accounting', 'approve')}
              title={locked ? t('demo.disabled') : undefined}
              onClick={() => run(async () => {
                await call('dayEnd.close', { date,
                  countedCashPaisa: toPaisa(counted),
                  openingCashPaisa: toPaisa(opening),
                  replace: Boolean(closing) });
                summary.reload(); history.reload();
              }, t('dayEnd.closed'))}>
              {closing ? t('dayEnd.reclose') : t('dayEnd.close')}</button>
          </div>
        </div>
      </>)}
      <div className="card" style={{ marginTop: 14 }}>
        <div className="card-head"><h3>{t('dayEnd.history')}</h3></div>
        {history.error && <ErrorBox msg={history.error} onRetry={history.reload} />}
        <div className="wave2-scroll">
          {asRows(history.data).map((r) => (
            <div className="list-row" key={r.id}>
              <b>{formatDateLang(lang, v(r, 'date'))}</b>
              <span className="grow muted small">
                {t('dayEnd.countedCash')}: {fmtMoney(v(r, 'countedCashPaisa', 'counted_cash_paisa'))}
                {' · '}{t('dayEnd.expectedCash')}: {fmtMoney(v(r, 'expectedCashPaisa', 'expected_cash_paisa'))}
              </span>
              <span className={`badge ${Number(v(r, 'variancePaisa', 'variance_paisa')) === 0 ? 'ok' : 'warn'}`}>
                <span className="pill-dot" />
                {t('dayEnd.variance')}: {fmtMoney(v(r, 'variancePaisa', 'variance_paisa'))}</span>
            </div>))}
          {!history.loading && asRows(history.data).length === 0 && (
            <Empty msg={t('followups.none')} />)}
        </div>
      </div>
      {printKind && (
        <PrintModal title={t('dayEnd.title')}
          params={{ kind: printKind, date }}
          onClose={() => setPrintKind(null)} />)}
    </div>
  );
}

/* ---------------- Sales tools: zones / coupons / templates / targets ---------------- */
function TargetsTab() {
  const { t } = useI18n();
  const { demo, readOnly } = useApp();
  const locked = demo || readOnly;
  const { run, busy } = useAction();
  const [period, setPeriod] = useState(todayISO().slice(0, 7));
  const [drafts, setDrafts] = useState<Record<string, { amount: string; orders: string }>>({});
  const { data, error, loading, reload } = useLoad<Row>(
    () => call('salesTargets.list', { period }), [period]);
  const rows: Row[] = Array.isArray(data?.rows) ? data.rows : [];
  return (
    <div>
      <div className="toolbar filter-bar">
        <Field label={t('tools.targetPeriod')}>
          <input type="month" value={period}
            onChange={(e) => setPeriod(e.target.value)} /></Field>
      </div>
      {loading && <Spinner />}
      {error && <ErrorBox msg={error} onRetry={reload} />}
      {!loading && !error && (
        <div className="table-wrap scroll-table"><table>
          <thead><tr><th>{t('tools.staff')}</th>
            <th className="right">{t('tools.actual')}</th>
            <th>{t('tools.targetAmount')}</th>
            <th className="right">{t('tools.targetOrders')}</th>
            <th></th></tr></thead>
          <tbody>{rows.map((r) => {
            const userId = String(v(r, 'userId', 'user_id'));
            const draft = drafts[userId] ?? {
              amount: String(toTaka(v(r, 'targetPaisa', 'target_paisa')) || ''),
              orders: String(v(r, 'targetOrders', 'target_orders') ?? ''),
            };
            const pct = r.targetPct === null || r.targetPct === undefined
              ? null : Number(r.targetPct);
            return (
              <tr key={userId}>
                <td><b>{nameOf(r)}</b>
                  <div className="muted small">{String(v(r, 'username') ?? '')}</div></td>
                <td className="right money">{fmtMoney(r.revenuePaisa ?? r.revenue_paisa)}
                  <div className="muted small">{fmtNum(r.delivered)} / {fmtNum(r.orders)}</div></td>
                <td><div className="row">
                  <input type="text" inputMode="decimal" value={draft.amount}
                    style={{ width: 120 }} aria-label={t('tools.targetAmount')}
                    onChange={(e) => setDrafts({ ...drafts,
                      [userId]: { ...draft, amount: e.target.value } })} />
                  {pct !== null && (<>
                    <span className="target-bar"><div style={{
                      width: `${Math.min(100, Math.max(0, pct))}%` }} /></span>
                    <span className="num">{fmtNum(pct)}%</span></>)}
                </div></td>
                <td className="right">
                  <input type="text" inputMode="numeric" value={draft.orders}
                    style={{ width: 80 }} aria-label={t('tools.targetOrders')}
                    onChange={(e) => setDrafts({ ...drafts,
                      [userId]: { ...draft, orders: e.target.value } })} /></td>
                <td className="right">
                  <button className="btn sm primary" disabled={busy || locked}
                    title={locked ? t('demo.disabled') : undefined}
                    onClick={() => run(async () => {
                      await call('salesTargets.upsert', { userId, period,
                        targetPaisa: toPaisa(draft.amount),
                        targetOrders: parseQty(draft.orders) });
                      reload();
                    }, t('tools.targetSaved'))}>{t('tools.saveTarget')}</button></td>
              </tr>);
          })}</tbody>
        </table></div>)}
    </div>
  );
}


function CouponsTab() {
  const { t } = useI18n();
  const { can, demo, readOnly } = useApp();
  const locked = demo || readOnly;
  const { confirm } = useUi();
  const { run, busy } = useAction();
  const [editing, setEditing] = useState<Row | null | undefined>(undefined);
  const [f, setF] = useState<Row>({});
  const { data, error, loading, reload } = useLoad(
    () => call('coupons.list', { limit: 300 }), []);
  const rows = asRows(data);
  const open = (row: Row | null) => {
    setF(row ? {
      code: v(row, 'code'), type: v(row, 'type'),
      value: v(row, 'type') === 'fixed'
        ? String(toTaka(v(row, 'value'))) : String(v(row, 'value') ?? ''),
      minOrder: String(toTaka(v(row, 'minOrderPaisa', 'min_order_paisa')) || ''),
      maxDiscount: v(row, 'maxDiscountPaisa', 'max_discount_paisa') === null ||
        v(row, 'maxDiscountPaisa', 'max_discount_paisa') === undefined
        ? '' : String(toTaka(v(row, 'maxDiscountPaisa', 'max_discount_paisa'))),
      startsAt: String(v(row, 'startsAt', 'starts_at') ?? '').slice(0, 10),
      endsAt: String(v(row, 'endsAt', 'ends_at') ?? '').slice(0, 10),
      usageLimit: String(v(row, 'usageLimit', 'usage_limit') ?? ''),
      active: Number(v(row, 'active')) ? 'true' : 'false',
    } : { code: '', type: 'percent', value: '', minOrder: '', maxDiscount: '',
      startsAt: '', endsAt: '', usageLimit: '', active: 'true' });
    setEditing(row);
  };
  const save = async () => {
    const payload = {
      code: String(f.code ?? '').trim().toUpperCase(), type: f.type,
      // Percent is a plain %, fixed is taka in the form -> paisa in core.
      value: f.type === 'fixed' ? toPaisa(f.value) : parseQty(f.value),
      minOrderPaisa: toPaisa(f.minOrder),
      maxDiscountPaisa: String(f.maxDiscount ?? '').trim() === ''
        ? null : toPaisa(f.maxDiscount),
      startsAt: f.startsAt || null, endsAt: f.endsAt || null,
      usageLimit: String(f.usageLimit ?? '').trim() === ''
        ? null : parseQty(f.usageLimit),
      active: f.active === 'true',
    };
    const ok = await run(async () => {
      if (editing?.id) await call('coupons.update', { id: editing.id, data: payload });
      else await call('coupons.create', { data: payload });
      reload();
    }, t('tools.coupon'));
    if (ok) setEditing(undefined);
  };
  return (
    <div>
      <div className="toolbar filter-bar">
        <span className="grow" />
        {(can('settings', 'create') || locked) && (
          <button className="btn gold" disabled={locked}
            title={locked ? t('demo.disabled') : undefined}
            onClick={() => open(null)}>
            <Plus size={16} /> {t('common.addItem', { item: t('tools.coupon') })}</button>)}
      </div>
      {loading && <Spinner />}
      {error && <ErrorBox msg={error} onRetry={reload} />}
      {!loading && !error && (rows.length === 0
        ? <div className="card"><Empty msg={t('common.noneYet', { item: t('tools.coupons') })} /></div>
        : <div className="table-wrap scroll-table"><table>
          <thead><tr><th>{t('tools.couponCode')}</th><th>{t('tools.couponType')}</th>
            <th className="right">{t('tools.minOrder')}</th>
            <th className="right">{t('tools.usedCount')}</th>
            <th>{t('common.status')}</th><th></th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id}>
              <td><b>{String(v(r, 'code') ?? '—')}</b></td>
              <td>{v(r, 'type') === 'percent'
                ? `${fmtNum(v(r, 'value'))}%` : fmtMoney(v(r, 'value'))}</td>
              <td className="right money">{fmtMoney(v(r, 'minOrderPaisa', 'min_order_paisa'))}</td>
              <td className="right">{fmtNum(v(r, 'usedCount', 'used_count') ?? 0)}
                {v(r, 'usageLimit', 'usage_limit')
                  ? ` / ${fmtNum(v(r, 'usageLimit', 'usage_limit'))}` : ''}</td>
              <td><span className={`badge ${Number(v(r, 'active')) ? 'ok' : 'danger'}`}>
                <span className="pill-dot" />
                {Number(v(r, 'active')) ? t('common.active') : t('common.inactive')}</span></td>
              <td className="right nowrap">
                <button className="btn sm outline" disabled={locked}
                  title={locked ? t('demo.disabled') : undefined}
                  onClick={() => open(r)}>{t('common.edit')}</button>{' '}
                <button className="icon-btn ghost" disabled={locked}
                  aria-label={t('common.delete')}
                  title={locked ? t('demo.disabled') : t('common.delete')}
                  onClick={async () => {
                    if (await confirm(t('common.delete'),
                      String(v(r, 'code') ?? ''), { danger: true }))
                      run(async () => { await call('coupons.delete', { id: r.id }); reload(); });
                  }}><Trash2 size={16} /></button>
              </td>
            </tr>))}</tbody>
        </table></div>)}
      {editing !== undefined && (
        <Modal title={editing ? t('common.edit') : t('common.addItem', { item: t('tools.coupon') })}
          onClose={() => setEditing(undefined)}
          footer={<>
            <button className="btn" onClick={() => setEditing(undefined)}>{t('common.cancel')}</button>
            <button className="btn primary" disabled={busy || locked || !String(f.code ?? '').trim()}
              onClick={save}>{t('common.saveChanges')}</button>
          </>}>
          <div className="grid cols2 form-grid">
            <Field label={t('tools.couponCode')} required>
              <input value={f.code ?? ''} onChange={(e) => setF({ ...f, code: e.target.value })} /></Field>
            <Field label={t('tools.couponType')}>
              <select value={f.type ?? 'percent'}
                onChange={(e) => setF({ ...f, type: e.target.value })}>
                <option value="percent">{t('tools.percent')}</option>
                <option value="fixed">{t('tools.fixed')}</option>
              </select></Field>
            <Field label={f.type === 'fixed' ? `${t('tools.couponValue')} ৳` : t('tools.percent')} required>
              <input type="text" inputMode="decimal" value={f.value ?? ''}
                onChange={(e) => setF({ ...f, value: e.target.value })} /></Field>
            <Field label={t('tools.minOrder')}>
              <input type="text" inputMode="decimal" value={f.minOrder ?? ''}
                onChange={(e) => setF({ ...f, minOrder: e.target.value })} /></Field>
            <Field label={t('tools.maxDiscount')}>
              <input type="text" inputMode="decimal" value={f.maxDiscount ?? ''}
                onChange={(e) => setF({ ...f, maxDiscount: e.target.value })} /></Field>
            <Field label={t('tools.usageLimit')}>
              <input type="text" inputMode="numeric" value={f.usageLimit ?? ''}
                onChange={(e) => setF({ ...f, usageLimit: e.target.value })} /></Field>
            <Field label={t('tools.startsAt')}>
              <input type="date" value={f.startsAt ?? ''}
                onChange={(e) => setF({ ...f, startsAt: e.target.value })} /></Field>
            <Field label={t('tools.endsAt')}>
              <input type="date" value={f.endsAt ?? ''}
                onChange={(e) => setF({ ...f, endsAt: e.target.value })} /></Field>
            <Field label={t('common.status')}>
              <select value={f.active ?? 'true'}
                onChange={(e) => setF({ ...f, active: e.target.value })}>
                <option value="true">{t('common.active')}</option>
                <option value="false">{t('common.inactive')}</option>
              </select></Field>
          </div>
        </Modal>)}
    </div>
  );
}

export function SalesTools() {
  const { t, lang } = useI18n();
  const [tab, setTab] = useState('zones');
  const tabs: [string, TranslationKey][] = [
    ['zones', 'tools.zones'], ['coupons', 'tools.coupons'],
    ['templates', 'tools.templates'], ['targets', 'tools.targets'],
  ];
  return (
    <div>
      <PageHead eyebrow={t('nav.group.admin')} title={t('tools.title')}
        sub={t('tools.sub')} />
      <div className="toolbar filter-bar">
        <div className="tabs wave2-tabs" role="tablist" aria-label={t('tools.title')}>
          {tabs.map(([key, labelKey]) => (
            <button key={key} role="tab" aria-selected={tab === key}
              className={tab === key ? 'active' : ''}
              onClick={() => setTab(key)}>{t(labelKey)}</button>))}
        </div>
      </div>
      {tab === 'zones' && (
        <CrudPage entity="deliveryZones" module="settings" hideHead
          title={t('tools.zones')} singular={t('tools.zone')}
          searchPlaceholder={t('tools.zones')}
          columns={[
            { label: t('tools.zone'), render: (r) => (
              <div><b>{lang === 'bn' && v(r, 'nameBn', 'name_bn')
                ? String(v(r, 'nameBn', 'name_bn')) : String(v(r, 'nameEn', 'name_en') ?? '—')}</b>
                {Number(v(r, 'isDefault', 'is_default')) === 1 &&
                  <span className="badge info" style={{ marginLeft: 8 }}>
                    <span className="pill-dot" />{t('tools.isDefault')}</span>}</div>) },
            { label: t('tools.zoneCharge'), right: true,
              render: (r) => <span className="money">{fmtMoney(v(r, 'chargePaisa', 'charge_paisa'))}</span> },
            { label: t('tools.freeAbove'), right: true,
              render: (r) => v(r, 'freeAbovePaisa', 'free_above_paisa') === null ||
                v(r, 'freeAbovePaisa', 'free_above_paisa') === undefined
                ? '—' : <span className="money">{fmtMoney(v(r, 'freeAbovePaisa', 'free_above_paisa'))}</span> },
            { label: t('tools.weightStep'), right: true,
              render: (r) => fmtNum(v(r, 'weightStepGrams', 'weight_step_grams') ?? 0) },
          ]}
          fields={[
            { key: 'nameEn', label: t('tools.zoneNameEn'), required: true, readKeys: ['nameEn', 'name_en'] },
            { key: 'nameBn', label: t('tools.zoneNameBn'), readKeys: ['nameBn', 'name_bn'] },
            { key: 'chargePaisa', label: t('tools.zoneCharge'), type: 'money', readKeys: ['chargePaisa', 'charge_paisa'] },
            { key: 'freeAbovePaisa', label: t('tools.freeAbove'), type: 'money', nullableMoney: true, readKeys: ['freeAbovePaisa', 'free_above_paisa'] },
            { key: 'weightStepGrams', label: t('tools.weightStep'), type: 'number', readKeys: ['weightStepGrams', 'weight_step_grams'] },
            { key: 'extraPerStepPaisa', label: t('tools.extraPerStep'), type: 'money', readKeys: ['extraPerStepPaisa', 'extra_per_step_paisa'] },
            { key: 'isDefault', label: t('tools.isDefault'), type: 'checkbox', readKeys: ['isDefault', 'is_default'] },
            { key: 'active', label: t('common.status'), type: 'checkbox', defaultValue: 'true' },
          ]} />)}
      {tab === 'coupons' && <CouponsTab />}
      {tab === 'templates' && (<>
        <div className="banner" style={{ marginBottom: 14 }}>
          <span>{t('tools.templateHint')}</span></div>
        <CrudPage entity="messageTemplates" module="settings" hideHead
          title={t('tools.templates')} singular={t('tools.template')}
          searchPlaceholder={t('tools.templateName')}
          columns={[
            { label: t('tools.templateName'), render: (r) => <b>{String(v(r, 'name') ?? '—')}</b> },
            { label: t('tools.templateKind'), render: (r) => {
              const kind = String(v(r, 'kind') ?? 'custom');
              const key = ({ order_confirm: 'msg.orderConfirm',
                dispatched: 'msg.dispatched', delivered: 'msg.delivered',
                due_reminder: 'msg.dueReminder' } as Record<string, TranslationKey>)[kind];
              return key ? t(key) : kind;
            } },
            { label: t('tools.templateLang'),
              render: (r) => v(r, 'lang') === 'bn' ? 'বাংলা' : 'English' },
            { label: t('tools.templateBody'), render: (r) => (
              <span className="muted">{String(v(r, 'body') ?? '').slice(0, 90)}</span>) },
          ]}
          fields={[
            { key: 'name', label: t('tools.templateName'), required: true },
            { key: 'kind', label: t('tools.templateKind'), type: 'select', options: [
              { value: 'order_confirm', label: t('msg.orderConfirm') },
              { value: 'dispatched', label: t('msg.dispatched') },
              { value: 'delivered', label: t('msg.delivered') },
              { value: 'due_reminder', label: t('msg.dueReminder') },
              { value: 'custom', label: t('channel.other') }] },
            { key: 'lang', label: t('tools.templateLang'), type: 'select', options: [
              { value: 'en', label: 'English' }, { value: 'bn', label: 'বাংলা' }] },
            { key: 'body', label: t('tools.templateBody'), type: 'textarea', required: true },
          ]} />
      </>)}
      {tab === 'targets' && <TargetsTab />}
    </div>
  );
}

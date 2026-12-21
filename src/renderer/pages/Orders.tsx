import { useEffect, useMemo, useRef, useState } from 'react';
import { Copy, Download, Eye, PackageCheck, Pencil, Plus, Printer, ShoppingBag, Ban, X } from 'lucide-react';
import { ApiError, call } from '../api';
import { DensityToggle, Empty, ErrorBox, Field, Modal, PageHead, SearchInput, SkeletonRows, Spinner, StatusBadge, focusFirstError, useAction, useLoad, useUi } from '../components/ui';
import { EntityPicker } from '../components/picker';
import { PortalMenu } from '../components/menu';
import { useApp } from '../context';
import { enumLabel, formatDateLang, formatDateTimeLang, statusLabel, useI18n, type TranslationKey } from '../i18n';
import { METHOD_VALUES, MethodBadge, canonicalMethod, methodLabel } from './Finance';
import { ORDER_CHANNELS, ORDER_STATUSES, type Row } from '../types';
import { CopyMessageButton, PrintModal, RiskBadge, channelLabelKey } from './Wave2';
import { asRows, downloadText, fmtMoney, fmtNum, nameOf, normalizePhone, parseQty, toPaisa, toTaka, v } from '../utils';
import '../components/tables.css';

const PRINT_KINDS: { kind: string; labelKey: TranslationKey }[] = [
  { kind: 'thermal58', labelKey: 'print.thermal58' },
  { kind: 'thermal80', labelKey: 'print.thermal80' },
  { kind: 'a4-slip', labelKey: 'print.a4Slip' },
  { kind: 'a4-invoice', labelKey: 'print.a4Invoice' },
];

/**
 * Row print menu via PortalMenu (v0.3.0): rendered in a body portal
 * with fixed positioning, so the orders table's overflow can never
 * clip it; flips above near the viewport bottom, clamps horizontally,
 * closes on outside click / Escape, arrow-key navigable.
 */
function PrintMenuButton({ onPick }: { onPick: (kind: string) => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={btnRef} className="btn sm outline act-labelled" title={t('orders.printTitle')}
        aria-haspopup="menu" aria-expanded={open}
        onClick={() => setOpen((o) => !o)}><Printer size={15} /> {t('common.print')}</button>
      <PortalMenu anchorRef={btnRef} open={open} onClose={() => setOpen(false)}
        className="print-menu" ariaLabel={t('orders.printTitle')}>
        {PRINT_KINDS.map((p) => (
          <button key={p.kind} role="menuitem"
            onClick={() => { setOpen(false); onPick(p.kind); }}>
            <Printer size={15} /> {t(p.labelKey)}</button>))}
      </PortalMenu>
    </>
  );
}

interface Line { productId: string; qty: string; unitPrice: string; discount: string }
/** Human order code (ORD-xxxxx). The API row field is `code`
 *  (shipments/returns join it as `orderCode`); there is no `orderNo`
 *  field — reading it fell back to the raw UUID `id`. Never show `id`. */
export const orderCode = (r: Row | null | undefined): string =>
  String(v(r, 'code', 'orderCode', 'order_code') ?? '—');
const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';

export function PrintPreview({ orderId, kind, onClose }: { orderId: any; kind: string; onClose: () => void }) {
  const { t, lang } = useI18n();
  const { data, error, loading } = useLoad(() => call('print.render', { kind, orderId, lang }), [orderId, kind, lang]);
  const frame = useRef<HTMLIFrameElement>(null);
  const html = typeof data === 'string' ? data : data?.html;
  return (
    <Modal wide title={t('orders.printPreview', { kind: (() => { const k = PRINT_KINDS.find((x) => x.kind === kind); return k ? t(k.labelKey) : kind; })() })} onClose={onClose}
      footer={<>
        <button className="btn" onClick={onClose}>{t('common.close')}</button>
        <button className="btn gold" disabled={!html}
          onClick={() => { frame.current?.contentWindow?.focus(); frame.current?.contentWindow?.print(); }}>
          <Printer size={16} /> {t('common.print')}</button>
      </>}>
      {loading && <Spinner />}
      {error && <ErrorBox msg={error} />}
      {html && <iframe ref={frame} className="print-frame" title={t('orders.printPreviewLabel')} srcDoc={html} />}
    </Modal>
  );
}

const DRAFT_KEY = 'zorvian.orderDraft';
function OrderForm({ initial, onClose, onSaved }: { initial?: Row | null; onClose: () => void; onSaved: () => void }) {
  const { t, lang } = useI18n();
  const { demo, readOnly } = useApp();
  const locked = demo || readOnly;
  const { toast, confirm } = useUi();
  const { run, busy } = useAction();
  const editing = !!initial?.id;
  const [f, setF] = useState({
    customerId: String(v(initial, 'customerId', 'customer_id') ?? ''),
    customerName: String(v(initial, 'customerName', 'customer_name') ?? ''),
    phone: String(v(initial, 'phone', 'customerPhone') ?? ''),
    altPhone: String(v(initial, 'altPhone', 'alt_phone') ?? ''),
    address: String(v(initial, 'address') ?? ''),
    deliveryCharge: String(toTaka(v(initial, 'deliveryChargePaisa', 'delivery_charge_paisa')) || ''),
    advance: String(toTaka(v(initial, 'advancePaisa', 'advance_paisa')) || ''),
    paymentMethod: canonicalMethod(v(initial, 'paymentMethod', 'payment_method') ?? 'cash'),
    courierId: String(v(initial, 'courierId', 'courier_id') ?? ''),
    trackingId: String(v(initial, 'trackingId', 'tracking_id') ?? ''),
    notes: String(v(initial, 'notes') ?? ''),
    channel: String(v(initial, 'channel') ?? 'facebook'),
    tags: Array.isArray(initial?.tags) ? initial.tags.join(', ') : '',
    assignedUserId: String(v(initial, 'assignedUserId', 'assigned_user_id') ?? ''),
    deliveryZoneId: String(v(initial, 'deliveryZoneId', 'delivery_zone_id') ?? ''),
    couponCode: String(v(initial, 'couponCode', 'coupon_code') ?? ''),
  });
  const [customerCategory, setCustomerCategory] = useState('regular');
  const [risk, setRisk] = useState<Row | null>(null);
  const [overrideReason, setOverrideReason] = useState('');
  const [overrideNeeded, setOverrideNeeded] = useState('');
  const [zoneHint, setZoneHint] = useState('');
  const [deliveryManual, setDeliveryManual] = useState(Boolean(initial?.id));
  const zones = useLoad(() => call('deliveryZones.list', { limit: 100 })
    .catch(() => ({ rows: [] })), []);
  const users = useLoad(() => call('users.list', { limit: 100 })
    .catch(() => []), []);
  const zoneRows = asRows(zones.data);
  const userRows = asRows(users.data);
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
  const [draft, setDraft] = useState<any>(() => {
    if (initial?.id) return null;
    try { const d = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null');
      return d?.f && Array.isArray(d?.lines) ? d : null; } catch { return null; }
  });
  const [draftDismissed, setDraftDismissed] = useState(false);

  // Autosave a new-order draft locally; cleared on successful create.
  useEffect(() => {
    if (editing || locked) return;
    const t = setTimeout(() => {
      const meaningful = f.customerName || f.phone || f.address || lines.some((l) => l.productId);
      if (meaningful) localStorage.setItem(DRAFT_KEY, JSON.stringify({ f, lines, savedAt: Date.now() }));
    }, 500);
    return () => clearTimeout(t);
  }, [f, lines, editing, locked]);

  const totals = useMemo(() => {
    const subtotal = lines.reduce((s, l) => s + toPaisa(l.unitPrice) * (parseQty(l.qty) || 0) - toPaisa(l.discount), 0);
    const total = subtotal + toPaisa(f.deliveryCharge);
    return { subtotal, total, remaining: total - toPaisa(f.advance) };
  }, [lines, f.deliveryCharge, f.advance]);

  const setLine = (i: number, patch: Partial<Line>) =>
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const pickProduct = (i: number, productId: string, p: Row | null) => {
    const wholesale = Number(v(p, 'wholesalePricePaisa', 'wholesale_price_paisa') ?? 0);
    const price = customerCategory === 'wholesale' && wholesale > 0
      ? wholesale
      : Number(v(p, 'sellingPricePaisa', 'selling_price_paisa') ?? 0) ||
        Number(v(p, 'retailPricePaisa', 'retail_price_paisa') ?? 0);
    setLine(i, { productId, unitPrice: p ? String(toTaka(price)) : lines[i].unitPrice });
  };
  const pickCustomer = (customerId: string, c: Row | null) => {
    setCustomerCategory(String(v(c, 'category') ?? 'regular').toLowerCase());
    setF((s) => ({ ...s, customerId,
      customerName: c ? nameOf(c, s.customerName) : s.customerName,
      phone: c ? String(v(c, 'phone') ?? s.phone) : s.phone,
      altPhone: c ? String(v(c, 'altPhone', 'alt_phone') ?? s.altPhone) : s.altPhone,
      address: c ? String(v(c, 'address') ?? s.address) : s.address }));
  };

  useEffect(() => {
    const phone = normalizePhone(f.phone);
    if (!f.customerId && phone.length < 11) { setRisk(null); return; }
    const id = setTimeout(() => {
      call('customers.risk', { customerId: f.customerId || undefined,
        phone: phone || undefined })
        .then(setRisk).catch(() => setRisk(null));
    }, 400);
    return () => clearTimeout(id);
  }, [f.customerId, f.phone]);
  useEffect(() => {
    if (!f.deliveryZoneId || deliveryManual || editing) { setZoneHint(''); return; }
    const merchandise = lines.reduce((sum, l) =>
      sum + toPaisa(l.unitPrice) * (parseQty(l.qty) || 0) - toPaisa(l.discount), 0);
    const id = setTimeout(() => {
      call('deliveryZones.quote', { zoneId: f.deliveryZoneId,
        merchandisePaisa: Math.max(0, merchandise),
        items: lines.filter((l) => l.productId)
          .map((l) => ({ productId: l.productId, qty: parseQty(l.qty) || 1 })) })
        .then((q: Row) => {
          setF((s) => ({ ...s, deliveryCharge: String(toTaka(q.chargePaisa)) }));
          setZoneHint(q.freeDelivery ? t('orders.zoneFreeHint')
            : q.amountToFreePaisa > 0
              ? t('orders.zoneToFree', { amount: fmtMoney(q.amountToFreePaisa) }) : '');
        }).catch(() => setZoneHint(''));
    }, 350);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [f.deliveryZoneId, deliveryManual, lines]);

  async function submit(allowDuplicate = false) {
    const e: Record<string, string> = {};
    if (!f.customerId && !f.customerName.trim()) e.customer = t('orders.chooseCustomer');
    if (!f.phone.trim()) e.phone = t('orders.phoneRequired');
    if (!lines.some((l) => l.productId && parseQty(l.qty) > 0)) e.items = t('orders.addProductQty');
    setErrors(e);
    if (Object.keys(e).length) { focusFirstError(); return; }
    const payload: Row = {
      items: lines.filter((l) => l.productId).map((l) => ({
        productId: l.productId, qty: parseQty(l.qty),
        unitPricePaisa: toPaisa(l.unitPrice), discountPaisa: toPaisa(l.discount),
      })),
      deliveryChargePaisa: toPaisa(f.deliveryCharge), advancePaisa: toPaisa(f.advance),
      paymentMethod: f.paymentMethod, courierId: f.courierId || null,
      trackingId: f.trackingId || null, notes: f.notes, address: f.address,
      phone: normalizePhone(f.phone), altPhone: normalizePhone(f.altPhone), allowDuplicate,
      channel: f.channel,
      tags: f.tags.split(',').map((x) => x.trim()).filter(Boolean),
      assignedUserId: f.assignedUserId || null,
      deliveryZoneId: f.deliveryZoneId || null,
      couponCode: editing ? undefined : (f.couponCode.trim() || undefined),
      creditOverrideReason: overrideReason || undefined,
    };
    if (f.customerId) payload.customerId = f.customerId;
    else payload.customer = { name: f.customerName, phone: normalizePhone(f.phone), altPhone: normalizePhone(f.altPhone), address: f.address };
    try {
      if (editing) await call('orders.update', { id: initial!.id, data: payload });
      else await call('orders.create', payload);
      if (!editing) localStorage.removeItem(DRAFT_KEY);
      toast(editing ? t('orders.updated') : t('orders.created'));
      onSaved(); onClose();
    } catch (err: any) {
      if (err instanceof ApiError && err.code === 'DUPLICATE_WARNING' && !allowDuplicate) {
        const matches = Array.isArray(err.matches) ? err.matches : [];
        const detail = matches.length
          ? matches.map((m: Row) => `#${orderCode(m)} — ${v(m, 'customerName', 'phone') ?? ''} ${fmtMoney(v(m, 'totalPaisa'))} (${formatDateLang(lang, v(m, 'createdAt', 'date'))})`).join('\n')
          : err.message;
        if (await confirm(t('orders.possibleDuplicate'),
          t('orders.duplicateBody', { detail }), { okLabel: t('orders.createAnyway') }))
          submit(true);
        return;
      }
      if (['CREDIT_LIMIT_WARNING', 'CREDIT_LIMIT_BLOCKED', 'CUSTOMER_BLACKLISTED']
        .includes(String(err?.code ?? ''))) setOverrideNeeded(err.message);
      toast(err?.message || t('orders.couldNotSave'), 'error');
    }
  }

  return (
    <Modal wide title={editing ? t('orders.editTitle', { no: orderCode(initial) }) : t('orders.new')} onClose={onClose}
      footer={<>
        <div className="grow row wrap">
          <span className="chip">{t('common.subtotal')} <b className="money">{fmtMoney(totals.subtotal)}</b></span>
          <span className="chip">{t('common.total')} <b className="money">{fmtMoney(totals.total)}</b></span>
          <span className="chip">{t('orders.remainingCod')} <b className="money">{fmtMoney(Math.max(totals.remaining, 0))}</b></span>
        </div>
        <button className="btn" onClick={onClose}>{t('common.cancel')}</button>
        <button className="btn primary" disabled={busy || locked} title={locked ? t('demo.disabled') : undefined}
          onClick={() => run(() => submit())}>
          {editing ? t('common.saveChanges') : t('orders.createOrder')}</button>
      </>}>
      {draft && !draftDismissed && (
        <div className="banner warn" style={{ marginBottom: 14 }} role="note">
          <span className="grow"><b>{t('orders.unsavedDraft')}</b>{' '}
            {t('orders.draftFrom', { when: formatDateTimeLang(lang, draft.savedAt || Date.now()) })}</span>
          <button className="btn sm primary" onClick={() => {
            setF(draft.f); setLines(draft.lines); setDraftDismissed(true);
            toast(t('orders.draftRestored'));
          }}>{t('orders.restoreDraft')}</button>
          <button className="btn sm outline" onClick={() => {
            const saved = draft;
            localStorage.removeItem(DRAFT_KEY); setDraft(null); setDraftDismissed(true);
            toast(t('orders.draftDiscarded'), 'ok', { label: t('common.undo'), onClick: () => {
              localStorage.setItem(DRAFT_KEY, JSON.stringify(saved));
              setF(saved.f); setLines(saved.lines); toast(t('orders.draftRestored'));
            } });
          }}>{t('common.discard')}</button>
        </div>)}
      <h3 className="section-title">{t('orders.customer')}</h3>
      <div className="grid cols2 form-grid">
        <Field label={t('orders.existingCustomer')} error={errors.customer}>
          <EntityPicker entity="customers" value={f.customerId} placeholder={t('orders.searchNamePhone')}
            emptyLabel={t('orders.newCustomerBelow')} onChange={pickCustomer} /></Field>
        <Field label={t('orders.newCustomerName')}>
          <input value={f.customerName} disabled={!!f.customerId} placeholder={t('orders.fullName')}
            onChange={(e) => setF({ ...f, customerName: e.target.value })} /></Field>
        <Field label={t('common.phone')} required error={errors.phone}>
          <input value={f.phone} inputMode="tel" placeholder="01XXXXXXXXX" aria-invalid={Boolean(errors.phone)}
            onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <Field label={t('common.altPhone')}>
          <input value={f.altPhone} inputMode="tel" onChange={(e) => setF({ ...f, altPhone: e.target.value })} /></Field>
      </div>
      {risk && (risk.orders > 0 || risk.level !== 'low') && (
        <div className="banner warn" style={{ marginTop: 12 }} role="note">
          <RiskBadge risk={risk} />
          <span className="grow">{t('orders.riskSummary', {
            orders: risk.orders, returned: risk.returned, pct: risk.returnPct })}
            {customerCategory === 'wholesale' ? ` · ${t('orders.wholesalePricing')}` : ''}</span>
        </div>)}
      {overrideNeeded && (
        <div className="banner danger" style={{ marginTop: 12 }} role="alert">
          <span className="grow">{overrideNeeded}</span>
        </div>)}
      {overrideNeeded && (
        <div style={{ marginTop: 10 }}>
          <Field label={t('orders.overrideReason')} required>
            <input value={overrideReason} placeholder={t('orders.overrideReasonPh')}
              onChange={(e) => setOverrideReason(e.target.value)} /></Field>
        </div>)}
      <div style={{ marginTop: 12 }}>
        <Field label={t('orders.deliveryAddress')}>
          <textarea value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
      </div>
      <h3 className="section-title" style={{ marginTop: 20 }}>{t('nav.products')}</h3>
      {errors.items && <div className="field-err" style={{ marginBottom: 8 }}>{errors.items}</div>}
      {lines.map((l, i) => (
        <div className="row order-line" key={i} style={{ marginBottom: 9, alignItems: 'flex-end' }}>
          <div className="grow"><label>{t('products.product')}</label>
            <EntityPicker entity="products" value={l.productId} placeholder={t('products.searchPlaceholder')}
              emptyLabel={t('orders.noProduct')}
              labelOf={(p) => `${nameOf(p)}${v(p, 'sku') ? ` (${v(p, 'sku')})` : ''}`}
              subOf={(p) => t('orders.stockCount', { count: v(p, 'stock', 'currentStock', 'current_stock') ?? 0 })}
              onChange={(id, row) => pickProduct(i, id, row)} /></div>
          <div style={{ width: 76 }}><label>{t('common.qty')}</label>
            <input type="text" inputMode="numeric" value={l.qty} onChange={(e) => setLine(i, { qty: e.target.value })} /></div>
          <div style={{ width: 120 }}><label>{t('orders.unitPrice')} ৳</label>
            <input type="text" inputMode="decimal" value={l.unitPrice} onChange={(e) => setLine(i, { unitPrice: e.target.value })} /></div>
          <div style={{ width: 110 }}><label>{t('common.discount')} ৳</label>
            <input type="text" inputMode="decimal" value={l.discount} onChange={(e) => setLine(i, { discount: e.target.value })} /></div>
          <div style={{ width: 120 }} className="right"><label>{t('orders.lineTotal')}</label>
            <div className="money" style={{ padding: '8px 0', fontWeight: 700 }}>
              {fmtMoney(toPaisa(l.unitPrice) * (parseQty(l.qty) || 0) - toPaisa(l.discount))}</div></div>
          <button className="icon-btn ghost" aria-label={t('common.removeLine')} disabled={lines.length === 1}
            onClick={() => setLines(lines.filter((_, j) => j !== i))}><X size={16} /></button>
        </div>
      ))}
      <button className="btn sm outline" onClick={() => setLines([...lines, { productId: '', qty: '1', unitPrice: '', discount: '' }])}>
        <Plus size={14} /> {t('common.addItem', { item: t('products.product') })}</button>
      <h3 className="section-title" style={{ marginTop: 20 }}>{t('orders.deliveryAndPayment')}</h3>
      <div className="grid cols3 form-grid">
        <Field label={t('orders.channel')}><select value={f.channel}
          onChange={(e) => setF({ ...f, channel: e.target.value })}>
          {ORDER_CHANNELS.map((c) => <option key={c} value={c}>{t(channelLabelKey(c))}</option>)}</select></Field>
        <Field label={t('orders.deliveryZone')}><select value={f.deliveryZoneId}
          onChange={(e) => { setDeliveryManual(false);
            setF({ ...f, deliveryZoneId: e.target.value }); }}>
          <option value="">{t('orders.noZone')}</option>
          {zoneRows.map((z) => <option key={z.id} value={z.id}>
            {lang === 'bn' && (z.nameBn ?? z.name_bn) ? (z.nameBn ?? z.name_bn) : (z.nameEn ?? z.name_en ?? z.name)} · {fmtMoney(z.chargePaisa ?? z.charge_paisa)}</option>)}
        </select>{zoneHint && <span className="muted small">{zoneHint}</span>}</Field>
        <Field label={`${t('orders.deliveryCharge')} ৳`}><input type="text" inputMode="decimal" value={f.deliveryCharge}
          onChange={(e) => { setDeliveryManual(true);
            setF({ ...f, deliveryCharge: e.target.value }); }} /></Field>
        {!editing && <Field label={t('orders.couponCode')}><input value={f.couponCode}
          placeholder="EID10" style={{ textTransform: 'uppercase' }}
          onChange={(e) => setF({ ...f, couponCode: e.target.value.toUpperCase() })} /></Field>}
        <Field label={t('orders.tags')}><input value={f.tags} placeholder={t('orders.tagsPh')}
          onChange={(e) => setF({ ...f, tags: e.target.value })} /></Field>
        <Field label={t('orders.assignee')}><select value={f.assignedUserId}
          onChange={(e) => setF({ ...f, assignedUserId: e.target.value })}>
          <option value="">{t('orders.unassigned')}</option>
          {userRows.map((u) => <option key={u.id} value={u.id}>
            {u.display_name ?? u.displayName ?? u.username}</option>)}
        </select></Field>
        <Field label={`${t('orders.advancePaid')} ৳`}><input type="text" inputMode="decimal" value={f.advance}
          onChange={(e) => setF({ ...f, advance: e.target.value })} /></Field>
        <Field label={t('orders.paymentMethod')}><select value={f.paymentMethod}
          onChange={(e) => setF({ ...f, paymentMethod: e.target.value })}>
          {METHOD_VALUES.map((m) => <option key={m} value={m}>{methodLabel(lang, m)}</option>)}</select></Field>
        <Field label={t('orders.courier')}>
          <EntityPicker entity="couriers" value={f.courierId}
            placeholder={t('orders.courier')} emptyLabel={t('orders.noCourierYet')}
            subOf={(r) => String(v(r, 'phone') ?? '')}
            onChange={(id) => setF({ ...f, courierId: id })} /></Field>
        <Field label={t('orders.trackingId')}><input value={f.trackingId}
          onChange={(e) => setF({ ...f, trackingId: e.target.value })} /></Field>
        <Field label={`${t('common.notes')} / ${t('orders.instructions')}`}><input value={f.notes}
          onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}

/** Order event timeline via orders.getTimeline {id} (Track C; falls back to
 *  orders.timeline). Read-only, so enabled in demo; degrades to a muted note
 *  if unavailable. Event labels are translated from type/status here — core
 *  titles are English data and are not shown verbatim. */
function OrderTimeline({ orderId }: { orderId: any }) {
  const { t, lang } = useI18n();
  const { data, error, loading } = useLoad(async () => {
    try { return await call('orders.getTimeline', { id: orderId }); }
    catch { return call('orders.timeline', { id: orderId }); }
  }, [orderId]);
  const events: Row[] = Array.isArray(data) ? data
    : Array.isArray(data?.events) ? data.events : asRows(data);
  const label = (e: Row): string => {
    switch (String(v(e, 'type') ?? '')) {
      case 'created': return t('timeline.created');
      case 'status': return t('timeline.status', { status: statusLabel(lang, v(e, 'status')) });
      case 'payment': return t('timeline.payment');
      case 'refund': return t('timeline.refund');
      case 'cod_settlement': return t('timeline.codSettlement');
      case 'shipment': return t('timeline.shipment');
      case 'settlement': return t('timeline.settlement');
      case 'return': return t('timeline.return');
      case 'exchange': return t('timeline.exchange');
      default: return t('timeline.audit');
    }
  };
  return (
    <div>
      <h3 className="section-title" style={{ marginTop: 18 }}>{t('orders.timeline')}</h3>
      {loading && <Spinner />}
      {!loading && error && <p className="muted small">{t('orders.timelineUnavailable')}</p>}
      {!loading && !error && (events.length === 0
        ? <p className="muted small">{t('orders.timelineEmpty')}</p>
        : events.map((e, i) => (
          <div key={e.id ?? i} className="list-row">
            <span className="muted small nowrap">
              {formatDateTimeLang(lang, v(e, 'at', 'createdAt', 'created_at', 'date', 'timestamp'))}</span>
            <span className="grow">{label(e)}
              {(v(e, 'detail') || v(e, 'user', 'actor', 'userName')) &&
                <span className="small muted" style={{ display: 'block' }}>
                  {[v(e, 'detail'), v(e, 'user', 'actor', 'userName')].filter(Boolean).join(' · ')}</span>}
            </span>
            {v(e, 'amountPaisa') !== undefined && Number(v(e, 'amountPaisa')) !== 0 &&
              <span className="money nowrap">{fmtMoney(v(e, 'amountPaisa'))}</span>}
            {v(e, 'status') && <StatusBadge status={v(e, 'status')} />}
          </div>)))}
    </div>
  );
}

export default function Orders() {
  const { t, lang } = useI18n();
  const { can, globalSearch, newOrderSignal, demo, readOnly } = useApp();
  const locked = demo || readOnly;
  const { confirm, toast } = useUi();
  const { run } = useAction();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [channel, setChannel] = useState('all');
  const [bulkPrint, setBulkPrint] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<any>>(new Set());
  const [bulkStatus, setBulkStatus] = useState('confirmed');
  const [form, setForm] = useState<{ open: boolean; order?: Row | null }>({ open: false });
  const [print, setPrint] = useState<{ orderId: any; kind: string } | null>(null);
  const [detail, setDetail] = useState<Row | null>(null);
  const [visibleCount, setVisibleCount] = useState(100);

  const [debouncedSearch, setDebouncedSearch] = useState('');
  useEffect(() => {
    const id = setTimeout(() => setDebouncedSearch(search), 250);
    return () => clearTimeout(id);
  }, [search]);
  const effectiveSearch = debouncedSearch || globalSearch;
  const { data, error, loading, reload } = useLoad(
    () => call('orders.list', { search: effectiveSearch || undefined, limit: 200,
      filters: { ...(status === 'all' ? {} : { status }),
        ...(channel === 'all' ? {} : { channel }) } }),
    [effectiveSearch, status, channel]);
  const orders = asRows(data);
  const visibleOrders = orders.slice(0, visibleCount);
  useEffect(() => { setVisibleCount(100); }, [effectiveSearch, status]);
  useEffect(() => { if (newOrderSignal > 0 && !locked && can('orders', 'create')) setForm({ open: true }); },
    [newOrderSignal]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (id: any) => setSelected((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });

  async function exportCsv() {
    await run(async () => {
      const res = await call('orders.exportCsv', { search: effectiveSearch || undefined,
        filters: status === 'all' ? undefined : { status } });
      downloadText(`orders-${new Date().toISOString().slice(0, 10)}.csv`,
        typeof res === 'string' ? res : res?.csv ?? '');
    }, t('orders.exported'));
  }

  return (
    <div>
      <PageHead eyebrow={t('orders.eyebrow')} title={t('orders.title')} sub={t('orders.sub')}>
        {can('orders', 'export') && <button className="btn outline" onClick={exportCsv}><Download size={16} /> {t('common.exportCsv')}</button>}
        {(can('orders', 'create') || locked) && <button className="btn gold" disabled={locked}
          title={locked ? t('demo.disabled') : undefined} onClick={() => setForm({ open: true })}>
          <Plus size={16} /> {t('orders.new')} <span className="kbd">Ctrl+N</span></button>}
      </PageHead>
      <div className="toolbar filter-bar orders-filter">
        <SearchInput value={search} onChange={setSearch} placeholder={t('orders.searchPlaceholder')} />
        <select value={channel} aria-label={t('orders.channel')} style={{ width: 170 }}
          onChange={(e) => setChannel(e.target.value)}>
          <option value="all">{t('orders.allChannels')}</option>
          {ORDER_CHANNELS.map((c) => <option key={c} value={c}>{t(channelLabelKey(c))}</option>)}
        </select>
        <div className="tabs" style={{ flex: '1 1 100%', borderRadius: 18, overflow: 'visible' }}>
          {['all', ...ORDER_STATUSES].map((s) => (
            <button key={s} className={status === s ? 'active' : ''} onClick={() => setStatus(s)}>{statusLabel(lang, s)}</button>))}
        </div>
        {!loading && !error && <span className="chip"><ShoppingBag size={14} /> {t('orders.shown', { count: orders.length })}</span>}
        <DensityToggle />
      </div>
      {selected.size > 0 && (
        <div className="toolbar filter-bar bulk-bar">
          <span className="chip">{t('orders.selected', { count: selected.size })}</span>
          <label style={{ margin: 0 }}>{t('orders.setStatus')}</label>
          <select value={bulkStatus} disabled={locked} title={locked ? t('demo.disabled') : undefined}
            onChange={(e) => setBulkStatus(e.target.value)}>
            {ORDER_STATUSES.map((s) => <option key={s} value={s}>{statusLabel(lang, s)}</option>)}
          </select>
          <button className="btn primary sm" disabled={locked} title={locked ? t('demo.disabled') : undefined}
            onClick={async () => {
              const ids = [...selected];
              const prev = orders.filter((o) => selected.has(o.id))
                .map((o) => ({ id: o.id, status: String(o.status) }));
              if (!await confirm(t('orders.updateCount', { count: ids.length }),
                t('orders.bulkBody', { status: statusLabel(lang, bulkStatus) }),
                { okLabel: t('orders.applyStatus') })) return;
              const ok = await run(async () => {
                await call('orders.bulkStatus', { ids, status: bulkStatus });
                setSelected(new Set()); reload();
              });
              if (ok) toast(t('orders.bulkDone', { count: ids.length, status: statusLabel(lang, bulkStatus) }), 'ok', {
                label: t('common.undo'), onClick: () => {
                  const byStatus = new Map<string, any[]>();
                  prev.forEach((p) => byStatus.set(p.status, [...(byStatus.get(p.status) ?? []), p.id]));
                  run(async () => {
                    for (const [st, group] of byStatus)
                      await call('orders.bulkStatus', { ids: group, status: st });
                    reload();
                  }, t('orders.bulkUndone'));
                } });
            }}>{t('orders.applyStatus')}</button>
          {can('orders', 'print') && <>
            <button className="btn sm outline" onClick={() => setBulkPrint('a4-picklist')}>
              <Printer size={14} /> {t('orders.pickList')}</button>
            <button className="btn sm outline" onClick={() => setBulkPrint('a4-dispatch')}>
              <Printer size={14} /> {t('orders.dispatchSheet')}</button>
          </>}
          <button className="btn sm outline" onClick={() => setSelected(new Set())}>{t('common.clearSelection')}</button>
        </div>
      )}
      {loading && orders.length === 0 && <SkeletonRows label={t('orders.loading')} />}
      {error && <ErrorBox msg={error} onRetry={reload} />}
      {!loading && !error && (orders.length === 0
        ? <div className="card"><Empty title={t('orders.noneHere')} icon={<ShoppingBag size={30} />}
            msg={effectiveSearch || status !== 'all'
              ? t('orders.noMatch')
              : t('orders.noneYet')}
            action={(can('orders', 'create') || locked) && (
              <button className="btn gold" disabled={locked} title={locked ? t('demo.disabled') : undefined}
                onClick={() => setForm({ open: true })}><Plus size={16} /> {t('orders.new')}</button>)} /></div>
        : (
          <div className="table-wrap scroll-area orders-table-wrap"><table className="orders-table">
            <colgroup><col className="col-check" /><col className="col-order" />
              <col className="col-customer" /><col className="col-status" />
              <col className="col-courier" /><col className="col-money" />
              <col className="col-money col-advance" /><col className="col-remaining" />
              <col className="col-actions" /></colgroup>
            <thead><tr><th className="check-cell"><input type="checkbox" style={{ width: 'auto' }}
                title={t('orders.selectAllShown')} aria-label={t('orders.selectAllShown')}
                checked={orders.length > 0 && orders.every((o) => selected.has(o.id))}
                onChange={(e) => setSelected(e.target.checked ? new Set(orders.map((o) => o.id)) : new Set())} /></th><th>{t('orders.order')}</th><th>{t('orders.customer')}</th><th>{t('common.status')}</th><th className="courier-head" title={t('orders.courierTracking')}><span className="th-full">{t('orders.courierTracking')}</span><span className="th-short">{t('orders.courier')}</span></th>
              <th className="right money-head">{t('common.total')}</th><th className="right money-head">{t('orders.advance')}</th><th className="right money-head">{t('orders.remaining')}</th><th className="actions-head"><span className="orders-sr-only">{t('common.actions')}</span></th></tr></thead>
            <tbody>{visibleOrders.map((o) => {
              const total = Number(v(o, 'totalPaisa', 'total_paisa', 'total') ?? 0);
              const advance = Number(v(o, 'advancePaisa', 'advance_paisa') ?? 0);
              // paid_paisa includes advance + later payments/settlements;
              // total - advance overstated the balance after a part payment.
              const paid = Number(v(o, 'paidPaisa', 'paid_paisa') ?? advance);
              const remaining = Math.max(0, total - paid);
              return (
                <tr key={o.id}>
                  <td className="check-cell"><input type="checkbox" style={{ width: 'auto' }} checked={selected.has(o.id)}
                    onChange={() => toggle(o.id)} aria-label={t('orders.selectOrder')} /></td>
                  <td className="cell-order"><b className="cell-code">#{orderCode(o)}</b>
                    <span className="muted small cell-sub"><span className="cell-date">{formatDateLang(lang, v(o, 'createdAt', 'created_at', 'date'))}</span><span className="cell-channel"><span className="cell-sep">{' · '}</span>{t(channelLabelKey(String(v(o, 'channel') ?? 'other')))}
                      {v(o, 'packedAt', 'packed_at') ? <span className="cell-packed">{` · ${t('orders.packed')}`}</span> : null}</span></span>
                    {(v(o, 'trackingId', 'tracking_id') ?? v(o, 'internalTrackingId', 'internal_tracking_id')) &&
                      <span className="muted small cell-sub cell-tracking-merged"
                        title={String(v(o, 'trackingId', 'tracking_id') ?? v(o, 'internalTrackingId', 'internal_tracking_id'))}>
                        {v(o, 'trackingId', 'tracking_id') ?? v(o, 'internalTrackingId', 'internal_tracking_id')}</span>}</td>
                  <td className="cell-customer"><div className="row">
                    <span className="avatar" aria-hidden>{initials(String(v(o, 'customerName', 'customer_name') ?? '?'))}</span>
                    <div className="cust-cell">
                      <span className="cell-truncate" title={String(v(o, 'customerName', 'customer_name') ?? '')}>{v(o, 'customerName', 'customer_name') ?? '—'}</span>
                      <span className="muted small cell-sub cust-sub">{v(o, 'phone', 'customerPhone') ?? ''}
                        {v(o, 'customerRiskFlag', 'customer_risk_flag') &&
                          v(o, 'customerRiskFlag', 'customer_risk_flag') !== 'none' &&
                          <> <RiskBadge risk={{ riskFlag: v(o, 'customerRiskFlag', 'customer_risk_flag') }} /></>}
                      </span></div>
                  </div></td>
                  <td className="cell-status">{can('orders', 'edit') || locked
                    ? <select value={o.status} data-status={String(o.status ?? '')} aria-label={t('orders.statusLabel')}
                        disabled={locked} title={locked ? t('demo.disabled') : statusLabel(lang, o.status)}
                        onChange={(e) => run(async () => {
                          await call('orders.setStatus', { id: o.id, status: e.target.value }); reload();
                        }, t('orders.statusUpdated'))}>
                        {ORDER_STATUSES.map((s) => <option key={s} value={s}>{statusLabel(lang, s)}</option>)}
                      </select>
                    : <StatusBadge status={o.status} />}</td>
                  <td className="cell-courier"><span className="cell-truncate" title={String(v(o, 'courierName', 'courier_name') ?? '')}>{v(o, 'courierName', 'courier_name') ?? '—'}</span>
                    <span className="muted small cell-sub cell-tracking"
                      title={String(v(o, 'trackingId', 'tracking_id') ?? v(o, 'internalTrackingId', 'internal_tracking_id') ?? '')}>{v(o, 'trackingId', 'tracking_id') ?? v(o, 'internalTrackingId', 'internal_tracking_id') ?? ''}</span></td>
                  <td className="right nowrap money money-cell">{fmtMoney(total)}</td>
                  <td className="right nowrap money money-cell muted">{fmtMoney(advance)}</td>
                  <td className="right nowrap money money-cell remaining-cell"><b>{fmtMoney(remaining)}</b></td>
                  <td className="actions-cell"><div className="orders-actions">
                    <button className="btn sm outline act-labelled" title={t('orders.viewDetails')} onClick={() => run(async () =>
                      setDetail(await call('orders.get', { id: o.id })))}><Eye size={15} /> {t('common.view')}</button>
                    {can('orders', 'print') && (
                      <PrintMenuButton onPick={(kind) => setPrint({ orderId: o.id, kind })} />)}
                    {(can('orders', 'edit') || locked) && <button className="icon-btn ghost act-icon" disabled={locked}
                      aria-label={t('common.edit')}
                      title={locked ? t('demo.disabled') : t('common.edit')} onClick={() => run(async () =>
                      setForm({ open: true, order: await call('orders.get', { id: o.id }) }))}><Pencil size={16} /></button>}
                    {(can('orders', 'create') || locked) && <button className="icon-btn ghost act-icon" disabled={locked}
                      aria-label={t('orders.duplicate')}
                      title={locked ? t('demo.disabled') : t('orders.duplicate')}
                      onClick={() => run(async () => { await call('orders.duplicate', { id: o.id }); reload(); }, t('orders.duplicated'))}>
                      <Copy size={16} /></button>}
                    {(can('orders', 'edit') || locked) && (
                      <button className="icon-btn ghost act-icon" disabled={locked}
                        aria-label={v(o, 'packedAt', 'packed_at') ? t('orders.unpack') : t('orders.pack')}
                        title={locked ? t('demo.disabled')
                          : v(o, 'packedAt', 'packed_at') ? t('orders.unpack') : t('orders.pack')}
                        onClick={() => run(async () => {
                          await call('orders.pack', { id: o.id }); reload();
                        }, t('orders.packedToggled'))}>
                        <PackageCheck size={16}
                          color={v(o, 'packedAt', 'packed_at') ? 'var(--accent)' : undefined} /></button>)}
                    {(can('orders', 'delete') || locked) && o.status !== 'cancelled' && (
                      <button className="icon-btn ghost act-icon" disabled={locked}
                        aria-label={t('orders.cancelOrder')}
                        title={locked ? t('demo.disabled') : t('orders.cancelOrder')} onClick={async () => {
                        if (await confirm(t('orders.cancelConfirm'), t('orders.cancelBody', { no: orderCode(o) }),
                          { danger: true, okLabel: t('orders.cancelOrder') }))
                          run(async () => { await call('orders.cancel', { id: o.id }); reload(); }, t('orders.cancelled'));
                      }}><Ban size={16} color="var(--danger)" /></button>)}
                    </div></td>
                </tr>);
            })}</tbody>
            <tfoot><tr>
              <td colSpan={5} className="foot-count">{t('orders.shown', { count: orders.length })}</td>
              <td className="right nowrap money money-cell">{fmtMoney(orders.reduce((s, o) => s + Number(v(o, 'totalPaisa', 'total_paisa', 'total') ?? 0), 0))}</td>
              <td className="right nowrap money money-cell">{fmtMoney(orders.reduce((s, o) => s + Number(v(o, 'advancePaisa', 'advance_paisa') ?? 0), 0))}</td>
              <td className="right nowrap money money-cell remaining-cell">{fmtMoney(orders.reduce((s, o) => {
                const t = Number(v(o, 'totalPaisa', 'total_paisa', 'total') ?? 0);
                const a = Number(v(o, 'paidPaisa', 'paid_paisa', 'advancePaisa', 'advance_paisa') ?? 0);
                return s + Math.max(0, t - a);
              }, 0))}</td>
              <td className="actions-cell" />
            </tr></tfoot>
          </table></div>
        ))}
      {!loading && !error && orders.length > visibleOrders.length && (
        <div className="table-foot row" style={{ marginTop: 8, border: '1px solid var(--border)', borderRadius: 'var(--radius)' }}>
          <span className="small muted grow">{t('orders.shown', { count: fmtNum(visibleOrders.length) })} / {fmtNum(orders.length)}</span>
          <button className="btn sm outline" onClick={() => setVisibleCount((c) => c + 100)}>
            {t('common.showMore')} ({fmtNum(orders.length)})</button>
        </div>)}
      {form.open && <OrderForm initial={form.order} onClose={() => setForm({ open: false })} onSaved={reload} />}
      {print && <PrintPreview orderId={print.orderId} kind={print.kind} onClose={() => setPrint(null)} />}
      {bulkPrint && <PrintModal title={bulkPrint === 'a4-picklist'
          ? t('orders.pickList') : t('orders.dispatchSheet')}
        params={{ kind: bulkPrint, orderIds: [...selected] }}
        onClose={() => setBulkPrint(null)} />}
      {detail && (
        <Modal wide title={t('orders.detailTitle', { no: orderCode(detail) })} onClose={() => setDetail(null)}
          footer={<><CopyMessageButton orderId={detail.id} />
            <button className="btn" onClick={() => setDetail(null)}>{t('common.close')}</button></>}>
          <div className="grid cols2 equal-row">
            <div className="card">
              <div className="card-head"><span className="avatar" aria-hidden>
                {initials(String(v(detail, 'customerName', 'customer_name') ?? '?'))}</span>
                <div><b>{v(detail, 'customerName', 'customer_name') ?? '—'}</b>
                  <div className="muted small">{v(detail, 'phone') ?? ''}</div></div></div>
              <div className="kv">
                {v(detail, 'altPhone', 'alt_phone') && <><span className="kv-k">{t('common.altPhone')}</span><span className="kv-v">{v(detail, 'altPhone', 'alt_phone')}</span></>}
                <span className="kv-k">{t('orders.deliveryAddress')}</span><span className="kv-v">{v(detail, 'address') ?? '—'}</span>
              </div>
            </div>
            <div className="card">
              <div className="kv">
                <span className="kv-k">{t('common.status')}</span><span className="kv-v"><StatusBadge status={detail.status} /></span>
                <span className="kv-k">{t('orders.courier')}</span><span className="kv-v">{v(detail, 'courierName') ?? '—'}</span>
                <span className="kv-k">{t('orders.channel')}</span>
                <span className="kv-v">{t(channelLabelKey(String(v(detail, 'channel') ?? 'other')))}
                  {Array.isArray(detail.tags) && detail.tags.length
                    ? ` · ${detail.tags.join(', ')}` : ''}
                  {v(detail, 'assigneeName', 'assignee_name')
                    ? ` · ${t('orders.assignee')}: ${v(detail, 'assigneeName', 'assignee_name')}` : ''}</span>
                {detail.customerRisk && <><span className="kv-k">{t('orders.customerRisk')}</span>
                  <span className="kv-v"><RiskBadge risk={detail.customerRisk} />{' '}
                    {t('orders.riskSummary', { orders: detail.customerRisk.orders,
                      returned: detail.customerRisk.returned,
                      pct: detail.customerRisk.returnPct })}</span></>}
                {v(detail, 'couponCode', 'coupon_code') && <>
                  <span className="kv-k">{t('orders.couponCode')}</span>
                  <span className="kv-v">{v(detail, 'couponCode', 'coupon_code')} · −
                    {fmtMoney(v(detail, 'couponDiscountPaisa', 'coupon_discount_paisa'))}</span></>}
                <span className="kv-k">{t('orders.trackingId')}</span>
                <span className="kv-v">{v(detail, 'trackingId', 'tracking_id') ?? v(detail, 'internalTrackingId', 'internal_tracking_id') ?? '—'}</span>
                {v(detail, 'trackingId', 'tracking_id') && v(detail, 'internalTrackingId', 'internal_tracking_id')
                  && String(v(detail, 'trackingId', 'tracking_id')) !== String(v(detail, 'internalTrackingId', 'internal_tracking_id')) && <>
                  <span className="kv-k">{t('orders.internalTrackingId')}</span>
                  <span className="kv-v">{v(detail, 'internalTrackingId', 'internal_tracking_id')}</span></>}
                <span className="kv-k">{t('orders.paymentMethod')}</span>
                <span className="kv-v"><MethodBadge lang={lang} method={v(detail, 'paymentMethod', 'payment_method')} /></span>
                <span className="kv-k">{t('orders.orderDate')}</span><span className="kv-v">{formatDateLang(lang, v(detail, 'createdAt', 'created_at', 'date'))}</span>
              </div>
            </div>
          </div>
          {can('orders', 'print') && (
            <div className="row wrap" style={{ marginTop: 16 }}>
              <span className="muted small"><b>{t('common.print')}:</b></span>
              {PRINT_KINDS.map((p) => (
                <button key={p.kind} className="btn sm outline"
                  onClick={() => setPrint({ orderId: detail.id, kind: p.kind })}>
                  <Printer size={14} /> {t(p.labelKey)}</button>))}
            </div>)}
          <h3 className="section-title" style={{ marginTop: 18 }}>{t('orders.items')}</h3>
          {Array.isArray(detail.items) && detail.items.length ? (
            <div className="table-wrap scroll-area detail-items"><table className="detail-items-table"><thead><tr><th>{t('products.product')}</th><th className="right">{t('common.qty')}</th><th className="right">{t('orders.unitPrice')}</th><th className="right">{t('common.discount')}</th><th className="right">{t('orders.lineTotal')}</th></tr></thead>
              <tbody>{detail.items.map((i: Row, ix: number) => (
                <tr key={ix}><td><span className="cell-truncate" title={String(v(i, 'productName', 'name') ?? '')}>{v(i, 'productName', 'name') ?? '—'}</span></td>
                  <td className="right num">{v(i, 'qty', 'quantity')}</td>
                  <td className="right money">{fmtMoney(v(i, 'unitPricePaisa', 'unit_price_paisa'))}</td>
                  <td className="right money muted">{fmtMoney(v(i, 'discountPaisa', 'discount_paisa'))}</td>
                  <td className="right money"><b>{fmtMoney(
                    Number(v(i, 'unitPricePaisa', 'unit_price_paisa') ?? 0) * Number(v(i, 'qty', 'quantity') ?? 0)
                    - Number(v(i, 'discountPaisa', 'discount_paisa') ?? 0))}</b></td></tr>))}
              </tbody></table></div>
          ) : <Empty msg={t('orders.noItems')} />}
          <div className="divider" />
          <div className="kv" style={{ maxWidth: 440, marginLeft: 'auto' }}>
            <span className="kv-k">{t('orders.deliveryCharge')}</span>
            <span className="kv-v money">{fmtMoney(v(detail, 'deliveryChargePaisa', 'delivery_charge_paisa'))}</span>
            <span className="kv-k">{t('common.total')}</span>
            <span className="kv-v money kv-total">{fmtMoney(v(detail, 'totalPaisa', 'total_paisa'))}</span>
            <span className="kv-k">{t('orders.advancePaid')}</span>
            <span className="kv-v money">{fmtMoney(v(detail, 'advancePaisa', 'advance_paisa'))}</span>
            <span className="kv-k">{t('orders.remainingCod')}</span>
            <span className="kv-v money kv-total">{fmtMoney(v(detail, 'duePaisa', 'codAmountPaisa', 'remainingPaisa', 'remaining_paisa') ?? Math.max(0, Number(v(detail, 'totalPaisa', 'total_paisa') ?? 0) - Number(v(detail, 'paidPaisa', 'paid_paisa') ?? 0)))}</span>
          </div>
          {detail.notes && <div className="banner" style={{ marginTop: 14 }}><span><b>{t('common.notes')}:</b> {detail.notes}</span></div>}
          <OrderTimeline orderId={detail.id} />
        </Modal>
      )}
    </div>
  );
}

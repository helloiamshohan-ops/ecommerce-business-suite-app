import { useState } from 'react';
import { Banknote, History, Receipt, Scale } from 'lucide-react';
import { call } from '../api';
import { CrudPage } from '../components/crud';
import { PrintModal, RiskBadge } from './Wave2';
import { Empty, ErrorBox, Modal, Spinner, StatusBadge, useLoad } from '../components/ui';
import type { Row } from '../types';
import { enumLabel, formatDateLang, useI18n, type TranslationKey } from '../i18n';
import { MethodBadge } from './Finance';
import { fmtMoney, nameOf, v } from '../utils';

const due = (r: Row) => Number(v(r, 'duePaisa', 'due_paisa', 'outstandingPaisa', 'balancePaisa', 'due') ?? 0);
const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
const personCell = (r: Row, sub: string) => (
  <div className="row">
    <span className="avatar" aria-hidden>{initials(nameOf(r))}</span>
    <div><b>{nameOf(r)}</b><div className="muted small num">{sub || '—'}</div></div>
  </div>
);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Human code only (CUS-/ORD-…); raw UUIDs never reach the UI (DA-001/003). */
const humanCode = (r: Row, ...keys: string[]): string | null => {
  const c = String(v(r, ...keys) ?? '').trim();
  return c && !UUID_RE.test(c) ? c : null;
};
/** Missing aggregate renders —, never a fake ৳0 (DA-010). */
const moneyOrDash = (val: any) => val === undefined || val === null
  ? <span className="money muted">—</span> : <span className="money">{fmtMoney(val)}</span>;
const CATEGORY_TONE: Record<string, string> = {
  vip: 'gold', risky: 'danger', wholesale: 'info', new: 'info', regular: 'ok',
};
const dueCell = (r: Row) => due(r) > 0
  ? <span className="badge warn"><span className="pill-dot" /><span className="money">{fmtMoney(due(r))}</span></span>
  : <span className="money muted">{fmtMoney(0)}</span>;

function HistoryModal({ entity, row, onClose }: { entity: string; row: Row; onClose: () => void }) {
  const { t, lang } = useI18n();
  const { data, error, loading } = useLoad<Row>(() => call(`${entity}.get`, { id: row.id }), [row.id]);
  const sections: [TranslationKey, any][] = data ? [
    ['nav.orders', v(data, 'orders', 'orderHistory', 'recentOrders')],
    ['nav.purchases', v(data, 'purchases', 'purchaseHistory')],
    ['nav.payments', v(data, 'payments', 'paymentHistory')],
    ['nav.returns', v(data, 'returns', 'returnHistory')],
  ] : [];
  return (
    <Modal wide title={t('people.historyTitle', { name: nameOf(row) })} onClose={onClose}
      footer={<button className="btn" onClick={onClose}>{t('common.close')}</button>}>
      {loading && <Spinner />}
      {error && <ErrorBox msg={error} />}
      {data && (
        <>
          <div className="row" style={{ marginBottom: 14 }}>
            <span className="avatar" aria-hidden>{initials(nameOf(row))}</span>
            <div><b>{nameOf(row)}</b>
              <div className="muted small">{v(data, 'phone') ?? v(row, 'phone') ?? ''}</div></div>
          </div>
          <div className="grid cols3">
            <div className="kpi"><div className="ic"><Receipt size={19} /></div>
              <div className="val money">{moneyOrDash(v(data, 'totalPurchasePaisa', 'totalPurchasedPaisa', 'totalPurchase', 'totalSalesPaisa'))}</div>
              <div className="lbl">{t('common.totalValue')}</div></div>
            <div className="kpi"><div className="ic"><Banknote size={19} /></div>
              <div className="val money">{moneyOrDash(v(data, 'paidPaisa', 'totalPaidPaisa'))}</div>
              <div className="lbl">{t('common.paid')}</div></div>
            <div className="kpi"><div className="ic warn"><Scale size={19} /></div>
              <div className="val money">{fmtMoney(due(data))}</div><div className="lbl">{t('customers.outstandingDue')}</div></div>
          </div>
          <div className="kv" style={{ marginTop: 14 }}>
            {v(data, 'phone') && <><span className="kv-k">{t('common.phone')}</span><span className="kv-v">{v(data, 'phone')}</span></>}
            {v(data, 'altPhone', 'alt_phone') && <><span className="kv-k">{t('common.altPhone')}</span><span className="kv-v">{v(data, 'altPhone', 'alt_phone')}</span></>}
            {v(data, 'address') && <><span className="kv-k">{t('common.address')}</span><span className="kv-v" style={{ textAlign: 'left' }}>{v(data, 'address')}</span></>}
            {data.notes && <><span className="kv-k">{t('common.notes')}</span><span className="kv-v" style={{ textAlign: 'left' }}>{data.notes}</span></>}
          </div>
          {sections.filter(([, rows]) => Array.isArray(rows)).map(([labelKey, rows]) => (
            <div key={labelKey}>
              <h3 className="section-title" style={{ marginTop: 18 }}>{t(labelKey)}</h3>
              {rows.length === 0 ? <p className="muted small">{t('people.noSectionYet', { section: t(labelKey) })}</p> : (
                <div className="table-wrap scroll-table"><table style={{ minWidth: 0 }}><thead><tr><th>{t('common.reference')}</th><th>{t('common.date')}</th><th>{t('people.statusMethod')}</th><th className="right">{t('common.amount')}</th></tr></thead>
                  <tbody>{rows.map((r: Row, i: number) => (
                    <tr key={r.id ?? i}>
                      <td className="nowrap"><b>{humanCode(r, 'code', 'orderCode', 'order_code') ? `#${humanCode(r, 'code', 'orderCode', 'order_code')}` : '—'}</b></td>
                      <td className="nowrap">{formatDateLang(lang, v(r, 'createdAt', 'created_at', 'date'))}</td>
                      <td>{r.status ? <StatusBadge status={r.status} /> : v(r, 'method') ? <MethodBadge lang={lang} method={v(r, 'method')} /> : enumLabel(lang, v(r, 'type'))}</td>
                      <td className="right money"><b>{fmtMoney(v(r, 'totalPaisa', 'amountPaisa', 'total_paisa', 'amount_paisa'))}</b></td></tr>))}
                  </tbody></table></div>)}
            </div>
          ))}
          {sections.every(([, rows]) => !Array.isArray(rows)) &&
            <Empty msg={t('people.noHistory')} />}
        </>
      )}
    </Modal>
  );
}

export function Customers() {
  const { t, lang } = useI18n();
  const [history, setHistory] = useState<Row | null>(null);
  const [statement, setStatement] = useState<Row | null>(null);
  return (
    <div>
      <CrudPage entity="customers" module="customers" eyebrow={t('people.customersEyebrow')} title={t('customers.title')}
        singular={t('customers.customer')}
        sub={t('customers.sub')}
        searchPlaceholder={t('customers.searchPlaceholder')}
        onRowClick={setHistory}
        extraActions={(r) => (<>
          <button className="icon-btn ghost" title={t('people.statement')} onClick={() => setStatement(r)}><Receipt size={16} /></button>
          <button className="icon-btn ghost" title={t('common.history')} onClick={() => setHistory(r)}><History size={16} /></button></>)}
        columns={[
          { label: t('customers.customer'), render: (c) => personCell(c,
            [v(c, 'phone'), humanCode(c, 'code') ? `#${humanCode(c, 'code')}` : null].filter(Boolean).join(' · ')) },
          { label: t('common.address'), render: (c) => <span className="muted">{v(c, 'address') ?? '—'}</span> },
          { label: t('common.category'), render: (c) => {
            const cat = String(v(c, 'category', 'type') ?? 'regular').toLowerCase();
            return <span className={`badge ${CATEGORY_TONE[cat] ?? 'info'}`}><span className="pill-dot" />{enumLabel(lang, cat)}</span>;
          } },
          { label: t('orders.customerRisk'), render: (c) => (
            <RiskBadge risk={{ riskFlag: v(c, 'riskFlag', 'risk_flag') }} />) },
          { label: t('customers.creditLimit'), right: true, render: (c) =>
            v(c, 'creditLimitPaisa', 'credit_limit_paisa') == null
              ? <span className="muted">{t('customers.noLimit')}</span>
              : moneyOrDash(v(c, 'creditLimitPaisa', 'credit_limit_paisa')) },
          { label: t('customers.totalPurchases'), right: true, render: (c) => moneyOrDash(v(c, 'totalPurchasePaisa', 'totalPurchasedPaisa', 'totalPurchase')) },
          { label: t('common.due'), right: true, render: dueCell },
        ]}
        fields={[
          { key: 'name', label: t('customers.name'), required: true },
          { key: 'phone', label: t('common.phone'), required: true, placeholder: '01XXXXXXXXX' },
          { key: 'altPhone', label: t('common.altPhone'), readKeys: ['altPhone', 'alt_phone'] },
          { key: 'category', label: t('common.category'), type: 'select', options: [
            { value: 'regular', label: t('enum.regular') }, { value: 'vip', label: t('enum.vip') },
            { value: 'new', label: t('enum.new') }, { value: 'risky', label: t('enum.risky') },
            { value: 'wholesale', label: t('customers.wholesale') }] },
          { key: 'creditLimitPaisa', label: `${t('customers.creditLimit')} ৳`, type: 'money',
            nullableMoney: true, readKeys: ['creditLimitPaisa', 'credit_limit_paisa'],
            help: t('customers.creditLimitHelp') },
          { key: 'riskFlag', label: t('customers.riskFlag'), type: 'select',
            readKeys: ['riskFlag', 'risk_flag'], options: [
              { value: 'none', label: t('risk.none') },
              { value: 'watch', label: t('risk.watch') },
              { value: 'blacklisted', label: t('risk.blacklisted') }] },
          { key: 'riskNote', label: t('customers.riskNote'), readKeys: ['riskNote', 'risk_note'] },
          { key: 'tags', label: t('products.tags') },
          { key: 'address', label: t('common.address'), type: 'textarea' },
          { key: 'notes', label: t('common.notes'), type: 'textarea' },
        ]} />
      {history && <HistoryModal entity="customers" row={history} onClose={() => setHistory(null)} />}
      {statement && <PrintModal title={t('people.statement')}
        params={{ kind: 'a4-statement', partyType: 'customer', partyId: statement.id }}
        onClose={() => setStatement(null)} />}
    </div>
  );
}

export function Suppliers() {
  const { t } = useI18n();
  const [history, setHistory] = useState<Row | null>(null);
  const [statement, setStatement] = useState<Row | null>(null);
  return (
    <div>
      <CrudPage entity="suppliers" module="suppliers" eyebrow={t('people.suppliersEyebrow')} title={t('suppliers.title')}
        singular={t('suppliers.supplier')}
        sub={t('suppliers.sub')}
        searchPlaceholder={t('suppliers.searchPlaceholder')}
        onRowClick={setHistory}
        extraActions={(r) => (<>
          <button className="icon-btn ghost" title={t('people.statement')} onClick={() => setStatement(r)}><Receipt size={16} /></button>
          <button className="icon-btn ghost" title={t('common.history')} onClick={() => setHistory(r)}><History size={16} /></button></>)}
        columns={[
          { label: t('suppliers.supplier'), render: (s) => personCell(s, [v(s, 'company'), v(s, 'phone')].filter(Boolean).join(' · ')) },
          { label: t('common.address'), render: (s) => <span className="muted">{v(s, 'address') ?? '—'}</span> },
          { label: t('suppliers.totalPurchases'), right: true, render: (s) => moneyOrDash(v(s, 'totalPurchasePaisa', 'totalPurchasedPaisa', 'totalPurchase')) },
          { label: t('common.paid'), right: true, render: (s) => moneyOrDash(v(s, 'paidPaisa', 'totalPaidPaisa')) },
          { label: t('common.due'), right: true, render: dueCell },
        ]}
        fields={[
          { key: 'name', label: t('suppliers.name'), required: true },
          { key: 'company', label: t('suppliers.company') },
          { key: 'phone', label: t('common.phone') },
          { key: 'email', label: t('common.email') },
          { key: 'address', label: t('common.address'), type: 'textarea' },
          { key: 'notes', label: t('common.notes'), type: 'textarea' },
        ]} />
      {history && <HistoryModal entity="suppliers" row={history} onClose={() => setHistory(null)} />}
      {statement && <PrintModal title={t('people.statement')}
        params={{ kind: 'a4-statement', partyType: 'supplier', partyId: statement.id }}
        onClose={() => setStatement(null)} />}
    </div>
  );
}

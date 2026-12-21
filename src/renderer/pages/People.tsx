import { useState } from 'react';
import { History } from 'lucide-react';
import { call } from '../api';
import { CrudPage } from '../components/crud';
import { Empty, ErrorBox, Modal, Spinner, StatusBadge, useLoad } from '../components/ui';
import type { Row } from '../types';
import { enumLabel, formatDateLang, paymentMethodLabel, useI18n, type TranslationKey } from '../i18n';
import { fmtMoney, nameOf, v } from '../utils';

const due = (r: Row) => Number(v(r, 'duePaisa', 'due_paisa', 'outstandingPaisa', 'balancePaisa', 'due') ?? 0);
const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
const personCell = (r: Row, sub: string) => (
  <div className="row">
    <span className="avatar" aria-hidden>{initials(nameOf(r))}</span>
    <div><b>{nameOf(r)}</b><div className="muted small">{sub || '—'}</div></div>
  </div>
);
const dueCell = (r: Row) => due(r) > 0
  ? <span className="badge warn"><span className="pill-dot" /><span className="money">{fmtMoney(due(r))}</span></span>
  : <span className="money muted">{fmtMoney(0)}</span>;

function HistoryModal({ entity, row, onClose }: { entity: string; row: Row; onClose: () => void }) {
  const { t, lang } = useI18n();
  const { data, error, loading } = useLoad<Row>(() => call(`${entity}.get`, { id: row.id }), [row.id]);
  const sections: [TranslationKey, any][] = data ? [
    ['nav.orders', v(data, 'orders', 'orderHistory')],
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
            <div className="kpi"><div className="val money">{fmtMoney(v(data, 'totalPurchasePaisa', 'totalPurchasedPaisa', 'totalPurchase', 'totalSalesPaisa'))}</div>
              <div className="lbl">{t('common.totalValue')}</div></div>
            <div className="kpi"><div className="val money">{fmtMoney(v(data, 'paidPaisa', 'totalPaidPaisa'))}</div>
              <div className="lbl">{t('common.paid')}</div></div>
            <div className="kpi"><div className="val money">{fmtMoney(due(data))}</div><div className="lbl">{t('customers.outstandingDue')}</div></div>
          </div>
          <div className="kv" style={{ marginTop: 14 }}>
            {v(data, 'phone') && <><span className="kv-k">{t('common.phone')}</span><span className="kv-v">{v(data, 'phone')}</span></>}
            {v(data, 'altPhone', 'alt_phone') && <><span className="kv-k">{t('common.altPhone')}</span><span className="kv-v">{v(data, 'altPhone', 'alt_phone')}</span></>}
            {v(data, 'address') && <><span className="kv-k">{t('common.address')}</span><span className="kv-v">{v(data, 'address')}</span></>}
            {data.notes && <><span className="kv-k">{t('common.notes')}</span><span className="kv-v">{data.notes}</span></>}
          </div>
          {sections.filter(([, rows]) => Array.isArray(rows)).map(([labelKey, rows]) => (
            <div key={labelKey}>
              <h3 className="section-title" style={{ marginTop: 18 }}>{t(labelKey)}</h3>
              {rows.length === 0 ? <Empty msg={t('people.noSectionYet', { section: t(labelKey) })} /> : (
                <table style={{ minWidth: 0 }}><thead><tr><th>{t('common.reference')}</th><th>{t('common.date')}</th><th>{t('people.statusMethod')}</th><th className="right">{t('common.amount')}</th></tr></thead>
                  <tbody>{rows.map((r: Row, i: number) => (
                    <tr key={r.id ?? i}>
                      <td>#{v(r, 'orderNo', 'id')}</td>
                      <td className="nowrap">{formatDateLang(lang, v(r, 'createdAt', 'created_at', 'date'))}</td>
                      <td>{r.status ? <StatusBadge status={r.status} /> : v(r, 'method') ? paymentMethodLabel(lang, v(r, 'method')) : enumLabel(lang, v(r, 'type'))}</td>
                      <td className="right money"><b>{fmtMoney(v(r, 'totalPaisa', 'amountPaisa', 'total_paisa', 'amount_paisa'))}</b></td></tr>))}
                  </tbody></table>)}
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
  return (
    <div>
      <div className="page-eyebrow">{t('people.customersEyebrow')}</div>
      <CrudPage entity="customers" module="customers" title={t('customers.title')}
        singular={t('customers.customer')}
        sub={t('customers.sub')}
        searchPlaceholder={t('customers.searchPlaceholder')}
        onRowClick={setHistory}
        extraActions={(r) => (
          <button className="icon-btn ghost" title={t('common.history')} onClick={() => setHistory(r)}><History size={16} /></button>)}
        columns={[
          { label: t('customers.customer'), render: (c) => personCell(c, `#${c.id} · ${v(c, 'phone') ?? ''}`) },
          { label: t('common.address'), render: (c) => <span className="muted">{v(c, 'address') ?? '—'}</span> },
          { label: t('common.category'), render: (c) => <span className="badge info"><span className="pill-dot" />{enumLabel(lang, v(c, 'category', 'type') ?? 'regular')}</span> },
          { label: t('customers.totalPurchases'), right: true, render: (c) => <span className="money">{fmtMoney(v(c, 'totalPurchasePaisa', 'totalPurchasedPaisa', 'totalPurchase'))}</span> },
          { label: t('common.due'), right: true, render: dueCell },
        ]}
        fields={[
          { key: 'name', label: t('customers.name'), required: true },
          { key: 'phone', label: t('common.phone'), required: true, placeholder: '01XXXXXXXXX' },
          { key: 'altPhone', label: t('common.altPhone'), readKeys: ['altPhone', 'alt_phone'] },
          { key: 'category', label: t('common.category'), type: 'select', options: [
            { value: 'regular', label: t('enum.regular') }, { value: 'vip', label: t('enum.vip') },
            { value: 'new', label: t('enum.new') }, { value: 'risky', label: t('enum.risky') }] },
          { key: 'tags', label: t('products.tags') },
          { key: 'address', label: t('common.address'), type: 'textarea' },
          { key: 'notes', label: t('common.notes'), type: 'textarea' },
        ]} />
      {history && <HistoryModal entity="customers" row={history} onClose={() => setHistory(null)} />}
    </div>
  );
}

export function Suppliers() {
  const { t } = useI18n();
  const [history, setHistory] = useState<Row | null>(null);
  return (
    <div>
      <div className="page-eyebrow">{t('people.suppliersEyebrow')}</div>
      <CrudPage entity="suppliers" module="suppliers" title={t('suppliers.title')}
        singular={t('suppliers.supplier')}
        sub={t('suppliers.sub')}
        searchPlaceholder={t('suppliers.searchPlaceholder')}
        onRowClick={setHistory}
        extraActions={(r) => (
          <button className="icon-btn ghost" title={t('common.history')} onClick={() => setHistory(r)}><History size={16} /></button>)}
        columns={[
          { label: t('suppliers.supplier'), render: (s) => personCell(s, [v(s, 'company'), v(s, 'phone')].filter(Boolean).join(' · ')) },
          { label: t('common.address'), render: (s) => <span className="muted">{v(s, 'address') ?? '—'}</span> },
          { label: t('suppliers.totalPurchases'), right: true, render: (s) => <span className="money">{fmtMoney(v(s, 'totalPurchasePaisa', 'totalPurchasedPaisa', 'totalPurchase'))}</span> },
          { label: t('common.paid'), right: true, render: (s) => <span className="money muted">{fmtMoney(v(s, 'paidPaisa', 'totalPaidPaisa'))}</span> },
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
    </div>
  );
}

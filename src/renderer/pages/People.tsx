import { useState } from 'react';
import { History } from 'lucide-react';
import { call } from '../api';
import { CrudPage } from '../components/crud';
import { Empty, ErrorBox, Modal, Spinner, StatusBadge, useLoad } from '../components/ui';
import type { Row } from '../types';
import { fmtDate, fmtMoney, nameOf, titleCase, v } from '../utils';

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
  const { data, error, loading } = useLoad<Row>(() => call(`${entity}.get`, { id: row.id }), [row.id]);
  const sections: [string, any][] = data ? [
    ['Orders', v(data, 'orders', 'orderHistory')],
    ['Purchases', v(data, 'purchases', 'purchaseHistory')],
    ['Payments', v(data, 'payments', 'paymentHistory')],
    ['Returns', v(data, 'returns', 'returnHistory')],
  ] : [];
  return (
    <Modal wide title={`${nameOf(row)} — history`} onClose={onClose}
      footer={<button className="btn" onClick={onClose}>Close</button>}>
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
              <div className="lbl">Total value</div></div>
            <div className="kpi"><div className="val money">{fmtMoney(v(data, 'paidPaisa', 'totalPaidPaisa'))}</div>
              <div className="lbl">Paid</div></div>
            <div className="kpi"><div className="val money">{fmtMoney(due(data))}</div><div className="lbl">Outstanding due</div></div>
          </div>
          <div className="kv" style={{ marginTop: 14 }}>
            {v(data, 'phone') && <><span className="kv-k">Phone</span><span className="kv-v">{v(data, 'phone')}</span></>}
            {v(data, 'altPhone', 'alt_phone') && <><span className="kv-k">Alternative phone</span><span className="kv-v">{v(data, 'altPhone', 'alt_phone')}</span></>}
            {v(data, 'address') && <><span className="kv-k">Address</span><span className="kv-v">{v(data, 'address')}</span></>}
            {data.notes && <><span className="kv-k">Notes</span><span className="kv-v">{data.notes}</span></>}
          </div>
          {sections.filter(([, rows]) => Array.isArray(rows)).map(([label, rows]) => (
            <div key={label}>
              <h3 className="section-title" style={{ marginTop: 18 }}>{label}</h3>
              {rows.length === 0 ? <Empty msg={`No ${label.toLowerCase()} yet.`} /> : (
                <table style={{ minWidth: 0 }}><thead><tr><th>Reference</th><th>Date</th><th>Status / method</th><th className="right">Amount</th></tr></thead>
                  <tbody>{rows.map((r: Row, i: number) => (
                    <tr key={r.id ?? i}>
                      <td>#{v(r, 'orderNo', 'id')}</td>
                      <td className="nowrap">{fmtDate(v(r, 'createdAt', 'created_at', 'date'))}</td>
                      <td>{r.status ? <StatusBadge status={r.status} /> : titleCase(v(r, 'method', 'type') ?? '—')}</td>
                      <td className="right money"><b>{fmtMoney(v(r, 'totalPaisa', 'amountPaisa', 'total_paisa', 'amount_paisa'))}</b></td></tr>))}
                  </tbody></table>)}
            </div>
          ))}
          {sections.every(([, rows]) => !Array.isArray(rows)) &&
            <Empty msg="No detailed history was returned for this record yet." />}
        </>
      )}
    </Modal>
  );
}

export function Customers() {
  const [history, setHistory] = useState<Row | null>(null);
  return (
    <div>
      <div className="page-eyebrow">People · Customers</div>
      <CrudPage entity="customers" module="customers" title="Customers"
        sub="Customer database, categories, dues and full history."
        searchPlaceholder="Search name or phone…"
        onRowClick={setHistory}
        extraActions={(r) => (
          <button className="icon-btn ghost" title="History" onClick={() => setHistory(r)}><History size={16} /></button>)}
        columns={[
          { label: 'Customer', render: (c) => personCell(c, `#${c.id} · ${v(c, 'phone') ?? ''}`) },
          { label: 'Address', render: (c) => <span className="muted">{v(c, 'address') ?? '—'}</span> },
          { label: 'Category', render: (c) => <span className="badge info"><span className="pill-dot" />{titleCase(v(c, 'category', 'type') ?? 'Regular')}</span> },
          { label: 'Total purchases', right: true, render: (c) => <span className="money">{fmtMoney(v(c, 'totalPurchasePaisa', 'totalPurchasedPaisa', 'totalPurchase'))}</span> },
          { label: 'Due', right: true, render: dueCell },
        ]}
        fields={[
          { key: 'name', label: 'Customer name', required: true },
          { key: 'phone', label: 'Phone', required: true, placeholder: '01XXXXXXXXX' },
          { key: 'altPhone', label: 'Alternative phone', readKeys: ['altPhone', 'alt_phone'] },
          { key: 'category', label: 'Category', type: 'select', options: [
            { value: 'regular', label: 'Regular' }, { value: 'vip', label: 'VIP' },
            { value: 'new', label: 'New' }, { value: 'risky', label: 'Risky' }] },
          { key: 'tags', label: 'Tags (comma separated)' },
          { key: 'address', label: 'Address', type: 'textarea' },
          { key: 'notes', label: 'Notes', type: 'textarea' },
        ]} />
      {history && <HistoryModal entity="customers" row={history} onClose={() => setHistory(null)} />}
    </div>
  );
}

export function Suppliers() {
  const [history, setHistory] = useState<Row | null>(null);
  return (
    <div>
      <div className="page-eyebrow">People · Suppliers</div>
      <CrudPage entity="suppliers" module="suppliers" title="Suppliers"
        sub="Supplier contacts, purchase totals and outstanding dues."
        searchPlaceholder="Search supplier or phone…"
        onRowClick={setHistory}
        extraActions={(r) => (
          <button className="icon-btn ghost" title="History" onClick={() => setHistory(r)}><History size={16} /></button>)}
        columns={[
          { label: 'Supplier', render: (s) => personCell(s, [v(s, 'company'), v(s, 'phone')].filter(Boolean).join(' · ')) },
          { label: 'Address', render: (s) => <span className="muted">{v(s, 'address') ?? '—'}</span> },
          { label: 'Total purchases', right: true, render: (s) => <span className="money">{fmtMoney(v(s, 'totalPurchasePaisa', 'totalPurchasedPaisa', 'totalPurchase'))}</span> },
          { label: 'Paid', right: true, render: (s) => <span className="money muted">{fmtMoney(v(s, 'paidPaisa', 'totalPaidPaisa'))}</span> },
          { label: 'Due', right: true, render: dueCell },
        ]}
        fields={[
          { key: 'name', label: 'Supplier name', required: true },
          { key: 'company', label: 'Company' },
          { key: 'phone', label: 'Phone' },
          { key: 'email', label: 'Email' },
          { key: 'address', label: 'Address', type: 'textarea' },
          { key: 'notes', label: 'Notes', type: 'textarea' },
        ]} />
      {history && <HistoryModal entity="suppliers" row={history} onClose={() => setHistory(null)} />}
    </div>
  );
}

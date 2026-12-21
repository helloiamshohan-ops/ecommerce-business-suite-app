import { useEffect, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Landmark, Plus, Scale, Tags, Trash2 } from 'lucide-react';
import { call } from '../api';
import { CrudPage } from '../components/crud';
import { EntityPicker } from '../components/picker';
import { Empty, ErrorBox, Field, Modal, PageHead, SearchInput, Spinner, useAction, useLoad } from '../components/ui';
import { useApp } from '../context';
import { PAYMENT_METHODS, type Row } from '../types';
import { asRows, daysAgoISO, fmtDate, fmtMoney, nameOf, titleCase, todayISO, toPaisa, v } from '../utils';

const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';

/* ---------------- Payments ---------------- */
export function Payments() {
  const { can, globalSearch } = useApp();
  const { run, busy } = useAction();
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(false);
  const [accounts, setAccounts] = useState<Row[]>([]);
  const [f, setF] = useState({ direction: 'in', partyType: 'customer', partyId: '', orderId: '',
    amount: '', method: 'Cash', accountId: '', note: '', date: todayISO() });
  const effective = search || globalSearch;
  const { data, error, loading, reload } = useLoad(
    () => call('payments.list', { search: effective || undefined, limit: 300 }), [effective]);
  const rows = asRows(data);
  const totalIn = rows.filter((r) => v(r, 'direction') === 'in')
    .reduce((s, r) => s + Number(v(r, 'amountPaisa', 'amount_paisa') ?? 0), 0);
  const totalOut = rows.filter((r) => v(r, 'direction') === 'out')
    .reduce((s, r) => s + Number(v(r, 'amountPaisa', 'amount_paisa') ?? 0), 0);

  useEffect(() => {
    if (open) call('accounts.list', { limit: 100 }).then((d) => setAccounts(asRows(d))).catch(() => {});
  }, [open]);

  return (
    <div>
      <PageHead eyebrow="Finance · Payments" title="Payments" sub="Every cash movement: advances, COD collections, supplier and courier payments, refunds.">
        {can('payments', 'create') && (
          <button className="btn gold" onClick={() => setOpen(true)}><Plus size={16} /> Record payment</button>)}
      </PageHead>
      <div className="kpis" style={{ marginBottom: 16 }}>
        <div className="kpi"><div className="ic"><ArrowDownLeft size={19} /></div>
          <div className="val money">{fmtMoney(totalIn)}</div><div className="lbl">Received (shown)</div>
          <div className="stat-delta"><span className="num">{rows.filter((r) => v(r, 'direction') !== 'out').length}</span> payment(s) in</div></div>
        <div className="kpi"><div className="ic"><ArrowUpRight size={19} /></div>
          <div className="val money">{fmtMoney(totalOut)}</div><div className="lbl">Paid out (shown)</div>
          <div className="stat-delta"><span className="num">{rows.filter((r) => v(r, 'direction') === 'out').length}</span> payment(s) out</div></div>
        <div className="kpi"><div className="ic"><Scale size={19} /></div>
          <div className="val money">{fmtMoney(totalIn - totalOut)}</div><div className="lbl">Net (shown)</div>
          <div className="stat-delta">Received minus paid out, listed rows only</div></div>
      </div>
      <div className="toolbar filter-bar">
        <SearchInput value={search} onChange={setSearch} placeholder="Search payments…" />
        <span className="grow" />
        <span className="chip"><span className="num">{rows.length}</span> payment(s) shown</span>
      </div>
      {loading && <Spinner />}
      {error && <ErrorBox msg={error} onRetry={reload} />}
      {!loading && !error && (rows.length === 0
        ? <div className="card"><Empty msg="No payments recorded yet." /></div>
        : (
          <div className="table-wrap"><table>
            <thead><tr><th>Date</th><th>Direction</th><th>Party</th><th>Method</th><th>Note</th><th className="right">Amount</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id}>
                <td className="nowrap">{fmtDate(v(r, 'date', 'createdAt', 'created_at'))}</td>
                <td>{v(r, 'direction') === 'out'
                  ? <span className="badge danger"><span className="pill-dot" />Paid out</span>
                  : <span className="badge ok"><span className="pill-dot" />Received</span>}</td>
                <td><div className="row">
                  <span className="avatar" aria-hidden>{initials(String(v(r, 'partyName') ?? titleCase(v(r, 'partyType', 'party_type') ?? '?')))}</span>
                  <div>{v(r, 'partyName') ?? titleCase(v(r, 'partyType', 'party_type') ?? '—')}
                    <div className="muted small">{titleCase(v(r, 'partyType', 'party_type') ?? '—')}
                      {v(r, 'partyId', 'party_id') ? ` #${v(r, 'partyId', 'party_id')}` : ''}
                      {v(r, 'orderId', 'order_id') ? ` · Order #${v(r, 'orderId', 'order_id')}` : ''}</div></div>
                </div></td>
                <td>{v(r, 'method') ? <span className="chip">{v(r, 'method')}</span> : '—'}</td>
                <td className="muted">{r.note ?? '—'}</td>
                <td className="right money"><b>{v(r, 'direction') === 'out' ? '−' : '+'}{fmtMoney(v(r, 'amountPaisa', 'amount_paisa'))}</b></td>
              </tr>))}
            </tbody>
            <tfoot><tr>
              <td colSpan={5}>Net of shown payments (received − paid out)</td>
              <td className="right money">{fmtMoney(totalIn - totalOut)}</td>
            </tr></tfoot>
          </table></div>
        ))}
      {open && (
        <Modal title="Record payment" onClose={() => setOpen(false)}
          footer={<><button className="btn" onClick={() => setOpen(false)}>Cancel</button>
            <button className="btn primary" disabled={busy || !f.amount} onClick={() => run(async () => {
              await call('payments.create', {
                direction: f.direction, partyType: f.partyType,
                partyId: f.partyId || null,
                orderId: f.orderId || null,
                amountPaisa: toPaisa(f.amount), method: f.method,
                accountId: f.accountId || null, note: f.note, date: f.date,
              });
              setOpen(false); reload();
            }, 'Payment recorded.')}>Save payment</button></>}>
          <div className="grid cols2 form-grid">
            <Field label="Direction"><select value={f.direction} onChange={(e) => setF({ ...f, direction: e.target.value })}>
              <option value="in">Received (money in)</option><option value="out">Paid out (money out)</option></select></Field>
            <Field label="Party type"><select value={f.partyType}
              onChange={(e) => setF({ ...f, partyType: e.target.value, partyId: '' })}>
              {['customer', 'supplier', 'courier', 'employee', 'other'].map((t) =>
                <option key={t} value={t}>{titleCase(t)}</option>)}</select></Field>
            <Field label={`${titleCase(f.partyType)} (optional)`}>
              {f.partyType === 'other'
                ? <input disabled placeholder="No party to link for “other”" />
                : <EntityPicker key={f.partyType}
                    entity={{ customer: 'customers', supplier: 'suppliers', courier: 'couriers', employee: 'employees' }[f.partyType] ?? 'customers'}
                    value={f.partyId} placeholder={`Search ${f.partyType}s…`}
                    emptyLabel={`— No ${f.partyType} linked —`}
                    onChange={(id) => setF({ ...f, partyId: id })} />}
            </Field>
            <Field label="Linked order (optional)">
              <EntityPicker entity="orders" value={f.orderId} placeholder="Search orders…"
                emptyLabel="— No order linked —"
                labelOf={(o) => `#${v(o, 'orderNo', 'order_no', 'id')} · ${v(o, 'customerName', 'customer_name') ?? ''}`}
                subOf={(o) => fmtMoney(v(o, 'totalPaisa', 'total_paisa'))}
                onChange={(id) => setF({ ...f, orderId: id })} />
            </Field>
            <Field label="Amount ৳ *"><input type="number" min="0" step="0.01" value={f.amount}
              onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
            <Field label="Method"><select value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}>
              {PAYMENT_METHODS.map((m) => <option key={m}>{m}</option>)}</select></Field>
            <Field label="Account"><select value={f.accountId} onChange={(e) => setF({ ...f, accountId: e.target.value })}>
              <option value="">Default / cash</option>
              {accounts.map((a) => <option key={a.id} value={a.id}>{nameOf(a)}</option>)}</select></Field>
            <Field label="Date"><input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
          </div>
          <div style={{ marginTop: 12 }}><Field label="Note">
            <input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field></div>
        </Modal>
      )}
    </div>
  );
}

/* ---------------- Expenses & Income ---------------- */
const DEFAULT_EXPENSE_CATEGORIES = ['Product Purchase', 'Packaging', 'Labeling', 'Courier', 'Delivery', 'Salary',
  'Rent', 'Electricity', 'Internet', 'Transportation', 'Advertising', 'Marketing', 'Damage', 'Returns',
  'Printing', 'Maintenance', 'Other'];

function LedgerPage({ entity, module, title, sub }: { entity: string; module: string; title: string; sub: string }) {
  const { run } = useAction();
  const [categories, setCategories] = useState<Row[]>([]);
  const [catOpen, setCatOpen] = useState(false);
  const [newCat, setNewCat] = useState('');
  const loadCats = () => call('expenseCategories.list', { limit: 200 })
    .then((d) => setCategories(asRows(d))).catch(() => setCategories([]));
  useEffect(() => { if (entity === 'expenses') loadCats(); }, [entity]);
  const catNames = categories.length ? categories.map((c) => nameOf(c)) : DEFAULT_EXPENSE_CATEGORIES;

  return (
    <div>
      <div className="page-eyebrow">Finance · {title}</div>
      {entity === 'expenses' && (
        <div className="toolbar filter-bar">
          <span className="muted small grow">Group spending with categories such as packaging, courier, salary and rent.</span>
          <button className="btn outline" onClick={() => setCatOpen(true)}><Tags size={15} /> Manage categories</button>
        </div>)}
      <CrudPage entity={entity} module={module} title={title} sub={sub}
        columns={[
          { label: 'Date', render: (r) => <span className="nowrap">{fmtDate(v(r, 'date', 'createdAt', 'created_at'))}</span> },
          { label: 'Category', render: (r) => <span className="badge info"><span className="pill-dot" />{v(r, 'category', 'categoryName') ?? '—'}</span> },
          { label: 'Description', render: (r) => v(r, 'description', 'note', 'title') ?? '—' },
          { label: 'Method', render: (r) => v(r, 'method') ? <span className="chip">{v(r, 'method')}</span> : '—' },
          { label: 'Amount', right: true, render: (r) => <b className="money">{fmtMoney(v(r, 'amountPaisa', 'amount_paisa'))}</b> },
        ]}
        fields={[
          { key: 'category', label: 'Category', required: true, type: 'select',
            options: catNames.map((c) => ({ value: c, label: c })) },
          { key: 'amountPaisa', label: 'Amount', type: 'money', required: true, readKeys: ['amountPaisa', 'amount_paisa'] },
          { key: 'method', label: 'Payment method', type: 'select',
            options: PAYMENT_METHODS.map((m) => ({ value: m, label: m })) },
          { key: 'date', label: 'Date', type: 'date' },
          { key: 'description', label: 'Description', type: 'textarea', readKeys: ['description', 'note'] },
        ]} />
      {catOpen && (
        <Modal title="Expense categories" onClose={() => setCatOpen(false)}
          footer={<button className="btn" onClick={() => setCatOpen(false)}>Close</button>}>
          <div className="row" style={{ marginBottom: 14 }}>
            <input value={newCat} placeholder="New category name" onChange={(e) => setNewCat(e.target.value)} />
            <button className="btn primary" disabled={!newCat.trim()} onClick={() => run(async () => {
              await call('expenseCategories.create', { data: { name: newCat.trim() } });
              setNewCat(''); loadCats();
            }, 'Category added.')}>Add</button>
          </div>
          {categories.length === 0
            ? <Empty msg="No custom categories yet — built-in categories are available in the expense form." />
            : categories.map((c) => (
              <div key={c.id} className="list-row">
                <span className="chip">{nameOf(c)}</span>
                <span className="grow" />
                <button className="icon-btn ghost" title="Delete category" onClick={() => run(async () => {
                  await call('expenseCategories.delete', { id: c.id }); loadCats();
                }, 'Category deleted.')}><Trash2 size={15} color="var(--danger)" /></button>
              </div>))}
        </Modal>
      )}
    </div>
  );
}
export const Expenses = () => <LedgerPage entity="expenses" module="expenses" title="Expenses"
  sub="Operational costs — packaging, courier, salary, rent, advertising and more." />;
export const Income = () => <LedgerPage entity="income" module="income" title="Income"
  sub="Other business income recorded in the ledger." />;

/* ---------------- Accounting ---------------- */
function ReportBlock({ name, title, from, to }: { name: string; title: string; from: string; to: string }) {
  const { data, error, loading, reload } = useLoad<Row>(
    () => call('reports.run', { name, from, to }), [name, from, to]);
  const columns: string[] = data?.columns ?? [];
  const rows: Row[] = Array.isArray(data?.rows) ? data.rows : [];
  return (
    <div className="card chart-card" style={{ padding: 0, overflow: 'hidden' }}>
      <div className="card-head" style={{ padding: '16px 18px 4px' }}>
        <h3 className="grow">{title}</h3>
        <span className="chip">{from} → {to}</span>
      </div>
      {loading && <Spinner />}
      {error && <div style={{ padding: 16 }}><ErrorBox msg={error} onRetry={reload} /></div>}
      {!loading && !error && (rows.length === 0
        ? <Empty msg="No data for this period." />
        : (
          <table style={{ minWidth: 0 }}>
            <thead><tr>{columns.map((c) => (
              <th key={c} className={/paisa|amount|total|balance/i.test(c) ? 'right' : ''}>{titleCase(c)}</th>))}</tr></thead>
            <tbody>{rows.map((r, i) => (
              <tr key={i}>{columns.map((c) => (
                <td key={c} className={/paisa|amount|total|balance/i.test(c) ? 'right nowrap money' : ''}>
                  {/paisa/i.test(c) ? fmtMoney(r[c]) : String(r[c] ?? '—')}</td>))}
              </tr>))}
            </tbody>
            {data?.totals && (
              <tfoot><tr>{columns.map((c, i) => (
                <td key={c} className={i > 0 ? 'right nowrap money' : ''}>
                  {i === 0 ? 'Total' : data.totals[c] !== undefined
                    ? (/paisa/i.test(c) ? fmtMoney(data.totals[c]) : String(data.totals[c])) : ''}</td>))}
              </tr></tfoot>)}
          </table>
        ))}
    </div>
  );
}

export function Accounting() {
  const [from, setFrom] = useState(daysAgoISO(29));
  const [to, setTo] = useState(todayISO());
  return (
    <div>
      <PageHead eyebrow="Finance · Accounting" title="Accounting" sub="Profit & loss, cash flow and dues — derived from the ledger, never double-counted.">
        <div className="row">
          <label style={{ margin: 0 }}>From</label>
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} style={{ width: 'auto' }} />
          <span className="muted">to</span>
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} style={{ width: 'auto' }} />
        </div>
      </PageHead>
      <div className="banner" style={{ marginBottom: 16 }}><Landmark size={16} />
        <span>Order revenue, collected cash, advances, COD and courier receivables are kept separate —
          these statements are derived from the ledger for the selected period.</span></div>
      <div className="grid cols2" style={{ alignItems: 'start', marginBottom: 16 }}>
        <ReportBlock name="profit-loss" title="Profit & Loss" from={from} to={to} />
        <ReportBlock name="cash-flow" title="Cash Flow" from={from} to={to} />
        <ReportBlock name="customer-due" title="Customer Due (receivable)" from={from} to={to} />
        <ReportBlock name="supplier-due" title="Supplier Due (payable)" from={from} to={to} />
      </div>
      <CrudPage entity="accounts" module="accounting" title="Accounts"
        sub="Cash, bank and mobile banking (bKash / Nagad / Rocket) accounts."
        columns={[
          { label: 'Account', render: (a) => (
            <div className="row"><span className="avatar" aria-hidden>{initials(nameOf(a))}</span>
              <div><b>{nameOf(a)}</b>
                <div className="muted small">{titleCase(v(a, 'type') ?? '')}</div></div></div>) },
          { label: 'Type', render: (a) => <span className="badge info"><span className="pill-dot" />{titleCase(v(a, 'type') ?? '—')}</span> },
          { label: 'Balance', right: true, render: (a) => <b className="money">{fmtMoney(v(a, 'balancePaisa', 'balance_paisa', 'balance'))}</b> },
        ]}
        fields={[
          { key: 'name', label: 'Account name', required: true, placeholder: 'e.g. Cash drawer, bKash personal' },
          { key: 'type', label: 'Type', type: 'select', options: [
            { value: 'cash', label: 'Cash' }, { value: 'bank', label: 'Bank' },
            { value: 'bkash', label: 'bKash' }, { value: 'nagad', label: 'Nagad' },
            { value: 'rocket', label: 'Rocket' }, { value: 'other', label: 'Other' }] },
          { key: 'openingBalancePaisa', label: 'Opening balance', type: 'money',
            readKeys: ['openingBalancePaisa', 'balancePaisa', 'balance_paisa'] },
        ]} />
    </div>
  );
}

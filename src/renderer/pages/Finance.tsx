import { useEffect, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Banknote, CreditCard, Landmark, Plus, Scale, Smartphone, Tags, Trash2 } from 'lucide-react';
import { call } from '../api';
import { CrudPage } from '../components/crud';
import { EntityPicker } from '../components/picker';
import { Empty, ErrorBox, Field, Modal, PageHead, SearchInput, Spinner, useAction, useLoad } from '../components/ui';
import { useApp } from '../context';
import { columnLabel, enumLabel, formatDateLang, paymentMethodLabel, pnlItemLabel, translate, useI18n, type Lang, type TranslationKey } from '../i18n';
import type { Row } from '../types';
import { asRows, daysAgoISO, fmtMoney, nameOf, todayISO, toPaisa, v } from '../utils';

const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';

/** Canonical payment methods (owner list). Stored as codes; labels via
 *  paymentMethodLabel with fallbacks until H3 adds upay/otherMfs keys. */
export const METHOD_VALUES = ['cash', 'bank', 'card', 'bkash', 'nagad', 'rocket', 'upay', 'other_mfs'];
export const canonicalMethod = (m: unknown): string => {
  const raw = String(m ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  const map: Record<string, string> = {
    cash: 'cash', bank: 'bank', bank_transfer: 'bank', bkash: 'bkash', nagad: 'nagad',
    rocket: 'rocket', upay: 'upay', card: 'card', other_mfs: 'other_mfs',
    other_mobile_banking: 'other_mfs', mobile_banking: 'other_mfs', other: 'other_mfs', cod: 'cash',
  };
  return map[raw] ?? raw;
};
export const methodLabel = (lang: Lang, m: unknown): string => {
  const c = canonicalMethod(m);
  return paymentMethodLabel(lang, c === 'other_mfs' ? 'other mfs' : c);
};
const METHOD_TONE: Record<string, string> = {
  cash: 'ok', bank: 'info', bkash: 'gold', nagad: 'warn', rocket: 'info',
  upay: 'ok', card: 'gold', other_mfs: 'warn',
};
export function MethodBadge({ lang, method }: { lang: Lang; method: unknown }) {
  if (!method) return <>—</>;
  const c = canonicalMethod(method);
  const Icon = c === 'cash' ? Banknote : c === 'bank' ? Landmark : c === 'card' ? CreditCard : Smartphone;
  return <span className={`badge ${METHOD_TONE[c] ?? 'info'}`}><Icon size={12} />{methodLabel(lang, c)}</span>;
}
/** Raw snake_case codes in notes/descriptions -> human label (DA-004). */
export const humanNote = (lang: Lang, val: unknown): string => {
  const raw = String(val ?? '').trim();
  if (!raw) return '—';
  return /^[a-z]+(_[a-z]+)+$/.test(raw) ? enumLabel(lang, raw) : raw;
};
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/* ---------------- Payments ---------------- */
export function Payments() {
  const { t, lang } = useI18n();
  const { can, globalSearch, demo, readOnly } = useApp();
  const locked = demo || readOnly;
  const { run, busy } = useAction();
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(false);
  const [accounts, setAccounts] = useState<Row[]>([]);
  const [f, setF] = useState({ direction: 'in', partyType: 'customer', partyId: '', orderId: '',
    amount: '', method: 'cash', accountId: '', note: '', date: todayISO() });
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
      <PageHead eyebrow={t('payments.eyebrow')} title={t('payments.title')} sub={t('payments.sub')}>
        {(can('payments', 'create') || locked) && (
          <button className="btn gold" disabled={locked} title={locked ? t('demo.disabled') : undefined}
            onClick={() => setOpen(true)}><Plus size={16} /> {t('payments.record')}</button>)}
      </PageHead>
      <div className="kpis" style={{ marginBottom: 16 }}>
        <div className="kpi"><div className="ic"><ArrowDownLeft size={19} /></div>
          <div className="val money">{fmtMoney(totalIn)}</div><div className="lbl">{t('payments.receivedShown')}</div>
          <div className="stat-delta">{t('payments.paymentsIn', { count: rows.filter((r) => v(r, 'direction') !== 'out').length })}</div></div>
        <div className="kpi"><div className="ic"><ArrowUpRight size={19} /></div>
          <div className="val money">{fmtMoney(totalOut)}</div><div className="lbl">{t('payments.paidOutShown')}</div>
          <div className="stat-delta">{t('payments.paymentsOut', { count: rows.filter((r) => v(r, 'direction') === 'out').length })}</div></div>
        <div className="kpi"><div className="ic"><Scale size={19} /></div>
          <div className="val money">{fmtMoney(totalIn - totalOut)}</div><div className="lbl">{t('payments.netShown')}</div>
          <div className="stat-delta">{t('payments.netHint')}</div></div>
      </div>
      <div className="toolbar filter-bar">
        <SearchInput value={search} onChange={setSearch} placeholder={t('payments.searchPlaceholder')} />
        <span className="grow" />
        {!loading && !error && <span className="chip">{t('payments.shown', { count: rows.length })}</span>}
      </div>
      {loading && <Spinner />}
      {error && <ErrorBox msg={error} onRetry={reload} />}
      {!loading && !error && (rows.length === 0
        ? <div className="card"><Empty msg={t('payments.noneYet')} /></div>
        : (
          <div className="table-wrap scroll-table"><table>
            <thead><tr><th>{t('common.date')}</th><th>{t('accounting.direction')}</th><th>{t('people.party')}</th><th>{t('common.method')}</th><th>{t('common.note')}</th><th className="right">{t('common.amount')}</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id}>
                <td className="nowrap">{formatDateLang(lang, v(r, 'date', 'createdAt', 'created_at'))}</td>
                <td>{v(r, 'direction') === 'out'
                  ? <span className="badge danger"><span className="pill-dot" />{t('payments.paidOut')}</span>
                  : <span className="badge ok"><span className="pill-dot" />{t('payments.received')}</span>}</td>
                <td><div className="row">
                  <span className="avatar" aria-hidden>{initials(String(v(r, 'partyName') ?? enumLabel(lang, v(r, 'partyType', 'party_type'))))}</span>
                  <div>{v(r, 'partyName') ?? enumLabel(lang, v(r, 'partyType', 'party_type'))}
                    <div className="muted small">{enumLabel(lang, v(r, 'partyType', 'party_type'))}
                      {v(r, 'orderCode', 'order_code') && !UUID_RE.test(String(v(r, 'orderCode', 'order_code')))
                        ? ` · ${t('payments.orderRef', { id: v(r, 'orderCode', 'order_code') })}` : ''}</div></div>
                </div></td>
                <td><MethodBadge lang={lang} method={v(r, 'method')} /></td>
                <td className="muted">{humanNote(lang, r.note)}</td>
                <td className="right money"><b>{v(r, 'direction') === 'out' ? '−' : '+'}{fmtMoney(v(r, 'amountPaisa', 'amount_paisa'))}</b></td>
              </tr>))}
            </tbody>
            <tfoot><tr>
              <td colSpan={5}>{t('payments.netOfShown')}</td>
              <td className="right money">{fmtMoney(totalIn - totalOut)}</td>
            </tr></tfoot>
          </table></div>
        ))}
      {open && (
        <Modal title={t('payments.record')} onClose={() => setOpen(false)}
          footer={<><button className="btn" onClick={() => setOpen(false)}>{t('common.cancel')}</button>
            <button className="btn primary" disabled={busy || !f.amount || locked} title={locked ? t('demo.disabled') : undefined} onClick={() => run(async () => {
              await call('payments.create', {
                direction: f.direction, partyType: f.partyType,
                partyId: f.partyId || null,
                orderId: f.orderId || null,
                amountPaisa: toPaisa(f.amount), method: f.method,
                accountId: f.accountId || null, note: f.note, date: f.date,
              });
              setOpen(false); reload();
            }, t('payments.recorded'))}>{t('payments.save')}</button></>}>
          <div className="grid cols2 form-grid">
            <Field label={t('accounting.direction')}><select value={f.direction} onChange={(e) => setF({ ...f, direction: e.target.value })}>
              <option value="in">{t('payments.receivedMoneyIn')}</option><option value="out">{t('payments.paidOutMoneyOut')}</option></select></Field>
            <Field label={t('payments.partyType')}><select value={f.partyType}
              onChange={(e) => setF({ ...f, partyType: e.target.value, partyId: '' })}>
              {['customer', 'supplier', 'courier', 'employee', 'other'].map((x) =>
                <option key={x} value={x}>{enumLabel(lang, x)}</option>)}</select></Field>
            <Field label={t('payments.partyOptional', { party: enumLabel(lang, f.partyType) })}>
              {f.partyType === 'other'
                ? <input disabled placeholder={t('payments.noPartyOther')} />
                : <EntityPicker key={f.partyType}
                    entity={{ customer: 'customers', supplier: 'suppliers', courier: 'couriers', employee: 'employees' }[f.partyType] ?? 'customers'}
                    value={f.partyId} placeholder={t('payments.searchParty', { party: enumLabel(lang, f.partyType) })}
                    emptyLabel={t('payments.noPartyLinked', { party: enumLabel(lang, f.partyType) })}
                    onChange={(id) => setF({ ...f, partyId: id })} />}
            </Field>
            <Field label={t('payments.linkedOrder')}>
              <EntityPicker entity="orders" value={f.orderId} placeholder={t('payments.searchOrders')}
                emptyLabel={t('payments.noOrderLinked')}
                labelOf={(o) => `#${v(o, 'code', 'orderCode', 'order_code') ?? '—'} · ${v(o, 'customerName', 'customer_name') ?? ''}`}
                subOf={(o) => fmtMoney(v(o, 'totalPaisa', 'total_paisa'))}
                onChange={(id) => setF({ ...f, orderId: id })} />
            </Field>
            <Field label={`${t('common.amount')} ৳ *`}><input type="text" inputMode="decimal" value={f.amount}
              onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
            <Field label={t('common.method')}><select value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}>
              {METHOD_VALUES.map((m) => <option key={m} value={m}>{methodLabel(lang, m)}</option>)}</select></Field>
            <Field label={t('accounting.account')}><select value={f.accountId} onChange={(e) => setF({ ...f, accountId: e.target.value })}>
              <option value="">{t('accounting.defaultCash')}</option>
              {accounts.map((a) => <option key={a.id} value={a.id}>{nameOf(a)}</option>)}</select></Field>
            <Field label={t('common.date')}><input type="date" lang={lang === 'bn' ? 'bn-BD' : 'en-GB'} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
          </div>
          <div style={{ marginTop: 12 }}><Field label={t('common.note')}>
            <input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field></div>
        </Modal>
      )}
    </div>
  );
}

/* ---------------- Expenses & Income ---------------- */
/** Built-in category values stay English in the DB; label follows UI language.
 *  User-created categories are shown as entered. */
const EXPENSE_CAT_KEYS: Record<string, TranslationKey> = {
  'Product Purchase': 'expenseCat.productPurchase', Packaging: 'expenseCat.packaging',
  Labeling: 'expenseCat.labeling', Courier: 'expenseCat.courier', Delivery: 'expenseCat.delivery',
  Salary: 'expenseCat.salary', Rent: 'expenseCat.rent', Electricity: 'expenseCat.electricity',
  Internet: 'expenseCat.internet', Transportation: 'expenseCat.transportation',
  Advertising: 'expenseCat.advertising', Marketing: 'expenseCat.marketing',
  Damage: 'expenseCat.damage', Returns: 'expenseCat.returns', Printing: 'expenseCat.printing',
  Maintenance: 'expenseCat.maintenance', Other: 'expenseCat.other',
};
const INCOME_CAT_KEYS: Record<string, TranslationKey> = {
  'Delivery Charge': 'orders.deliveryCharge', 'Other Income': 'pnl.otherIncome',
};
export const expenseCatLabel = (lang: Lang, name: unknown): string => {
  const key = EXPENSE_CAT_KEYS[String(name ?? '')] ?? INCOME_CAT_KEYS[String(name ?? '')];
  return key ? translate(lang, key) : String(name ?? '—');
};

function LedgerPage({ entity, module, titleKey, subKey, singularKey }: {
  entity: string; module: string;
  titleKey: TranslationKey; subKey: TranslationKey; singularKey: TranslationKey;
}) {
  const { t, lang } = useI18n();
  const title = t(titleKey);
  const { demo, readOnly } = useApp();
  const locked = demo || readOnly;
  const { run } = useAction();
  const [categories, setCategories] = useState<Row[]>([]);
  const [catOpen, setCatOpen] = useState(false);
  const [newCat, setNewCat] = useState('');
  const catEntity = entity === 'income' ? 'incomeCategories' : 'expenseCategories';
  const loadCats = () => call(`${catEntity}.list`, { limit: 200 })
    .then((d) => setCategories(asRows(d))).catch(() => setCategories([]));
  useEffect(() => { loadCats(); }, [catEntity]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div>
      <CrudPage entity={entity} module={module} eyebrow={t('finance.eyebrow', { title })}
        title={title} singular={t(singularKey)} sub={t(subKey)}
        toolbar={(
          <div className="toolbar filter-bar">
            <span className="muted small grow">{t('expenses.categoriesHint')}</span>
            <button className="btn outline" onClick={() => setCatOpen(true)}><Tags size={15} /> {t('expenses.manageCategories')}</button>
          </div>)}
        columns={[
          { label: t('common.date'), render: (r) => <span className="nowrap">{formatDateLang(lang, v(r, 'date', 'createdAt', 'created_at'))}</span> },
          { label: t('common.category'), render: (r) => <span className="badge info"><span className="pill-dot" />{expenseCatLabel(lang, v(r, 'category', 'categoryName'))}</span> },
          { label: t('common.description'), render: (r) => humanNote(lang, v(r, 'description', 'note', 'title')) },
          { label: t('common.method'), render: (r) => <MethodBadge lang={lang} method={v(r, 'method')} /> },
          { label: t('common.amount'), right: true, render: (r) => <b className="money">{fmtMoney(v(r, 'amountPaisa', 'amount_paisa'))}</b> },
        ]}
        fields={[
          { key: 'categoryId', label: t('common.category'), required: true, type: 'select',
            readKeys: ['categoryId', 'category_id'],
            options: categories.map((c) => ({ value: String(c.id), label: expenseCatLabel(lang, nameOf(c)) })) },
          { key: 'amountPaisa', label: t('common.amount'), type: 'money', required: true, readKeys: ['amountPaisa', 'amount_paisa'] },
          { key: 'method', label: t('orders.paymentMethod'), type: 'select',
            options: METHOD_VALUES.map((m) => ({ value: m, label: methodLabel(lang, m) })) },
          { key: 'date', label: t('common.date'), type: 'date' },
          { key: 'note', label: t('common.description'), type: 'textarea', readKeys: ['note', 'description'] },
        ]} />
      {catOpen && (
        <Modal title={t('expenses.categoriesTitle')} onClose={() => setCatOpen(false)}
          footer={<button className="btn" onClick={() => setCatOpen(false)}>{t('common.close')}</button>}>
          <div className="row" style={{ marginBottom: 14 }}>
            <input value={newCat} placeholder={t('expenses.newCategory')} onChange={(e) => setNewCat(e.target.value)} />
            <button className="btn primary" disabled={!newCat.trim() || locked} title={locked ? t('demo.disabled') : undefined} onClick={() => run(async () => {
              await call(`${catEntity}.create`, { data: { name: newCat.trim() } });
              setNewCat(''); loadCats();
            }, t('expenses.categoryAdded'))}>{t('common.add')}</button>
          </div>
          {categories.length === 0
            ? <Empty msg={t('expenses.noCustomCategories')} />
            : categories.map((c) => (
              <div key={c.id} className="list-row">
                <span className="chip">{expenseCatLabel(lang, nameOf(c))}</span>
                <span className="grow" />
                <button className="icon-btn ghost" disabled={locked} title={locked ? t('demo.disabled') : t('expenses.deleteCategory')} onClick={() => run(async () => {
                  await call(`${catEntity}.delete`, { id: c.id }); loadCats();
                }, t('expenses.categoryDeleted'))}><Trash2 size={15} color="var(--danger)" /></button>
              </div>))}
        </Modal>
      )}
    </div>
  );
}
export const Expenses = () => <LedgerPage entity="expenses" module="expenses"
  titleKey="expenses.title" singularKey="expenses.expense" subKey="expenses.sub" />;
export const Income = () => <LedgerPage entity="income" module="income"
  titleKey="income.title" singularKey="income.income" subKey="income.sub" />;

/* ---------------- Accounting ---------------- */
function ReportBlock({ name, title, from, to }: { name: string; title: string; from: string; to: string }) {
  const { t, lang } = useI18n();
  const { data, error, loading, reload } = useLoad<Row>(
    () => call('reports.run', { name, from, to }), [name, from, to]);
  const columns: string[] = data?.columns ?? [];
  const rows: Row[] = Array.isArray(data?.rows) ? data.rows : [];
  return (
    <div className="card chart-card" style={{ padding: 0, overflow: 'hidden' }}>
      <div className="card-head" style={{ padding: '16px 18px 4px' }}>
        <h3 className="grow">{title}</h3>
        <span className="chip">{formatDateLang(lang, from)} → {formatDateLang(lang, to)}</span>
      </div>
      {loading && <Spinner />}
      {error && <div style={{ padding: 16 }}><ErrorBox msg={error} onRetry={reload} /></div>}
      {!loading && !error && (rows.length === 0
        ? <Empty msg={t('accounting.noDataPeriod')} />
        : (
          <div className="scroll-table"><table style={{ minWidth: 0 }}>
            <thead><tr>{columns.map((c) => (
              <th key={c} className={/paisa|amount|total|balance/i.test(c) ? 'right' : ''}>{columnLabel(lang, c)}</th>))}</tr></thead>
            <tbody>{rows.map((r, i) => (
              <tr key={i}>{columns.map((c) => (
                <td key={c} className={/paisa|amount|total|balance/i.test(c) ? 'right nowrap money' : ''}>
                  {/paisa/i.test(c) ? fmtMoney(r[c])
                    : c === 'item' ? pnlItemLabel(lang, r[c])
                    : c === 'method' ? methodLabel(lang, r[c])
                    : /date|_at$/i.test(c) && r[c] ? formatDateLang(lang, r[c])
                    : /(_id$|^id$)/i.test(c) ? '—'
                    : humanNote(lang, r[c])}</td>))}
              </tr>))}
            </tbody>
            {data?.totals && (
              <tfoot><tr>{columns.map((c, i) => (
                <td key={c} className={/paisa|amount|total|balance/i.test(c) ? 'right nowrap money' : ''}>
                  {i === 0 ? t('common.total') : data.totals[c] !== undefined && /paisa|amount|total|balance|qty|count/i.test(c)
                    ? (/paisa/i.test(c) ? fmtMoney(data.totals[c]) : String(data.totals[c])) : ''}</td>))}
              </tr></tfoot>)}
          </table></div>
        ))}
    </div>
  );
}

export function Accounting() {
  const { t, lang } = useI18n();
  const [from, setFrom] = useState(daysAgoISO(29));
  const [to, setTo] = useState(todayISO());
  return (
    <div>
      <PageHead eyebrow={t('accounting.eyebrow')} title={t('accounting.title')} sub={t('accounting.sub')}>
        <div className="row">
          <label style={{ margin: 0 }}>{t('common.from')}</label>
          <input type="date" lang={lang === 'bn' ? 'bn-BD' : 'en-GB'} value={from} onChange={(e) => setFrom(e.target.value)} style={{ width: 'auto' }} />
          <span className="muted">{t('common.to').toLowerCase()}</span>
          <input type="date" lang={lang === 'bn' ? 'bn-BD' : 'en-GB'} value={to} onChange={(e) => setTo(e.target.value)} style={{ width: 'auto' }} />
        </div>
      </PageHead>
      <div className="banner" style={{ marginBottom: 16 }}><Landmark size={16} />
        <span>{t('accounting.banner')}</span></div>
      <div className="grid cols2 equal-row" style={{ marginBottom: 16 }}>
        <ReportBlock name="profit-loss" title={t('reports.profitLossTitle')} from={from} to={to} />
        <ReportBlock name="cash-flow" title={t('reports.cashFlowTitle')} from={from} to={to} />
        <ReportBlock name="customer-due" title={t('accounting.customerDueReceivable')} from={from} to={to} />
        <ReportBlock name="supplier-due" title={t('accounting.supplierDuePayable')} from={from} to={to} />
      </div>
      <CrudPage entity="accounts" module="accounting" hideHead title={t('accounting.accountsTitle')}
        singular={t('accounting.account')}
        sub={t('accounting.accountsSub')}
        columns={[
          { label: t('accounting.account'), render: (a) => (
            <div className="row"><span className="avatar" aria-hidden>{initials(nameOf(a))}</span>
              <div><b>{nameOf(a)}</b>
                <div className="muted small">{methodLabel(lang, v(a, 'type'))}</div></div></div>) },
          { label: t('common.type'), render: (a) => {
            const ty = canonicalMethod(v(a, 'type'));
            return <span className={`badge ${METHOD_TONE[ty] ?? 'info'}`}><span className="pill-dot" />{methodLabel(lang, ty)}</span>;
          } },
          { label: t('common.balance'), right: true, render: (a) => v(a, 'balancePaisa', 'balance_paisa', 'balance') === undefined
            ? <span className="money muted">—</span>
            : <b className="money">{fmtMoney(v(a, 'balancePaisa', 'balance_paisa', 'balance'))}</b> },
        ]}
        fields={[
          { key: 'name', label: t('accounting.accountName'), required: true, placeholder: t('accounting.accountPlaceholder') },
          { key: 'type', label: t('common.type'), type: 'select',
            options: METHOD_VALUES.map((m) => ({ value: m, label: methodLabel(lang, m) })) },
          { key: 'openingBalancePaisa', label: t('accounting.openingBalance'), type: 'money',
            readKeys: ['openingBalancePaisa', 'balancePaisa', 'balance_paisa'] },
        ]} />
    </div>
  );
}

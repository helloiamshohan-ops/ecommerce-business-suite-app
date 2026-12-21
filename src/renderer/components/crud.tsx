import { useEffect, useRef, useState } from 'react';
import { Check, Columns3, Pencil, Plus, Trash2, X } from 'lucide-react';
import { call } from '../api';
import { DensityToggle, Empty, ErrorBox, Field, Modal, PageHead, SearchInput, SkeletonRows, focusFirstError, useAction, useLoad, useUi } from './ui';
import { EntityPicker } from './picker';
import { PortalMenu } from './menu';
import { useApp } from '../context';
import { useI18n } from '../i18n';
import { asRows, fmtNum, normalizePhone, parseNum, toPaisa, toTaka, v } from '../utils';
import type { Row } from '../types';
import './tables.css';

export interface CrudField {
  key: string;            // payload key
  label: string;
  type?: 'text' | 'number' | 'money' | 'textarea' | 'select' | 'date' | 'checkbox' | 'picker';
  options?: { value: string; label: string }[];
  pickerEntity?: string;  // for type 'picker': entity whose .list/.get feed the searchable select
  pickerEmptyLabel?: string;
  readKeys?: string[];    // keys to read from a row (defaults [key])
  required?: boolean;
  placeholder?: string;
  /** Money field where empty means NULL (no limit), not ৳0. */
  nullableMoney?: boolean;
  /** Initial form value for a new record (e.g. 'true' for active). */
  defaultValue?: string;
  help?: string;
}
export interface CrudColumn { label: string; render: (r: Row) => React.ReactNode; right?: boolean }

function fieldValue(row: Row | null, f: CrudField): string {
  if (!row) return f.defaultValue ?? (f.type === 'checkbox' ? 'false' : '');
  const raw = v(row, ...(f.readKeys ?? [f.key]));
  if (raw === undefined) return f.type === 'checkbox' ? 'false' : '';
  if (f.type === 'money') return String(toTaka(raw) || '');
  if (f.type === 'checkbox') return raw ? 'true' : 'false';
  return String(raw);
}

/** Generic list + create/edit/delete page backed by `<entity>.*` methods. */
export function CrudPage({ entity, title, singular, sub, module, columns, fields, searchPlaceholder, extraActions, onRowClick, eyebrow, toolbar, hideHead }: {
  entity: string; title: string;
  /** Translated singular noun for Add/Edit/Delete copy (defaults to title). */
  singular?: string; sub?: string; module: string;
  columns: CrudColumn[]; fields: CrudField[]; searchPlaceholder?: string;
  extraActions?: (r: Row, reload: () => void) => React.ReactNode;
  onRowClick?: (r: Row) => void;
  /** Page eyebrow rendered inside the PageHead (DA-022: no orphan eyebrow). */
  eyebrow?: string;
  /** Extra toolbar rendered below the title, above the filter bar (DA-022). */
  toolbar?: React.ReactNode;
  /** Embedded list (e.g. courier companies, accounts): compact heading
   *  instead of a second page H1 (DA-022). */
  hideHead?: boolean;
}) {
  const { can, globalSearch, demo, readOnly, quickCreate } = useApp();
  const { t, lang } = useI18n();
  const demoTitle = t('demo.disabled');
  const locked = demo || readOnly;
  const { confirm } = useUi();
  const { run, busy } = useAction();
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<Row | null | undefined>(undefined); // undefined=closed, null=new
  const [form, setForm] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [colsOpen, setColsOpen] = useState(false);
  const [visibleCount, setVisibleCount] = useState(100);
  const colsRef = useRef<HTMLButtonElement>(null);
  const [hiddenCols, setHiddenCols] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem(`zorvian.cols.${entity}`) || '[]'); } catch { return []; }
  });
  // Hidden columns keyed by index so the choice survives a language switch.
  const visibleColumns = columns.filter((c, i) => !hiddenCols.includes(String(i)));
  const toggleCol = (idx: number) => setHiddenCols((h) => {
    const label = String(idx);
    const next = h.includes(label) ? h.filter((x) => x !== label) : [...h, label];
    if (next.length >= columns.length) return h; // keep at least one column
    localStorage.setItem(`zorvian.cols.${entity}`, JSON.stringify(next));
    return next;
  });
  // Debounce typing so each keystroke doesn't hit the service.
  const [debouncedSearch, setDebouncedSearch] = useState('');
  useEffect(() => {
    const id = setTimeout(() => setDebouncedSearch(search), 250);
    return () => clearTimeout(id);
  }, [search]);
  const effective = debouncedSearch || globalSearch;
  const { data, error, loading, reload } = useLoad(
    () => call(`${entity}.list`, { search: effective || undefined, limit: 300 }), [effective, entity]);
  const rows = asRows(data);
  const visibleRows = rows.slice(0, visibleCount);
  useEffect(() => { setVisibleCount(100); }, [effective, entity]);
  const item = singular ?? title;
  const recordWord = (n: number) => t(n === 1 ? 'common.record' : 'common.records');
  const searching = Boolean(effective?.trim());

  const open = (row: Row | null) => {
    setForm(Object.fromEntries(fields.map((f) => [f.key, fieldValue(row, f)])));
    setErrors({}); setEditing(row);
  };
  useEffect(() => {
    if (!quickCreate || locked) return;
    const kindEntity: Record<string, string> = { product: 'products', customer: 'customers' };
    if (kindEntity[quickCreate.kind] === entity && can(module, 'create')) open(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quickCreate?.n]);
  const update = (key: string, value: string) => {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => (e[key] ? { ...e, [key]: '' } : e));
  };
  async function save() {
    const e: Record<string, string> = {};
    for (const f of fields) if (f.required && !form[f.key]?.trim()) e[f.key] = t('validation.required', { field: f.label });
    setErrors(e); if (Object.keys(e).length) { focusFirstError(); return; }
    const payload: Row = {};
    for (const f of fields) {
      const raw = form[f.key] ?? '';
      if (f.type === 'money') payload[f.key] =
        raw.trim() === '' && f.nullableMoney ? null : toPaisa(raw);
      else if (f.type === 'number') payload[f.key] = raw.trim() === '' ? null : parseNum(raw);
      else if (f.type === 'checkbox') payload[f.key] = raw === 'true';
      else if (/phone/i.test(f.key)) payload[f.key] = raw === '' ? null : normalizePhone(raw);
      else payload[f.key] = raw === '' ? null : raw;
    }
    const ok = await run(async () => {
      if (editing?.id) await call(`${entity}.update`, { id: editing.id, data: payload });
      else await call(`${entity}.create`, { data: payload });
      reload();
    }, editing?.id ? t('common.itemUpdated', { item }) : t('common.itemCreated', { item }));
    if (ok) setEditing(undefined);
  }

  return (
    <div>
      {hideHead ? (
        <div className="card-head">
          <div className="grow"><h3>{title}</h3>
            {sub && <p className="muted small">{sub}</p>}</div>
          {(can(module, 'create') || locked) && (
            <button className="btn gold" disabled={locked} title={locked ? demoTitle : undefined}
              onClick={() => open(null)}>
              <Plus size={16} /> {t('common.addItem', { item })}</button>)}
        </div>
      ) : (
        <PageHead eyebrow={eyebrow} title={title} sub={sub}>
          {(can(module, 'create') || locked) && (
            <button className="btn gold" disabled={locked} title={locked ? demoTitle : undefined}
              onClick={() => open(null)}>
              <Plus size={16} /> {t('common.addItem', { item })}</button>)}
        </PageHead>
      )}
      {toolbar}

      <div className="filter-bar toolbar crud-filter">
        <SearchInput value={search} onChange={setSearch}
          placeholder={searchPlaceholder || t('common.searchItem', { item: title })} />
        {search && (
          <button className="btn outline sm" onClick={() => setSearch('')}>
            <X size={14} /> {t('common.clear')}</button>)}
        {!loading && !error && (
          <span className="chip num">{searching
            ? t('common.recordsFound', { count: fmtNum(rows.length), record: recordWord(rows.length) })
            : t('common.recordsCount', { count: fmtNum(rows.length), record: recordWord(rows.length) })}</span>)}
        <span className="grow" />
        <DensityToggle />
        <button ref={colsRef} className="btn outline sm" onClick={() => setColsOpen(!colsOpen)}
          aria-haspopup="menu" aria-expanded={colsOpen} title={t('common.columnsTitle')}>
          <Columns3 size={14} /> {t('common.columns')}</button>
        <PortalMenu anchorRef={colsRef} open={colsOpen} onClose={() => setColsOpen(false)}
          className="col-menu" ariaLabel={t('common.columnVisibility')}>
          {columns.map((c, i) => (
            <label key={i} className="col-menu-item">
              <input type="checkbox" checked={!hiddenCols.includes(String(i))}
                onChange={() => toggleCol(i)} /> {c.label}
            </label>))}
        </PortalMenu>
      </div>

      {loading && rows.length === 0 && <SkeletonRows label={t('common.loadingItem', { item: title })} />}
      {error && <ErrorBox msg={error} onRetry={reload} />}
      {!error && (rows.length === 0
        ? !loading && (
          <div className="card empty-state">
            <Empty msg={searching
              ? t('common.noMatch', { item: title, query: effective.trim() })
              : t('common.noneYet', { item: title })} />
            {searching
              ? <button className="btn outline" onClick={() => setSearch('')}>{t('common.clearSearch')}</button>
              : (can(module, 'create') || locked) && (
                <button className="btn gold" disabled={locked} title={locked ? demoTitle : undefined}
                  onClick={() => open(null)}>
                  <Plus size={16} /> {t('common.addFirstItem', { item })}</button>)}
          </div>)
        : (
          <div className="table-wrap" style={loading ? { opacity: 0.55 } : undefined} aria-busy={loading}>
            <div className="scroll-table" tabIndex={0} style={{ border: 'none', borderRadius: 0, boxShadow: 'none' }}>
            <table className="crud-table">
              <thead><tr>
                {visibleColumns.map((c) => <th key={c.label} className={c.right ? 'right' : ''}>{c.label}</th>)}
                <th className="right"><span className="small muted">{t('common.actions')}</span></th>
              </tr></thead>
              <tbody>{visibleRows.map((r) => (
                <tr key={r.id} onClick={() => onRowClick?.(r)} style={onRowClick ? { cursor: 'pointer' } : undefined}>
                  {visibleColumns.map((c) => (
                    <td key={c.label} className={c.right ? 'right nowrap money' : ''}>{c.render(r)}</td>))}
                  <td className="nowrap right" onClick={(e) => e.stopPropagation()}>
                    {extraActions?.(r, reload)}
                    {(can(module, 'edit') || locked) && (
                      <button className="btn ghost icon icon-btn" disabled={locked}
                        title={locked ? demoTitle : t('common.edit')} aria-label={t('common.editItem', { item })}
                        onClick={() => open(r)}><Pencil size={16} /></button>)}
                    {(can(module, 'delete') || locked) && (
                      <button className="btn ghost icon icon-btn" disabled={locked}
                        title={locked ? demoTitle : t('common.delete')} aria-label={t('common.deleteItem', { item })}
                        onClick={async () => {
                          if (await confirm(t('common.deleteItem', { item }),
                            t('common.deleteRecordBody'), { danger: true, okLabel: t('common.delete') }))
                            run(async () => { await call(`${entity}.delete`, { id: r.id }); reload(); }, t('common.deleted'));
                        }}><Trash2 size={16} color="var(--danger)" /></button>)}
                  </td>
                </tr>))}
              </tbody>
            </table>
            </div>
            <div className="table-foot row">
              <span className="small muted grow">
                {t('common.showingRecords', { count: fmtNum(visibleRows.length), record: recordWord(visibleRows.length) })}
                {rows.length > visibleRows.length ? ` / ${fmtNum(rows.length)}` : ''}
                {searching ? ` ${t('common.matching', { query: effective.trim() })}` : ''}
                {rows.length >= 300 ? ` ${t('common.first300')}` : ''}
              </span>
              {rows.length > visibleRows.length && (
                <button className="btn sm outline" onClick={() => setVisibleCount((c) => c + 100)}>
                  {t('common.showMore')} ({fmtNum(rows.length)})</button>)}
              {loading && <span className="small muted">{t('common.refreshing')}</span>}
            </div>
          </div>
        ))}

      {editing !== undefined && (
        <Modal title={editing?.id ? t('common.editItem', { item }) : t('common.addItem', { item })}
          onClose={() => setEditing(undefined)}
          footer={(
            <div className="sticky-actions row" style={{ width: '100%', justifyContent: 'flex-end', gap: 8 }}>
              <span className="small muted grow">
                {fields.some((f) => f.required) ? t('common.requiredFields') : ''}
              </span>
              <button className="btn outline" onClick={() => setEditing(undefined)}>{t('common.cancel')}</button>
              <button className="btn primary" disabled={busy || locked} title={locked ? demoTitle : undefined} onClick={save}>
                <Check size={16} /> {busy ? t('common.saving') : editing?.id ? t('common.saveChanges') : t('common.createItem', { item })}
              </button>
            </div>)}>
          <div className="form-grid grid cols2">
            {fields.map((f) => (
              <div key={f.key}
                style={f.type === 'textarea' || f.type === 'checkbox' ? { gridColumn: '1 / -1' } : undefined}>
                <Field label={f.type === 'checkbox' ? '' : f.label + (f.type === 'money' ? ' ৳' : '')} required={f.required}
                  hint={f.help} error={errors[f.key] || undefined}>
                  {f.type === 'picker' && f.pickerEntity
                    ? <EntityPicker entity={f.pickerEntity} value={form[f.key] ?? ''}
                        placeholder={f.placeholder ?? t('common.searchItem', { item: f.label })}
                        emptyLabel={f.pickerEmptyLabel}
                        onChange={(id) => update(f.key, id)} />
                    : f.type === 'textarea'
                    ? <textarea value={form[f.key] ?? ''} placeholder={f.placeholder} rows={4}
                        aria-invalid={Boolean(errors[f.key])}
                        onChange={(e) => update(f.key, e.target.value)} />
                    : f.type === 'select'
                      ? <select value={form[f.key] ?? ''} aria-invalid={Boolean(errors[f.key])}
                          onChange={(e) => update(f.key, e.target.value)}>
                          <option value="">{t('common.selectPlaceholder')}</option>
                          {form[f.key] && !(f.options ?? []).some((o) => o.value === form[f.key]) && (
                            <option value={form[f.key]}>{form[f.key]}</option>)}
                          {(f.options ?? []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                        </select>
                      : f.type === 'checkbox'
                        ? <label className="check"><input type="checkbox" checked={form[f.key] === 'true'}
                            onChange={(e) => update(f.key, e.target.checked ? 'true' : 'false')} /> {f.label}</label>
                        : <input type={f.type === 'date' ? 'date' : 'text'}
                            lang={f.type === 'date' ? (lang === 'bn' ? 'bn-BD' : 'en-GB') : undefined}
                            inputMode={f.type === 'money' || f.type === 'number' ? 'decimal' : /phone/i.test(f.key) ? 'tel' : undefined}
                            className={f.type === 'money' || f.type === 'number' ? 'num' : undefined}
                            aria-invalid={Boolean(errors[f.key])}
                            value={form[f.key] ?? ''} placeholder={f.placeholder}
                            onChange={(e) => update(f.key, e.target.value)} />}
                  {!errors[f.key] && f.type === 'picker' && (
                    <div className="small muted" style={{ marginTop: 4 }}>{t('common.pickerHint')}</div>)}
                </Field>
              </div>
            ))}
          </div>
        </Modal>
      )}
    </div>
  );
}

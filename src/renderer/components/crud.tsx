import { useState } from 'react';
import { Check, Pencil, Plus, Trash2, X } from 'lucide-react';
import { call } from '../api';
import { Empty, ErrorBox, Field, Modal, PageHead, SearchInput, Spinner, useAction, useLoad, useUi } from './ui';
import { EntityPicker } from './picker';
import { useApp } from '../context';
import { asRows, fmtNum, toPaisa, toTaka, v } from '../utils';
import type { Row } from '../types';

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
}
export interface CrudColumn { label: string; render: (r: Row) => React.ReactNode; right?: boolean }

function fieldValue(row: Row | null, f: CrudField): string {
  if (!row) return f.type === 'checkbox' ? 'false' : '';
  const raw = v(row, ...(f.readKeys ?? [f.key]));
  if (raw === undefined) return f.type === 'checkbox' ? 'false' : '';
  if (f.type === 'money') return String(toTaka(raw) || '');
  if (f.type === 'checkbox') return raw ? 'true' : 'false';
  return String(raw);
}

/** Generic list + create/edit/delete page backed by `<entity>.*` methods. */
export function CrudPage({ entity, title, sub, module, columns, fields, searchPlaceholder, extraActions, onRowClick }: {
  entity: string; title: string; sub?: string; module: string;
  columns: CrudColumn[]; fields: CrudField[]; searchPlaceholder?: string;
  extraActions?: (r: Row, reload: () => void) => React.ReactNode;
  onRowClick?: (r: Row) => void;
}) {
  const { can, globalSearch } = useApp();
  const { confirm } = useUi();
  const { run, busy } = useAction();
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<Row | null | undefined>(undefined); // undefined=closed, null=new
  const [form, setForm] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const effective = search || globalSearch;
  const { data, error, loading, reload } = useLoad(
    () => call(`${entity}.list`, { search: effective || undefined, limit: 300 }), [effective, entity]);
  const rows = asRows(data);
  const singular = title.replace(/s$/, '');
  const searching = Boolean(effective?.trim());

  const open = (row: Row | null) => {
    setForm(Object.fromEntries(fields.map((f) => [f.key, fieldValue(row, f)])));
    setErrors({}); setEditing(row);
  };
  const update = (key: string, value: string) => {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => (e[key] ? { ...e, [key]: '' } : e));
  };
  async function save() {
    const e: Record<string, string> = {};
    for (const f of fields) if (f.required && !form[f.key]?.trim()) e[f.key] = `${f.label} is required.`;
    setErrors(e); if (Object.keys(e).length) return;
    const payload: Row = {};
    for (const f of fields) {
      const raw = form[f.key] ?? '';
      if (f.type === 'money') payload[f.key] = toPaisa(raw);
      else if (f.type === 'number') payload[f.key] = raw === '' ? null : Number(raw);
      else if (f.type === 'checkbox') payload[f.key] = raw === 'true';
      else payload[f.key] = raw === '' ? null : raw;
    }
    const ok = await run(async () => {
      if (editing?.id) await call(`${entity}.update`, { id: editing.id, data: payload });
      else await call(`${entity}.create`, { data: payload });
      reload();
    }, editing?.id ? `${singular} updated.` : `${singular} created.`);
    if (ok) setEditing(undefined);
  }

  return (
    <div>
      <PageHead title={title} sub={sub}>
        {can(module, 'create') && (
          <button className="btn gold" onClick={() => open(null)}>
            <Plus size={16} /> Add {singular.toLowerCase()}</button>)}
      </PageHead>

      <div className="filter-bar toolbar">
        <SearchInput value={search} onChange={setSearch}
          placeholder={searchPlaceholder || `Search ${title.toLowerCase()}…`} />
        {search && (
          <button className="btn outline sm" onClick={() => setSearch('')}>
            <X size={14} /> Clear</button>)}
        {!loading && !error && (
          <span className="chip num">{fmtNum(rows.length)} {rows.length === 1 ? 'record' : 'records'}
            {searching ? ' found' : ''}</span>)}
      </div>

      {loading && rows.length === 0 && (
        <div className="card" aria-label={`Loading ${title.toLowerCase()}`} aria-busy="true">
          {Array.from({ length: 6 }).map((_, i) => (
            <div className="skeleton" key={i} style={{ height: 22, margin: '14px 0' }} />))}
          <Spinner />
        </div>
      )}
      {error && <ErrorBox msg={error} onRetry={reload} />}
      {!error && (rows.length === 0
        ? !loading && (
          <div className="card empty-state">
            <Empty msg={searching
              ? `No ${title.toLowerCase()} match “${effective.trim()}”. Try a different search.`
              : `No ${title.toLowerCase()} yet.`} />
            {searching
              ? <button className="btn outline" onClick={() => setSearch('')}>Clear search</button>
              : can(module, 'create') && (
                <button className="btn gold" onClick={() => open(null)}>
                  <Plus size={16} /> Add your first {singular.toLowerCase()}</button>)}
          </div>)
        : (
          <div className="table-wrap" style={loading ? { opacity: 0.55 } : undefined} aria-busy={loading}>
            <table>
              <thead><tr>
                {columns.map((c) => <th key={c.label} className={c.right ? 'right' : ''}>{c.label}</th>)}
                <th className="right"><span className="small muted">Actions</span></th>
              </tr></thead>
              <tbody>{rows.map((r) => (
                <tr key={r.id} onClick={() => onRowClick?.(r)} style={onRowClick ? { cursor: 'pointer' } : undefined}>
                  {columns.map((c) => (
                    <td key={c.label} className={c.right ? 'right nowrap money' : ''}>{c.render(r)}</td>))}
                  <td className="nowrap right" onClick={(e) => e.stopPropagation()}>
                    {extraActions?.(r, reload)}
                    {can(module, 'edit') && (
                      <button className="btn ghost icon icon-btn" title="Edit" aria-label={`Edit ${singular.toLowerCase()}`}
                        onClick={() => open(r)}><Pencil size={16} /></button>)}
                    {can(module, 'delete') && (
                      <button className="btn ghost icon icon-btn" title="Delete" aria-label={`Delete ${singular.toLowerCase()}`}
                        onClick={async () => {
                          if (await confirm(`Delete this ${singular.toLowerCase()}?`,
                            'This record will be removed. Linked history is preserved where required.', { danger: true, okLabel: 'Delete' }))
                            run(async () => { await call(`${entity}.delete`, { id: r.id }); reload(); }, 'Deleted.');
                        }}><Trash2 size={16} color="var(--danger)" /></button>)}
                  </td>
                </tr>))}
              </tbody>
            </table>
            <div className="table-foot row">
              <span className="small muted grow">
                Showing <span className="num">{fmtNum(rows.length)}</span> {rows.length === 1 ? 'record' : 'records'}
                {searching ? ` matching “${effective.trim()}”` : ''}
                {rows.length >= 300 ? ' — first 300; refine your search to narrow the list.' : ''}
              </span>
              {loading && <span className="small muted">Refreshing…</span>}
            </div>
          </div>
        ))}

      {editing !== undefined && (
        <Modal title={editing?.id ? `Edit ${singular.toLowerCase()}` : `Add ${singular.toLowerCase()}`}
          onClose={() => setEditing(undefined)}
          footer={(
            <div className="sticky-actions row" style={{ width: '100%', justifyContent: 'flex-end', gap: 8 }}>
              <span className="small muted grow">
                {fields.some((f) => f.required) ? 'Fields marked * are required.' : ''}
              </span>
              <button className="btn outline" onClick={() => setEditing(undefined)}>Cancel</button>
              <button className="btn primary" disabled={busy} onClick={save}>
                <Check size={16} /> {busy ? 'Saving…' : editing?.id ? 'Save changes' : `Create ${singular.toLowerCase()}`}
              </button>
            </div>)}>
          <div className="form-grid grid cols2">
            {fields.map((f) => (
              <div key={f.key}
                style={f.type === 'textarea' || f.type === 'checkbox' ? { gridColumn: '1 / -1' } : undefined}>
                <Field label={f.label + (f.type === 'money' ? ' ৳' : '') + (f.required ? ' *' : '')}
                  error={errors[f.key] || undefined}>
                  {f.type === 'picker' && f.pickerEntity
                    ? <EntityPicker entity={f.pickerEntity} value={form[f.key] ?? ''}
                        placeholder={f.placeholder ?? `Search ${f.label.toLowerCase()}…`}
                        emptyLabel={f.pickerEmptyLabel}
                        onChange={(id) => update(f.key, id)} />
                    : f.type === 'textarea'
                    ? <textarea value={form[f.key] ?? ''} placeholder={f.placeholder} rows={4}
                        aria-invalid={Boolean(errors[f.key])}
                        onChange={(e) => update(f.key, e.target.value)} />
                    : f.type === 'select'
                      ? <select value={form[f.key] ?? ''} aria-invalid={Boolean(errors[f.key])}
                          onChange={(e) => update(f.key, e.target.value)}>
                          <option value="">Select…</option>
                          {(f.options ?? []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                        </select>
                      : f.type === 'checkbox'
                        ? <label className="check"><input type="checkbox" checked={form[f.key] === 'true'}
                            onChange={(e) => update(f.key, e.target.checked ? 'true' : 'false')} /> {f.label}</label>
                        : <input type={f.type === 'money' || f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'}
                            step={f.type === 'money' ? '0.01' : undefined} min={f.type === 'money' ? '0' : undefined}
                            inputMode={f.type === 'money' || f.type === 'number' ? 'decimal' : undefined}
                            className={f.type === 'money' || f.type === 'number' ? 'num' : undefined}
                            aria-invalid={Boolean(errors[f.key])}
                            value={form[f.key] ?? ''} placeholder={f.placeholder}
                            onChange={(e) => update(f.key, e.target.value)} />}
                  {!errors[f.key] && f.type === 'money' && (
                    <div className="small muted" style={{ marginTop: 4 }}>Amount in taka (৳)</div>)}
                  {!errors[f.key] && f.type === 'picker' && (
                    <div className="small muted" style={{ marginTop: 4 }}>Type to search, or clear to leave unassigned.</div>)}
                </Field>
              </div>
            ))}
          </div>
        </Modal>
      )}
    </div>
  );
}

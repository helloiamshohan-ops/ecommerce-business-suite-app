import { useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { call } from '../api';
import { Empty, ErrorBox, Field, Modal, PageHead, SearchInput, Spinner, useAction, useLoad, useUi } from './ui';
import { EntityPicker } from './picker';
import { useApp } from '../context';
import { asRows, toPaisa, toTaka, v } from '../utils';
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

  const open = (row: Row | null) => {
    setForm(Object.fromEntries(fields.map((f) => [f.key, fieldValue(row, f)])));
    setErrors({}); setEditing(row);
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
    }, editing?.id ? `${title.replace(/s$/, '')} updated.` : `${title.replace(/s$/, '')} created.`);
    if (ok) setEditing(undefined);
  }

  return (
    <div>
      <PageHead title={title} sub={sub}>
        {can(module, 'create') && (
          <button className="btn primary" onClick={() => open(null)}><Plus size={16} /> Add {title.replace(/s$/, '').toLowerCase()}</button>)}
      </PageHead>
      <div className="toolbar"><SearchInput value={search} onChange={setSearch} placeholder={searchPlaceholder || `Search ${title.toLowerCase()}…`} /></div>
      {loading && <Spinner />}
      {error && <ErrorBox msg={error} onRetry={reload} />}
      {!loading && !error && (rows.length === 0
        ? <div className="card"><Empty msg={`No ${title.toLowerCase()} yet.`} /></div>
        : (
          <div className="table-wrap"><table>
            <thead><tr>{columns.map((c) => <th key={c.label} className={c.right ? 'right' : ''}>{c.label}</th>)}<th></th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id} onClick={() => onRowClick?.(r)} style={onRowClick ? { cursor: 'pointer' } : undefined}>
                {columns.map((c) => <td key={c.label} className={c.right ? 'right nowrap' : ''}>{c.render(r)}</td>)}
                <td className="nowrap" onClick={(e) => e.stopPropagation()}>
                  {extraActions?.(r, reload)}
                  {can(module, 'edit') && <button className="btn ghost icon" title="Edit" onClick={() => open(r)}><Pencil size={16} /></button>}
                  {can(module, 'delete') && (
                    <button className="btn ghost icon" title="Delete" onClick={async () => {
                      if (await confirm(`Delete this ${title.replace(/s$/, '').toLowerCase()}?`,
                        'This record will be removed. Linked history is preserved where required.', { danger: true, okLabel: 'Delete' }))
                        run(async () => { await call(`${entity}.delete`, { id: r.id }); reload(); }, 'Deleted.');
                    }}><Trash2 size={16} color="var(--danger)" /></button>)}
                </td>
              </tr>))}
            </tbody>
          </table></div>
        ))}
      {editing !== undefined && (
        <Modal title={editing?.id ? `Edit ${title.replace(/s$/, '').toLowerCase()}` : `Add ${title.replace(/s$/, '').toLowerCase()}`}
          onClose={() => setEditing(undefined)}
          footer={<><button className="btn" onClick={() => setEditing(undefined)}>Cancel</button>
            <button className="btn primary" disabled={busy} onClick={save}>Save</button></>}>
          <div className="grid cols2">
            {fields.map((f) => (
              <div key={f.key} style={f.type === 'textarea' ? { gridColumn: '1 / -1' } : undefined}>
                <Field label={f.label + (f.type === 'money' ? ' ৳' : '') + (f.required ? ' *' : '')} error={errors[f.key]}>
                  {f.type === 'picker' && f.pickerEntity
                    ? <EntityPicker entity={f.pickerEntity} value={form[f.key] ?? ''}
                        placeholder={f.placeholder ?? `Search ${f.label.toLowerCase()}…`}
                        emptyLabel={f.pickerEmptyLabel}
                        onChange={(id) => setForm({ ...form, [f.key]: id })} />
                    : f.type === 'textarea'
                    ? <textarea value={form[f.key] ?? ''} placeholder={f.placeholder}
                        onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} />
                    : f.type === 'select'
                      ? <select value={form[f.key] ?? ''} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}>
                          <option value="">Select…</option>
                          {(f.options ?? []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                        </select>
                      : f.type === 'checkbox'
                        ? <label className="check"><input type="checkbox" checked={form[f.key] === 'true'}
                            onChange={(e) => setForm({ ...form, [f.key]: e.target.checked ? 'true' : 'false' })} /> {f.label}</label>
                        : <input type={f.type === 'money' || f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'}
                            step={f.type === 'money' ? '0.01' : undefined} min={f.type === 'money' ? '0' : undefined}
                            value={form[f.key] ?? ''} placeholder={f.placeholder}
                            onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} />}
                </Field>
              </div>
            ))}
          </div>
        </Modal>
      )}
    </div>
  );
}

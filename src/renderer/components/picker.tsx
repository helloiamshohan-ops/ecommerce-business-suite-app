import { useEffect, useRef, useState } from 'react';
import { ChevronDown, X } from 'lucide-react';
import { call } from '../api';
import type { Row } from '../types';
import { asRows, nameOf, v } from '../utils';

/**
 * Searchable entity picker backed by `<entity>.list {search, limit}`.
 * Replaces raw-ID text fields: type to search, click to select, clear to
 * leave unassigned. When editing, the current value's label is resolved
 * via `<entity>.get {id}`.
 */
export function EntityPicker({ entity, value, onChange, placeholder, emptyLabel = '— Unassigned —',
  labelOf, subOf, disabled }: {
  entity: string;
  value: string;
  onChange: (id: string, row: Row | null) => void;
  placeholder?: string;
  emptyLabel?: string;
  labelOf?: (r: Row) => string;
  subOf?: (r: Row) => string;
  disabled?: boolean;
}) {
  const label = labelOf ?? ((r: Row) => nameOf(r));
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selectedLabel, setSelectedLabel] = useState('');
  const boxRef = useRef<HTMLDivElement>(null);
  const seq = useRef(0);

  // Resolve label for an externally-set value (e.g. editing a record).
  useEffect(() => {
    if (!value) { setSelectedLabel(''); return; }
    let live = true;
    call(`${entity}.get`, { id: value })
      .then((r) => { if (live && r) setSelectedLabel(label(r as Row)); })
      .catch(() => { if (live) setSelectedLabel(''); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entity, value]);

  // Debounced server search while open.
  useEffect(() => {
    if (!open) return;
    const mine = ++seq.current;
    setLoading(true); setError('');
    const t = setTimeout(() => {
      call(`${entity}.list`, { search: query.trim() || undefined, limit: 50 })
        .then((d) => { if (seq.current === mine) setRows(asRows(d)); })
        .catch((e: any) => { if (seq.current === mine) { setRows([]); setError(e?.message || 'Could not load options.'); } })
        .finally(() => { if (seq.current === mine) setLoading(false); });
    }, 220);
    return () => clearTimeout(t);
  }, [open, query, entity]);

  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [open]);

  const pick = (r: Row | null) => {
    onChange(r ? String(r.id) : '', r);
    setSelectedLabel(r ? label(r) : '');
    setQuery(''); setOpen(false);
  };

  return (
    <div className="picker" ref={boxRef}>
      <div className="picker-control">
        <input
          value={open ? query : selectedLabel}
          placeholder={value && !selectedLabel ? 'Loading…' : (placeholder ?? 'Search…')}
          disabled={disabled}
          onFocus={() => { setQuery(''); setOpen(true); }}
          onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
          onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); }}
          aria-label={placeholder ?? 'Search'}
        />
        {value && !disabled && (
          <button type="button" className="picker-clear" title="Clear (leave unassigned)"
            onMouseDown={(e) => { e.preventDefault(); pick(null); }}><X size={14} /></button>)}
        <ChevronDown size={15} className="picker-chev" />
      </div>
      {open && !disabled && (
        <div className="picker-menu" role="listbox">
          <button type="button" className="picker-item muted-item" onMouseDown={(e) => { e.preventDefault(); pick(null); }}>
            {emptyLabel}</button>
          {loading && <div className="picker-note">Searching…</div>}
          {error && <div className="picker-note err">{error}</div>}
          {!loading && !error && rows.length === 0 && (
            <div className="picker-note">
              {query.trim() ? `No matches for “${query.trim()}”.` : 'Nothing here yet — add one first, or leave unassigned.'}
            </div>)}
          {!loading && rows.map((r) => (
            <button type="button" key={r.id} role="option" aria-selected={String(r.id) === value}
              className={`picker-item ${String(r.id) === value ? 'active' : ''}`}
              onMouseDown={(e) => { e.preventDefault(); pick(r); }}>
              <span>{label(r)}</span>
              {(subOf ? subOf(r) : String(v(r, 'phone', 'sku') ?? '')) &&
                <span className="picker-sub">{subOf ? subOf(r) : String(v(r, 'phone', 'sku') ?? '')}</span>}
            </button>))}
        </div>)}
    </div>
  );
}

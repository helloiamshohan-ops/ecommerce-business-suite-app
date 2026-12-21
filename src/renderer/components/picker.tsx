import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import { call } from '../api';
import type { Row } from '../types';
import { asRows, nameOf, v } from '../utils';
import { useI18n } from '../i18n';
import './tables.css';

/**
 * Searchable entity picker backed by `<entity>.list {search, limit}`.
 * Replaces raw-ID text fields: type to search, click to select, clear to
 * leave unassigned. When editing, the current value's label is resolved
 * via `<entity>.get {id}`.
 */
export function EntityPicker({ entity, value, onChange, placeholder, emptyLabel,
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
  const { t } = useI18n();
  const label = labelOf ?? ((r: Row) =>
    nameOf(r, '') || String(v(r, 'code', 'orderCode', 'order_code', 'sku') ?? '—'));
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selectedLabel, setSelectedLabel] = useState('');
  const [dropUp, setDropUp] = useState(false);
  const labelCache = useRef<{ value: string; label: string }>({ value: '', label: '' });
  const [highlight, setHighlight] = useState(-1);
  const boxRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const seq = useRef(0);

  // Resolve label for an externally-set value (e.g. editing a record).
  useEffect(() => {
    if (!value) { setSelectedLabel(''); labelCache.current = { value: '', label: '' }; return; }
    // DA-025: keep the last known label for this value while refetching and
    // if the fetch fails — never blank a set value.
    if (labelCache.current.value === value && labelCache.current.label)
      setSelectedLabel(labelCache.current.label);
    let live = true;
    call(`${entity}.get`, { id: value })
      .then((r) => {
        if (!live || !r) return;
        const next = label(r as Row);
        if (next) { labelCache.current = { value, label: next }; setSelectedLabel(next); }
      })
      .catch(() => { /* keep last known label */ });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entity, value]);

  // Debounced server search while open.
  useEffect(() => {
    if (!open) return;
    const mine = ++seq.current;
    setLoading(true); setError('');
    const timer = setTimeout(() => {
      call(`${entity}.list`, { search: query.trim() || undefined, limit: 50 })
        .then((d) => { if (seq.current === mine) { setRows(asRows(d)); setHighlight(-1); } })
        .catch((e: any) => { if (seq.current === mine) { setRows([]); setError(e?.message || t('common.couldNotLoadOptions')); } })
        .finally(() => { if (seq.current === mine) setLoading(false); });
    }, 220);
    return () => clearTimeout(timer);
  }, [open, query, entity, t]);

  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [open]);

  useEffect(() => {
    if (!open || !boxRef.current) return;
    const rect = boxRef.current.getBoundingClientRect();
    const menuH = Math.min(320, window.innerHeight * 0.52);
    setDropUp(window.innerHeight - rect.bottom < menuH + 12 && rect.top > menuH + 12);
  }, [open]);

  useEffect(() => {
    if (highlight < 0) return;
    menuRef.current?.querySelectorAll('.picker-item')[highlight + 1]
      ?.scrollIntoView({ block: 'nearest' });
  }, [highlight]);

  const pick = (r: Row | null) => {
    onChange(r ? String(r.id) : '', r);
    labelCache.current = r ? { value: String(r.id), label: label(r) } : { value: '', label: '' };
    setSelectedLabel(r ? label(r) : '');
    setQuery(''); setOpen(false); setHighlight(-1);
  };

  return (
    <div className={`picker${open && !disabled ? ' open' : ''}`} ref={boxRef}>
      <div className="picker-control">
        <Search size={15} className="picker-search-ic" aria-hidden />
        <input
          value={open ? query : selectedLabel}
          placeholder={value && !selectedLabel ? t('common.loading') : (placeholder ?? `${t('common.search')}…`)}
          disabled={disabled}
          role="combobox"
          aria-expanded={open && !disabled}
          aria-haspopup="listbox"
          onFocus={() => { setQuery(''); setOpen(true); }}
          onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') { setOpen(false); return; }
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault(); setOpen(true);
              setHighlight((h) => {
                const next = e.key === 'ArrowDown' ? h + 1 : h - 1;
                return Math.max(-1, Math.min(rows.length - 1, next));
              });
            } else if (e.key === 'Enter' && open && highlight >= 0 && rows[highlight]) {
              e.preventDefault(); pick(rows[highlight]);
            }
          }}
          aria-label={placeholder ?? t('common.search')}
        />
        {value && !disabled && (
          <button type="button" className="picker-clear" title={t('common.clearUnassigned')}
            aria-label={t('common.clearSelection')}
            onMouseDown={(e) => { e.preventDefault(); pick(null); }}><X size={14} /></button>)}
        <ChevronDown size={15} className="picker-chev"
          style={open ? { transform: 'rotate(180deg)' } : undefined} aria-hidden />
      </div>
      {open && !disabled && (
        <div className={`picker-menu scroll-area${dropUp ? ' drop-up' : ''}`} role="listbox" ref={menuRef}>
          <button type="button" className="picker-item muted-item"
            onMouseDown={(e) => { e.preventDefault(); pick(null); }}>
            <span className="grow">{emptyLabel ?? t('common.unassigned')}</span>
            {!value && <Check size={14} color="var(--accent)" />}
          </button>
          {loading && (
            <div className="picker-note" aria-busy="true">
              <span className="skeleton" style={{ display: 'block', height: 14, margin: '6px 0' }} />
              <span className="skeleton" style={{ display: 'block', height: 14, margin: '6px 0', width: '72%' }} />
              {t('common.searching')}
            </div>)}
          {error && <div className="picker-note err" role="alert">{error}</div>}
          {!loading && !error && rows.length === 0 && (
            <div className="picker-note">
              {query.trim() ? t('common.noMatchesFor', { query: query.trim() }) : t('common.nothingAddFirst')}
            </div>)}
          {!loading && rows.map((r, i) => {
            const sub = subOf ? subOf(r) : String(v(r, 'phone', 'sku', 'code') ?? '');
            const active = String(r.id) === value;
            return (
              <button type="button" key={r.id} role="option" aria-selected={active}
                className={`picker-item${active ? ' active' : ''}${i === highlight ? ' highlighted' : ''}`}
                onMouseEnter={() => setHighlight(i)}
                onMouseDown={(e) => { e.preventDefault(); pick(r); }}>
                <span className="avatar" aria-hidden>{label(r).trim().charAt(0).toUpperCase() || '?'}</span>
                <span className="grow" style={{ textAlign: 'left' }}>
                  <span className="picker-label" title={label(r)}>{label(r)}</span>
                  {sub && <span className="picker-sub">{sub}</span>}
                </span>
                {active && <Check size={15} color="var(--accent)" />}
              </button>
            );
          })}
          {!loading && !error && rows.length > 0 && (
            <div className="picker-note small muted">
              {t('common.resultsBrowse', { count: rows.length })}
            </div>)}
        </div>)}
    </div>
  );
}

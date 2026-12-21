import { useState } from 'react';
import { Download, Upload } from 'lucide-react';
import { call } from '../api';
import { CrudPage } from '../components/crud';
import { Empty, ErrorBox, Field, Modal, PageHead, SearchInput, Spinner, StatusBadge, useAction, useLoad, useUi } from '../components/ui';
import { useApp } from '../context';
import type { Row } from '../types';
import { asRows, downloadText, fmtDateTime, fmtMoney, fmtNum, nameOf, rowsToCsv, titleCase, v } from '../utils';

const stockOf = (p: Row) => Number(v(p, 'stock', 'currentStock', 'current_stock', 'quantity') ?? 0);
const minOf = (p: Row) => Number(v(p, 'minStock', 'min_stock', 'minimumStock') ?? 0);

export function Products() {
  const { can } = useApp();
  const { run } = useAction();
  const { toast } = useUi();
  const [importOpen, setImportOpen] = useState(false);
  const [csv, setCsv] = useState('');

  async function exportCsv() {
    await run(async () => {
      const rows = asRows(await call('products.list', { limit: 2000 }));
      const cols = ['id', 'name', 'sku', 'barcode', 'category', 'sellingPricePaisa', 'purchasePricePaisa', 'stock', 'minStock', 'status'];
      downloadText('products.csv', rowsToCsv(cols, rows.map((r) => ({
        id: r.id, name: nameOf(r), sku: v(r, 'sku') ?? '', barcode: v(r, 'barcode') ?? '',
        category: v(r, 'categoryName', 'category') ?? '',
        sellingPricePaisa: v(r, 'sellingPricePaisa', 'selling_price_paisa') ?? 0,
        purchasePricePaisa: v(r, 'purchasePricePaisa', 'purchase_price_paisa') ?? 0,
        stock: stockOf(r), minStock: minOf(r), status: r.status ?? '',
      }))));
    }, 'Products exported.');
  }

  return (
    <div>
      <div className="row" style={{ justifyContent: 'flex-end', gap: 8, marginBottom: -46, position: 'relative', zIndex: 1, paddingRight: 190 }}>
        {can('products', 'export') && <button className="btn" onClick={exportCsv}><Download size={15} /> CSV</button>}
        {can('products', 'create') && <button className="btn" onClick={() => setImportOpen(true)}><Upload size={15} /> Import CSV</button>}
      </div>
      <CrudPage entity="products" module="products" title="Products"
        sub="Catalogue, pricing, variants and stock levels."
        searchPlaceholder="Search name, SKU, barcode…"
        columns={[
          { label: 'Product', render: (p) => <><b>{nameOf(p)}</b>
            <div className="muted small">{[v(p, 'sku'), v(p, 'barcode'), v(p, 'categoryName', 'category')].filter(Boolean).join(' · ') || '—'}</div></> },
          { label: 'Variant', render: (p) => [v(p, 'size'), v(p, 'color'), v(p, 'model')].filter(Boolean).join(' / ') || '—' },
          { label: 'Purchase', right: true, render: (p) => fmtMoney(v(p, 'purchasePricePaisa', 'purchase_price_paisa')) },
          { label: 'Selling', right: true, render: (p) => <b>{fmtMoney(v(p, 'sellingPricePaisa', 'selling_price_paisa'))}</b> },
          { label: 'Stock', right: true, render: (p) => {
            const s = stockOf(p);
            return s <= 0 ? <span className="badge danger">Out of stock</span>
              : s <= minOf(p) ? <span className="badge warn">Low: {fmtNum(s)}</span>
              : <span className="badge ok">{fmtNum(s)}</span>;
          } },
          { label: 'Status', render: (p) => <StatusBadge status={p.status ?? 'active'} /> },
        ]}
        fields={[
          { key: 'name', label: 'Product name', required: true },
          { key: 'sku', label: 'SKU' },
          { key: 'barcode', label: 'Barcode' },
          { key: 'categoryId', label: 'Category', type: 'picker', pickerEntity: 'categories',
            pickerEmptyLabel: '— No category —', placeholder: 'Search categories…',
            readKeys: ['categoryId', 'category_id'] },
          { key: 'subcategory', label: 'Subcategory' },
          { key: 'supplierId', label: 'Supplier', type: 'picker', pickerEntity: 'suppliers',
            pickerEmptyLabel: '— No supplier —', placeholder: 'Search suppliers…',
            readKeys: ['supplierId', 'supplier_id'] },
          { key: 'purchasePricePaisa', label: 'Purchase price', type: 'money', readKeys: ['purchasePricePaisa', 'purchase_price_paisa'] },
          { key: 'sellingPricePaisa', label: 'Selling price', type: 'money', required: true, readKeys: ['sellingPricePaisa', 'selling_price_paisa'] },
          { key: 'wholesalePricePaisa', label: 'Wholesale price', type: 'money', readKeys: ['wholesalePricePaisa', 'wholesale_price_paisa'] },
          { key: 'retailPricePaisa', label: 'Retail price', type: 'money', readKeys: ['retailPricePaisa', 'retail_price_paisa'] },
          { key: 'currentStock', label: 'Opening / current stock', type: 'number', readKeys: ['currentStock', 'current_stock', 'stock'] },
          { key: 'minStock', label: 'Minimum stock alert', type: 'number', readKeys: ['minStock', 'min_stock'] },
          { key: 'size', label: 'Size' },
          { key: 'color', label: 'Color' },
          { key: 'model', label: 'Model' },
          { key: 'status', label: 'Status', type: 'select', options: [
            { value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }] },
          { key: 'description', label: 'Description', type: 'textarea' },
        ]} />
      {importOpen && (
        <Modal title="Import products from CSV" onClose={() => setImportOpen(false)}
          footer={<><button className="btn" onClick={() => setImportOpen(false)}>Cancel</button>
            <button className="btn primary" disabled={!csv.trim()} onClick={() => run(async () => {
              const res = await call('import.csv', { entity: 'products', csv });
              toast(`Imported ${res?.created ?? 0} product(s)${res?.errors?.length ? `, ${res.errors.length} error(s): ${res.errors[0]}` : ''}.`,
                res?.errors?.length ? 'error' : 'ok');
              setImportOpen(false);
            })}>Import</button></>}>
          <p className="muted small">Paste CSV with a header row (name, sku, barcode, category, purchasePricePaisa, sellingPricePaisa, stock, minStock…), or choose a file.</p>
          <input type="file" accept=".csv,text/csv" style={{ marginBottom: 10 }}
            onChange={(e) => e.target.files?.[0]?.text().then(setCsv)} />
          <textarea value={csv} onChange={(e) => setCsv(e.target.value)} placeholder="name,sku,sellingPricePaisa,stock&#10;Example T-Shirt,TS-001,55000,20" style={{ minHeight: 150 }} />
        </Modal>
      )}
    </div>
  );
}

export function Inventory() {
  const { can, globalSearch } = useApp();
  const { run, busy } = useAction();
  const [search, setSearch] = useState('');
  const [adjust, setAdjust] = useState<Row | null>(null);
  const [delta, setDelta] = useState('');
  const [type, setType] = useState('adjustment');
  const [reason, setReason] = useState('');
  const [movementsFor, setMovementsFor] = useState<Row | null>(null);
  const effective = search || globalSearch;
  const { data, error, loading, reload } = useLoad(
    () => call('products.list', { search: effective || undefined, limit: 500 }), [effective]);
  const products = asRows(data);
  const moves = useLoad(
    () => movementsFor ? call('inventory.movements', { productId: movementsFor.id }) : Promise.resolve([]),
    [movementsFor?.id]);

  return (
    <div>
      <PageHead title="Inventory" sub="Stock levels, adjustments, damage and movement history." />
      <div className="toolbar"><SearchInput value={search} onChange={setSearch} placeholder="Search products…" /></div>
      {loading && <Spinner />}
      {error && <ErrorBox msg={error} onRetry={reload} />}
      {!loading && !error && (products.length === 0
        ? <div className="card"><Empty msg="No products yet. Add products first." /></div>
        : (
          <div className="table-wrap"><table>
            <thead><tr><th>Product</th><th className="right">Stock</th><th className="right">Reserved</th>
              <th className="right">Min stock</th><th className="right">Stock value (cost)</th><th>Alert</th><th></th></tr></thead>
            <tbody>{products.map((p) => {
              const s = stockOf(p);
              return (
                <tr key={p.id}>
                  <td><b>{nameOf(p)}</b><div className="muted small">{v(p, 'sku') ?? ''}</div></td>
                  <td className="right">{fmtNum(s)}</td>
                  <td className="right">{fmtNum(v(p, 'reservedStock', 'reserved_stock') ?? 0)}</td>
                  <td className="right">{fmtNum(minOf(p))}</td>
                  <td className="right">{fmtMoney(s * Number(v(p, 'purchasePricePaisa', 'purchase_price_paisa') ?? 0))}</td>
                  <td>{s <= 0 ? <span className="badge danger">Out of stock</span>
                    : s <= minOf(p) ? <span className="badge warn">Low stock</span>
                    : <span className="badge ok">In stock</span>}</td>
                  <td className="nowrap">
                    <button className="btn sm" onClick={() => setMovementsFor(p)}>Movements</button>{' '}
                    {can('inventory', 'edit') && (
                      <button className="btn sm primary" onClick={() => { setAdjust(p); setDelta(''); setReason(''); }}>Adjust</button>)}
                  </td>
                </tr>);
            })}</tbody>
          </table></div>
        ))}
      {adjust && (
        <Modal title={`Adjust stock — ${nameOf(adjust)}`} onClose={() => setAdjust(null)}
          footer={<><button className="btn" onClick={() => setAdjust(null)}>Cancel</button>
            <button className="btn primary" disabled={busy || !delta} onClick={() => run(async () => {
              await call('inventory.adjust', { productId: adjust.id, delta: parseInt(delta) || 0, type, reason });
              setAdjust(null); reload();
            }, 'Stock adjusted.')}>Apply adjustment</button></>}>
          <p className="muted">Current stock: <b>{fmtNum(stockOf(adjust))}</b>. Use a negative quantity for damage, loss or correction out.</p>
          <div className="grid cols2">
            <Field label="Quantity change (+ / −)"><input type="number" value={delta} placeholder="e.g. 10 or -2"
              onChange={(e) => setDelta(e.target.value)} /></Field>
            <Field label="Type"><select value={type} onChange={(e) => setType(e.target.value)}>
              {['adjustment', 'damage', 'lost', 'correction', 'restock'].map((t) =>
                <option key={t} value={t}>{titleCase(t)}</option>)}</select></Field>
          </div>
          <div style={{ marginTop: 12 }}><Field label="Reason">
            <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why is stock changing?" /></Field></div>
        </Modal>
      )}
      {movementsFor && (
        <Modal wide title={`Stock movements — ${nameOf(movementsFor)}`} onClose={() => setMovementsFor(null)}
          footer={<button className="btn" onClick={() => setMovementsFor(null)}>Close</button>}>
          {moves.loading && <Spinner />}
          {moves.error && <ErrorBox msg={moves.error} onRetry={moves.reload} />}
          {!moves.loading && !moves.error && (asRows(moves.data).length === 0
            ? <Empty msg="No movements recorded for this product yet." />
            : <table style={{ minWidth: 0 }}><thead><tr><th>Date</th><th>Type</th><th className="right">Change</th><th>Reason / reference</th></tr></thead>
              <tbody>{asRows(moves.data).map((m, i) => (
                <tr key={m.id ?? i}><td className="nowrap">{fmtDateTime(v(m, 'createdAt', 'created_at', 'date'))}</td>
                  <td>{titleCase(v(m, 'type') ?? 'movement')}</td>
                  <td className="right">{Number(v(m, 'delta', 'qty', 'quantity') ?? 0) > 0 ? '+' : ''}{fmtNum(v(m, 'delta', 'qty', 'quantity'))}</td>
                  <td>{v(m, 'reason', 'note', 'reference') ?? '—'}</td></tr>))}
              </tbody></table>)}
        </Modal>
      )}
    </div>
  );
}

import { useState } from 'react';
import { AlertTriangle, Download, PackageCheck, Upload } from 'lucide-react';
import { call } from '../api';
import { CrudPage } from '../components/crud';
import { Empty, ErrorBox, Field, Modal, PageHead, SearchInput, Spinner, StatusBadge, useAction, useLoad, useUi } from '../components/ui';
import { useApp } from '../context';
import type { Row } from '../types';
import { asRows, downloadText, fmtDateTime, fmtMoney, fmtNum, nameOf, rowsToCsv, titleCase, v } from '../utils';

const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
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
      <div className="page-eyebrow">Catalogue · Products</div>
      {(can('products', 'export') || can('products', 'create')) && (
        <div className="toolbar filter-bar">
          <span className="muted small grow">Import or export your catalogue as CSV. Use “Add product” below to create one product at a time.</span>
          {can('products', 'export') && <button className="btn outline" onClick={exportCsv}><Download size={15} /> Export CSV</button>}
          {can('products', 'create') && <button className="btn outline" onClick={() => setImportOpen(true)}><Upload size={15} /> Import CSV</button>}
        </div>)}
      <CrudPage entity="products" module="products" title="Products"
        sub="Catalogue, pricing, variants and stock levels."
        searchPlaceholder="Search name, SKU, barcode…"
        columns={[
          { label: 'Product', render: (p) => (
            <div className="row">
              <span className="avatar" aria-hidden>{initials(nameOf(p))}</span>
              <div><b>{nameOf(p)}</b>
                <div className="muted small">{[v(p, 'sku'), v(p, 'barcode'), v(p, 'categoryName', 'category')].filter(Boolean).join(' · ') || '—'}</div></div>
            </div>) },
          { label: 'Variant', render: (p) => {
            const variant = [v(p, 'size'), v(p, 'color'), v(p, 'model')].filter(Boolean).join(' / ');
            return variant ? <span className="chip">{variant}</span> : <span className="muted">—</span>;
          } },
          { label: 'Purchase', right: true, render: (p) => <span className="money muted">{fmtMoney(v(p, 'purchasePricePaisa', 'purchase_price_paisa'))}</span> },
          { label: 'Selling', right: true, render: (p) => <b className="money">{fmtMoney(v(p, 'sellingPricePaisa', 'selling_price_paisa'))}</b> },
          { label: 'Stock', right: true, render: (p) => {
            const s = stockOf(p);
            return s <= 0 ? <span className="badge danger"><span className="pill-dot" />Out of stock</span>
              : s <= minOf(p) ? <span className="badge warn"><span className="pill-dot" />Low: <span className="num">{fmtNum(s)}</span></span>
              : <span className="badge ok"><span className="pill-dot" /><span className="num">{fmtNum(s)}</span></span>;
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
          <div className="banner" style={{ marginBottom: 14 }}><Upload size={16} />
            <span>Paste CSV with a header row (name, sku, barcode, category, purchasePricePaisa, sellingPricePaisa, stock, minStock…), or choose a file. Prices are in paisa.</span></div>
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
  const outCount = products.filter((p) => stockOf(p) <= 0).length;
  const lowCount = products.filter((p) => stockOf(p) > 0 && stockOf(p) <= minOf(p)).length;
  const stockValue = products.reduce((s, p) =>
    s + stockOf(p) * Number(v(p, 'purchasePricePaisa', 'purchase_price_paisa') ?? 0), 0);
  const moves = useLoad(
    () => movementsFor ? call('inventory.movements', { productId: movementsFor.id }) : Promise.resolve([]),
    [movementsFor?.id]);

  return (
    <div>
      <PageHead eyebrow="Catalogue · Stock" title="Inventory" sub="Stock levels, adjustments, damage and movement history." />
      <div className="toolbar filter-bar">
        <SearchInput value={search} onChange={setSearch} placeholder="Search products…" />
        <span className="grow" />
        <span className="chip"><PackageCheck size={14} /> <span className="num">{fmtNum(products.length)}</span> products shown</span>
        <span className="chip">Stock value (cost) <b className="money">{fmtMoney(stockValue)}</b></span>
      </div>
      {!loading && !error && (outCount > 0 || lowCount > 0) && (
        <div className={`banner ${outCount > 0 ? 'danger' : 'warn'}`} style={{ marginBottom: 14 }}>
          <AlertTriangle size={16} />
          <span>{outCount > 0 && <><b className="num">{fmtNum(outCount)}</b> product(s) out of stock. </>}
            {lowCount > 0 && <><b className="num">{fmtNum(lowCount)}</b> product(s) at or below minimum stock — consider restocking.</>}</span>
        </div>)}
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
                  <td><div className="row"><span className="avatar" aria-hidden>{initials(nameOf(p))}</span>
                    <div><b>{nameOf(p)}</b><div className="muted small">{v(p, 'sku') ?? ''}</div></div></div></td>
                  <td className="right num"><b>{fmtNum(s)}</b></td>
                  <td className="right num muted">{fmtNum(v(p, 'reservedStock', 'reserved_stock') ?? 0)}</td>
                  <td className="right num muted">{fmtNum(minOf(p))}</td>
                  <td className="right money">{fmtMoney(s * Number(v(p, 'purchasePricePaisa', 'purchase_price_paisa') ?? 0))}</td>
                  <td>{s <= 0 ? <span className="badge danger"><span className="pill-dot" />Out of stock</span>
                    : s <= minOf(p) ? <span className="badge warn"><span className="pill-dot" />Low stock</span>
                    : <span className="badge ok"><span className="pill-dot" />In stock</span>}</td>
                  <td className="nowrap right">
                    <button className="btn sm outline" onClick={() => setMovementsFor(p)}>Movements</button>{' '}
                    {can('inventory', 'edit') && (
                      <button className="btn sm primary" onClick={() => { setAdjust(p); setDelta(''); setReason(''); }}>Adjust</button>)}
                  </td>
                </tr>);
            })}</tbody>
            <tfoot><tr>
              <td><span className="num">{fmtNum(products.length)}</span> product(s) shown</td>
              <td className="right num">{fmtNum(products.reduce((sum, p) => sum + stockOf(p), 0))}</td>
              <td colSpan={2} />
              <td className="right money">{fmtMoney(stockValue)}</td>
              <td colSpan={2} className="muted small">Total stock value at cost (shown)</td>
            </tr></tfoot>
          </table></div>
        ))}
      {adjust && (
        <Modal title={`Adjust stock — ${nameOf(adjust)}`} onClose={() => setAdjust(null)}
          footer={<><button className="btn" onClick={() => setAdjust(null)}>Cancel</button>
            <button className="btn primary" disabled={busy || !delta} onClick={() => run(async () => {
              await call('inventory.adjust', { productId: adjust.id, delta: parseInt(delta) || 0, type, reason });
              setAdjust(null); reload();
            }, 'Stock adjusted.')}>Apply adjustment</button></>}>
          <div className="kv">
            <span className="kv-k">Current stock</span><span className="kv-v num">{fmtNum(stockOf(adjust))}</span>
            <span className="kv-k">Minimum stock alert</span><span className="kv-v num">{fmtNum(minOf(adjust))}</span>
          </div>
          <p className="muted small">Use a negative quantity for damage, loss or correction out.</p>
          <div className="grid cols2 form-grid">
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
                  <td><span className="badge info">{titleCase(v(m, 'type') ?? 'movement')}</span></td>
                  <td className="right num"><b>{Number(v(m, 'delta', 'qty', 'quantity') ?? 0) > 0 ? '+' : ''}{fmtNum(v(m, 'delta', 'qty', 'quantity'))}</b></td>
                  <td>{v(m, 'reason', 'note', 'reference') ?? '—'}</td></tr>))}
              </tbody></table>)}
        </Modal>
      )}
    </div>
  );
}

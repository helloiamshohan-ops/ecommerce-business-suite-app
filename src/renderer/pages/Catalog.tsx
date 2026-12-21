import { useRef, useState } from 'react';
import { AlertTriangle, Barcode, Download, PackageCheck, Printer, Upload } from 'lucide-react';
import { call } from '../api';
import { CrudPage } from '../components/crud';
import { Empty, ErrorBox, Field, Modal, PageHead, SearchInput, SkeletonRows, Spinner, StatusBadge, useAction, useLoad, useUi } from '../components/ui';
import { useApp } from '../context';
import { enumLabel, formatDateTimeLang, useI18n } from '../i18n';
import type { Row } from '../types';
import { asRows, downloadText, fmtMoney, fmtNum, nameOf, parseQty, rowsToCsv, toTaka, v } from '../utils';

const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
const stockOf = (p: Row) => Number(v(p, 'stock', 'currentStock', 'current_stock', 'quantity') ?? 0);
const minOf = (p: Row) => Number(v(p, 'minStock', 'min_stock', 'minimumStock') ?? 0);

/** Barcode label sheet via print.render {kind:'barcode-labels'} (Track C).
 *  Read-only print action: stays enabled in demo; graceful message if the
 *  core method is unavailable or there are no products. */
function BarcodeLabels({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const { data, error, loading } = useLoad(async () => {
    const products = asRows(await call('products.list', { limit: 200 }));
    if (!products.length) throw new Error('no products');
    return call('print.render', { kind: 'barcode-labels', productIds: products.map((x) => x.id) });
  }, []);
  const frame = useRef<HTMLIFrameElement>(null);
  const html = typeof data === 'string' ? data : data?.html;
  return (
    <Modal wide title={t('products.barcodeLabelsTitle')} onClose={onClose}
      footer={<>
        <button className="btn" onClick={onClose}>{t('common.close')}</button>
        <button className="btn gold" disabled={!html}
          onClick={() => { frame.current?.contentWindow?.focus(); frame.current?.contentWindow?.print(); }}>
          <Printer size={16} /> {t('common.print')}</button>
      </>}>
      {loading && <Spinner />}
      {!loading && (error || !html) && <ErrorBox msg={t('products.barcodeLabelsFailed')} />}
      {html && <iframe ref={frame} className="print-frame" title={t('products.barcodeLabels')} srcDoc={html} />}
    </Modal>
  );
}

export function Products() {
  const { t } = useI18n();
  const { can, demo, readOnly } = useApp();
  const locked = demo || readOnly;
  const { run } = useAction();
  const { toast } = useUi();
  const [importOpen, setImportOpen] = useState(false);
  const [barcodeOpen, setBarcodeOpen] = useState(false);
  const [csv, setCsv] = useState('');

  async function exportCsv() {
    await run(async () => {
      const rows = asRows(await call('products.list', { limit: 2000 }));
      const cols = ['Name', 'SKU', 'Barcode', 'Category', 'Selling Price', 'Purchase Price', 'Stock', 'Min Stock', 'Status'];
      downloadText('products.csv', rowsToCsv(cols, rows.map((r) => ({
        Name: nameOf(r), SKU: v(r, 'sku') ?? '', Barcode: v(r, 'barcode') ?? '',
        Category: v(r, 'categoryName', 'category') ?? '',
        'Selling Price': toTaka(v(r, 'sellingPricePaisa', 'selling_price_paisa')),
        'Purchase Price': toTaka(v(r, 'purchasePricePaisa', 'purchase_price_paisa')),
        Stock: stockOf(r), 'Min Stock': minOf(r), Status: r.status ?? '',
      }))));
    }, t('products.exported'));
  }

  return (
    <div>
      {barcodeOpen && <BarcodeLabels onClose={() => setBarcodeOpen(false)} />}
      <CrudPage entity="products" module="products" eyebrow={t('products.catalogueEyebrow')} title={t('products.title')}
        toolbar={(can('products', 'export') || can('products', 'create') || can('products', 'print')) ? (
          <div className="toolbar filter-bar">
            <span className="muted small grow">{t('products.importExportHint')}</span>
            {can('products', 'print') && <button className="btn outline" onClick={() => setBarcodeOpen(true)}>
              <Barcode size={15} /> {t('products.barcodeLabels')}</button>}
            {can('products', 'export') && <button className="btn outline" onClick={exportCsv}><Download size={15} /> {t('common.exportCsv')}</button>}
            {(can('products', 'create') || locked) && <button className="btn outline" disabled={locked}
              title={locked ? t('demo.disabled') : undefined} onClick={() => setImportOpen(true)}><Upload size={15} /> {t('common.importCsv')}</button>}
          </div>) : undefined}
        singular={t('products.product')}
        sub={t('products.sub')}
        searchPlaceholder={t('products.searchPlaceholder')}
        columns={[
          { label: t('products.product'), render: (p) => (
            <div className="row">
              <span className="avatar" aria-hidden>{initials(nameOf(p))}</span>
              <div><b>{nameOf(p)}</b>
                <div className="muted small">{[v(p, 'sku'), v(p, 'barcode'), v(p, 'categoryName', 'category')].filter(Boolean).join(' · ') || '—'}</div></div>
            </div>) },
          { label: t('products.variant'), render: (p) => {
            const variant = [v(p, 'size'), v(p, 'color'), v(p, 'model')].filter(Boolean).join(' / ');
            return variant ? <span className="chip">{variant}</span> : <span className="muted">—</span>;
          } },
          { label: t('products.purchase'), right: true, render: (p) => v(p, 'purchasePricePaisa', 'purchase_price_paisa') === undefined
            ? <span className="money muted">—</span>
            : <span className="money muted">{fmtMoney(v(p, 'purchasePricePaisa', 'purchase_price_paisa'))}</span> },
          { label: t('products.selling'), right: true, render: (p) => v(p, 'sellingPricePaisa', 'selling_price_paisa') === undefined
            ? <span className="money muted">—</span>
            : <b className="money">{fmtMoney(v(p, 'sellingPricePaisa', 'selling_price_paisa'))}</b> },
          { label: t('products.stock'), right: true, render: (p) => {
            const s = stockOf(p);
            return s <= 0 ? <span className="badge danger"><span className="pill-dot" /><span className="num">{fmtNum(s)}</span> · {t('status.outOfStock')}</span>
              : s <= minOf(p) ? <span className="badge warn"><span className="pill-dot" />{t('products.lowCount', { count: fmtNum(s) })}</span>
              : <span className="badge ok"><span className="pill-dot" /><span className="num">{fmtNum(s)}</span></span>;
          } },
          { label: t('common.status'), render: (p) => <StatusBadge status={p.status ?? 'active'} /> },
        ]}
        fields={[
          { key: 'name', label: t('products.name'), required: true },
          { key: 'sku', label: t('products.sku') },
          { key: 'barcode', label: t('products.barcode') },
          { key: 'categoryId', label: t('common.category'), type: 'picker', pickerEntity: 'categories',
            pickerEmptyLabel: t('products.noCategory'), placeholder: t('products.searchCategories'),
            readKeys: ['categoryId', 'category_id'] },
          { key: 'subcategory', label: t('products.subcategory') },
          { key: 'supplierId', label: t('suppliers.supplier'), type: 'picker', pickerEntity: 'suppliers',
            pickerEmptyLabel: t('products.noSupplier'), placeholder: t('products.searchSuppliers'),
            readKeys: ['supplierId', 'supplier_id'] },
          { key: 'purchasePricePaisa', label: t('products.purchasePrice'), type: 'money', readKeys: ['purchasePricePaisa', 'purchase_price_paisa'] },
          { key: 'sellingPricePaisa', label: t('products.sellingPrice'), type: 'money', required: true, readKeys: ['sellingPricePaisa', 'selling_price_paisa'] },
          { key: 'wholesalePricePaisa', label: t('products.wholesalePrice'), type: 'money', readKeys: ['wholesalePricePaisa', 'wholesale_price_paisa'] },
          { key: 'weightGrams', label: t('products.weightGrams'), type: 'number', readKeys: ['weightGrams', 'weight_grams'] },
          { key: 'retailPricePaisa', label: t('products.retailPrice'), type: 'money', readKeys: ['retailPricePaisa', 'retail_price_paisa'] },
          { key: 'currentStock', label: t('products.openingStock'), type: 'number', readKeys: ['currentStock', 'current_stock', 'stock'] },
          { key: 'minStock', label: t('products.minimumStockAlert'), type: 'number', readKeys: ['minStock', 'min_stock'] },
          { key: 'size', label: t('products.size') },
          { key: 'color', label: t('products.color') },
          { key: 'model', label: t('products.model') },
          { key: 'status', label: t('common.status'), type: 'select', options: [
            { value: 'active', label: t('common.active') }, { value: 'inactive', label: t('common.inactive') }] },
          { key: 'description', label: t('common.description'), type: 'textarea' },
        ]} />
      {importOpen && (
        <Modal title={t('products.importTitle')} onClose={() => setImportOpen(false)}
          footer={<><button className="btn" onClick={() => setImportOpen(false)}>{t('common.cancel')}</button>
            <button className="btn primary" disabled={!csv.trim() || locked} title={locked ? t('demo.disabled') : undefined} onClick={() => run(async () => {
              const res = await call('import.csv', { entity: 'products', csv });
              toast(t('products.imported', { count: res?.created ?? 0 })
                + (res?.errors?.length ? t('products.importErrors', { count: res.errors.length, first: res.errors[0] }) : '') + '.',
                res?.errors?.length ? 'error' : 'ok');
              setImportOpen(false);
            })}>{t('common.import')}</button></>}>
          <div className="banner" style={{ marginBottom: 14 }}><Upload size={16} />
            <span>{t('products.importHint')}</span></div>
          <div className="row" style={{ marginBottom: 10 }}>
            <label className="btn outline" htmlFor="product-import-file" style={{ cursor: 'pointer' }}>
              <Upload size={15} /> {t('common.importCsv')}</label>
            <input id="product-import-file" type="file" accept=".csv,text/csv" className="sr-only"
              style={{ position: 'absolute', width: 1, height: 1, opacity: 0 }}
              onChange={(e) => e.target.files?.[0]?.text().then(setCsv)} />
            {csv.trim() && <span className="muted small num">{fmtNum(csv.trim().split(/\r?\n/).length - 1)} {t('common.records')}</span>}
          </div>
          <textarea value={csv} onChange={(e) => setCsv(e.target.value)} placeholder="name,sku,sellingPrice,stock&#10;Example T-Shirt,TS-001,550,20" style={{ minHeight: 150 }} />
        </Modal>
      )}
    </div>
  );
}

export function Inventory() {
  const { t, lang } = useI18n();
  const { can, globalSearch, demo, readOnly } = useApp();
  const locked = demo || readOnly;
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
      <PageHead eyebrow={t('inventory.eyebrow')} title={t('inventory.title')} sub={t('inventory.sub')} />
      <div className="toolbar filter-bar">
        <SearchInput value={search} onChange={setSearch} placeholder={t('inventory.searchProducts')} />
        <span className="grow" />
        {!loading && !error && <>
          <span className="chip"><PackageCheck size={14} /> {t('inventory.productsShown', { count: fmtNum(products.length) })}</span>
          <span className="chip">{t('inventory.stockValueCost')} <b className="money">{fmtMoney(stockValue)}</b></span>
        </>}
      </div>
      {!loading && !error && (outCount > 0 || lowCount > 0) && (
        <div className={`banner ${outCount > 0 ? 'danger' : 'warn'}`} style={{ marginBottom: 14 }}>
          <AlertTriangle size={16} />
          <span>{outCount > 0 && <>{t('inventory.outBanner', { count: fmtNum(outCount) })}{' '}</>}
            {lowCount > 0 && <>{t('inventory.lowBanner', { count: fmtNum(lowCount) })}</>}</span>
        </div>)}
      {loading && <SkeletonRows label={t('inventory.title')} />}
      {error && <ErrorBox msg={error} onRetry={reload} />}
      {!loading && !error && (products.length === 0
        ? <div className="card"><Empty msg={t('inventory.noProducts')} /></div>
        : (
          <div className="table-wrap scroll-table"><table>
            <thead><tr><th>{t('products.product')}</th><th className="right">{t('products.stock')}</th><th className="right">{t('products.reserved')}</th>
              <th className="right">{t('products.minStock')}</th><th className="right">{t('inventory.stockValueCost')}</th><th>{t('inventory.alert')}</th><th></th></tr></thead>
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
                  <td>{s <= 0 ? <span className="badge danger"><span className="pill-dot" /><span className="num">{fmtNum(s)}</span> · {t('status.outOfStock')}</span>
                    : s <= minOf(p) ? <span className="badge warn"><span className="pill-dot" />{t('status.lowStock')}</span>
                    : <span className="badge ok"><span className="pill-dot" />{t('status.inStock')}</span>}</td>
                  <td className="nowrap right">
                    <button className="btn sm outline" onClick={() => setMovementsFor(p)}>{t('products.movements')}</button>{' '}
                    {(can('inventory', 'edit') || locked) && (
                      <button className="btn sm outline" disabled={locked} title={locked ? t('demo.disabled') : undefined}
                        onClick={() => { setAdjust(p); setDelta(''); setReason(''); }}>{t('products.adjust')}</button>)}
                  </td>
                </tr>);
            })}</tbody>
            <tfoot><tr>
              <td>{t('inventory.productsShown', { count: fmtNum(products.length) })}</td>
              <td className="right num">{fmtNum(products.reduce((sum, p) => sum + stockOf(p), 0))}</td>
              <td colSpan={2} />
              <td className="right money">{fmtMoney(stockValue)}</td>
              <td colSpan={2} className="muted small">{t('inventory.totalShown')}</td>
            </tr></tfoot>
          </table></div>
        ))}
      {adjust && (
        <Modal title={t('inventory.adjustTitle', { name: nameOf(adjust) })} onClose={() => setAdjust(null)}
          footer={<><button className="btn" onClick={() => setAdjust(null)}>{t('common.cancel')}</button>
            <button className="btn primary" disabled={busy || !delta || locked} title={locked ? t('demo.disabled') : undefined} onClick={() => run(async () => {
              await call('inventory.adjust', { productId: adjust.id, delta: parseQty(delta), type, reason });
              setAdjust(null); reload();
            }, t('inventory.adjusted'))}>{t('products.applyAdjustment')}</button></>}>
          <div className="kv">
            <span className="kv-k">{t('products.currentStock')}</span><span className="kv-v num">{fmtNum(stockOf(adjust))}</span>
            <span className="kv-k">{t('products.minimumStockAlert')}</span><span className="kv-v num">{fmtNum(minOf(adjust))}</span>
          </div>
          <p className="muted small">{t('inventory.negativeHint')}</p>
          <div className="grid cols2 form-grid">
            <Field label={t('inventory.qtyChange')}><input type="text" inputMode="numeric" value={delta} placeholder={t('inventory.qtyPlaceholder')}
              onChange={(e) => setDelta(e.target.value)} /></Field>
            <Field label={t('common.type')}><select value={type} onChange={(e) => setType(e.target.value)}>
              {['adjustment', 'damage', 'lost', 'correction', 'restock'].map((x) =>
                <option key={x} value={x}>{enumLabel(lang, x)}</option>)}</select></Field>
          </div>
          <div style={{ marginTop: 12 }}><Field label={t('common.reason')}>
            <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('inventory.reasonPlaceholder')} /></Field></div>
        </Modal>
      )}
      {movementsFor && (
        <Modal wide title={t('inventory.movementsTitle', { name: nameOf(movementsFor) })} onClose={() => setMovementsFor(null)}
          footer={<button className="btn" onClick={() => setMovementsFor(null)}>{t('common.close')}</button>}>
          {moves.loading && <Spinner />}
          {moves.error && <ErrorBox msg={moves.error} onRetry={moves.reload} />}
          {!moves.loading && !moves.error && (asRows(moves.data).length === 0
            ? <Empty msg={t('inventory.noMovements')} />
            : <div className="table-wrap scroll-table"><table style={{ minWidth: 0 }}><thead><tr><th>{t('common.date')}</th><th>{t('common.type')}</th><th className="right">{t('inventory.change')}</th><th>{t('accounting.reasonReference')}</th></tr></thead>
              <tbody>{asRows(moves.data).map((m, i) => (
                <tr key={m.id ?? i}><td className="nowrap">{formatDateTimeLang(lang, v(m, 'createdAt', 'created_at', 'date'))}</td>
                  <td><span className="badge info">{enumLabel(lang, v(m, 'type') ?? 'movement')}</span></td>
                  <td className="right num"><b>{Number(v(m, 'delta', 'qty', 'quantity') ?? 0) > 0 ? '+' : ''}{fmtNum(v(m, 'delta', 'qty', 'quantity'))}</b></td>
                  <td>{v(m, 'reason', 'note', 'reference') ?? '—'}</td></tr>))}
              </tbody></table></div>)}
        </Modal>
      )}
    </div>
  );
}

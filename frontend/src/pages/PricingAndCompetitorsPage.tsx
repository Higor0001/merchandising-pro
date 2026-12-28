import React, { useEffect, useState } from 'react';
import { Tag, TrendingUp, Barcode, FileText } from 'lucide-react';
import { apiFetch } from '../services/api';
import { useToast } from '../context/ToastContext';
import { PhotoInput } from '../components/PhotoInput';
import { ProductSelector } from '../components/ProductSelector';
import { BarcodeScannerModal } from '../components/BarcodeScannerModal';
import {
  findProductByEanInCatalog,
  loadProductsWithDeviceCache,
  normalizeProductGtin,
  type CachedProduct,
} from '../services/productCatalogCache';

export const PricingAndCompetitorsPage: React.FC<{ mode: 'precificacao' | 'concorrencia' }> = ({ mode }) => {
  const { toast } = useToast();
  const [rows, setRows] = useState<any[]>([]);
  const [stores, setStores] = useState<any[]>([]);
  const [products, setProducts] = useState<CachedProduct[]>([]);
  const [photo, setPhoto] = useState<File | null>(null);
  const [priceScannerOpen, setPriceScannerOpen] = useState(false);
  const [confirmLabels, setConfirmLabels] = useState(false);
  const [scannedPriceProducts, setScannedPriceProducts] = useState<Array<CachedProduct & { scannedEan: string; labelPrice: number }>>([]);
  const [form, setForm] = useState({
    store_id: '',
    product_id: '',
    gondola_price: '',
    promo_price: '',
    has_price_tag: true,
    competitor_name: '',
    competitor_price: '',
    notes: '',
  });

  const load = async () => {
    const [r, s, p] = await Promise.all([apiFetch('/prices'), apiFetch('/stores'), loadProductsWithDeviceCache(false)]);
    setRows(r);
    setStores(s);
    setProducts(p);
    if (s.length && !form.store_id) setForm((f) => ({ ...f, store_id: String(s[0].id) }));
    if (p.length && !form.product_id) setForm((f) => ({ ...f, product_id: String(p[0].id), gondola_price: String(p[0].system_price) }));
  };

  useEffect(() => { load(); }, []);

  const handlePriceBarcode = async (ean: string) => {
    try {
      const result = await findProductByEanInCatalog(ean, products);
      if (result.allProducts !== products) setProducts(result.allProducts);
      if (!result.product) {
        toast('err', `EAN ${ean} não encontrado no catálogo.`);
        return { ok: false, label: 'EAN não encontrado no catálogo' };
      }
      const scannedEan = normalizeProductGtin(ean);
      if (scannedPriceProducts.some((p) => p.scannedEan === scannedEan)) {
        toast('err', 'Esse produto já foi bipado nesta lista.');
        return { ok: false, label: 'Produto já adicionado' };
      }
      const rawPrice = window.prompt(`Informe o preço de ${result.product.name} (R$):`, '');
      if (rawPrice === null) return { ok: false, label: 'Preço cancelado' };
      const parsedPrice = Number(rawPrice.trim().replace(',', '.'));
      if (!Number.isFinite(parsedPrice) || parsedPrice <= 0) {
        toast('err', 'Informe um preço válido maior que zero.');
        return { ok: false, label: 'Preço inválido' };
      }
      setScannedPriceProducts((current) => [...current, { ...result.product!, scannedEan, labelPrice: parsedPrice }]);
      toast('ok', `Bipado: ${result.product.name} • R$ ${parsedPrice.toFixed(2).replace('.', ',')}`);
      return { ok: true, label: result.product.name };
    } catch (err: any) {
      toast('err', err.message || 'Não foi possível localizar o produto.');
      return { ok: false, label: 'Erro ao localizar produto' };
    }
  };

  const printScannedPriceProducts = () => {
    if (!scannedPriceProducts.length) {
      toast('err', 'Bipe pelo menos um produto antes de gerar as etiquetas.');
      return;
    }
    const escapeHtml = (value: unknown) =>
      String(value ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]!));
    const labels = scannedPriceProducts.map((p) => {
      const code = normalizeProductGtin(p.scannedEan);
      const price = Number(p.labelPrice || 0).toFixed(2).replace('.', ',');
      if (!confirmLabels) return `<article class="barcode-label">
        <div class="barcode-title">${escapeHtml(p.name)}</div>
        <svg class="barcode" data-code="${escapeHtml(code)}"></svg>
        <div class="barcode-number">${escapeHtml(code)}</div>
      </article>`;
      return `<article class="label">
        <div class="side-code">1298491</div>
        <div class="barcode-number">${escapeHtml(code)}</div>
        <div class="product-name">${escapeHtml(p.name)}</div>
        <div class="price-row"><span class="currency">R$</span><span class="price">${escapeHtml(price)}</span></div>
        <div class="unit-row"><span>R$/PCE</span><span>${escapeHtml(price)}</span></div>
      </article>`;
    }).join('');
    const win = window.open('', '_blank');
    if (!win) {
      toast('err', 'Permita pop-ups para gerar a folha de etiquetas.');
      return;
    }
    win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Etiquetas de Precificação</title><style>
      @page{size:A4 portrait;margin:5mm}
      *{box-sizing:border-box}
      html,body{margin:0;padding:0;font-family:Arial,Helvetica,sans-serif;color:#000}
      .sheet{display:grid;grid-template-columns:repeat(3,65mm);grid-auto-rows:30mm;column-gap:2mm;row-gap:2mm;justify-content:center}
      .label{position:relative;width:65mm;height:30mm;background:#ffea00;border:0.25mm solid #d6c600;overflow:hidden;break-inside:avoid}\n      .barcode-label{width:65mm;height:30mm;border:0.25mm solid #999;padding:2mm;display:flex;flex-direction:column;align-items:center;justify-content:space-around;overflow:hidden;break-inside:avoid}\n      .barcode-title{font-size:3.2mm;font-weight:700;text-transform:uppercase;text-align:center;white-space:nowrap;max-width:100%;overflow:hidden}\n      .barcode{width:58mm;height:17mm}\n      .barcode-number{font-size:3.5mm;font-weight:700;letter-spacing:.3mm}
      .side-code{position:absolute;left:1.1mm;top:3mm;height:23mm;writing-mode:vertical-rl;transform:rotate(180deg);font-weight:900;font-size:4.1mm;letter-spacing:.1mm}
      .barcode-number{position:absolute;left:9mm;right:1.5mm;top:1.1mm;text-align:center;font-weight:900;font-size:4.1mm;line-height:1}
      .product-name{position:absolute;left:9mm;right:1.5mm;top:5.1mm;height:4.6mm;overflow:hidden;text-align:center;text-transform:uppercase;font-weight:900;font-stretch:condensed;font-size:3.5mm;line-height:1.05;white-space:nowrap}
      .price-row{position:absolute;left:9mm;right:1.5mm;top:9.2mm;height:16.2mm;display:flex;align-items:center;justify-content:space-around}
      .currency{font-size:15mm;font-weight:900;line-height:.9;letter-spacing:-.8mm}
      .price{font-size:18mm;font-weight:900;line-height:.9;letter-spacing:-.8mm}
      .unit-row{position:absolute;left:9mm;right:1.5mm;bottom:1mm;display:flex;justify-content:space-evenly;font-size:3.5mm;font-weight:900;line-height:1}
      @media screen{body{padding:7mm;background:#f1f5f9}.sheet{margin:auto}}
      @media print{body{padding:0;background:#fff}}
      </style></head><body><div class="sheet">${labels}</div><script src="https://cdn.jsdelivr.net/npm/jsbarcode@3.11.6/dist/JsBarcode.all.min.js"></script><script>window.onload=()=>{document.querySelectorAll('.barcode').forEach(el=>{try{JsBarcode(el,el.dataset.code,{format:'EAN13',displayValue:false,margin:0,height:55})}catch(e){el.outerHTML='<div>'+el.dataset.code+'</div>'}});window.print()}<\\/script></body></html>`);
    win.document.close();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const fd = new FormData();
      Object.entries(form).forEach(([k, v]) => fd.append(k, String(v)));
      if (photo) fd.append('photo', photo);
      const res = await apiFetch<any>('/prices', { method: 'POST', body: fd });
      setPhoto(null);
      setForm((f) => ({ ...f, notes: '' }));
      toast('ok', res?.offlineQueued ? 'Pesquisa de preço salva na fila offline!' : 'Pesquisa de preço registrada!');
      if (!res?.offlineQueued) void load();
    } catch (err: any) {
      toast('err', err.message || 'Erro ao registrar pesquisa de preço.');
    }
  };

  return (
    <div className="space-y-6">
      {mode === 'precificacao' && (
        <>
          <BarcodeScannerModal
            open={priceScannerOpen}
            onClose={() => setPriceScannerOpen(false)}
            onDetected={handlePriceBarcode}
            defaultContinuous
            title="Bipar Produtos para Etiquetas"
            scannedCount={scannedPriceProducts.length}
          />
          <section className="bg-white p-4 rounded-2xl border border-blue-200 space-y-3">
            <div>
              <h2 className="font-bold text-slate-900">Impressão de etiquetas de preço</h2>
              <p className="text-sm text-slate-500">Bipe cada produto, informe o preço solicitado e gere uma folha A4 com etiquetas amarelas de 6,5 × 3 cm em escala real, prontas para recortar.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => setPriceScannerOpen(true)} disabled={products.length === 0} className="px-4 py-3 bg-blue-600 disabled:opacity-50 text-white text-sm font-bold rounded-xl flex items-center gap-2">
                <Barcode className="w-4 h-4" /> Bipar produtos
              </button>
              <button type="button" onClick={printScannedPriceProducts} disabled={scannedPriceProducts.length === 0} className="px-4 py-3 bg-slate-900 disabled:opacity-50 text-white text-sm font-bold rounded-xl flex items-center gap-2">
                <FileText className="w-4 h-4" /> Gerar folha de etiquetas ({scannedPriceProducts.length})
              </button>
              <button type="button" onClick={() => { setScannedPriceProducts([]); setConfirmLabels(false); }} disabled={scannedPriceProducts.length === 0} className="px-4 py-3 border border-slate-300 disabled:opacity-50 text-slate-700 text-sm font-bold rounded-xl">
                Limpar lista
              </button>
            </div>
            <label className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-3 text-sm font-semibold text-slate-800 cursor-pointer">
              <input type="checkbox" checked={confirmLabels} onChange={(e) => setConfirmLabels(e.target.checked)} className="w-4 h-4 accent-blue-600" />
              Marque para gerar etiquetas amarelas com preço. Desmarcado, gera folha de códigos de barras.
            </label>
            {scannedPriceProducts.length > 0 && (
              <div className="max-h-64 overflow-y-auto divide-y divide-slate-100">
                {scannedPriceProducts.map((p) => (
                  <div key={p.scannedEan} className="py-2 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-semibold text-sm text-slate-800">{p.name}</div>
                      <div className="text-xs text-slate-500">
                        Código: {p.scannedEan} • {p.weight || p.unit || 'Unidade'} • Preço: R$ {Number(p.labelPrice).toFixed(2).replace('.', ',')}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setScannedPriceProducts((cur) => cur.filter((item) => item.scannedEan !== p.scannedEan))
                      }
                      className="shrink-0 text-xs font-bold text-red-600 hover:underline"
                    >
                      Remover
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}
      <div>
        <h1 className="text-xl font-extrabold text-slate-900">
          {mode === 'concorrencia' ? 'Monitoramento de Concorrência & Comparativo' : 'Precificação e Pesquisa de Mercado'}
        </h1>
        <p className="text-sm text-slate-500">Conferência de etiquetas, divergências gôndola vs sistema, promoções, concorrentes e evidências</p>
      </div>

      <form onSubmit={handleSubmit} className="bg-white p-5 rounded-2xl border border-slate-200 space-y-4">
        <div className="font-bold text-sm text-slate-800 flex items-center gap-2">
          {mode === 'concorrencia' ? <TrendingUp className="w-4 h-4 text-amber-600" /> : <Tag className="w-4 h-4 text-blue-600" />}
          Registrar Pesquisa de Preço
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <select value={form.store_id} onChange={(e) => setForm({ ...form, store_id: e.target.value })} className="px-3 py-2 border rounded-xl text-sm">
            {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <label className="flex items-center gap-2 px-3 py-2 border rounded-xl text-sm cursor-pointer">
            <input type="checkbox" checked={form.has_price_tag} onChange={(e) => setForm({ ...form, has_price_tag: e.target.checked })} className="w-4 h-4 accent-blue-600" />
            Possui etiqueta na gôndola
          </label>
        </div>
        <ProductSelector
          products={products}
          value={form.product_id}
          onChange={(pid) => setForm({ ...form, product_id: pid })}
          onCatalogUpdated={setProducts}
        />
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <input type="number" step="0.01" placeholder="Preço Gôndola (R$)" value={form.gondola_price} onChange={(e) => setForm({ ...form, gondola_price: e.target.value })} className="px-3 py-2 border rounded-xl text-sm" />
          <input type="number" step="0.01" placeholder="Preço Promocional (R$)" value={form.promo_price} onChange={(e) => setForm({ ...form, promo_price: e.target.value })} className="px-3 py-2 border rounded-xl text-sm" />
          <input placeholder="Nome do Concorrente" value={form.competitor_name} onChange={(e) => setForm({ ...form, competitor_name: e.target.value })} className="px-3 py-2 border rounded-xl text-sm" />
          <input type="number" step="0.01" placeholder="Preço Concorrente (R$)" value={form.competitor_price} onChange={(e) => setForm({ ...form, competitor_price: e.target.value })} className="px-3 py-2 border rounded-xl text-sm" />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
          <PhotoInput label="Foto da Etiqueta / Gôndola" file={photo} onFileSelect={setPhoto} />
          <div className="flex gap-2">
            <input placeholder="Observações..." value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className="flex-1 px-3 py-2 border rounded-xl text-sm" />
            <button type="submit" className="px-5 py-2 bg-blue-600 text-white text-sm font-bold rounded-xl">Registrar</button>
          </div>
        </div>
      </form>

      <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="bg-slate-50 text-xs uppercase text-slate-500 border-b">
            <tr>
              <th className="px-4 py-3">Loja</th>
              <th className="px-4 py-3">Produto</th>
              <th className="px-4 py-3">Gôndola</th>
              <th className="px-4 py-3">Sistema</th>
              <th className="px-4 py-3">Promo</th>
              <th className="px-4 py-3">Concorrente</th>
              <th className="px-4 py-3">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="px-4 py-3 font-medium">{r.store_name}</td>
                <td className="px-4 py-3">{r.product_name}</td>
                <td className="px-4 py-3 font-bold">{r.gondola_price ? `R$ ${Number(r.gondola_price).toFixed(2)}` : 'Sem preço'}</td>
                <td className="px-4 py-3">R$ {Number(r.system_price).toFixed(2)}</td>
                <td className="px-4 py-3 text-emerald-700 font-semibold">{r.promo_price ? `R$ ${Number(r.promo_price).toFixed(2)}` : '-'}</td>
                <td className="px-4 py-3">{r.competitor_name} {r.competitor_price ? `(R$ ${Number(r.competitor_price).toFixed(2)})` : ''}</td>
                <td className="px-4 py-3">
                  {!r.has_price_tag ? (
                    <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-red-100 text-red-700">Sem Etiqueta</span>
                  ) : r.price_divergent ? (
                    <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-700">Divergente</span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-700">Conforme</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

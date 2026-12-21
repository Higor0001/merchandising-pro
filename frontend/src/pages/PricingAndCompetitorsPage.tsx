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
  const [scannedPriceProducts, setScannedPriceProducts] = useState<Array<CachedProduct & { scannedEan: string }>>([]);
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
      setScannedPriceProducts((current) =>
        current.some((p) => p.scannedEan === scannedEan)
          ? current
          : [...current, { ...result.product!, scannedEan }]
      );
      toast('ok', `Bipado: ${result.product.name}`);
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
    const barcodeSvg = (raw: string) => {
      const code = normalizeProductGtin(raw);
      const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
      const G = ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111'];
      const R = ['1110010', '1100110', '1101100', '1000010', '1011100', '1001110', '1010000', '1000100', '1001000', '1110100'];
      const P = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];
      let bits = '';
      if (code.length === 12 || code.length === 13) {
        const d = code.length === 12 ? '0' + code : code;
        const first = Number(d[0]);
        bits = '101';
        for (let i = 1; i <= 6; i++) bits += P[first][i - 1] === 'L' ? L[Number(d[i])] : G[Number(d[i])];
        bits += '01010';
        for (let i = 7; i <= 12; i++) bits += R[Number(d[i])];
        bits += '101';
      } else if (code.length === 8) {
        bits = '101';
        for (let i = 0; i < 4; i++) bits += L[Number(code[i])];
        bits += '01010';
        for (let i = 4; i < 8; i++) bits += R[Number(code[i])];
        bits += '101';
      } else if (code.length === 14) {
        const W = ['NNWWN', 'WNNNW', 'NWNNW', 'WWNNN', 'NNWNW', 'WNWNN', 'NWWNN', 'NNNWW', 'WNNWN', 'NWNWN'];
        bits = '1010';
        for (let i = 0; i < 14; i += 2) {
          const b = W[Number(code[i])];
          const s = W[Number(code[i + 1])];
          for (let j = 0; j < 5; j++) bits += (b[j] === 'W' ? '11' : '1') + (s[j] === 'W' ? '00' : '0');
        }
        bits += '1101';
      } else {
        return '<div class="invalid">EAN/GTIN não suportado: ' + escapeHtml(code) + '</div>';
      }
      let rects = '';
      for (let i = 0; i < bits.length; i++) {
        if (bits[i] === '1') rects += '<rect x="' + i + '" y="0" width="1" height="42" fill="#000"/>';
      }
      return '<svg class="barcode" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + bits.length + ' 44" preserveAspectRatio="none">' + rects + '</svg>';
    };
    const labels = scannedPriceProducts
      .map((p) => {
        const code = normalizeProductGtin(p.scannedEan);
        return (
          '<article class="label"><div class="name">' +
          escapeHtml(p.name) +
          '</div><div class="barcode-wrap">' +
          barcodeSvg(code) +
          '</div><div class="ean">' +
          escapeHtml(code) +
          '</div></article>'
        );
      })
      .join('');
    const win = window.open('', '_blank');
    if (!win) {
      toast('err', 'Permita pop-ups para gerar o PDF.');
      return;
    }
    win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Códigos de Barras dos Produtos</title><style>
      @page{size:A4;margin:8mm}*{box-sizing:border-box}body{font-family:Arial,sans-serif;color:#111;margin:0}
      .sheet{display:grid;grid-template-columns:repeat(3,1fr);gap:4mm}
      .label{height:55mm;border:1px solid #555;padding:4mm;display:flex;flex-direction:column;justify-content:space-between;break-inside:avoid;overflow:hidden}
      .name{font-size:11pt;font-weight:700;line-height:1.15;max-height:18mm;overflow:hidden}
      .barcode-wrap{width:100%;padding:2mm 1mm;background:#fff;display:flex;align-items:center;justify-content:center}
      .barcode{width:100%;height:22mm;display:block}
      .invalid{font-size:8pt;color:#b91c1c}
      .ean{font-size:9pt;font-family:monospace;text-align:center;letter-spacing:0.8px;overflow-wrap:anywhere}
      @media screen{body{padding:8mm}}
      </style></head><body><div class="sheet">${labels}</div><script>window.onload=()=>window.print()<\/script></body></html>`);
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
              <p className="text-sm text-slate-500">Bipe os produtos e gere um PDF com os códigos de barras para levar ao sistema da loja e imprimir as etiquetas por lá. Não inclui valores de preço.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => setPriceScannerOpen(true)} disabled={products.length === 0} className="px-4 py-3 bg-blue-600 disabled:opacity-50 text-white text-sm font-bold rounded-xl flex items-center gap-2">
                <Barcode className="w-4 h-4" /> Bipar produtos
              </button>
              <button type="button" onClick={printScannedPriceProducts} disabled={scannedPriceProducts.length === 0} className="px-4 py-3 bg-slate-900 disabled:opacity-50 text-white text-sm font-bold rounded-xl flex items-center gap-2">
                <FileText className="w-4 h-4" /> Gerar PDF ({scannedPriceProducts.length})
              </button>
              <button type="button" onClick={() => setScannedPriceProducts([])} disabled={scannedPriceProducts.length === 0} className="px-4 py-3 border border-slate-300 disabled:opacity-50 text-slate-700 text-sm font-bold rounded-xl">
                Limpar lista
              </button>
            </div>
            {scannedPriceProducts.length > 0 && (
              <div className="max-h-64 overflow-y-auto divide-y divide-slate-100">
                {scannedPriceProducts.map((p) => (
                  <div key={p.scannedEan} className="py-2 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-semibold text-sm text-slate-800">{p.name}</div>
                      <div className="text-xs text-slate-500">
                        Código bipado: {p.scannedEan} • {p.weight || p.unit || 'Unidade'}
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

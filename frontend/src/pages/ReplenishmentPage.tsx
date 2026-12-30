import React, { useEffect, useMemo, useState } from 'react';
import { Barcode, PackagePlus, Sparkles, Send, FileText, Copy, CheckSquare, Search, CheckCircle2, CircleAlert, ClipboardList, Trash2, Printer } from 'lucide-react';
import { apiFetch } from '../services/api';
import { exportToPDF } from '../services/exportUtils';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { BarcodeScannerModal } from '../components/BarcodeScannerModal';
import { ProductSelector } from '../components/ProductSelector';
import {
  findProductByEanInCatalog,
  loadProductsWithDeviceCache,
  type CachedProduct,
} from '../services/productCatalogCache';

export const ReplenishmentPage: React.FC = () => {
  const { user } = useAuth();
  const { toast } = useToast();
  const [rows, setRows] = useState<any[]>([]);
  const [stores, setStores] = useState<any[]>([]);
  const [products, setProducts] = useState<CachedProduct[]>([]);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [separationItems, setSeparationItems] = useState<any[]>([]);
  const [savingSeparation, setSavingSeparation] = useState(false);

  // Quick multi-select checklist for Telegram text / PDF
  const [quickStoreId, setQuickStoreId] = useState('');
  const [quickStatus, setQuickStatus] = useState('Produtos Presentes na Gôndola');
  const [quickSearch, setQuickSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [quickNotes, setQuickNotes] = useState('');
  const [sendingTelegram, setSendingTelegram] = useState(false);

  const [form, setForm] = useState({
    store_id: '',
    product_id: '',
    quantity_replenished: '12',
    gondola_stock: '20',
    backroom_stock: '15',
    status: 'Abastecido',
    increase_exposure_opportunity: false,
    notes: '',
  });

  const load = async () => {
    const [r, s, p, separation] = await Promise.all([apiFetch('/replenishments'), apiFetch('/stores'), loadProductsWithDeviceCache(false), apiFetch('/separation-list')]);
    setRows(r);
    setSeparationItems(Array.isArray(separation?.items) ? separation.items : []);
    setStores(s);
    setProducts(p);
    if (s.length) {
      setForm((f) => ({ ...f, store_id: f.store_id || String(s[0].id) }));
      setQuickStoreId((prev) => prev || String(s[0].id));
    }
    if (p.length && !form.product_id) setForm((f) => ({ ...f, product_id: String(p[0].id) }));
  };

  useEffect(() => { load(); }, []);

  const filteredProducts = useMemo(() => {
    const q = quickSearch.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.brand_name || '').toLowerCase().includes(q) ||
        (p.category || '').toLowerCase().includes(q)
    );
  }, [products, quickSearch]);

  const selectedProducts = useMemo(
    () => products.filter((p) => selectedIds.includes(p.id)),
    [products, selectedIds]
  );

  const selectedStoreName = useMemo(
    () => stores.find((s) => String(s.id) === quickStoreId)?.name || 'Loja não selecionada',
    [stores, quickStoreId]
  );

  const simpleTextReport = useMemo(() => {
    const lines = [
      'MERCHANDISING PRO — Conferência de Produtos',
      `Loja: ${selectedStoreName}`,
      `Situação: ${quickStatus}`,
      `Promotor: ${user?.name || 'Promotor'}`,
      `Data/Hora: ${new Date().toLocaleString('pt-BR')}`,
      '',
      `Produtos selecionados (${selectedProducts.length}):`,
      ...selectedProducts.map((p, i) => `${i + 1}. ${p.name}${p.brand_name ? ` (${p.brand_name})` : ''}`),
    ];
    if (quickNotes.trim()) {
      lines.push('', `Observações: ${quickNotes.trim()}`);
    }
    return lines.join('\n');
  }, [selectedStoreName, quickStatus, user?.name, selectedProducts, quickNotes]);

  const toggleProduct = (id: number) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleSendTelegramText = async () => {
    if (selectedProducts.length === 0) {
      toast('info', 'Selecione pelo menos um produto da lista.');
      return;
    }
    setSendingTelegram(true);
    try {
      await apiFetch('/telegram/send-message', {
        method: 'POST',
        body: JSON.stringify({ text: simpleTextReport }),
      });
      toast('ok', 'Lista de produtos enviada para o Telegram!');
    } catch (err: any) {
      toast('err', err.message || 'Erro ao enviar para o Telegram.');
    } finally {
      setSendingTelegram(false);
    }
  };

  const handleExportSelectedPDF = () => {
    if (selectedProducts.length === 0) {
      toast('info', 'Selecione pelo menos um produto para gerar o PDF.');
      return;
    }
    const pdfRows = selectedProducts.map((p, idx) => ({
      '#': idx + 1,
      SKU: p.sku,
      Marca: p.brand_name || '-',
      Produto: p.name,
      Categoria: p.category,
      Situação: quickStatus,
      Loja: selectedStoreName,
    }));
    const ok = exportToPDF(pdfRows, `${quickStatus} — ${selectedStoreName}`, 'conferencia_produtos');
    if (ok) toast('ok', 'PDF gerado com sucesso!');
  };

  const handleCopyText = async () => {
    try {
      await navigator.clipboard.writeText(simpleTextReport);
      toast('ok', 'Texto copiado para a área de transferência!');
    } catch {
      toast('err', 'Não foi possível copiar para a área de transferência.');
    }
  };

  const handleBarcode = async (ean: string) => {
    try {
      const { product, allProducts } = await findProductByEanInCatalog(ean, products);
      setProducts(allProducts);
      if (product) {
        setForm((f) => ({ ...f, product_id: String(product.id) }));
        if (!selectedIds.includes(product.id)) setSelectedIds((prev) => [...prev, product.id]);
        const result = await apiFetch('/separation-list/items', {
          method: 'POST',
          body: JSON.stringify({ product_id: product.id }),
        });
        setSeparationItems(Array.isArray(result?.items) ? result.items : []);
        toast('ok', result?.duplicate ? 'Esse produto já está na lista de separação.' : `Adicionado à separação: ${product.name}`);
        return { ok: true, label: result?.duplicate ? `${product.name} (já na lista)` : product.name };
      } else {
        toast('err', `Produto com EAN ${ean} não encontrado no catálogo.`);
        return { ok: false, label: 'EAN não encontrado no catálogo' };
      }
    } catch (err: any) {
      toast('err', err.message || `Produto com EAN ${ean} não encontrado no catálogo.`);
      return { ok: false, label: 'Erro ao localizar produto' };
    }
  };

  const updateSeparationStatus = async (productId: number, status: 'pending' | 'separated' | 'missing') => {
    setSavingSeparation(true);
    try {
      const result = await apiFetch(`/separation-list/items/${productId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      setSeparationItems(Array.isArray(result?.items) ? result.items : []);
    } catch (err: any) {
      toast('err', err.message || 'Não foi possível atualizar a separação.');
    } finally {
      setSavingSeparation(false);
    }
  };

  const clearSeparationList = async () => {
    if (!window.confirm('Deseja limpar a lista de separação?')) return;
    try {
      const result = await apiFetch('/separation-list', { method: 'DELETE' });
      setSeparationItems(Array.isArray(result?.items) ? result.items : []);
      toast('ok', 'Lista de separação limpa.');
    } catch (err: any) {
      toast('err', err.message || 'Não foi possível limpar a lista.');
    }
  };

  const handlePrintSeparation = () => {
    if (!separationItems.length) {
      toast('info', 'Adicione produtos à lista de separação antes de imprimir.');
      return;
    }

    const printWindow = window.open('', '_blank', 'width=900,height=700');
    if (!printWindow) {
      toast('err', 'Permita pop-ups para imprimir a lista de separação.');
      return;
    }

    const rowsHtml = separationItems.map((item, index) => {
      const statusLabel = item.status === 'separated' ? 'Separado' : item.status === 'missing' ? 'Em falta' : 'Pendente';
      const productImage = products.find((product) => product.id === item.product_id)?.image_url || '';
      const safeImageUrl = /^https?:\\/\\//i.test(productImage) ? productImage.replace(/&/g, '&amp;').replace(/"/g, '&quot;') : '';
      const imageCell = safeImageUrl
        ? `<td class="product-image"><img src="${safeImageUrl}" alt="Foto de ${item.product_name || 'produto'}" /></td>`
        : '<td class="product-image"><span class="image-placeholder">Sem foto</span></td>';
      return `<tr>
        <td>${index + 1}</td>
        ${imageCell}
        <td>${item.product_name || 'Produto sem nome'}</td>
        <td>${item.brand_name || '-'}</td>
        <td>${item.ean || '-'}</td>
        <td>${statusLabel}</td>
        <td class="check"></td>
      </tr>`;
    }).join('');

    printWindow.document.write(`<!doctype html>
      <html lang="pt-BR">
      <head>
        <meta charset="utf-8" />
        <title>Separação de Produtos — Merchandising Pro</title>
        <style>
          @page { size: A4 portrait; margin: 12mm; }
          body { font: 12px Arial, sans-serif; color: #111; }
          h1 { font-size: 20px; margin: 0 0 6px; }
          .meta { margin: 0 0 16px; color: #444; font-size: 11px; }
          .summary { display: flex; gap: 18px; margin-bottom: 14px; font-weight: bold; }
          table { width: 100%; border-collapse: collapse; }
          th, td { border: 1px solid #bbb; padding: 7px 6px; text-align: left; }
          th { background: #eee; }
          td.product-image { width: 58px; text-align: center; vertical-align: middle; }
          td.product-image img { width: 48px; height: 48px; object-fit: contain; display: block; margin: auto; }
          .image-placeholder { color: #888; font-size: 9px; }
          td.check { width: 42px; }
          tr { break-inside: avoid; }
          @media print { body { print-color-adjust: exact; } }
        </style>
      </head>
      <body>
        <h1>Merchandising Pro — Lista de Separação</h1>
        <p class="meta">Promotor: ${user?.name || '—'} &nbsp;|&nbsp; Emitido em: ${new Date().toLocaleString('pt-BR')}</p>
        <div class="summary">
          <span>Total: ${separationItems.length}</span>
          <span>Separados: ${separatedCount}</span>
          <span>Em falta: ${missingCount}</span>
          <span>Pendentes: ${pendingCount}</span>
        </div>
        <table>
          <thead><tr><th>#</th><th>Foto</th><th>Produto</th><th>Marca</th><th>EAN / Código de barras</th><th>Status</th><th>Conferido</th></tr></thead>
          <tbody>${rowsHtml}</tbody>
        </table>
        <script>window.onload = () => { window.focus(); window.print(); };</script>
      </body>
      </html>`);
    printWindow.document.close();
  };

  const separatedCount = separationItems.filter((item) => item.status === 'separated').length;
  const missingCount = separationItems.filter((item) => item.status === 'missing').length;
  const pendingCount = separationItems.filter((item) => item.status === 'pending').length;
  const separationProgress = separationItems.length
    ? Math.round(((separatedCount + missingCount) / separationItems.length) * 100)
    : 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/replenishments', {
      method: 'POST',
      body: JSON.stringify({
        ...form,
        store_id: Number(form.store_id),
        product_id: Number(form.product_id),
        quantity_replenished: Number(form.quantity_replenished),
        gondola_stock: Number(form.gondola_stock),
        backroom_stock: Number(form.backroom_stock),
      }),
    });
    setForm((f) => ({ ...f, notes: '', increase_exposure_opportunity: false }));
    load();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold text-slate-900">Abastecimento e Conferência de Produtos</h1>
          <p className="text-sm text-slate-500">Selecione os produtos presentes/em falta para enviar ao Telegram ou gerar PDF, e registre o abastecimento</p>
        </div>
        <button onClick={() => setScannerOpen(true)} className="px-4 py-2 bg-slate-900 text-white text-sm font-semibold rounded-xl flex items-center gap-2">
          <Barcode className="w-4 h-4" /> Ler Código de Barras
        </button>
      </div>

      {/* Checklist de separação: não movimenta estoque nem registra abastecimento */}
      <section className="bg-white p-5 rounded-2xl border border-emerald-200 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="font-bold text-sm text-slate-900 flex items-center gap-2">
              <ClipboardList className="w-4 h-4 text-emerald-600" /> Separação
            </div>
            <p className="text-xs text-slate-500 mt-1">Leia os EANs para montar a lista e marque cada produto conforme for pegando no estoque.</p>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold text-slate-600">{separationItems.length} produto(s)</span>
            <button type="button" onClick={handlePrintSeparation} disabled={!separationItems.length} className="px-3 py-2 rounded-lg border border-blue-200 text-xs font-semibold text-blue-700 hover:bg-blue-50 disabled:opacity-40 flex items-center gap-1">
              <Printer className="w-3.5 h-3.5" /> Imprimir Separação
            </button>
            <button type="button" onClick={clearSeparationList} disabled={!separationItems.length} className="px-3 py-2 rounded-lg border text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-40 flex items-center gap-1">
              <Trash2 className="w-3.5 h-3.5" /> Limpar lista
            </button>
          </div>
        </div>

        {separationItems.length > 0 ? (
          <>
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-xl bg-emerald-50 p-3"><div className="text-lg font-extrabold text-emerald-700">{separatedCount}</div><div className="text-[11px] font-semibold text-emerald-700">Separados</div></div>
              <div className="rounded-xl bg-red-50 p-3"><div className="text-lg font-extrabold text-red-700">{missingCount}</div><div className="text-[11px] font-semibold text-red-700">Em falta</div></div>
              <div className="rounded-xl bg-slate-100 p-3"><div className="text-lg font-extrabold text-slate-700">{pendingCount}</div><div className="text-[11px] font-semibold text-slate-600">Pendentes</div></div>
            </div>
            <div className="h-2 rounded-full bg-slate-100 overflow-hidden"><div className="h-full bg-emerald-500 transition-all" style={{ width: `${separationProgress}%` }} /></div>
            <div className="space-y-2">
              {separationItems.map((item) => {
                const productImage = products.find((product) => product.id === item.product_id)?.image_url;
                return (
                <div key={item.product_id} className="flex flex-col sm:flex-row sm:items-center gap-3 rounded-xl border border-slate-200 p-3">
                  <div className="w-16 h-16 shrink-0 rounded-lg border border-slate-100 bg-slate-50 flex items-center justify-center overflow-hidden">
                    {productImage ? (
                      <img src={productImage} alt={item.product_name || 'Foto do produto'} loading="lazy" className="w-full h-full object-contain" />
                    ) : (
                      <PackagePlus className="w-6 h-6 text-slate-300" aria-label="Foto indisponível" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-bold text-slate-800">{item.product_name}</div>
                    <div className="text-xs text-slate-500">{item.brand_name || 'Sem marca'} {item.ean ? `• EAN ${item.ean}` : ''}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button type="button" disabled={savingSeparation} onClick={() => updateSeparationStatus(item.product_id, 'separated')} className={`px-3 py-2 rounded-lg text-xs font-bold flex items-center gap-1 border ${item.status === 'separated' ? 'bg-emerald-600 border-emerald-600 text-white' : 'bg-white border-emerald-200 text-emerald-700 hover:bg-emerald-50'}`}>
                      <CheckCircle2 className="w-3.5 h-3.5" /> X Separado
                    </button>
                    <button type="button" disabled={savingSeparation} onClick={() => updateSeparationStatus(item.product_id, 'missing')} className={`px-3 py-2 rounded-lg text-xs font-bold flex items-center gap-1 border ${item.status === 'missing' ? 'bg-red-600 border-red-600 text-white' : 'bg-white border-red-200 text-red-700 hover:bg-red-50'}`}>
                      <CircleAlert className="w-3.5 h-3.5" /> Falta
                    </button>
                    {item.status !== 'pending' && <button type="button" disabled={savingSeparation} onClick={() => updateSeparationStatus(item.product_id, 'pending')} className="px-2 py-2 rounded-lg text-xs font-semibold text-slate-500 hover:bg-slate-100" title="Voltar para pendente">Desfazer</button>}
                  </div>
                </div>
                );
              })}
            </div>
            <div className="text-xs text-slate-500">Conferência: {separatedCount + missingCount} de {separationItems.length} itens ({separationProgress}%). A lista fica salva na sua conta.</div>
          </>
        ) : (
          <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500">
            Nenhum produto na lista. Use <strong>Ler Código de Barras</strong> para adicionar produtos à separação.
          </div>
        )}
      </section>

      {/* Quick Product Selection -> Telegram Text or PDF */}
      <div className="bg-white p-5 rounded-2xl border border-blue-200 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-bold text-sm text-slate-900 flex items-center gap-2">
            <CheckSquare className="w-4 h-4 text-blue-600" /> Seleção Rápida de Produtos (Telegram / PDF)
          </div>
          <span className="px-2.5 py-1 rounded-full bg-blue-50 text-blue-700 text-xs font-bold">
            {selectedIds.length} selecionado(s)
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <select value={quickStoreId} onChange={(e) => setQuickStoreId(e.target.value)} className="px-3 py-2 border rounded-xl text-sm">
            {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <select value={quickStatus} onChange={(e) => setQuickStatus(e.target.value)} className="px-3 py-2 border rounded-xl text-sm">
            {[
              'Produtos Presentes na Gôndola',
              'Produtos Abastecidos',
              'Produtos em Ruptura (Falta)',
              'Produtos com Baixo Estoque',
              'Produtos Sem Preço',
            ].map((st) => <option key={st}>{st}</option>)}
          </select>
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              placeholder="Filtrar por produto, marca, categoria ou EAN..."
              value={quickSearch}
              onChange={(e) => setQuickSearch(e.target.value)}
              className="w-full pl-9 pr-3 py-2 border rounded-xl text-sm"
            />
          </div>
        </div>

        <div className="flex gap-2 text-xs">
          <button
            type="button"
            onClick={() => setSelectedIds(filteredProducts.map((p) => p.id))}
            className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 font-semibold text-slate-700"
          >
            Selecionar Filtrados ({filteredProducts.length})
          </button>
          <button
            type="button"
            onClick={() => setSelectedIds([])}
            className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 font-semibold text-slate-700"
          >
            Limpar Seleção
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-64 overflow-y-auto p-1">
          {filteredProducts.map((p) => {
            const checked = selectedIds.includes(p.id);
            return (
              <label
                key={p.id}
                className={`flex items-center gap-2.5 p-2.5 rounded-xl border cursor-pointer text-xs transition ${
                  checked ? 'bg-blue-50 border-blue-400 text-blue-950 font-semibold' : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggleProduct(p.id)}
                  className="w-4 h-4 accent-blue-600 rounded shrink-0"
                />
                <div className="min-w-0">
                  <div className="truncate">{p.name}</div>
                  <div className="text-[11px] text-slate-500">{p.brand_name} • {p.category}</div>
                </div>
              </label>
            );
          })}
        </div>

        <input
          placeholder="Observações extras para o relatório (opcional)..."
          value={quickNotes}
          onChange={(e) => setQuickNotes(e.target.value)}
          className="w-full px-3 py-2 border rounded-xl text-sm"
        />

        {selectedProducts.length > 0 && (
          <pre className="p-3 rounded-xl bg-slate-900 text-slate-100 text-xs whitespace-pre-wrap font-mono max-h-44 overflow-y-auto">
            {simpleTextReport}
          </pre>
        )}

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={sendingTelegram}
            onClick={handleSendTelegramText}
            className="px-4 py-2.5 bg-sky-600 hover:bg-sky-700 text-white text-sm font-bold rounded-xl flex items-center gap-2 disabled:opacity-60"
          >
            <Send className="w-4 h-4" /> {sendingTelegram ? 'Enviando...' : 'Enviar Texto para o Telegram'}
          </button>
          <button
            type="button"
            onClick={handleExportSelectedPDF}
            className="px-4 py-2.5 bg-red-600 hover:bg-red-700 text-white text-sm font-bold rounded-xl flex items-center gap-2"
          >
            <FileText className="w-4 h-4" /> Gerar PDF
          </button>
          <button
            type="button"
            onClick={handleCopyText}
            className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-800 text-sm font-semibold rounded-xl flex items-center gap-2"
          >
            <Copy className="w-4 h-4" /> Copiar Texto
          </button>
        </div>
      </div>

      {/* Detailed Replenishment Form */}
      <form onSubmit={handleSubmit} className="bg-white p-5 rounded-2xl border border-slate-200 space-y-4">
        <div className="font-bold text-sm text-slate-800 flex items-center gap-2">
          <PackagePlus className="w-4 h-4 text-blue-600" /> Registrar Abastecimento Individual no PDV
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <select value={form.store_id} onChange={(e) => setForm({ ...form, store_id: e.target.value })} className="px-3 py-2 border rounded-xl text-sm">
            {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })} className="px-3 py-2 border rounded-xl text-sm">
            {['Abastecido', 'Ruptura', 'Baixo Estoque', 'Indisponível'].map((st) => <option key={st}>{st}</option>)}
          </select>
        </div>
        <ProductSelector
          products={products}
          value={form.product_id}
          onChange={(pid) => setForm({ ...form, product_id: pid })}
          onCatalogUpdated={setProducts}
        />

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="text-xs font-semibold text-slate-500">Qtd Abastecida</label>
            <input type="number" min="0" value={form.quantity_replenished} onChange={(e) => setForm({ ...form, quantity_replenished: e.target.value })} className="w-full px-3 py-2 border rounded-xl text-sm" />
          </div>
          <div>
            <label className="text-xs font-semibold text-slate-500">Estoque na Gôndola</label>
            <input type="number" min="0" value={form.gondola_stock} onChange={(e) => setForm({ ...form, gondola_stock: e.target.value })} className="w-full px-3 py-2 border rounded-xl text-sm" />
          </div>
          <div>
            <label className="text-xs font-semibold text-slate-500">Estoque Retaguarda</label>
            <input type="number" min="0" value={form.backroom_stock} onChange={(e) => setForm({ ...form, backroom_stock: e.target.value })} className="w-full px-3 py-2 border rounded-xl text-sm" />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
            <input type="checkbox" checked={form.increase_exposure_opportunity} onChange={(e) => setForm({ ...form, increase_exposure_opportunity: e.target.checked })} className="w-4 h-4 accent-blue-600" />
            <Sparkles className="w-4 h-4 text-amber-500" /> Oportunidade de aumento de exposição
          </label>
          <input placeholder="Observações..." value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className="flex-1 min-w-[200px] px-3 py-2 border rounded-xl text-sm" />
          <button type="submit" className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold rounded-xl">Registrar</button>
        </div>
      </form>

      <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="bg-slate-50 text-xs uppercase text-slate-500 border-b">
            <tr>
              <th className="px-4 py-3">Loja</th>
              <th className="px-4 py-3">Produto</th>
              <th className="px-4 py-3">Abastecido</th>
              <th className="px-4 py-3">Gôndola</th>
              <th className="px-4 py-3">Retaguarda</th>
              <th className="px-4 py-3">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => (
              <tr key={r.id} className="hover:bg-slate-50">
                <td className="px-4 py-3 font-medium">{r.store_name}</td>
                <td className="px-4 py-3">{r.product_name} {r.increase_exposure_opportunity ? <span className="ml-1 text-[10px] px-1.5 py-0.5 bg-amber-100 text-amber-800 rounded font-bold">+Exposição</span> : null}</td>
                <td className="px-4 py-3 font-bold">{r.quantity_replenished}</td>
                <td className="px-4 py-3">{r.gondola_stock}</td>
                <td className="px-4 py-3">{r.backroom_stock}</td>
                <td className="px-4 py-3">
                  <span className={`px-2 py-0.5 rounded-full text-xs font-bold ${
                    r.status === 'Abastecido' ? 'bg-emerald-100 text-emerald-700' :
                    r.status === 'Ruptura' ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-700'
                  }`}>{r.status}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <BarcodeScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDetected={handleBarcode}
        defaultContinuous
        title="Bipar Produtos para Separação"
        scannedCount={separationItems.length}
      />
    </div>
  );
};

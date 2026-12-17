import React, { useEffect, useState } from 'react';
import { Megaphone, AlertTriangle, Plus, CheckCircle2, Barcode, FileText } from 'lucide-react';
import { apiFetch } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { PhotoInput } from '../components/PhotoInput';
import { ProductSelector } from '../components/ProductSelector';
import { BarcodeScannerModal } from '../components/BarcodeScannerModal';
import { findProductByEanInCatalog, loadProductsWithDeviceCache, type CachedProduct } from '../services/productCatalogCache';

const OCCURRENCE_TYPES = [
  'Ruptura',
  'Baixo Estoque',
  'Sem Exposição',
  'Espaço Vazio',
  'Mal Posicionado',
  'Falta Material',
  'Concorrente Espaço Estratégico',
  'Falta de Preço',
  'Baixa Visibilidade',
];

export const CampaignsAndOccurrencesPage: React.FC<{ mode: 'campanhas' | 'rupturas' | 'ocorrencias' }> = ({ mode }) => {
  const { user } = useAuth();
  const { toast } = useToast();
  const isManager = user?.role === 'admin' || user?.role === 'supervisor';
  const [campaigns, setCampaigns] = useState<{ campaigns: any[]; executions: any[] }>({ campaigns: [], executions: [] });
  const [occurrences, setOccurrences] = useState<any[]>([]);
  const [stores, setStores] = useState<any[]>([]);
  const [products, setProducts] = useState<CachedProduct[]>([]);
  const [photo, setPhoto] = useState<File | null>(null);
  const [ruptureScannerOpen, setRuptureScannerOpen] = useState(false);
  const [ruptureScannedIds, setRuptureScannedIds] = useState<number[]>([]);
  const [ruptureBarcodeList, setRuptureBarcodeList] = useState<Array<{ code: string; productId: number; productName: string; isBox: boolean }>>([]);
  const [ruptureCandidates, setRuptureCandidates] = useState<CachedProduct[]>([]);
  const [ruptureSelectedIds, setRuptureSelectedIds] = useState<number[]>([]);
  const [ruptureReviewOpen, setRuptureReviewOpen] = useState(false);
  const [savingRuptures, setSavingRuptures] = useState(false);


  const [showNewCamp, setShowNewCamp] = useState(false);
  const [campForm, setCampForm] = useState({
    title: '',
    description: '',
    start_date: new Date().toISOString().slice(0, 10),
    end_date: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
    materials_needed: 'Ilha promocional, Cartaz A3',
  });

  const [execForm, setExecForm] = useState({ campaign_id: '', store_id: '', notes: '', compliant: true });

  const [occForm, setOccForm] = useState({
    store_id: '',
    product_id: '',
    type: mode === 'rupturas' ? 'Ruptura' : 'Espaço Vazio',
    priority: 'Alta',
    description: '',
  });

  const load = async () => {
    const [c, o, s, p] = await Promise.all([
      apiFetch('/campaigns'),
      apiFetch(mode === 'rupturas' ? '/occurrences?type=Ruptura' : '/occurrences'),
      apiFetch('/stores'),
      loadProductsWithDeviceCache(false),
    ]);
    setCampaigns(c);
    setOccurrences(o);
    setStores(s);
    setProducts(p);
    if (s.length) {
      setOccForm((f) => ({ ...f, store_id: f.store_id || String(s[0].id) }));
      setExecForm((f) => ({ ...f, store_id: f.store_id || String(s[0].id) }));
    }
    if (c.campaigns.length) {
      setExecForm((f) => ({ ...f, campaign_id: f.campaign_id || String(c.campaigns[0].id) }));
    }
  };

  useEffect(() => {
    setOccForm((f) => ({ ...f, type: mode === 'rupturas' ? 'Ruptura' : 'Espaço Vazio' }));
    load();
  }, [mode]);

  const createCampaign = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/campaigns', { method: 'POST', body: JSON.stringify(campForm) });
      setShowNewCamp(false);
      setCampForm({ ...campForm, title: '', description: '' });
      toast('ok', 'Campanha criada com sucesso!');
      void load();
    } catch (err: any) {
      toast('err', err.message || 'Erro ao criar campanha.');
    }
  };

  const executeCampaign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!execForm.campaign_id) return;
    try {
      const fd = new FormData();
      fd.append('store_id', execForm.store_id);
      fd.append('compliant', String(execForm.compliant));
      fd.append('notes', execForm.notes);
      if (photo) fd.append('photo', photo);
      const res = await apiFetch<any>(`/campaigns/${execForm.campaign_id}/execute`, { method: 'POST', body: fd });
      setPhoto(null);
      setExecForm((f) => ({ ...f, notes: '' }));
      toast('ok', res?.offlineQueued ? 'Comprovação salva na fila offline!' : 'Comprovação de campanha registrada!');
      if (!res?.offlineQueued) void load();
    } catch (err: any) {
      toast('err', err.message || 'Erro ao registrar comprovação.');
    }
  };

  const createOccurrence = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const fd = new FormData();
      Object.entries(occForm).forEach(([k, v]) => {
        if (v !== '' && v !== null && v !== undefined) fd.append(k, String(v));
      });
      if (photo) fd.append('photo', photo);
      const res = await apiFetch<any>('/occurrences', { method: 'POST', body: fd });
      setPhoto(null);
      setOccForm((f) => ({ ...f, product_id: '', description: '' }));
      toast('ok', res?.offlineQueued ? 'Ocorrência salva na fila offline!' : 'Ocorrência registrada com sucesso!');
      if (!res?.offlineQueued) void load();
    } catch (err: any) {
      toast('err', err.message || 'Erro ao registrar ocorrência.');
    }
  };

  const updateStatus = async (id: number, status: string) => {
    try {
      await apiFetch(`/occurrences/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
      toast('ok', `Status atualizado para ${status}.`);
      void load();
    } catch (err: any) {
      toast('err', err.message || 'Erro ao atualizar status.');
    }
  };


  const handleRuptureBarcode = async (ean: string) => {
    try {
      const scannedCode = String(ean || '').replace(/\\D/g, '');
      // GTIN-14 de caixa usa indicador de embalagem "1" antes do GTIN-13 unitário.
      const isBox = scannedCode.length === 14 && scannedCode.startsWith('1');
      const catalogCode = isBox ? scannedCode.slice(1) : scannedCode;
      const result = await findProductByEanInCatalog(catalogCode, products);
      if (result.allProducts !== products) setProducts(result.allProducts);
      if (!result.product) {
        toast('err', `Código ${scannedCode} não encontrado no catálogo (consulta: ${catalogCode}).`);
        return;
      }
      setRuptureScannedIds((current) => current.includes(result.product!.id) ? current : [...current, result.product!.id]);
      setRuptureBarcodeList((current) => current.some((item) => item.code === scannedCode)
        ? current
        : [...current, { code: scannedCode, productId: result.product!.id, productName: result.product!.name, isBox }]);
    } catch (err: any) {
      toast('err', err.message || 'Não foi possível localizar o produto no catálogo.');
    }
  };

  const finishRuptureScan = () => {
    const scanned = new Set(ruptureScannedIds);
    const candidates = products.filter((p) => p.ean && p.ean !== 'A CONFERIR' && !scanned.has(p.id));
    setRuptureCandidates(candidates);
    setRuptureSelectedIds(candidates.map((p) => p.id));
    setRuptureReviewOpen(true);
  };

  const saveConfirmedRuptures = async () => {
    if (!occForm.store_id || ruptureSelectedIds.length === 0) {
      toast('err', 'Selecione a loja e pelo menos um produto para registrar.');
      return;
    }
    setSavingRuptures(true);
    let saved = 0;
    try {
      for (const productId of ruptureSelectedIds) {
        const fd = new FormData();
        fd.append('store_id', occForm.store_id);
        fd.append('product_id', String(productId));
        fd.append('type', 'Ruptura');
        fd.append('description', 'Identificado como não escaneado na conferência do catálogo.');
        const result = await apiFetch<any>('/occurrences', { method: 'POST', body: fd });
        if (result?.offlineQueued) throw new Error('A conexão está offline. As rupturas não foram confirmadas no servidor.');
        saved += 1;
      }
      setRuptureReviewOpen(false);
      setRuptureCandidates([]);
      setRuptureSelectedIds([]);
      setRuptureScannedIds([]);
      toast('ok', `${saved} ruptura(s) registrada(s) com sucesso.`);
      await load();
    } catch (err: any) {
      toast('err', `${saved} de ${ruptureSelectedIds.length} ruptura(s) registradas. ${err.message || 'Falha ao salvar.'}`);
      if (saved > 0) await load();
    } finally {
      setSavingRuptures(false);
    }
  };

  const printRupturesPdf = () => {
    const rows = occurrences.map((o) => `
      <tr><td>${String(o.store_name || '').replace(/[&<>"]/g, '')}</td>
      <td>${String(o.product_name || 'Produto não identificado').replace(/[&<>"]/g, '')}</td>
      <td>${String(o.description || '').replace(/[&<>"]/g, '')}</td>
      <td>${String(o.created_at || '').replace(/[&<>"]/g, '')}</td></tr>`).join('');
    const win = window.open('', '_blank');
    if (!win) {
      toast('err', 'Permita pop-ups para gerar o PDF.');
      return;
    }
    win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Relação de Rupturas</title>
      <style>body{font:12px Arial,sans-serif;padding:24px;color:#111}h1{font-size:20px}p{color:#555}table{width:100%;border-collapse:collapse;margin-top:18px}th,td{border:1px solid #bbb;padding:8px;text-align:left}th{background:#eee}@media print{button{display:none}}</style>
      </head><body><h1>Relação de Rupturas</h1><p>Gerado em ${new Date().toLocaleString('pt-BR')} • ${occurrences.length} item(ns)</p>
      <table><thead><tr><th>Loja</th><th>Produto</th><th>Descrição</th><th>Data</th></tr></thead><tbody>${rows}</tbody></table>
      <script>window.onload=()=>window.print()<\/script></body></html>`);
    win.document.close();
  };

  if (mode === 'campanhas') {
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap justify-between items-center gap-3">
          <div>
            <h1 className="text-xl font-extrabold text-slate-900">Execução de Campanhas e Promoções</h1>
            <p className="text-sm text-slate-500">Campanhas comerciais, materiais, comprovação fotográfica e cumprimento por loja</p>
          </div>
          {isManager && (
            <button onClick={() => setShowNewCamp(!showNewCamp)} className="px-4 py-2 bg-blue-600 text-white text-sm font-semibold rounded-xl flex items-center gap-1.5">
              <Plus className="w-4 h-4" /> Nova Campanha
            </button>
          )}
        </div>

        {showNewCamp && (
          <form onSubmit={createCampaign} className="bg-white p-5 rounded-2xl border border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input required placeholder="Título da Campanha" value={campForm.title} onChange={(e) => setCampForm({ ...campForm, title: e.target.value })} className="px-3 py-2 border rounded-xl text-sm" />
            <input placeholder="Materiais necessários" value={campForm.materials_needed} onChange={(e) => setCampForm({ ...campForm, materials_needed: e.target.value })} className="px-3 py-2 border rounded-xl text-sm" />
            <input type="date" value={campForm.start_date} onChange={(e) => setCampForm({ ...campForm, start_date: e.target.value })} className="px-3 py-2 border rounded-xl text-sm" />
            <input type="date" value={campForm.end_date} onChange={(e) => setCampForm({ ...campForm, end_date: e.target.value })} className="px-3 py-2 border rounded-xl text-sm" />
            <textarea placeholder="Descrição..." value={campForm.description} onChange={(e) => setCampForm({ ...campForm, description: e.target.value })} className="sm:col-span-2 px-3 py-2 border rounded-xl text-sm" rows={2} />
            <button type="submit" className="sm:col-span-2 py-2 bg-emerald-600 text-white text-sm font-bold rounded-xl">Criar Campanha</button>
          </form>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {campaigns.campaigns.map((c) => (
            <div key={c.id} className="bg-white p-5 rounded-2xl border border-slate-200 space-y-2">
              <div className="flex justify-between items-start">
                <div className="font-bold text-slate-900 flex items-center gap-2"><Megaphone className="w-4 h-4 text-blue-600" /> {c.title}</div>
                <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 text-xs font-bold">{c.status}</span>
              </div>
              <p className="text-xs text-slate-600">{c.description}</p>
              <div className="text-xs text-slate-500"><b>Período:</b> {c.start_date} até {c.end_date}</div>
              <div className="text-xs text-slate-500"><b>Materiais:</b> {c.materials_needed}</div>
            </div>
          ))}
        </div>

        <form onSubmit={executeCampaign} className="bg-white p-5 rounded-2xl border border-slate-200 space-y-3">
          <div className="font-bold text-sm text-slate-800">Registrar Comprovação de Campanha na Loja</div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <select value={execForm.campaign_id} onChange={(e) => setExecForm({ ...execForm, campaign_id: e.target.value })} className="px-3 py-2 border rounded-xl text-sm">
              {campaigns.campaigns.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
            </select>
            <select value={execForm.store_id} onChange={(e) => setExecForm({ ...execForm, store_id: e.target.value })} className="px-3 py-2 border rounded-xl text-sm">
              {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <input placeholder="Observações de implantação..." value={execForm.notes} onChange={(e) => setExecForm({ ...execForm, notes: e.target.value })} className="px-3 py-2 border rounded-xl text-sm" />
          </div>
          <PhotoInput label="Foto de Comprovação da Campanha" file={photo} onFileSelect={setPhoto} />
          <button type="submit" className="px-5 py-2 bg-blue-600 text-white text-sm font-bold rounded-xl">Confirmar Implantação</button>
        </form>

        <div className="bg-white p-5 rounded-2xl border border-slate-200 space-y-2">
          <div className="font-bold text-sm text-slate-800">Lojas que Cumpriram a Campanha</div>
          {campaigns.executions.map((ex) => (
            <div key={ex.id} className="p-3 bg-slate-50 rounded-xl flex items-center justify-between text-xs">
              <div><b>{ex.campaign_title}</b> — {ex.store_name} ({ex.promoter_name})</div>
              <span className="px-2 py-0.5 bg-emerald-100 text-emerald-700 rounded-full font-bold">Cumprida</span>
            </div>
          ))}
        </div>
      </div>
    );
  }


  if (mode === 'rupturas') {
    return (
      <div className="space-y-5">
        <BarcodeScannerModal open={ruptureScannerOpen} onClose={() => setRuptureScannerOpen(false)} onDetected={handleRuptureBarcode} />
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-extrabold text-slate-900">Conferência de Rupturas</h1>
            <p className="text-sm text-slate-500">Bipe o catálogo completo. Os produtos não lidos serão exibidos para conferência antes do registro.</p>
          </div>
          <button type="button" onClick={printRupturesPdf} className="px-4 py-2 bg-slate-800 text-white text-sm font-semibold rounded-xl flex items-center gap-2">
            <FileText className="w-4 h-4" /> Gerar PDF
          </button>
        </div>

        <section className="bg-white p-4 rounded-2xl border border-slate-200 space-y-3">
          <label className="block text-sm font-semibold text-slate-700">Loja da conferência</label>
          <select value={occForm.store_id} onChange={(e) => setOccForm((f) => ({ ...f, store_id: e.target.value }))} className="w-full px-3 py-3 border rounded-xl text-sm">
            {stores.map((store) => <option key={store.id} value={store.id}>{store.name}</option>)}
          </select>
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl bg-blue-50 p-3"><div className="text-xs text-blue-700">Produtos bipados</div><div className="text-2xl font-extrabold text-blue-900">{ruptureScannedIds.length}</div></div>
            <div className="rounded-xl bg-amber-50 p-3"><div className="text-xs text-amber-700">Itens no catálogo</div><div className="text-2xl font-extrabold text-amber-900">{products.filter((p) => p.ean && p.ean !== 'A CONFERIR').length}</div></div>
          </div>
          <button type="button" disabled={!occForm.store_id || products.length === 0} onClick={() => { setRuptureScannedIds([]); setRuptureBarcodeList([]); setRuptureCandidates([]); setRuptureReviewOpen(false); setRuptureScannerOpen(true); }} className="w-full px-4 py-3 bg-blue-600 disabled:opacity-50 text-white text-sm font-bold rounded-xl flex items-center justify-center gap-2">
            <Barcode className="w-5 h-5" /> Iniciar leitura do catálogo
          </button>
          <button type="button" disabled={ruptureScannedIds.length === 0} onClick={finishRuptureScan} className="w-full px-4 py-3 bg-amber-500 disabled:opacity-50 text-white text-sm font-bold rounded-xl">
            Finalizar leitura e conferir não bipados
          </button>
          <p className="text-xs text-slate-500">No leitor, ative “Manter câmera aberta para leitura contínua” para bipar vários produtos sem fechar a câmera. Produtos repetidos contam uma única vez.</p>
        </section>

        {ruptureBarcodeList.length > 0 && (
          <section className="bg-white p-4 rounded-2xl border border-blue-200 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-bold text-slate-900">Códigos de barras bipados ({ruptureBarcodeList.length})</h2>
              <button type="button" onClick={() => setRuptureBarcodeList([])} className="text-xs font-semibold text-red-600">Limpar lista</button>
            </div>
            <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
              {ruptureBarcodeList.map((item) => (
                <div key={item.code} className="py-2">
                  <div className="font-mono text-sm font-bold text-slate-800">{item.code}</div>
                  <div className="text-xs text-slate-500">{item.productName} • {item.isBox ? 'Caixa (GTIN-14, indicador 1)' : 'Unidade'} • Produto #{item.productId}</div>
                </div>
              ))}
            </div>
          </section>
        )}

        {ruptureReviewOpen && (
          <section className="bg-white p-4 rounded-2xl border border-amber-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div><h2 className="font-bold text-slate-900">Conferir possíveis rupturas</h2><p className="text-xs text-slate-500">{ruptureCandidates.length} produto(s) não foram bipados.</p></div>
              <button type="button" onClick={() => setRuptureSelectedIds(ruptureSelectedIds.length === ruptureCandidates.length ? [] : ruptureCandidates.map((p) => p.id))} className="text-xs font-semibold text-blue-700">{ruptureSelectedIds.length === ruptureCandidates.length ? 'Desmarcar todos' : 'Marcar todos'}</button>
            </div>
            <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
              {ruptureCandidates.map((p) => (
                <label key={p.id} className="flex items-center gap-3 py-3 text-sm">
                  <input type="checkbox" checked={ruptureSelectedIds.includes(p.id)} onChange={(e) => setRuptureSelectedIds((ids) => e.target.checked ? [...ids, p.id] : ids.filter((id) => id !== p.id))} className="h-4 w-4 rounded" />
                  <span className="min-w-0 flex-1"><span className="block font-semibold text-slate-800">{p.name}</span><span className="text-xs text-slate-500">EAN: {p.ean || 'não informado'} • SKU: {p.sku || '—'}</span></span>
                </label>
              ))}
              {ruptureCandidates.length === 0 && <p className="py-5 text-center text-sm text-emerald-700">Todos os produtos do catálogo foram bipados.</p>}
            </div>
            <button type="button" disabled={savingRuptures || ruptureSelectedIds.length === 0} onClick={saveConfirmedRuptures} className="w-full px-4 py-3 bg-red-600 disabled:opacity-50 text-white text-sm font-bold rounded-xl">
              {savingRuptures ? 'Registrando...' : `Confirmar ${ruptureSelectedIds.length} ruptura(s)`}
            </button>
          </section>
        )}

        <section className="space-y-3">
          <h2 className="font-bold text-slate-900">Rupturas registradas ({occurrences.length})</h2>
          {occurrences.map((o) => (
            <article key={o.id} className="bg-white p-4 rounded-2xl border border-slate-200">
              <div className="font-bold text-sm text-slate-900">{o.product_name || 'Produto não identificado'}</div>
              <div className="text-xs text-slate-500 mt-1">{o.store_name} • {o.created_at}</div>
              {o.description && <p className="text-xs text-slate-600 mt-2">{o.description}</p>}
            </article>
          ))}
          {occurrences.length === 0 && <p className="bg-white rounded-xl border border-slate-200 p-4 text-sm text-slate-500">Nenhuma ruptura registrada ainda.</p>}
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-extrabold text-slate-900">
          Ocorrências & Oportunidades Comerciais
        </h1>
        <p className="text-sm text-slate-500">Registro com prioridade, foto, loja, data e status de resolução</p>
      </div>

      <form onSubmit={createOccurrence} className="bg-white p-5 rounded-2xl border border-slate-200 space-y-3">
        <div className="font-bold text-sm text-slate-800 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-red-600" /> Registrar Nova Ocorrência / Oportunidade
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <select value={occForm.store_id} onChange={(e) => setOccForm({ ...occForm, store_id: e.target.value })} className="px-3 py-2 border rounded-xl text-sm">
            {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <select value={occForm.type} onChange={(e) => setOccForm({ ...occForm, type: e.target.value })} className="px-3 py-2 border rounded-xl text-sm">
            {OCCURRENCE_TYPES.map((t) => <option key={t}>{t}</option>)}
          </select>
          <select value={occForm.priority} onChange={(e) => setOccForm({ ...occForm, priority: e.target.value })} className="px-3 py-2 border rounded-xl text-sm">
            {['Alta', 'Média', 'Baixa'].map((p) => <option key={p}>{p}</option>)}
          </select>
        </div>
        <ProductSelector
          products={products}
          value={occForm.product_id}
          onChange={(pid) => setOccForm({ ...occForm, product_id: pid })}
          onCatalogUpdated={setProducts}
          allowEmpty
          emptyLabel="Produto relacionado (Opcional)"
        />
        <textarea required placeholder="Descreva o problema ou oportunidade identificada no PDV..." value={occForm.description} onChange={(e) => setOccForm({ ...occForm, description: e.target.value })} className="w-full px-3 py-2 border rounded-xl text-sm" rows={2} />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <PhotoInput label="Foto da Ocorrência" file={photo} onFileSelect={setPhoto} />
          <button type="submit" className="px-5 py-2.5 bg-red-600 hover:bg-red-700 text-white text-sm font-bold rounded-xl">Registrar Ocorrência</button>
        </div>
      </form>

      <div className="space-y-3">
        {occurrences.map((o) => (
          <div key={o.id} className="bg-white p-4 rounded-2xl border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                  o.priority === 'Alta' ? 'bg-red-100 text-red-700' : o.priority === 'Média' ? 'bg-amber-100 text-amber-700' : 'bg-slate-100 text-slate-700'
                }`}>{o.priority}</span>
                <span className="font-bold text-slate-900 text-sm">{o.type} — {o.store_name}</span>
                {o.product_name && (
                  <span className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 text-[11px] font-bold">
                    Item: {o.product_name}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-600">{o.description}</p>
              <div className="text-[11px] text-slate-400">{o.created_at} • Status: <b>{o.status}</b></div>
              {o.photo_url && <img src={o.photo_url} alt="Evidência" className="h-20 w-28 object-cover rounded-lg border mt-1" />}
            </div>
            <div className="flex gap-2 shrink-0">
              {o.status !== 'Resolvida' && (
                <>
                  {o.status === 'Aberta' && (
                    <button onClick={() => updateStatus(o.id, 'Em Andamento')} className="px-3 py-1.5 bg-amber-100 text-amber-800 text-xs font-bold rounded-xl">
                      Em Andamento
                    </button>
                  )}
                  <button onClick={() => updateStatus(o.id, 'Resolvida')} className="px-3 py-1.5 bg-emerald-600 text-white text-xs font-bold rounded-xl flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" /> Resolver
                  </button>
                </>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

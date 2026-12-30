import React, { useEffect, useState } from 'react';
import { FileText, FileSpreadsheet, Users, Shield, Package, Tags, RefreshCw, Barcode } from 'lucide-react';
import { apiFetch } from '../services/api';
import { exportToExcel, exportToPDF } from '../services/exportUtils';
import {
  clearAllSearchAndCatalogCache,
  loadProductsWithDeviceCache,
  pullPepsicoFromOpenFoodFacts,
} from '../services/productCatalogCache';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { BarcodeScannerModal } from '../components/BarcodeScannerModal';

const REPORT_TYPES = [
  { id: 'lojas', title: 'Relatório Individual por Loja' },
  { id: 'visitas', title: 'Relatório de Visitas' },
  { id: 'fotografico', title: 'Relatório Fotográfico' },
  { id: 'rupturas', title: 'Relatório de Ruptura' },
  { id: 'abastecimento', title: 'Relatório de Abastecimento' },
  { id: 'validade', title: 'Relatório de Validade' },
  { id: 'precificacao', title: 'Relatório de Precificação' },
  { id: 'concorrencia', title: 'Relatório de Concorrência' },
  { id: 'planograma', title: 'Relatório de Planograma' },
  { id: 'campanhas', title: 'Relatório de Campanhas' },
  { id: 'produtividade', title: 'Relatório de Produtividade' },
  { id: 'consolidado', title: 'Relatório Consolidado por Período' },
];

export const ReportsAndSettingsPage: React.FC<{ mode: 'relatorios' | 'configuracoes' }> = ({ mode }) => {
  const { user } = useAuth();
  const { toast } = useToast();
  const [users, setUsers] = useState<any[]>([]);
  const [brands, setBrands] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [logs, setLogs] = useState<any[]>([]);
  const [previewRows, setPreviewRows] = useState<any[] | null>(null);
  const [previewTitle, setPreviewTitle] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  const [newBrand, setNewBrand] = useState({ name: '', is_own: true });
  const [newProd, setNewProd] = useState({ sku: '', ean: '', name: '', weight: '', brand_id: '', category: 'SNACKS & SALGADINHOS', system_price: '' });
  const [newUser, setNewUser] = useState({ name: '', email: '', password: '', role: 'promotor', region: 'Centro' });
  const [resetPassUserId, setResetPassUserId] = useState<number | null>(null);
  const [resetPassValue, setResetPassValue] = useState('');
  const [updatingUserId, setUpdatingUserId] = useState<number | null>(null);

  const [productEanScannerOpen, setProductEanScannerOpen] = useState(false);
  const [catalogActionLoading, setCatalogActionLoading] = useState(false);
  const [catalogActionError, setCatalogActionError] = useState('');

  const loadConfig = async () => {
    try {
      const [b, p] = await Promise.all([apiFetch('/brands'), apiFetch('/products')]);
      setBrands(b);
      setProducts(p);
      if (Array.isArray(b) && b.length > 0) {
        setNewProd((prev) => ({ ...prev, brand_id: prev.brand_id || String(b[0].id) }));
      }
      if (user?.role === 'admin' || user?.role === 'supervisor') {
        const [u, l] = await Promise.all([apiFetch('/auth/users'), apiFetch('/auth/audit-logs')]);
        setUsers(u);
        setLogs(l);
      }
    } catch (err: any) {
      toast('err', err.message || 'Erro ao carregar configurações.');
    }
  };

  useEffect(() => {
    if (mode === 'configuracoes') void loadConfig();
  }, [mode]);

  const buildReportUrl = (repId: string) => {
    const params = new URLSearchParams();
    if (startDate) params.set('start_date', startDate);
    if (endDate) params.set('end_date', endDate);
    const qs = params.toString();
    return qs ? `/reports/${repId}?${qs}` : `/reports/${repId}`;
  };

  const handleExport = async (repId: string, repTitle: string, format: 'pdf' | 'excel') => {
    try {
      const rows = await apiFetch<any[]>(buildReportUrl(repId));
      const ok =
        format === 'pdf'
          ? exportToPDF(rows, repTitle, `merchandising_${repId}`)
          : exportToExcel(rows, `merchandising_${repId}`, repId);
      if (!ok) toast('info', 'Nenhum dado disponível para exportar neste período.');
      else toast('ok', `Relatório ${format.toUpperCase()} gerado com sucesso.`);
    } catch (err: any) {
      toast('err', err.message || 'Erro ao exportar relatório.');
    }
  };

  const handlePreview = async (repId: string, repTitle: string) => {
    try {
      const rows = await apiFetch<any[]>(buildReportUrl(repId));
      setPreviewTitle(repTitle);
      setPreviewRows(rows);
    } catch (err: any) {
      toast('err', err.message || 'Erro ao carregar prévia do relatório.');
    }
  };

  if (mode === 'relatorios') {
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-xl font-extrabold text-slate-900">Relatórios Gerenciais (PDF & Excel)</h1>
            <p className="text-sm text-slate-500">Exporte todos os indicadores operacionais e estratégicos com dados reais do PDV</p>
          </div>
          <div className="flex flex-wrap items-center gap-2 bg-white p-2.5 rounded-xl border border-slate-200 text-xs">
            <label className="flex items-center gap-1.5 text-slate-600 font-semibold">
              De:
              <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="px-2 py-1 border rounded-lg" />
            </label>
            <label className="flex items-center gap-1.5 text-slate-600 font-semibold">
              Até:
              <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="px-2 py-1 border rounded-lg" />
            </label>
            {(startDate || endDate) && (
              <button type="button" onClick={() => { setStartDate(''); setEndDate(''); }} className="px-2 py-1 bg-slate-100 rounded-lg font-bold text-slate-600">
                Limpar
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {REPORT_TYPES.map((r) => (
            <div key={r.id} className="bg-white p-4 rounded-2xl border border-slate-200 space-y-3">
              <div className="font-bold text-sm text-slate-800">{r.title}</div>
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={() => handleExport(r.id, r.title, 'pdf')}
                  className="flex-1 py-2 px-3 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-bold rounded-xl flex items-center justify-center gap-1.5"
                >
                  <FileText className="w-3.5 h-3.5" /> PDF
                </button>
                <button
                  onClick={() => handleExport(r.id, r.title, 'excel')}
                  className="flex-1 py-2 px-3 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-xs font-bold rounded-xl flex items-center justify-center gap-1.5"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" /> Excel
                </button>
                <button
                  onClick={() => handlePreview(r.id, r.title)}
                  className="py-2 px-3 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-xl"
                >
                  Ver
                </button>
              </div>
            </div>
          ))}
        </div>

        {previewRows && (
          <div className="bg-white p-5 rounded-2xl border border-slate-200 space-y-3 overflow-x-auto">
            <div className="flex justify-between items-center">
              <h2 className="font-bold text-slate-800">{previewTitle} ({previewRows.length} registros)</h2>
              <button onClick={() => setPreviewRows(null)} className="text-xs text-slate-500 hover:underline">Fechar</button>
            </div>
            {previewRows.length === 0 ? (
              <div className="text-sm text-slate-500">Nenhum registro encontrado.</div>
            ) : (
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 border-b uppercase text-slate-500">
                  <tr>{Object.keys(previewRows[0]).map((k) => <th key={k} className="px-3 py-2">{k}</th>)}</tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {previewRows.slice(0, 20).map((row, idx) => (
                    <tr key={idx}>
                      {Object.values(row).map((v: any, j) => <td key={j} className="px-3 py-2">{v ?? '-'}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-extrabold text-slate-900">Configurações, Cadastros & Auditoria</h1>
        <p className="text-sm text-slate-500">Controle de marcas, produtos (EAN), usuários, perfis de acesso e histórico de alterações</p>
      </div>

      {/* Gestão do Catálogo Oficial no Banco */}
      <div className="bg-white p-5 rounded-2xl border border-blue-200 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="font-bold text-sm text-slate-900 flex items-center gap-2">
              <RefreshCw className="w-4 h-4 text-blue-600" /> Catálogo Oficial no Banco de Dados ({products.length} ativos)
            </div>
            <p className="text-xs text-slate-500">Os produtos são carregados diretamente do banco de dados da aplicação e cacheados no dispositivo para uso offline.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                clearAllSearchAndCatalogCache();
                setCatalogActionError('');
                toast('ok', 'Cache local do catálogo limpo com sucesso!');
                void loadConfig();
              }}
              className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold"
            >
              Limpar Cache Local
            </button>
            <button
              type="button"
              disabled={catalogActionLoading}
              onClick={async () => {
                setCatalogActionLoading(true);
                setCatalogActionError('');
                try {
                  const list = await loadProductsWithDeviceCache(true);
                  setProducts(list);
                  toast('ok', `Catálogo atualizado do banco de dados (${list.length} produtos ativos).`);
                } catch (err: any) {
                  setCatalogActionError(err.message || 'Erro ao atualizar catálogo do banco.');
                } finally {
                  setCatalogActionLoading(false);
                }
              }}
              className="px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold disabled:opacity-60"
            >
              {catalogActionLoading ? 'Atualizando...' : 'Atualizar Catálogo do Banco'}
            </button>
            <button
              type="button"
              disabled={catalogActionLoading}
              onClick={async () => {
                setCatalogActionLoading(true);
                setCatalogActionError('');
                try {
                  const res = await pullPepsicoFromOpenFoodFacts();
                  toast('ok', `Catálogo PepsiCo importado via Open Food Facts! ${res.products.length} produtos (${res.inserted} novos, ${res.updated} atualizados).`);
                  void loadConfig();
                } catch (err: any) {
                  setCatalogActionError(err.message || 'Erro ao importar catálogo PepsiCo.');
                } finally {
                  setCatalogActionLoading(false);
                }
              }}
              className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold disabled:opacity-60"
            >
              {catalogActionLoading ? 'Importando...' : 'Importar PepsiCo (Open Food Facts)'}
            </button>
          </div>
        </div>

        {catalogActionError && <div className="p-3 rounded-xl bg-red-50 text-red-700 text-xs font-medium">{catalogActionError}</div>}
      </div>

      {/* Brands & Products */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-white p-5 rounded-2xl border border-slate-200 space-y-3">
          <div className="font-bold text-sm text-slate-800 flex items-center gap-2"><Tags className="w-4 h-4 text-blue-600" /> Marcas Cadastradas</div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await apiFetch('/brands', { method: 'POST', body: JSON.stringify(newBrand) });
                setNewBrand({ name: '', is_own: true });
                toast('ok', 'Marca cadastrada com sucesso!');
                void loadConfig();
              } catch (err: any) {
                toast('err', err.message || 'Erro ao cadastrar marca.');
              }
            }}
            className="flex gap-2"
          >
            <input required placeholder="Nome da marca" value={newBrand.name} onChange={(e) => setNewBrand({ ...newBrand, name: e.target.value })} className="flex-1 px-3 py-2 border rounded-xl text-xs" />
            <select value={newBrand.is_own ? '1' : '0'} onChange={(e) => setNewBrand({ ...newBrand, is_own: e.target.value === '1' })} className="px-2 py-2 border rounded-xl text-xs">
              <option value="1">Própria</option>
              <option value="0">Concorrente</option>
            </select>
            <button type="submit" className="px-3 py-2 bg-blue-600 text-white rounded-xl text-xs font-bold">+</button>
          </form>
          <div className="flex flex-wrap gap-2">
            {brands.map((b) => (
              <span key={b.id} className={`px-3 py-1 rounded-full text-xs font-bold ${b.is_own ? 'bg-blue-50 text-blue-700' : 'bg-amber-50 text-amber-700'}`}>
                {b.name} ({b.is_own ? 'Própria' : 'Concorrente'})
              </span>
            ))}
          </div>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-slate-200 space-y-3">
          <div className="font-bold text-sm text-slate-800 flex items-center gap-2"><Package className="w-4 h-4 text-emerald-600" /> Novo Produto (Catálogo)</div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await apiFetch('/products', {
                  method: 'POST',
                  body: JSON.stringify({
                    ...newProd,
                    brand_id: newProd.brand_id ? Number(newProd.brand_id) : null,
                    system_price: Number(newProd.system_price || 0),
                  }),
                });
                setNewProd((prev) => ({ sku: '', ean: '', name: '', weight: '', brand_id: prev.brand_id, category: 'SNACKS & SALGADINHOS', system_price: '' }));
                toast('ok', 'Produto cadastrado no catálogo!');
                void loadConfig();
              } catch (err: any) {
                toast('err', err.message || 'Erro ao cadastrar produto.');
              }
            }}
            className="grid grid-cols-2 gap-2"
          >
            <input required placeholder="SKU" value={newProd.sku} onChange={(e) => setNewProd({ ...newProd, sku: e.target.value })} className="px-3 py-2 border rounded-xl text-xs" />
            <div className="flex gap-1.5">
              <input required placeholder="EAN / Cód. Barras" inputMode="numeric" value={newProd.ean} onChange={(e) => setNewProd({ ...newProd, ean: e.target.value.replace(/\D/g, '') })} className="min-w-0 flex-1 px-3 py-2 border rounded-xl text-xs" />
              <button type="button" onClick={() => setProductEanScannerOpen(true)} className="px-3 py-2 rounded-xl bg-slate-900 text-white hover:bg-slate-800" title="Ler EAN pela câmera" aria-label="Ler EAN pela câmera">
                <Barcode className="w-4 h-4" />
              </button>
            </div>
            <input required placeholder="Nome do Produto" value={newProd.name} onChange={(e) => setNewProd({ ...newProd, name: e.target.value })} className="col-span-2 px-3 py-2 border rounded-xl text-xs" />
            <input placeholder="Gramatura (ex: 140 g, 350 ml, 1,5 L)" value={newProd.weight} onChange={(e) => setNewProd({ ...newProd, weight: e.target.value })} className="px-3 py-2 border rounded-xl text-xs" />
            <select value={newProd.brand_id} onChange={(e) => setNewProd({ ...newProd, brand_id: e.target.value })} className="px-3 py-2 border rounded-xl text-xs bg-white">
              <option value="">Sem marca</option>
              {brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
            <input required placeholder="Categoria" value={newProd.category} onChange={(e) => setNewProd({ ...newProd, category: e.target.value })} className="px-3 py-2 border rounded-xl text-xs" />
            <input type="number" step="0.01" placeholder="Preço Sistema" value={newProd.system_price} onChange={(e) => setNewProd({ ...newProd, system_price: e.target.value })} className="px-3 py-2 border rounded-xl text-xs" />
            <button type="submit" className="col-span-2 py-2 bg-emerald-600 text-white rounded-xl text-xs font-bold">Cadastrar Produto ({products.length} ativos)</button>
          </form>
        </div>
      </div>

      {/* Admin Users */}
      {user?.role === 'admin' && (
        <div className="bg-white p-5 rounded-2xl border border-slate-200 space-y-4">
          <div className="font-bold text-sm text-slate-800 flex items-center gap-2"><Users className="w-4 h-4 text-indigo-600" /> Gestão de Usuários & Perfis</div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await apiFetch('/auth/users', { method: 'POST', body: JSON.stringify(newUser) });
                setNewUser({ name: '', email: '', password: '', role: 'promotor', region: 'Centro' });
                toast('ok', 'Usuário criado com sucesso!');
                void loadConfig();
              } catch (err: any) {
                toast('err', err.message || 'Erro ao criar usuário.');
              }
            }}
            className="grid grid-cols-1 sm:grid-cols-5 gap-2"
          >
            <input required placeholder="Nome" value={newUser.name} onChange={(e) => setNewUser({ ...newUser, name: e.target.value })} className="px-3 py-2 border rounded-xl text-xs" />
            <input required type="email" placeholder="E-mail" value={newUser.email} onChange={(e) => setNewUser({ ...newUser, email: e.target.value })} className="px-3 py-2 border rounded-xl text-xs" />
            <input required type="password" placeholder="Senha" value={newUser.password} onChange={(e) => setNewUser({ ...newUser, password: e.target.value })} className="px-3 py-2 border rounded-xl text-xs" />
            <select value={newUser.role} onChange={(e) => setNewUser({ ...newUser, role: e.target.value })} className="px-3 py-2 border rounded-xl text-xs">
              <option value="promotor">Promotor</option>
              <option value="supervisor">Supervisor</option>
              <option value="admin">Administrador</option>
            </select>
            <button type="submit" className="px-3 py-2 bg-indigo-600 text-white rounded-xl text-xs font-bold">Adicionar</button>
          </form>
          <div className="divide-y text-xs">
            {users.map((u) => {
              const isSelf = u.id === user?.id;
              const isActive = Boolean(u.active);
              return (
                <div key={u.id} className="py-2.5 flex flex-col gap-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-bold text-slate-900">{u.name}</span>{' '}
                      <span className="text-slate-500">({u.email})</span>
                      {u.region ? <span className="text-slate-400"> — {u.region}</span> : null}
                      {!isActive && (
                        <span className="ml-2 px-2 py-0.5 rounded-full bg-red-100 text-red-700 font-bold text-[10px]">
                          INATIVO
                        </span>
                      )}
                      {isSelf && (
                        <span className="ml-2 px-2 py-0.5 rounded-full bg-blue-100 text-blue-700 font-bold text-[10px]">
                          VOCÊ
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <select
                        value={u.role}
                        disabled={isSelf || updatingUserId === u.id}
                        onChange={async (e) => {
                          const nextRole = e.target.value;
                          setUpdatingUserId(u.id);
                          try {
                            await apiFetch(`/auth/users/${u.id}`, {
                              method: 'PATCH',
                              body: JSON.stringify({ role: nextRole }),
                            });
                            toast('ok', `Perfil de ${u.name} alterado para ${nextRole}.`);
                            void loadConfig();
                          } catch (err: any) {
                            toast('err', err.message || 'Erro ao alterar perfil.');
                          } finally {
                            setUpdatingUserId(null);
                          }
                        }}
                        className="px-2 py-1 border rounded-lg bg-white font-bold uppercase text-[11px] disabled:opacity-60"
                        aria-label={`Perfil de ${u.name}`}
                      >
                        <option value="promotor">Promotor</option>
                        <option value="supervisor">Supervisor</option>
                        <option value="admin">Admin</option>
                      </select>
                      <button
                        type="button"
                        disabled={isSelf || updatingUserId === u.id}
                        onClick={async () => {
                          setUpdatingUserId(u.id);
                          try {
                            await apiFetch(`/auth/users/${u.id}`, {
                              method: 'PATCH',
                              body: JSON.stringify({ active: !isActive }),
                            });
                            toast('ok', `${u.name} ${isActive ? 'desativado' : 'ativado'}.`);
                            void loadConfig();
                          } catch (err: any) {
                            toast('err', err.message || 'Erro ao alterar status.');
                          } finally {
                            setUpdatingUserId(null);
                          }
                        }}
                        className={`px-2.5 py-1 rounded-lg font-bold disabled:opacity-50 ${
                          isActive
                            ? 'bg-amber-50 hover:bg-amber-100 text-amber-800'
                            : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700'
                        }`}
                      >
                        {isActive ? 'Desativar' : 'Ativar'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setResetPassUserId(resetPassUserId === u.id ? null : u.id);
                          setResetPassValue('');
                        }}
                        className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold"
                      >
                        Redefinir senha
                      </button>
                    </div>
                  </div>
                  {resetPassUserId === u.id && (
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        if (resetPassValue.length < 6) {
                          toast('err', 'A senha deve ter no mínimo 6 caracteres.');
                          return;
                        }
                        setUpdatingUserId(u.id);
                        try {
                          await apiFetch(`/auth/users/${u.id}`, {
                            method: 'PATCH',
                            body: JSON.stringify({ password: resetPassValue }),
                          });
                          setResetPassUserId(null);
                          setResetPassValue('');
                          toast('ok', `Senha de ${u.name} redefinida com sucesso!`);
                        } catch (err: any) {
                          toast('err', err.message || 'Erro ao redefinir senha.');
                        } finally {
                          setUpdatingUserId(null);
                        }
                      }}
                      className="flex flex-wrap gap-2 pl-2"
                    >
                      <input
                        required
                        minLength={6}
                        type="password"
                        placeholder="Nova senha (mín. 6 caracteres)"
                        value={resetPassValue}
                        onChange={(e) => setResetPassValue(e.target.value)}
                        className="flex-1 min-w-[180px] px-2.5 py-1.5 border rounded-lg text-xs"
                      />
                      <button
                        type="submit"
                        disabled={updatingUserId === u.id}
                        className="px-3 py-1.5 bg-indigo-600 text-white rounded-lg font-bold disabled:opacity-60"
                      >
                        Salvar senha
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setResetPassUserId(null);
                          setResetPassValue('');
                        }}
                        className="px-2.5 py-1.5 bg-slate-100 text-slate-600 rounded-lg font-bold"
                      >
                        Cancelar
                      </button>
                    </form>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Audit Logs */}
      {(user?.role === 'admin' || user?.role === 'supervisor') && (
        <div className="bg-white p-5 rounded-2xl border border-slate-200 space-y-3">
          <div className="font-bold text-sm text-slate-800 flex items-center gap-2"><Shield className="w-4 h-4 text-slate-600" /> Histórico de Alterações (Auditoria)</div>
          <div className="max-h-60 overflow-y-auto divide-y text-xs">
            {logs.map((l) => (
              <div key={l.id} className="py-2 flex justify-between gap-2">
                <span><b>{l.user_name}</b> • {l.action} em <i>{l.entity}</i>: {l.details}</span>
                <span className="text-slate-400 shrink-0">{l.created_at}</span>
              </div>
            ))}
          </div>
        </div>
      )}
       <BarcodeScannerModal
        open={productEanScannerOpen}
        onClose={() => setProductEanScannerOpen(false)}
        onDetected={(ean) => {
          setNewProd((prev) => ({ ...prev, ean }));
          toast('ok', `EAN lido: ${ean}`);
          return { ok: true, label: 'EAN preenchido no cadastro' };
        }}
        title="Ler EAN para Cadastrar Produto"
      />
    </div>
  );
};
import React, { useEffect, useState } from 'react';
import { X, Copy, Check, ExternalLink, FolderOpen, Share2 } from 'lucide-react';
import { apiFetch } from '../services/api';
import { useToast } from '../context/ToastContext';

interface StorePhotoShareModalProps {
  store: { id: number; name: string } | null;
  onClose: () => void;
}

const PERIOD_OPTIONS = [
  { label: 'Todas as fotos', value: '' },
  { label: 'Hoje', value: '1' },
  { label: 'Últimos 7 dias', value: '7' },
  { label: 'Últimos 30 dias', value: '30' },
] as const;

export const StorePhotoShareModal: React.FC<StorePhotoShareModalProps> = ({ store, onClose }) => {
  const { toast } = useToast();
  const [days, setDays] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [linkData, setLinkData] = useState<{
    store_name: string;
    folder: string;
    path: string;
  } | null>(null);

  useEffect(() => {
    if (!store) return;
    let active = true;
    setLoading(true);
    setCopied(false);
    const qs = days ? `?days=${encodeURIComponent(days)}` : '';
    apiFetch<{ store_name: string; folder: string; path: string }>(`/stores/${store.id}/gallery-link${qs}`)
      .then((res) => {
        if (active) setLinkData(res);
      })
      .catch((err: any) => {
        if (active) toast('err', err.message || 'Erro ao gerar link da pasta de fotos.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [store, days, toast]);

  if (!store) return null;

  const fullUrl = linkData ? `${window.location.origin}${linkData.path}` : '';

  const handleCopy = async () => {
    if (!fullUrl) return;
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopied(true);
      toast('ok', 'Link da pasta de fotos copiado!');
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      toast('err', 'Não foi possível copiar automaticamente. Selecione o link acima.');
    }
  };

  const whatsappUrl = fullUrl
    ? `https://wa.me/?text=${encodeURIComponent(
        `Olá! Segue o link da pasta com as fotos em HD de *${store.name}*:\n${fullUrl}`
      )}`
    : '#';

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-3xl w-full max-w-lg shadow-2xl border border-slate-200 overflow-hidden animate-fade-in-up"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-gradient-to-r from-slate-950 to-blue-900 text-white p-5 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-blue-300 mb-1">
              <FolderOpen className="w-3.5 h-3.5" /> Pasta Compartilhável de Fotos HD
            </div>
            <h3 className="font-display font-extrabold text-base truncate">{store.name}</h3>
            <p className="text-xs text-slate-300 mt-0.5">
              Acesso direto sem login, exclusivo para as fotos desta loja.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white shrink-0"
            aria-label="Fechar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="space-y-1.5">
            <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
              Período exibido ao abrir o link
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              {PERIOD_OPTIONS.map((opt) => (
                <button
                  key={opt.value || 'all'}
                  type="button"
                  onClick={() => setDays(opt.value)}
                  className={`px-2.5 py-2 rounded-xl text-xs font-bold transition ${
                    days === opt.value
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
              Link permanente da pasta
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                readOnly
                value={loading ? 'Gerando link...' : fullUrl}
                onFocus={(e) => e.target.select()}
                className="flex-1 px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono text-slate-700"
              />
              <button
                type="button"
                disabled={!fullUrl || loading}
                onClick={() => void handleCopy()}
                className="px-3.5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shrink-0 disabled:opacity-50"
              >
                {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                {copied ? 'Copiado' : 'Copiar'}
              </button>
            </div>
            {linkData?.folder && (
              <div className="text-[11px] text-slate-500">
                Pasta no Cloudflare R2: <code className="font-mono text-slate-700">{linkData.folder}</code>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-slate-100">
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={`py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold flex items-center justify-center gap-2 transition ${
                !fullUrl ? 'pointer-events-none opacity-50' : ''
              }`}
            >
              <Share2 className="w-4 h-4" /> Enviar no WhatsApp
            </a>
            <a
              href={fullUrl || '#'}
              target="_blank"
              rel="noopener noreferrer"
              className={`py-2.5 px-4 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-xs font-extrabold flex items-center justify-center gap-2 transition ${
                !fullUrl ? 'pointer-events-none opacity-50' : ''
              }`}
            >
              <ExternalLink className="w-4 h-4" /> Abrir Galeria
            </a>
          </div>
        </div>
      </div>
    </div>
  );
};

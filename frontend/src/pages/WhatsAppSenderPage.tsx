import React, { useState } from 'react';
import { apiFetch } from '../services/api';
import { MessageCircle, RefreshCw, Send, ImagePlus, Smartphone, Users, CheckCircle2, AlertCircle, Loader2 } from 'lucide-react';

type Group = { id: string; subject: string; size: number | null };
type Status = { configured: boolean; state: string; message?: string };
type ConnectResult = { connected: boolean; pairingCode?: string | null; pairingBase64?: string | null };

export const WhatsAppSenderPage: React.FC = () => {
  const [status, setStatus] = useState<Status | null>(null);
  const [groups, setGroups] = useState<Group[]>([]);
  const [groupId, setGroupId] = useState('');
  const [message, setMessage] = useState('');
  const [photos, setPhotos] = useState<File[]>([]);
  const [qr, setQr] = useState('');
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [accessToken, setAccessToken] = useState('');
  const senderHeaders = { 'X-WhatsApp-Sender-Token': accessToken };

  const loadStatus = async () => {
    try {
      const data = await apiFetch<Status>('/whatsapp/status', { headers: senderHeaders });
      setStatus(data);
      if (data.state === 'open' || data.state === 'connected') await loadGroups();
    } catch (e) {
      setStatus({ configured: false, state: 'error', message: e instanceof Error ? e.message : 'Falha ao consultar conexão.' });
    }
  };
  const loadGroups = async () => {
    try {
      const data = await apiFetch<Group[]>('/whatsapp/groups', { headers: senderHeaders });
      setGroups(data);
      if (groupId && !data.some((g) => g.id === groupId)) setGroupId('');
    } catch (e) {
      setNotice({ ok: false, text: e instanceof Error ? e.message : 'Não foi possível carregar os grupos.' });
    }
  };


  const connect = async () => {
    setLoading(true); setNotice(null); setQr('');
    try {
      const result = await apiFetch<ConnectResult>('/whatsapp/connect', { method: 'POST', body: JSON.stringify({}), headers: senderHeaders });
      if (result.pairingBase64) setQr(result.pairingBase64.startsWith('data:') ? result.pairingBase64 : `data:image/png;base64,${result.pairingBase64}`);
      setNotice({ ok: true, text: result.pairingCode ? `Código de pareamento: ${result.pairingCode}` : 'Solicitação de conexão enviada. Escaneie o QR Code se ele aparecer.' });
      await loadStatus();
    } catch (e) {
      setNotice({ ok: false, text: e instanceof Error ? e.message : 'Falha ao iniciar conexão.' });
    } finally { setLoading(false); }
  };

  const onFiles = (event: React.ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(event.target.files || []);
    if (selected.length > 5) { setNotice({ ok: false, text: 'Selecione no máximo 5 imagens.' }); return; }
    if (selected.some((f) => !['image/jpeg', 'image/png', 'image/webp'].includes(f.type) || f.size > 8 * 1024 * 1024)) {
      setNotice({ ok: false, text: 'Use JPG, PNG ou WEBP de até 8 MB cada.' }); return;
    }
    setPhotos(selected);
  };

  const send = async () => {
    if (!groupId || (!message.trim() && photos.length === 0)) return;
    const group = groups.find((g) => g.id === groupId);
    const description = group?.subject || 'grupo selecionado';
    if (!window.confirm(`Enviar mensagem/fotos para "${description}" agora?`)) return;
    setSending(true); setNotice(null);
    try {
      const body = new FormData();
      body.append('groupId', groupId);
      body.append('text', message);
      photos.forEach((photo) => body.append('photos', photo));
      const result = await apiFetch<{ success: boolean; sent: number; message: string }>('/whatsapp/send', { method: 'POST', body, headers: senderHeaders });
      setNotice({ ok: true, text: `Enviado! ${result.sent} item(ns) encaminhado(s) ao grupo.` });
      setMessage(''); setPhotos([]);
      const input = document.getElementById('whatsapp-photos') as HTMLInputElement | null;
      if (input) input.value = '';
    } catch (e) {
      setNotice({ ok: false, text: e instanceof Error ? e.message : 'Falha no envio.' });
    } finally { setSending(false); }
  };

  const connected = status?.state === 'open' || status?.state === 'connected';
  return (
    <div className="max-w-5xl mx-auto space-y-5 pb-10">
      <div className="rounded-3xl bg-gradient-to-br from-slate-950 via-slate-900 to-emerald-950 p-5 sm:p-7 text-white shadow-xl">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-2xl bg-emerald-500/20 flex items-center justify-center"><MessageCircle className="w-6 h-6 text-emerald-300" /></div>
          <div className="min-w-0 flex-1">
            <p className="text-xs uppercase tracking-[.18em] text-emerald-300 font-bold">Central de comunicação</p>
            <h1 className="text-2xl sm:text-3xl font-black tracking-tight">WhatsApp Sender</h1>
          </div>
          <span className={`text-xs font-bold px-3 py-1.5 rounded-full ${connected ? 'bg-emerald-400/15 text-emerald-200' : 'bg-amber-400/15 text-amber-200'}`}>{connected ? 'Conectado' : 'Desconectado'}</span>
        </div>
        <p className="text-sm text-slate-300 mt-4 max-w-2xl">Envie comunicados e fotos manualmente para grupos dos quais sua conta participa. Revise o conteúdo antes de confirmar cada envio.</p>
      </div>

      {notice && <div className={`rounded-2xl border p-4 flex items-start gap-3 text-sm ${notice.ok ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-red-50 border-red-200 text-red-700'}`}>
        {notice.ok ? <CheckCircle2 className="w-5 h-5 shrink-0" /> : <AlertCircle className="w-5 h-5 shrink-0" />}<span className="whitespace-pre-wrap">{notice.text}</span>
      </div>}

      <section className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-2">
        <label htmlFor="whatsapp-access-token" className="block text-sm font-extrabold text-slate-900">Chave de acesso do módulo</label>
        <p className="text-xs text-slate-500">Informe o valor de WHATSAPP_SENDER_TOKEN configurado nas variáveis do backend. A chave fica somente nesta tela e não é salva no navegador.</p>
        <input id="whatsapp-access-token" type="password" autoComplete="off" value={accessToken} onChange={(e) => setAccessToken(e.target.value)} placeholder="Cole o token de acesso" className="w-full rounded-xl border border-slate-200 p-3 text-sm" />
        <button onClick={() => void loadStatus()} disabled={!accessToken.trim()} className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-bold text-white disabled:opacity-40">Validar acesso e consultar conexão</button>
      </section>

      <section className="grid md:grid-cols-2 gap-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-3">
          <div className="flex items-center gap-2"><Smartphone className="w-5 h-5 text-emerald-600" /><h2 className="font-extrabold text-slate-900">Conexão do aparelho</h2></div>
          <p className="text-sm text-slate-500">Conecte uma sessão WhatsApp à instância configurada no servidor.</p>
          <div className="text-xs rounded-xl bg-slate-50 p-3 text-slate-600">Estado: <strong>{status?.state || 'consultando...'}</strong></div>
          {qr && <div className="flex justify-center rounded-xl bg-white p-3 border"><img src={qr} alt="QR Code de conexão do WhatsApp" className="w-52 h-52 object-contain" /></div>}
          <div className="flex flex-wrap gap-2">
            <button onClick={connect} disabled={loading || !status?.configured || !accessToken.trim()} className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold text-sm px-4 py-2.5"><Smartphone className="w-4 h-4" />{loading ? 'Aguarde...' : 'Conectar / gerar QR'}</button>
            <button onClick={() => void loadStatus()} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50"><RefreshCw className="w-4 h-4" />Atualizar</button>
          </div>
          {!status?.configured && <p className="text-xs text-amber-700">A integração ainda não está configurada no servidor. Adicione as variáveis EVOLUTION_API_URL e EVOLUTION_API_KEY.</p>}
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-3">
          <div className="flex items-center gap-2"><Users className="w-5 h-5 text-blue-600" /><h2 className="font-extrabold text-slate-900">Grupos disponíveis</h2></div>
          <p className="text-sm text-slate-500">Lista de grupos associados à conta conectada.</p>
          <select value={groupId} onChange={(e) => setGroupId(e.target.value)} disabled={!connected || !accessToken.trim()} className="w-full rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-800 disabled:bg-slate-50">
            <option value="">Selecione um grupo...</option>
            {groups.map((group) => <option key={group.id} value={group.id}>{group.subject}{group.size ? ` · ${group.size} participantes` : ''}</option>)}
          </select>
          <button onClick={() => void loadGroups()} disabled={!connected} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"><RefreshCw className="w-4 h-4" />Atualizar grupos</button>
          <p className="text-xs text-slate-400">{groups.length} grupo(s) encontrado(s). Apenas grupos existentes são exibidos.</p>
        </div>
      </section>

      <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 shadow-sm space-y-4">
        <div><h2 className="font-extrabold text-lg text-slate-900">Nova mensagem</h2><p className="text-sm text-slate-500">O envio só acontece depois da sua confirmação.</p></div>
        <textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={5} maxLength={4000} placeholder="Escreva o comunicado para o grupo..." className="w-full rounded-xl border border-slate-200 p-3 text-sm text-slate-800 outline-none focus:ring-2 focus:ring-emerald-500 resize-y" />
        <label htmlFor="whatsapp-photos" className="flex flex-col sm:flex-row sm:items-center gap-3 rounded-xl border-2 border-dashed border-slate-200 p-4 cursor-pointer hover:border-emerald-400 hover:bg-emerald-50/40">
          <span className="w-11 h-11 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center"><ImagePlus className="w-5 h-5" /></span>
          <span className="flex-1"><strong className="block text-sm text-slate-800">Anexar fotos</strong><span className="text-xs text-slate-500">Até 5 imagens JPG, PNG ou WEBP · 8 MB cada</span></span>
          <span className="text-sm font-bold text-emerald-700">Escolher arquivos</span>
          <input id="whatsapp-photos" type="file" accept="image/jpeg,image/png,image/webp" multiple className="hidden" onChange={onFiles} />
        </label>
        {photos.length > 0 && <div className="flex flex-wrap gap-2">{photos.map((file) => <span key={file.name + file.size} className="rounded-lg bg-slate-100 px-3 py-2 text-xs text-slate-700">{file.name}</span>)}</div>}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-t border-slate-100 pt-4">
          <p className="text-xs text-slate-400">Use somente para comunicação legítima com participantes do grupo.</p>
          <button onClick={send} disabled={!accessToken.trim() || !connected || !groupId || (!message.trim() && photos.length === 0) || sending} className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed px-5 py-3 text-sm font-extrabold text-white shadow-lg shadow-emerald-600/15">
            {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}{sending ? 'Enviando...' : 'Revisar e enviar'}
          </button>
        </div>
      </section>
      <p className="text-xs text-slate-400 leading-relaxed">Integração comunitária não oficial. A estabilidade depende da sessão e do provedor de hospedagem; use respeitando os termos do WhatsApp e as regras do grupo.</p>
    </div>
  );
};

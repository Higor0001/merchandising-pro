const crypto = require('node:crypto');
const express = require('express');
const { col } = require('../db/database');
const { authenticate, getJwtSecret } = require('../middleware/auth');
const { slugifyStoreFolder, listStorePhotosFromS3, getS3Config } = require('../middleware/upload');

const apiRouter = express.Router();
const publicRouter = express.Router();

const STAGE_LABELS = {
  SELFIE_ENTRADA: 'Selfie Entrada',
  INICIAL: 'Foto Inicial (Antes)',
  COMPLEMENTAR: 'Foto Complementar',
  FINAL: 'Foto Final (Depois)',
};

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatBrazilDate(isoStr) {
  if (!isoStr) return '';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return String(isoStr);
  return d.toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function signGalleryToken(storeId, expTimestamp = null) {
  const scope = expTimestamp ? `gallery:${Number(storeId)}:${Number(expTimestamp)}` : `gallery:${Number(storeId)}:permanent`;
  return crypto.createHmac('sha256', getJwtSecret()).update(scope).digest('base64url').slice(0, 24);
}

function verifyGalleryToken(storeId, token, expTimestamp = null) {
  if (!token || typeof token !== 'string') return false;
  if (expTimestamp !== null && expTimestamp !== undefined && expTimestamp !== '') {
    const expNum = Number(expTimestamp);
    if (!Number.isFinite(expNum) || Date.now() > expNum) return false;
  }
  const expected = signGalleryToken(storeId, expTimestamp ? Number(expTimestamp) : null);
  const a = Buffer.from(token);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function buildGalleryPath(store, { days = null, exp = null } = {}) {
  const slug = slugifyStoreFolder(store.name);
  const token = signGalleryToken(store.id, exp);
  const params = new URLSearchParams();
  params.set('sid', String(store.id));
  params.set('token', token);
  if (exp) params.set('exp', String(exp));
  if (days && Number(days) > 0) params.set('days', String(Number(days)));
  return {
    slug,
    token,
    path: `/galeria/${slug}?${params.toString()}`,
  };
}

// Endpoint autenticado para gerar/copiar o link compartilhável da pasta de fotos de uma loja
apiRouter.get('/stores/:id/gallery-link', authenticate, async (req, res, next) => {
  try {
    const sid = Number(req.params.id);
    if (!Number.isInteger(sid) || sid <= 0) {
      return res.status(400).json({ error: 'ID da loja inválido.' });
    }
    const store = await (await col('stores')).findOne({ id: sid }, { projection: { _id: 0 } });
    if (!store) return res.status(404).json({ error: 'Loja não encontrada.' });

    const daysParam = req.query.days ? Number(req.query.days) : null;
    const expiresDays = req.query.expires_days ? Number(req.query.expires_days) : null;
    const exp = expiresDays && Number.isFinite(expiresDays) && expiresDays > 0
      ? Date.now() + Math.round(expiresDays * 86400000)
      : null;

    const { slug, token, path: galleryPath } = buildGalleryPath(store, {
      days: daysParam && Number.isFinite(daysParam) && daysParam > 0 ? daysParam : null,
      exp,
    });
    const cfg = getS3Config();
    const folder = [cfg.prefix, slug].filter(Boolean).join('/') + '/';

    res.json({
      store_id: store.id,
      store_name: store.name,
      store_slug: slug,
      folder,
      token,
      exp,
      path: galleryPath,
    });
  } catch (err) {
    next(err);
  }
});

async function collectStorePhotos(store, daysFilter = null) {
  const sid = Number(store.id);
  const cutoffMs = daysFilter && daysFilter > 0 ? Date.now() - daysFilter * 86400000 : null;

  const [s3Photos, evidences, displays, prices, occurrences, campaigns, aiAnalyses] = await Promise.all([
    listStorePhotosFromS3(store.name),
    (await col('visit_evidences'))
      .find({ store_id: sid, is_active: { $ne: 0 }, photo_url: { $exists: true, $ne: '' } }, { projection: { _id: 0 } })
      .sort({ captured_at: -1, id: -1 })
      .limit(400)
      .toArray(),
    (await col('displays_exposures'))
      .find({ store_id: sid }, { projection: { _id: 0 } })
      .sort({ created_at: -1, id: -1 })
      .limit(150)
      .toArray(),
    (await col('price_checks'))
      .find({ store_id: sid, photo_url: { $exists: true, $ne: '' } }, { projection: { _id: 0 } })
      .sort({ created_at: -1, id: -1 })
      .limit(150)
      .toArray(),
    (await col('occurrences'))
      .find({ store_id: sid, photo_url: { $exists: true, $ne: '' } }, { projection: { _id: 0 } })
      .sort({ created_at: -1, id: -1 })
      .limit(150)
      .toArray(),
    (await col('campaign_executions'))
      .find({ store_id: sid, photo_url: { $exists: true, $ne: '' } }, { projection: { _id: 0 } })
      .sort({ executed_at: -1, id: -1 })
      .limit(150)
      .toArray(),
    (await col('ai_analyses'))
      .find({ store_id: sid, image_url: { $exists: true, $ne: '' } }, { projection: { _id: 0 } })
      .sort({ created_at: -1, id: -1 })
      .limit(150)
      .toArray(),
  ]);

  const byUrl = new Map();

  const addItem = ({ url, label, stage, caption, capturedAt }) => {
    const cleanUrl = String(url || '').trim();
    if (!cleanUrl || byUrl.has(cleanUrl)) return;
    byUrl.set(cleanUrl, {
      url: cleanUrl,
      label: label || 'Foto de Auditoria',
      stage: stage || '',
      caption: caption || '',
      capturedAt: capturedAt || '',
    });
  };

  for (const ev of evidences) {
    addItem({
      url: ev.photo_url,
      label: ev.area || 'Evidência de Visita',
      stage: STAGE_LABELS[ev.stage] || ev.stage || 'Visita',
      caption: ev.caption || '',
      capturedAt: ev.captured_at || '',
    });
  }
  for (const d of displays) {
    if (d.photo_before) {
      addItem({
        url: d.photo_before,
        label: d.exposure_type || d.category || 'Exposição',
        stage: 'Antes',
        caption: d.notes || '',
        capturedAt: d.created_at || '',
      });
    }
    if (d.photo_after) {
      addItem({
        url: d.photo_after,
        label: d.exposure_type || d.category || 'Exposição',
        stage: 'Depois',
        caption: d.notes || '',
        capturedAt: d.created_at || '',
      });
    }
  }
  for (const p of prices) {
    addItem({
      url: p.photo_url,
      label: 'Precificação',
      stage: 'Preço',
      caption: p.notes || '',
      capturedAt: p.created_at || '',
    });
  }
  for (const o of occurrences) {
    addItem({
      url: o.photo_url,
      label: o.type || 'Ocorrência',
      stage: 'Ocorrência',
      caption: o.description || '',
      capturedAt: o.created_at || '',
    });
  }
  for (const c of campaigns) {
    addItem({
      url: c.photo_url,
      label: 'Campanha',
      stage: 'Campanha',
      caption: c.notes || '',
      capturedAt: c.executed_at || '',
    });
  }
  for (const a of aiAnalyses) {
    addItem({
      url: a.image_url,
      label: a.area || 'Auditoria IA',
      stage: 'Auditoria IA',
      caption: '',
      capturedAt: a.created_at || '',
    });
  }

  // Inclui também qualquer imagem presente diretamente na pasta R2 do supermercado
  for (const obj of s3Photos) {
    if (!byUrl.has(obj.url)) {
      addItem({
        url: obj.url,
        label: obj.filename,
        stage: 'Pasta R2',
        caption: '',
        capturedAt: obj.lastModified || '',
      });
    }
  }

  let list = Array.from(byUrl.values());
  if (cutoffMs) {
    list = list.filter((item) => {
      if (!item.capturedAt) return true;
      const ts = Date.parse(item.capturedAt);
      return Number.isNaN(ts) || ts >= cutoffMs;
    });
  }

  list.sort((a, b) => String(b.capturedAt || '').localeCompare(String(a.capturedAt || '')));
  return list;
}

function renderGalleryHtml({ store, slug, folder, photos, days, baseQuery }) {
  const filterLinks = [
    { label: 'Todas', value: '' },
    { label: 'Hoje', value: '1' },
    { label: '7 dias', value: '7' },
    { label: '30 dias', value: '30' },
  ]
    .map((opt) => {
      const params = new URLSearchParams(baseQuery);
      if (opt.value) params.set('days', opt.value);
      else params.delete('days');
      const active = String(days || '') === opt.value;
      return `<a href="/galeria/${encodeURIComponent(slug)}?${params.toString()}" class="pill${active ? ' active' : ''}">${opt.label}</a>`;
    })
    .join('');

  const cardsHtml =
    photos.length === 0
      ? `<div class="empty">
          <div class="empty-title">Nenhuma foto encontrada neste período</div>
          <p>Assim que novas fotos forem enviadas para <strong>${escapeHtml(store.name)}</strong>, elas aparecerão automaticamente aqui.</p>
        </div>`
      : `<div class="grid">
          ${photos
            .map((p, idx) => {
              const dateText = formatBrazilDate(p.capturedAt);
              const safeUrl = escapeHtml(p.url);
              const meta = [p.stage, dateText].filter(Boolean).join(' • ');
              return `<article class="card">
                <button type="button" class="thumb-btn" data-index="${idx}" aria-label="Abrir foto ${idx + 1} em tela cheia">
                  <img src="${safeUrl}" alt="${escapeHtml(p.label)}" loading="lazy" decoding="async" />
                  ${p.stage ? `<span class="badge">${escapeHtml(p.stage)}</span>` : ''}
                </button>
                <div class="card-body">
                  <div class="card-title">${escapeHtml(p.label)}</div>
                  ${meta ? `<div class="card-meta">${escapeHtml(meta)}</div>` : ''}
                  ${p.caption ? `<div class="card-caption">${escapeHtml(p.caption)}</div>` : ''}
                  <div class="card-actions no-print">
                    <button type="button" class="btn-sm" data-index="${idx}">Ver HD</button>
                    <a class="btn-sm btn-primary" href="${safeUrl}" download target="_blank" rel="noopener">Baixar</a>
                  </div>
                </div>
              </article>`;
            })
            .join('')}
        </div>`;

  const photosJson = JSON.stringify(
    photos.map((p) => ({
      url: p.url,
      label: p.label,
      stage: p.stage,
      caption: p.caption,
      date: formatBrazilDate(p.capturedAt),
    }))
  ).replace(/</g, '\\u003c');

  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Fotos — ${escapeHtml(store.name)} | Merchandising Pro</title>
  <style>
    *{box-sizing:border-box}
    body{margin:0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;background:#f1f5f9;color:#0f172a}
    .topbar{background:linear-gradient(135deg,#0f172a 0%,#1e3a8a 100%);color:#fff;padding:20px 16px}
    .wrap{max-width:1180px;margin:0 auto}
    .brand{font-size:11px;font-weight:800;letter-spacing:.12em;text-transform:uppercase;color:#93c5fd;margin-bottom:6px}
    h1{margin:0;font-size:20px;line-height:1.25}
    .sub{margin:6px 0 0;font-size:13px;color:#cbd5e1}
    .toolbar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;margin:16px auto;padding:0 16px}
    .pills{display:flex;flex-wrap:wrap;gap:6px}
    .pill{text-decoration:none;padding:7px 13px;border-radius:999px;font-size:12px;font-weight:700;background:#fff;color:#334155;border:1px solid #cbd5e1}
    .pill.active{background:#1d4ed8;color:#fff;border-color:#1d4ed8}
    .actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
    .count{font-size:12px;font-weight:700;color:#475569}
    .btn{border:0;border-radius:10px;padding:8px 14px;font-size:12px;font-weight:700;cursor:pointer;background:#0f172a;color:#fff}
    .content{padding:0 16px 40px}
    .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:14px}
    .card{background:#fff;border-radius:16px;overflow:hidden;border:1px solid #e2e8f0;box-shadow:0 1px 3px rgba(15,23,42,.06);display:flex;flex-direction:column;break-inside:avoid}
    .thumb-btn{position:relative;border:0;padding:0;background:#0f172a;cursor:pointer;aspect-ratio:4/3;width:100%;overflow:hidden;display:block}
    .thumb-btn img{width:100%;height:100%;object-fit:cover;display:block;transition:transform .2s}
    .thumb-btn:hover img{transform:scale(1.03)}
    .badge{position:absolute;top:8px;left:8px;background:rgba(15,23,42,.82);color:#fff;font-size:10px;font-weight:700;padding:4px 8px;border-radius:999px}
    .card-body{padding:11px 12px;display:flex;flex-direction:column;gap:4px;flex:1}
    .card-title{font-size:13px;font-weight:700;color:#0f172a;line-height:1.25}
    .card-meta{font-size:11px;color:#64748b}
    .card-caption{font-size:11px;color:#334155;margin-top:2px}
    .card-actions{display:flex;gap:6px;margin-top:auto;padding-top:8px}
    .btn-sm{flex:1;text-align:center;text-decoration:none;border:1px solid #cbd5e1;background:#f8fafc;color:#1e293b;border-radius:9px;padding:6px 8px;font-size:11px;font-weight:700;cursor:pointer}
    .btn-primary{background:#2563eb;border-color:#2563eb;color:#fff}
    .empty{background:#fff;border:1px dashed #cbd5e1;border-radius:20px;padding:40px 20px;text-align:center;color:#475569}
    .empty-title{font-size:16px;font-weight:800;color:#0f172a;margin-bottom:6px}
    .lightbox{position:fixed;inset:0;background:rgba(2,6,23,.94);z-index:99;display:none;flex-direction:column;justify-content:space-between;padding:14px}
    .lightbox.open{display:flex}
    .lb-top{display:flex;justify-content:space-between;align-items:center;gap:12px;color:#fff}
    .lb-info{min-width:0}
    .lb-title{font-size:14px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .lb-sub{font-size:12px;color:#94a3b8}
    .lb-main{flex:1;display:flex;align-items:center;justify-content:center;min-height:0;position:relative;margin:10px 0}
    .lb-main img{max-width:100%;max-height:100%;object-fit:contain;border-radius:8px}
    .lb-nav{position:absolute;top:50%;transform:translateY(-50%);border:0;width:42px;height:42px;border-radius:999px;background:rgba(255,255,255,.16);color:#fff;font-size:20px;font-weight:700;cursor:pointer}
    .lb-prev{left:8px}.lb-next{right:8px}
    .lb-bottom{display:flex;justify-content:center;gap:10px}
    @media print{.no-print,.lightbox{display:none!important}body{background:#fff}.grid{grid-template-columns:repeat(2,1fr)}}
  </style>
</head>
<body>
  <header class="topbar">
    <div class="wrap">
      <div class="brand">MERCHANDISING PRO • PASTA DE FOTOS HD</div>
      <h1>${escapeHtml(store.name)}</h1>
      <p class="sub">${escapeHtml([store.address, store.city].filter(Boolean).join(' — '))} • Pasta: ${escapeHtml(folder)}</p>
    </div>
  </header>

  <div class="wrap toolbar no-print">
    <div class="pills">${filterLinks}</div>
    <div class="actions">
      <span class="count">${photos.length} foto${photos.length === 1 ? '' : 's'}</span>
      <button type="button" class="btn" onclick="window.print()">Imprimir / Salvar PDF</button>
    </div>
  </div>

  <main class="wrap content">${cardsHtml}</main>

  <div id="lb" class="lightbox" role="dialog" aria-modal="true">
    <div class="lb-top">
      <div class="lb-info">
        <div id="lbTitle" class="lb-title"></div>
        <div id="lbSub" class="lb-sub"></div>
      </div>
      <button type="button" class="btn" id="lbClose">Fechar (Esc)</button>
    </div>
    <div class="lb-main">
      <button type="button" class="lb-nav lb-prev" id="lbPrev" aria-label="Anterior">‹</button>
      <img id="lbImg" src="" alt="" />
      <button type="button" class="lb-nav lb-next" id="lbNext" aria-label="Próxima">›</button>
    </div>
    <div class="lb-bottom">
      <a id="lbDownload" class="btn btn-primary" href="#" download target="_blank" rel="noopener">Baixar Foto em HD</a>
    </div>
  </div>

  <script>
    const PHOTOS = ${photosJson};
    let current = 0;
    const lb = document.getElementById('lb');
    const lbImg = document.getElementById('lbImg');
    const lbTitle = document.getElementById('lbTitle');
    const lbSub = document.getElementById('lbSub');
    const lbDownload = document.getElementById('lbDownload');

    function show(idx) {
      if (!PHOTOS.length) return;
      current = (idx + PHOTOS.length) % PHOTOS.length;
      const p = PHOTOS[current];
      lbImg.src = p.url;
      lbImg.alt = p.label || '';
      lbTitle.textContent = (current + 1) + '/' + PHOTOS.length + ' — ' + (p.label || 'Foto');
      lbSub.textContent = [p.stage, p.date, p.caption].filter(Boolean).join(' • ');
      lbDownload.href = p.url;
      lb.classList.add('open');
    }
    function close() { lb.classList.remove('open'); }
    document.querySelectorAll('[data-index]').forEach((el) => {
      el.addEventListener('click', () => show(Number(el.getAttribute('data-index'))));
    });
    document.getElementById('lbClose').addEventListener('click', close);
    document.getElementById('lbPrev').addEventListener('click', () => show(current - 1));
    document.getElementById('lbNext').addEventListener('click', () => show(current + 1));
    lb.addEventListener('click', (e) => { if (e.target === lb) close(); });
    window.addEventListener('keydown', (e) => {
      if (!lb.classList.contains('open')) return;
      if (e.key === 'Escape') close();
      if (e.key === 'ArrowLeft') show(current - 1);
      if (e.key === 'ArrowRight') show(current + 1);
    });
  </script>
</body>
</html>`;
}

// Página pública da galeria protegida por token HMAC exclusivo da loja
publicRouter.get('/:slug', async (req, res, next) => {
  try {
    const slugParam = String(req.params.slug || '').trim().toLowerCase();
    const sidParam = req.query.sid ? Number(req.query.sid) : null;
    const token = String(req.query.token || '').trim();
    const exp = req.query.exp ? String(req.query.exp).trim() : null;
    const days = req.query.days ? Number(req.query.days) : null;

    const storesCol = await col('stores');
    let store = null;
    if (sidParam && Number.isInteger(sidParam) && sidParam > 0) {
      store = await storesCol.findOne({ id: sidParam }, { projection: { _id: 0 } });
    } else if (/^\d+$/.test(slugParam)) {
      store = await storesCol.findOne({ id: Number(slugParam) }, { projection: { _id: 0 } });
    } else {
      const allStores = await storesCol.find({}, { projection: { _id: 0 } }).toArray();
      store = allStores.find((s) => slugifyStoreFolder(s.name) === slugParam) || null;
    }

    if (!store || !verifyGalleryToken(store.id, token, exp)) {
      return res
        .status(403)
        .setHeader('Content-Type', 'text/html; charset=utf-8')
        .send(
          '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Acesso negado</title></head><body style="font-family:sans-serif;padding:40px;text-align:center;background:#f8fafc;color:#0f172a"><h2>Link de galeria inválido ou expirado</h2><p>Peça ao promotor um novo link da pasta de fotos desta loja.</p></body></html>'
        );
    }

    const photos = await collectStorePhotos(store, days && Number.isFinite(days) && days > 0 ? days : null);
    const slug = slugifyStoreFolder(store.name);
    const cfg = getS3Config();
    const folder = [cfg.prefix, slug].filter(Boolean).join('/') + '/';

    const baseQuery = { sid: String(store.id), token };
    if (exp) baseQuery.exp = exp;

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.send(renderGalleryHtml({ store, slug, folder, photos, days, baseQuery }));
  } catch (err) {
    next(err);
  }
});

module.exports = {
  apiRouter,
  publicRouter,
  signGalleryToken,
  verifyGalleryToken,
  buildGalleryPath,
};

const express = require('express');
const multer = require('multer');
const rateLimit = require('express-rate-limit');
const crypto = require('node:crypto');
const { authenticate, authorize, logAudit } = require('../middleware/auth');

const router = express.Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024, files: 5 },
  fileFilter(_req, file, cb) {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) return cb(Object.assign(new Error('Formato de imagem não permitido.'), { status: 400 }));
    cb(null, true);
  },
});
function requireSenderToken(req, res, next) {
  const expected = process.env.WHATSAPP_SENDER_TOKEN || '';
  const supplied = String(req.headers['x-whatsapp-sender-token'] || '');
  if (!expected) return res.status(503).json({ error: 'Configure WHATSAPP_SENDER_TOKEN no backend.' });
  const a = Buffer.from(expected);
  const b = Buffer.from(supplied);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(401).json({ error: 'Token do módulo WhatsApp inválido.' });
  }
  next();
}
router.use(requireSenderToken, authenticate, authorize('admin', 'supervisor'));

const instance = () => process.env.EVOLUTION_INSTANCE || 'merchandising-pro';
function config() {
  const base = (process.env.EVOLUTION_API_URL || '').replace(/\/+$/, '');
  const key = process.env.EVOLUTION_API_KEY || '';
  if (!base || !key) {
    const err = new Error('Configure EVOLUTION_API_URL e EVOLUTION_API_KEY no backend.');
    err.status = 503;
    throw err;
  }
  return { base, key };
}
async function evolution(path, options = {}) {
  const { base, key } = config();
  const response = await fetch(base + path, {
    ...options,
    headers: { apikey: key, ...(options.body && !(options.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) },
    signal: AbortSignal.timeout(25000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const err = new Error(data.message || data.error || `Evolution API respondeu HTTP ${response.status}`);
    err.status = response.status >= 500 ? 502 : response.status;
    throw err;
  }
  return data;
}
router.get('/status', async (_req, res, next) => {
  try {
    const state = await evolution(`/instance/connectionState/${encodeURIComponent(instance())}`);
    res.json({ configured: true, instance: instance(), state: state.instance?.state || state.state || 'unknown' });
  } catch (err) {
    if (err.status === 503) return res.json({ configured: false, state: 'not_configured', message: err.message });
    if (err.status === 404) return res.json({ configured: true, instance: instance(), state: 'not_created' });
    next(err);
  }
});
router.post('/connect', async (_req, res, next) => {
  try {
    try {
      await evolution('/instance/create', { method: 'POST', body: JSON.stringify({ instanceName: instance(), integration: 'WHATSAPP-BAILEYS', qrcode: true }) });
    } catch (createError) {
      if (![403, 409].includes(createError.status)) throw createError;
    }
    const result = await evolution(`/instance/connect/${encodeURIComponent(instance())}`);
    res.json({ connected: false, pairingCode: result.code || null, pairingBase64: result.base64 || result.qrcode?.base64 || null, count: result.count || null });
  } catch (err) { next(err); }
});
router.get('/groups', async (_req, res, next) => {
  try {
    const result = await evolution(`/group/fetchAllGroups/${encodeURIComponent(instance())}?getParticipants=false`);
    const groups = Array.isArray(result) ? result : result.groups || [];
    res.json(groups.filter((g) => g.id && String(g.id).endsWith('@g.us')).map((g) => ({
      id: g.id, subject: g.subject || g.name || 'Grupo sem nome', size: g.size || g.participants?.length || null,
    })));
  } catch (err) { next(err); }
});
const sendLimiter = rateLimit({ windowMs: 60 * 1000, max: 5, standardHeaders: true, legacyHeaders: false, message: { error: 'Aguarde um minuto antes de fazer outro envio.' } });
router.post('/send', sendLimiter, upload.array('photos', 5), async (req, res, next) => {
  try {
    const { groupId, text } = req.body || {};
    if (!groupId || !/^\d{5,30}-\d{5,30}@g\.us$|^\d{10,30}@g\.us$/.test(groupId)) {
      return res.status(400).json({ error: 'Selecione um grupo válido.' });
    }
    const message = String(text || '').trim();
    const photos = req.files || [];
    if (!message && photos.length === 0) return res.status(400).json({ error: 'Escreva uma mensagem ou anexe uma foto.' });
    const results = [];
    if (message && photos.length === 0) {
      results.push(await evolution(`/message/sendText/${encodeURIComponent(instance())}`, {
        method: 'POST', body: JSON.stringify({ number: groupId, text: message }),
      }));
    }
    for (const photo of photos) {
      results.push(await evolution(`/message/sendMedia/${encodeURIComponent(instance())}`, {
        method: 'POST',
        body: JSON.stringify({
          number: groupId, mediatype: 'image', mimetype: photo.mimetype,
          caption: results.length === 0 ? message : '', media: photo.buffer.toString('base64'), fileName: photo.originalname,
        }),
      }));
    }
    await logAudit(req.user, 'WHATSAPP_SEND', 'whatsapp_group', groupId, `Envio manual: texto=${Boolean(message)}, fotos=${photos.length}`);
    res.json({ success: true, sent: results.length, message: 'Conteúdo enviado ao grupo.' });
  } catch (err) { next(err); }
});
module.exports = router;

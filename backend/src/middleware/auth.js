const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');
const { col, nextId, nowStr } = require('../db/database');

const IS_PROD = process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);
let ephemeralDevSecret = null;

function getJwtSecret() {
  const envSecret = (process.env.JWT_SECRET || '').trim();
  if (envSecret) return envSecret;

  if (IS_PROD) {
    throw new Error('JWT_SECRET não configurada nas variáveis de ambiente de produção.');
  }

  if (!ephemeralDevSecret) {
    ephemeralDevSecret = `dev-${crypto.randomBytes(24).toString('hex')}`;
    console.warn('[AUTH] AVISO: JWT_SECRET ausente em desenvolvimento; usando segredo temporário em memória.');
  }
  return ephemeralDevSecret;
}

const DEFAULT_REMEMBER_TTL = '30d';
const DEFAULT_SESSION_TTL = '24h';

function signAuthToken(user, options = {}) {
  const rememberMe = options.rememberMe !== false;
  const expiresIn = rememberMe ? DEFAULT_REMEMBER_TTL : DEFAULT_SESSION_TTL;
  const token = jwt.sign(
    { id: Number(user.id), role: user.role, rememberMe },
    getJwtSecret(),
    { expiresIn }
  );
  return { token, rememberMe, expiresIn };
}

async function authenticate(req, res, next) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Token de autenticação não fornecido.' });
  }

  const token = header.slice(7).trim();
  if (!token) {
    return res.status(401).json({ error: 'Token de autenticação inválido.' });
  }

  let secret;
  try {
    secret = getJwtSecret();
  } catch (err) {
    return next(err);
  }

  try {
    const payload = jwt.verify(token, secret);
    const users = await col('users');
    const user = await users.findOne(
      { id: Number(payload.id) },
      { projection: { _id: 0, id: 1, name: 1, email: 1, role: 1, region: 1, city: 1, title: 1, phone: 1, active: 1 } }
    );
    if (!user || !user.active) {
      return res.status(401).json({ error: 'Usuário inativo ou não encontrado.' });
    }
    req.user = user;
    req.auth = { rememberMe: payload.rememberMe !== false };
    return next();
  } catch {
    return res.status(401).json({ error: 'Token inválido ou expirado.' });
  }
}

function authorize(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Acesso negado para o seu perfil.' });
    }
    next();
  };
}

async function logAudit(user, action, entity, entityId = null, details = '') {
  try {
    const logs = await col('audit_logs');
    await logs.insertOne({
      id: await nextId('audit_logs'),
      user_id: user?.id || null,
      user_name: user?.name || 'Sistema',
      action,
      entity,
      entity_id: entityId,
      details,
      created_at: nowStr(),
    });
  } catch (err) {
    console.error('Audit log error:', err.message);
  }
}

module.exports = {
  getJwtSecret,
  signAuthToken,
  authenticate,
  authorize,
  logAudit,
};

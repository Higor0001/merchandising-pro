const express = require('express');
const { z } = require('zod');
const { col, nextId, nowStr, hashPasswordAsync, verifyPasswordAsync } = require('../db/database');
const { signAuthToken, authenticate, authorize, logAudit } = require('../middleware/auth');

const router = express.Router();

const ALLOWED_ROLES = ['promotor', 'supervisor', 'admin'];

const loginSchema = z.object({
  email: z.string().trim().email('E-mail inválido.'),
  password: z.string().min(1, 'Senha é obrigatória.'),
  rememberMe: z.boolean().optional().default(true),
});

const refreshSchema = z.object({
  rememberMe: z.boolean().optional(),
});

const updateSelfSchema = z.object({
  name: z.string().trim().min(2, 'Nome deve ter pelo menos 2 caracteres.').max(120).optional(),
  region: z.string().trim().max(120).optional(),
  phone: z.string().trim().max(40).optional(),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Informe a senha atual.'),
  newPassword: z.string().min(6, 'A nova senha deve ter no mínimo 6 caracteres.').max(128),
});

const createUserSchema = z.object({
  name: z.string().trim().min(2, 'Nome deve ter pelo menos 2 caracteres.').max(120),
  email: z.string().trim().email('E-mail inválido.'),
  password: z.string().min(6, 'A senha deve ter no mínimo 6 caracteres.').max(128),
  role: z.enum(ALLOWED_ROLES, { errorMap: () => ({ message: 'Perfil inválido.' }) }),
  region: z.string().trim().max(120).optional(),
  phone: z.string().trim().max(40).optional(),
});

const updateUserSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  role: z.enum(ALLOWED_ROLES).optional(),
  region: z.string().trim().max(120).optional(),
  phone: z.string().trim().max(40).optional(),
  active: z.union([z.boolean(), z.number()]).optional(),
  password: z.string().min(6, 'A senha deve ter no mínimo 6 caracteres.').max(128).optional(),
});

function serializeUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    region: user.region || '',
    city: user.city || undefined,
    title: user.title || undefined,
    phone: user.phone || '',
  };
}

router.post('/login', async (req, res, next) => {
  try {
    const parsed = loginSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'E-mail e senha são obrigatórios.' });
    }
    const { email, password, rememberMe } = parsed.data;
    const users = await col('users');
    const user = await users.findOne({ email: email.toLowerCase() });
    if (!user || !user.active || !(await verifyPasswordAsync(password, user.password_hash))) {
      return res.status(401).json({ error: 'Credenciais inválidas ou usuário inativo.' });
    }
    const { token, expiresIn } = signAuthToken(user, { rememberMe });
    await logAudit(user, 'LOGIN', 'users', user.id, `Login realizado (${user.role}, sessão ${expiresIn})`);
    res.json({
      token,
      rememberMe,
      expiresIn,
      user: serializeUser(user),
    });
  } catch (err) {
    next(err);
  }
});

router.post('/refresh', authenticate, async (req, res, next) => {
  try {
    const parsed = refreshSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Parâmetros de renovação inválidos.' });
    }
    const rememberMe = parsed.data.rememberMe ?? req.auth?.rememberMe ?? true;
    const { token, expiresIn } = signAuthToken(req.user, { rememberMe });
    res.json({
      token,
      rememberMe,
      expiresIn,
      user: serializeUser(req.user),
    });
  } catch (err) {
    next(err);
  }
});

router.get('/me', authenticate, (req, res) => {
  res.json({ user: serializeUser(req.user) });
});

router.patch('/me', authenticate, async (req, res, next) => {
  try {
    const parsed = updateSelfSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
    }
    const { name, region, phone } = parsed.data;
    const users = await col('users');
    const existing = await users.findOne({ id: req.user.id });
    if (!existing) return res.status(404).json({ error: 'Usuário não encontrado.' });

    const updates = {
      name: name ?? existing.name,
      region: region ?? existing.region,
      phone: phone ?? existing.phone,
    };
    await users.updateOne({ id: req.user.id }, { $set: updates });
    const updatedUser = { ...existing, ...updates };
    await logAudit(updatedUser, 'UPDATE_PROFILE', 'users', req.user.id, 'Perfil próprio atualizado');
    res.json({ user: serializeUser(updatedUser) });
  } catch (err) {
    next(err);
  }
});

router.post('/change-password', authenticate, async (req, res, next) => {
  try {
    const parsed = changePasswordSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
    }
    const { currentPassword, newPassword } = parsed.data;
    if (currentPassword === newPassword) {
      return res.status(400).json({ error: 'A nova senha deve ser diferente da senha atual.' });
    }

    const users = await col('users');
    const existing = await users.findOne({ id: req.user.id });
    if (!existing || !existing.active) {
      return res.status(404).json({ error: 'Usuário não encontrado.' });
    }

    const validCurrent = await verifyPasswordAsync(currentPassword, existing.password_hash);
    if (!validCurrent) {
      return res.status(400).json({ error: 'Senha atual incorreta.' });
    }

    const newHash = await hashPasswordAsync(newPassword);
    await users.updateOne(
      { id: req.user.id },
      { $set: { password_hash: newHash, password_updated_at: nowStr() } }
    );
    await logAudit(req.user, 'CHANGE_PASSWORD', 'users', req.user.id, 'Senha alterada pelo próprio usuário');

    const rememberMe = req.auth?.rememberMe ?? true;
    const { token, expiresIn } = signAuthToken(req.user, { rememberMe });
    res.json({ success: true, token, rememberMe, expiresIn });
  } catch (err) {
    next(err);
  }
});

router.get('/users', authenticate, authorize('admin', 'supervisor'), async (_req, res, next) => {
  try {
    const users = await (await col('users'))
      .find({}, { projection: { _id: 0, password_hash: 0 } })
      .sort({ name: 1 })
      .toArray();
    res.json(users);
  } catch (err) {
    next(err);
  }
});

router.post('/users', authenticate, authorize('admin'), async (req, res, next) => {
  try {
    const parsed = createUserSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
    }
    const { name, email, password, role, region, phone } = parsed.data;
    const users = await col('users');
    const cleanEmail = email.toLowerCase();
    const exists = await users.findOne({ email: cleanEmail });
    if (exists) {
      return res.status(400).json({ error: 'E-mail já cadastrado.' });
    }
    const id = await nextId('users');
    const passwordHash = await hashPasswordAsync(password);
    await users.insertOne({
      id,
      name,
      email: cleanEmail,
      password_hash: passwordHash,
      role,
      region: region || 'Cachoeiro de Itapemirim/ES',
      phone: phone || '',
      active: 1,
      created_at: nowStr(),
    });
    await logAudit(req.user, 'CREATE', 'users', id, `Usuário ${name} (${role}) criado`);
    res.status(201).json({ id, name, email: cleanEmail, role, region: region || 'Cachoeiro de Itapemirim/ES', phone: phone || '', active: 1 });
  } catch (err) {
    next(err);
  }
});

router.patch('/users/:id', authenticate, authorize('admin'), async (req, res, next) => {
  try {
    const uid = Number(req.params.id);
    if (!Number.isInteger(uid) || uid <= 0) {
      return res.status(400).json({ error: 'ID de usuário inválido.' });
    }
    const parsed = updateUserSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
    }
    const { name, role, region, phone, active, password } = parsed.data;

    if (uid === req.user.id) {
      if (active !== undefined && !active) {
        return res.status(400).json({ error: 'Você não pode desativar sua própria conta de administrador.' });
      }
      if (role !== undefined && role !== 'admin') {
        return res.status(400).json({ error: 'Você não pode remover seu próprio perfil de administrador.' });
      }
    }

    const users = await col('users');
    const existing = await users.findOne({ id: uid });
    if (!existing) return res.status(404).json({ error: 'Usuário não encontrado.' });

    const newHash = password ? await hashPasswordAsync(password) : existing.password_hash;
    await users.updateOne(
      { id: uid },
      {
        $set: {
          name: name ?? existing.name,
          role: role ?? existing.role,
          region: region ?? existing.region,
          phone: phone ?? existing.phone,
          active: active !== undefined ? (active ? 1 : 0) : existing.active,
          password_hash: newHash,
          ...(password ? { password_updated_at: nowStr() } : {}),
        },
      }
    );
    const changes = [];
    if (role !== undefined && role !== existing.role) changes.push(`perfil=${role}`);
    if (active !== undefined && Boolean(active) !== Boolean(existing.active)) changes.push(active ? 'ativado' : 'desativado');
    if (password) changes.push('senha redefinida');
    await logAudit(
      req.user,
      'UPDATE',
      'users',
      uid,
      `Usuário ${existing.email} atualizado${changes.length ? ` (${changes.join(', ')})` : ''}`
    );
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

router.get('/audit-logs', authenticate, authorize('admin', 'supervisor'), async (_req, res, next) => {
  try {
    const logs = await (await col('audit_logs'))
      .find({}, { projection: { _id: 0 } })
      .sort({ id: -1 })
      .limit(200)
      .toArray();
    res.json(logs);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
module.exports.schemas = {
  loginSchema,
  refreshSchema,
  updateSelfSchema,
  changePasswordSchema,
  createUserSchema,
  updateUserSchema,
};

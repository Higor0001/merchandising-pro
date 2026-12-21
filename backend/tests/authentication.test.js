const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { authenticate, getJwtSecret, signAuthToken } = require('../src/middleware/auth');
const authRoutes = require('../src/routes/auth');

test('authenticate rejects requests without a bearer token', async () => {
  let statusCode = null;
  let payload = null;
  let nextCalled = false;

  const req = { headers: {} };
  const res = {
    status(code) {
      statusCode = code;
      return this;
    },
    json(body) {
      payload = body;
      return this;
    },
  };

  await authenticate(req, res, () => {
    nextCalled = true;
  });

  assert.equal(statusCode, 401);
  assert.equal(payload.error, 'Token de autenticação não fornecido.');
  assert.equal(nextCalled, false);
  assert.equal(req.user, undefined);
});

test('signAuthToken gera token de 30 dias com rememberMe=true e 24h com rememberMe=false', () => {
  const user = { id: 7, role: 'promotor' };

  const longSession = signAuthToken(user, { rememberMe: true });
  assert.equal(longSession.rememberMe, true);
  assert.equal(longSession.expiresIn, '30d');
  const decodedLong = jwt.verify(longSession.token, getJwtSecret());
  assert.equal(decodedLong.id, 7);
  assert.equal(decodedLong.role, 'promotor');
  assert.equal(decodedLong.rememberMe, true);
  assert.equal(decodedLong.exp - decodedLong.iat, 30 * 24 * 60 * 60);

  const shortSession = signAuthToken(user, { rememberMe: false });
  assert.equal(shortSession.rememberMe, false);
  assert.equal(shortSession.expiresIn, '24h');
  const decodedShort = jwt.verify(shortSession.token, getJwtSecret());
  assert.equal(decodedShort.rememberMe, false);
  assert.equal(decodedShort.exp - decodedShort.iat, 24 * 60 * 60);
});

test('auth schemas validam login, troca de senha e atualização de perfil', () => {
  const { loginSchema, changePasswordSchema, updateSelfSchema } = authRoutes.schemas;

  const loginOk = loginSchema.safeParse({ email: '  Promotor@Empresa.com ', password: 'secret' });
  assert.equal(loginOk.success, true);
  assert.equal(loginOk.data.rememberMe, true);

  const loginRememberFalse = loginSchema.safeParse({ email: 'a@b.com', password: '123', rememberMe: false });
  assert.equal(loginRememberFalse.success, true);
  assert.equal(loginRememberFalse.data.rememberMe, false);

  const shortNewPass = changePasswordSchema.safeParse({ currentPassword: 'old', newPassword: '123' });
  assert.equal(shortNewPass.success, false);

  const validPass = changePasswordSchema.safeParse({ currentPassword: 'old', newPassword: 'newpassword123' });
  assert.equal(validPass.success, true);

  const validProfile = updateSelfSchema.safeParse({ name: 'Higor Silva', phone: '28999990000', region: 'Cachoeiro/ES' });
  assert.equal(validProfile.success, true);

  const shortName = updateSelfSchema.safeParse({ name: 'A' });
  assert.equal(shortName.success, false);
});

const test = require('node:test');
const assert = require('node:assert/strict');
const { authenticate } = require('../src/middleware/auth');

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

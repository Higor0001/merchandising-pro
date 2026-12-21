const test = require('node:test');
const assert = require('node:assert/strict');
const {
  getS3Config,
  isS3Configured,
  slugifyStoreFolder,
  buildS3ObjectKey,
  buildPublicS3Url,
  getActiveStorageProvider,
} = require('../src/middleware/upload');
const { signGalleryToken, verifyGalleryToken, buildGalleryPath } = require('../src/routes/galleryRoutes');

test('isS3Configured e getS3Config aceitam Cloudflare R2 (S3_* e R2_*) e Amazon S3', () => {
  assert.equal(isS3Configured({}), false);

  const r2Env = {
    R2_ACCOUNT_ID: 'abc123account',
    S3_BUCKET: 'merchandising-fotos',
    S3_ACCESS_KEY_ID: 'key123',
    S3_SECRET_ACCESS_KEY: 'secret456',
    S3_PUBLIC_URL: 'https://pub-xyz.r2.dev/',
  };
  assert.equal(isS3Configured(r2Env), true);
  const r2Cfg = getS3Config(r2Env);
  assert.equal(r2Cfg.endpoint, 'https://abc123account.r2.cloudflarestorage.com');
  assert.equal(r2Cfg.region, 'auto');
  assert.equal(r2Cfg.publicUrl, 'https://pub-xyz.r2.dev');
  assert.equal(getActiveStorageProvider(r2Env), 'Cloudflare R2');

  const awsEnv = {
    S3_BUCKET: 'meu-bucket-s3',
    S3_REGION: 'sa-east-1',
    S3_ACCESS_KEY_ID: 'AKIA123',
    S3_SECRET_ACCESS_KEY: 'SECRET456',
  };
  assert.equal(isS3Configured(awsEnv), true);
  assert.equal(getActiveStorageProvider(awsEnv), 'S3-Compatível');

  assert.equal(getActiveStorageProvider({ CLOUDINARY_URL: 'cloudinary://a:b@c' }), 'Cloudinary');
  assert.equal(getActiveStorageProvider({}), 'MongoDB GridFS');
});

test('slugifyStoreFolder e buildS3ObjectKey organizam fotos por supermercado e ano/mês', () => {
  assert.equal(slugifyStoreFolder('27.473.669 | CASAGRANDE - GUANDU'), 'casagrande-guandu');
  assert.equal(slugifyStoreFolder('27.735.448 | OSVALDO PERIM - CAIÇARA'), 'osvaldo-perim-caicara');
  assert.equal(slugifyStoreFolder('28.129.260 | DRIFT - INDEPENDÊNCIA'), 'drift-independencia');
  assert.equal(slugifyStoreFolder(''), 'geral');

  const fixedDate = new Date('2026-12-21T06:00:00Z');
  assert.equal(
    buildS3ObjectKey('../../foto gôndola!.jpg', {
      prefix: '/merchandising-pro/',
      storeName: '27.473.669 | CASAGRANDE - GUANDU',
      date: fixedDate,
    }),
    'merchandising-pro/casagrande-guandu/2026/12/foto_g_ndola_.jpg'
  );
  assert.equal(
    buildS3ObjectKey('1797834000-123.webp', { prefix: '', date: fixedDate }),
    '2026/12/1797834000-123.webp'
  );
});

test('buildPublicS3Url gera URL pública CDN para R2, AWS S3 e fallback proxy', () => {
  const key = 'merchandising-pro/2026/12/foto.jpg';

  assert.equal(
    buildPublicS3Url(key, {
      publicUrl: 'https://pub-12345.r2.dev/',
      endpoint: 'https://acct.r2.cloudflarestorage.com',
      bucket: 'fotos',
      region: 'auto',
    }),
    'https://pub-12345.r2.dev/merchandising-pro/2026/12/foto.jpg'
  );

  assert.equal(
    buildPublicS3Url(key, {
      publicUrl: '',
      endpoint: '',
      bucket: 'meu-bucket',
      region: 'sa-east-1',
    }),
    'https://meu-bucket.s3.sa-east-1.amazonaws.com/merchandising-pro/2026/12/foto.jpg'
  );

  assert.equal(
    buildPublicS3Url(key, {
      publicUrl: '',
      endpoint: 'https://acct.r2.cloudflarestorage.com',
      bucket: 'fotos',
      region: 'auto',
    }),
    '/uploads/s3/merchandising-pro/2026/12/foto.jpg'
  );
});

test('signGalleryToken e verifyGalleryToken assinam e validam links por loja com segurança', () => {
  const tokenStore1 = signGalleryToken(1);
  assert.equal(verifyGalleryToken(1, tokenStore1), true);
  assert.equal(verifyGalleryToken(2, tokenStore1), false);
  assert.equal(verifyGalleryToken(1, 'token-invalido'), false);

  const futureExp = Date.now() + 60_000;
  const tempToken = signGalleryToken(3, futureExp);
  assert.equal(verifyGalleryToken(3, tempToken, futureExp), true);
  assert.equal(verifyGalleryToken(3, tempToken, Date.now() - 1000), false);

  const built = buildGalleryPath({ id: 1, name: '27.473.669 | CASAGRANDE - GUANDU' }, { days: 7 });
  assert.match(built.path, /^\/galeria\/casagrande-guandu\?sid=1&token=.+&days=7$/);
});

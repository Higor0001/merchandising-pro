const path = require('node:path');
const fs = require('node:fs');
const multer = require('multer');
const sharp = require('sharp');
const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand, ListObjectsV2Command } = require('@aws-sdk/client-s3');
const { v2: cloudinary } = require('cloudinary');
const { getGridFSBucket } = require('../db/database');

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
const ALLOWED_IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp']);

const uploadDir = process.env.VERCEL
  ? '/tmp/merchandising_uploads'
  : path.join(__dirname, '..', '..', 'uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

function getS3Config(env = process.env) {
  const accountId = (env.R2_ACCOUNT_ID || '').trim();
  const explicitEndpoint = (env.S3_ENDPOINT || env.R2_ENDPOINT || '').trim();
  const endpoint = explicitEndpoint || (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : '');
  const bucket = (env.S3_BUCKET || env.R2_BUCKET || '').trim();
  const accessKeyId = (env.S3_ACCESS_KEY_ID || env.R2_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = (env.S3_SECRET_ACCESS_KEY || env.R2_SECRET_ACCESS_KEY || '').trim();
  const publicUrl = (env.S3_PUBLIC_URL || env.R2_PUBLIC_URL || '').trim().replace(/\/+$/, '');
  const region = (env.S3_REGION || env.R2_REGION || (endpoint ? 'auto' : 'us-east-1')).trim();
  const prefix = (env.S3_PREFIX || env.R2_PREFIX || 'merchandising-pro').trim().replace(/^\/+|\/+$/g, '');
  const forcePathStyle = String(env.S3_FORCE_PATH_STYLE || '').trim().toLowerCase() === 'true';

  return {
    endpoint,
    bucket,
    accessKeyId,
    secretAccessKey,
    publicUrl,
    region,
    prefix,
    forcePathStyle,
  };
}

function isS3Configured(env = process.env) {
  const cfg = getS3Config(env);
  return Boolean(cfg.bucket && cfg.accessKeyId && cfg.secretAccessKey);
}

let cachedS3Client = null;
let cachedS3Signature = '';

function getS3Client(env = process.env) {
  const cfg = getS3Config(env);
  const sig = `${cfg.endpoint}|${cfg.region}|${cfg.accessKeyId}|${cfg.forcePathStyle}`;
  if (cachedS3Client && cachedS3Signature === sig) {
    return cachedS3Client;
  }
  const clientConfig = {
    region: cfg.region,
    credentials: {
      accessKeyId: cfg.accessKeyId,
      secretAccessKey: cfg.secretAccessKey,
    },
    ...(cfg.endpoint ? { endpoint: cfg.endpoint } : {}),
    ...(cfg.forcePathStyle ? { forcePathStyle: true } : {}),
  };
  cachedS3Client = new S3Client(clientConfig);
  cachedS3Signature = sig;
  return cachedS3Client;
}

function slugifyStoreFolder(storeName) {
  let raw = String(storeName || '').trim();
  if (!raw) return 'geral';
  // Remove código/CNPJ inicial no formato "27.473.669 | CASAGRANDE - GUANDU"
  if (raw.includes('|')) {
    const afterPipe = raw.split('|').slice(1).join(' ').trim();
    if (afterPipe) raw = afterPipe;
  }
  const slug = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72);
  return slug || 'geral';
}

function buildS3ObjectKey(filename, { prefix = 'merchandising-pro', storeName = '', date = new Date() } = {}) {
  const safeName = path.basename(String(filename || 'photo.jpg')).replace(/[^a-zA-Z0-9._-]/g, '_');
  const year = String(date.getUTCFullYear());
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const cleanPrefix = String(prefix || '').replace(/^\/+|\/+$/g, '');
  const storeSlug = storeName ? slugifyStoreFolder(storeName) : '';
  const parts = [cleanPrefix, storeSlug, year, month, safeName].filter(Boolean);
  return parts.join('/');
}

async function ensureStorePhotoFolder(storeName) {
  if (!isS3Configured() || !storeName) return null;
  const cfg = getS3Config();
  const client = getS3Client();
  const storeSlug = slugifyStoreFolder(storeName);
  const key = [cfg.prefix, storeSlug, '.keep'].filter(Boolean).join('/');
  try {
    await client.send(
      new PutObjectCommand({
        Bucket: cfg.bucket,
        Key: key,
        Body: Buffer.from(`Pasta de fotos: ${storeName}\n`, 'utf8'),
        ContentType: 'text/plain; charset=utf-8',
      })
    );
    return { storeSlug, key };
  } catch (err) {
    console.warn(`Aviso ao criar pasta R2/S3 para "${storeName}":`, err.message);
    return null;
  }
}

function buildPublicS3Url(key, cfg) {
  const cleanKey = String(key || '').replace(/^\/+/, '');
  if (cfg.publicUrl) {
    return `${cfg.publicUrl.replace(/\/+$/, '')}/${cleanKey}`;
  }
  if (!cfg.endpoint && cfg.bucket && cfg.region) {
    return `https://${cfg.bucket}.s3.${cfg.region}.amazonaws.com/${cleanKey}`;
  }
  return `/uploads/s3/${cleanKey}`;
}

function isCloudinaryConfigured(env = process.env) {
  return Boolean(
    env.CLOUDINARY_URL ||
      (env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET)
  );
}

function getActiveStorageProvider(env = process.env) {
  if (isS3Configured(env)) {
    const cfg = getS3Config(env);
    return cfg.endpoint.includes('r2.cloudflarestorage.com') ? 'Cloudflare R2' : 'S3-Compatível';
  }
  if (isCloudinaryConfigured(env)) return 'Cloudinary';
  return 'MongoDB GridFS';
}

if (process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET) {
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
  });
}

function imageFileFilter(_req, file, cb) {
  const mime = String(file?.mimetype || '').toLowerCase();
  const ext = path.extname(file?.originalname || '').toLowerCase();
  const validMime = ALLOWED_IMAGE_MIMES.has(mime);
  const validExt = !ext || ALLOWED_IMAGE_EXTS.has(ext);
  if (!validMime || !validExt) {
    const err = new Error('Formato de arquivo inválido. Envie apenas imagens JPG, PNG ou WebP.');
    err.statusCode = 400;
    return cb(err, false);
  }
  cb(null, true);
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadDir),
  filename: (_req, file, cb) => {
    const rawExt = path.extname(file.originalname || '').toLowerCase();
    const ext = ALLOWED_IMAGE_EXTS.has(rawExt) ? rawExt : '.jpg';
    const unique = `${Date.now()}-${Math.round(Math.random() * 1e6)}${ext}`;
    cb(null, unique);
  },
});

const upload = multer({
  storage,
  fileFilter: imageFileFilter,
  limits: { fileSize: 20 * 1024 * 1024 },
});

async function uploadBufferToS3(buffer, filename, contentType, options = {}) {
  const cfg = getS3Config();
  const client = getS3Client();
  const key = buildS3ObjectKey(filename, {
    prefix: cfg.prefix,
    storeName: options.storeName || 'geral',
  });

  await client.send(
    new PutObjectCommand({
      Bucket: cfg.bucket,
      Key: key,
      Body: buffer,
      ContentType: contentType,
      CacheControl: 'public, max-age=31536000, immutable',
    })
  );

  return buildPublicS3Url(key, cfg);
}

async function getS3ObjectStream(key) {
  if (!isS3Configured()) return null;
  const cfg = getS3Config();
  const client = getS3Client();
  const cleanKey = String(key || '').replace(/^\/+/, '');
  if (!cleanKey || cleanKey.includes('..')) return null;

  const response = await client.send(
    new GetObjectCommand({
      Bucket: cfg.bucket,
      Key: cleanKey,
    })
  );
  return {
    body: response.Body,
    contentType: response.ContentType || 'image/jpeg',
  };
}

async function deleteStoredPhoto(photoUrl) {
  if (!photoUrl || !isS3Configured()) return false;
  const cfg = getS3Config();
  let key = '';
  if (cfg.publicUrl && photoUrl.startsWith(`${cfg.publicUrl}/`)) {
    key = photoUrl.slice(cfg.publicUrl.length + 1);
  } else if (photoUrl.startsWith('/uploads/s3/')) {
    key = photoUrl.slice('/uploads/s3/'.length);
  }
  if (!key || key.includes('..')) return false;

  try {
    const client = getS3Client();
    await client.send(new DeleteObjectCommand({ Bucket: cfg.bucket, Key: key }));
    return true;
  } catch (err) {
    console.warn('Aviso ao remover imagem do R2/S3:', err.message);
    return false;
  }
}

async function saveFileToGridFS(file, options = {}) {
  if (!file || !file.path) return '';

  // Confirma o formato pelos bytes reais, não apenas pela extensão ou pelo MIME enviado pelo cliente.
  let metadata;
  try {
    metadata = await sharp(file.path, { failOn: 'error' }).metadata();
  } catch {
    const err = new Error('O conteúdo enviado não é uma imagem JPG, PNG ou WebP válida.');
    err.statusCode = 400;
    throw err;
  }
  if (!['jpeg', 'png', 'webp'].includes(metadata.format)) {
    const err = new Error('O conteúdo enviado não é uma imagem JPG, PNG ou WebP válida.');
    err.statusCode = 400;
    throw err;
  }

  const contentType = `image/${metadata.format}`;

  // 1. Prioridade: Cloudflare R2 / Amazon S3 (armazenamento principal em CDN pública por supermercado).
  if (isS3Configured()) {
    try {
      const buffer = await fs.promises.readFile(file.path);
      return await uploadBufferToS3(buffer, file.filename, contentType, options);
    } catch (err) {
      console.error('S3/R2 upload error (tentando fallback):', err.message);
    }
  }

  // 2. Fallback secundário: Cloudinary (caso S3/R2 não esteja configurado ou indisponível).
  if (isCloudinaryConfigured()) {
    try {
      const storeSlug = options.storeName ? slugifyStoreFolder(options.storeName) : '';
      const folder = storeSlug ? `merchandising-pro/${storeSlug}` : 'merchandising-pro';
      const res = await cloudinary.uploader.upload(file.path, {
        folder,
        resource_type: 'image',
      });
      if (res?.secure_url) return res.secure_url;
      throw new Error('Cloudinary não retornou uma URL segura.');
    } catch (err) {
      console.error('Cloudinary upload error (tentando GridFS):', err.message);
    }
  }

  // 3. Fallback final: MongoDB GridFS. Só retorna a URL depois de confirmar a gravação.
  try {
    const bucket = await getGridFSBucket();
    await new Promise((resolve, reject) => {
      const readStream = fs.createReadStream(file.path);
      const uploadStream = bucket.openUploadStream(file.filename, {
        contentType,
      });
      readStream.once('error', reject);
      uploadStream.once('error', reject);
      uploadStream.once('finish', resolve);
      readStream.pipe(uploadStream);
    });
    return `/uploads/${file.filename}`;
  } catch (err) {
    console.error('GridFS upload error:', err.message);
    const persistError = new Error('Não foi possível salvar a imagem. Tente novamente.');
    persistError.statusCode = 503;
    throw persistError;
  }
}

/**
 * Remove arquivo temporário do disco após persistência no R2/S3/Cloudinary/GridFS e envio ao Telegram.
 */
async function cleanupUploadedFile(file) {
  const filePath = typeof file === 'string' ? file : file?.path;
  if (!filePath) return;
  try {
    await fs.promises.unlink(filePath);
  } catch {
    // ignore if already deleted
  }
}

async function listStorePhotosFromS3(storeName, { maxKeys = 500 } = {}) {
  if (!isS3Configured() || !storeName) return [];
  const cfg = getS3Config();
  const client = getS3Client();
  const storeSlug = slugifyStoreFolder(storeName);
  const folderPrefix = [cfg.prefix, storeSlug].filter(Boolean).join('/') + '/';

  const items = [];
  let continuationToken;
  try {
    do {
      const resp = await client.send(
        new ListObjectsV2Command({
          Bucket: cfg.bucket,
          Prefix: folderPrefix,
          MaxKeys: Math.min(1000, maxKeys - items.length),
          ContinuationToken: continuationToken,
        })
      );
      for (const obj of resp.Contents || []) {
        const key = String(obj.Key || '');
        const ext = path.extname(key).toLowerCase();
        if (!ALLOWED_IMAGE_EXTS.has(ext)) continue;
        items.push({
          key,
          filename: path.basename(key),
          url: buildPublicS3Url(key, cfg),
          size: Number(obj.Size || 0),
          lastModified: obj.LastModified ? new Date(obj.LastModified).toISOString() : '',
        });
      }
      continuationToken = resp.IsTruncated && items.length < maxKeys ? resp.NextContinuationToken : undefined;
    } while (continuationToken);
  } catch (err) {
    console.warn(`Aviso ao listar fotos R2/S3 de "${storeName}":`, err.message);
  }

  return items.sort((a, b) => String(b.lastModified).localeCompare(String(a.lastModified)));
}

module.exports = {
  upload,
  uploadDir,
  imageFileFilter,
  saveFileToGridFS,
  saveUploadedPhoto: saveFileToGridFS,
  cleanupUploadedFile,
  getS3Config,
  isS3Configured,
  slugifyStoreFolder,
  buildS3ObjectKey,
  buildPublicS3Url,
  ensureStorePhotoFolder,
  listStorePhotosFromS3,
  getActiveStorageProvider,
  getS3ObjectStream,
  deleteStoredPhoto,
};

const path = require('node:path');
const fs = require('node:fs');
const opentype = require('opentype.js');

let _sharp = null;
function getSharp() {
  if (!_sharp) _sharp = require('sharp');
  return _sharp;
}

const FONT_BOLD_PATH = path.join(__dirname, '..', 'assets', 'fonts', 'LiberationSans-Bold.ttf');
const FONT_REGULAR_PATH = path.join(__dirname, '..', 'assets', 'fonts', 'LiberationSans-Regular.ttf');

function loadEmbeddedFont(fontPath) {
  const buf = fs.readFileSync(fontPath);
  const arrayBuffer = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  return opentype.parse(arrayBuffer);
}

let _fonts = null;
function getFonts() {
  if (_fonts) return _fonts;
  try {
    const bold = loadEmbeddedFont(FONT_BOLD_PATH);
    const regular = loadEmbeddedFont(FONT_REGULAR_PATH);
    _fonts = { bold, regular };
  } catch (err) {
    console.warn('Aviso ao carregar fontes embutidas para marca d\'água:', err.message);
    _fonts = { bold: null, regular: null };
  }
  return _fonts;
}

const CATEGORY_STYLE = {
  rupture: { color: '#ef4444', label: 'Ruptura' },
  brand: { color: '#2563eb', label: 'Marca' },
  exposure: { color: '#f59e0b', label: 'Exposição' },
  opportunity: { color: '#9333ea', label: 'Oportunidade' },
};

const STAGE_LABELS = {
  SELFIE_ENTRADA: 'Selfie Entrada',
  INICIAL: 'Foto Inicial (Antes)',
  COMPLEMENTAR: 'Foto Complementar',
  FINAL: 'Foto Final (Depois)',
};

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function measureTextWidth(font, text, fontSize) {
  if (!text) return 0;
  if (font) {
    return font.getAdvanceWidth(text, fontSize);
  }
  return text.length * fontSize * 0.56;
}

function fitTextToWidth(font, rawText, maxFontSize, minFontSize, maxWidth) {
  let text = String(rawText || '').trim();
  if (!text) return { text: '', fontSize: maxFontSize, width: 0 };

  let fontSize = maxFontSize;
  let width = measureTextWidth(font, text, fontSize);

  if (width > maxWidth && maxWidth > 0) {
    const ratio = maxWidth / width;
    fontSize = Math.max(minFontSize, Math.floor(fontSize * ratio));
    width = measureTextWidth(font, text, fontSize);
  }

  // Se mesmo no tamanho mínimo ainda exceder a largura, trunca com reticências sem cortar no meio
  if (width > maxWidth && maxWidth > 0) {
    let low = 1;
    let high = text.length;
    let best = '…';
    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      const candidate = `${text.slice(0, mid).trimEnd()}…`;
      if (measureTextWidth(font, candidate, fontSize) <= maxWidth) {
        best = candidate;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
    text = best;
    width = measureTextWidth(font, text, fontSize);
  }

  return { text, fontSize, width: Math.ceil(width) };
}

/**
 * Converte texto em <path> vetorial SVG usando a fonte TTF embutida.
 * Garante renderização perfeita em Vercel Serverless / Linux sem depender de fontes do SO.
 */
function renderVectorText(font, text, x, baselineY, fontSize, fill, opacity = 1, fallbackWeight = 700) {
  if (!text) return '';
  if (font) {
    const pathData = font.getPath(text, x, baselineY, fontSize).toPathData(2);
    if (pathData) {
      return `<path d="${pathData}" fill="${fill}" fill-opacity="${opacity}"/>`;
    }
  }
  return `<text x="${x}" y="${baselineY}" fill="${fill}" fill-opacity="${opacity}" font-family="Liberation Sans, DejaVu Sans, Arial, sans-serif" font-size="${fontSize}" font-weight="${fallbackWeight}">${escapeXml(text)}</text>`;
}

function formatBrazilDateTime(input) {
  const date = input ? new Date(input) : new Date();
  const safeDate = Number.isNaN(date.getTime()) ? new Date() : date;
  return safeDate.toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function normalizeCategory(raw) {
  const v = String(raw || '').toLowerCase().trim();
  if (v.includes('ruptur') || v.includes('falta') || v.includes('vazio') || v.includes('empty')) return 'rupture';
  if (v.includes('brand') || v.includes('marca') || v.includes('produt')) return 'brand';
  if (v.includes('expos') || v.includes('prec') || v.includes('preç') || v.includes('issue') || v.includes('etiquet')) return 'exposure';
  if (v.includes('oport') || v.includes('extra') || v.includes('display')) return 'opportunity';
  return 'exposure';
}

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function detectPanoramic(width, height) {
  return Number(width) > 0 && Number(height) > 0 && Number(width) / Number(height) >= 2.0;
}

/**
 * Aplica uma marca d'água nítida e discreta de auditoria no canto inferior direito da foto em HD:
 * Loja auditada • Área/Tipo da foto • Data e hora (Brasília).
 * Renderiza texto como vetores SVG (opentype.js + fonte embutida) para funcionar 100% em serverless (Vercel)
 * sem depender de fontes do sistema operacional, preservando resolução original (HD) e orientação EXIF.
 */
async function applyAuditWatermark({
  imagePath,
  outputDir,
  storeName,
  area,
  stage,
  promoterName,
  capturedAt,
}) {
  if (!imagePath || !fs.existsSync(imagePath)) return null;

  const sharp = getSharp();
  const { bold: fontBold, regular: fontRegular } = getFonts();
  const baseBuffer = await sharp(imagePath).rotate().toBuffer();
  const meta = await sharp(baseBuffer).metadata();
  const width = meta.width || 1280;
  const height = meta.height || 720;
  const isPanoramic = detectPanoramic(width, height);

  // Escala proporcional baseada no menor eixo relevante para ficar legível em fotos verticais, horizontais e panorâmicas
  const baseDim = isPanoramic ? height * 1.4 : Math.min(width, height);
  const scale = clamp(baseDim / 900, 0.62, 2.2);

  const desiredPrimary = Math.max(14, Math.round(22 * scale));
  const desiredSecondary = Math.max(12, Math.round(17 * scale));
  const minPrimary = Math.max(11, Math.round(12 * scale));
  const minSecondary = Math.max(10, Math.round(10.5 * scale));

  const accentW = Math.max(4, Math.round(5 * scale));
  const padLeft = Math.round(16 * scale) + accentW;
  const padRight = Math.round(16 * scale);
  const padY = Math.round(11 * scale);
  const lineGap = Math.round(8 * scale);
  const margin = Math.round(18 * scale);

  const dateLabel = formatBrazilDateTime(capturedAt);
  const stageLabel = stage ? STAGE_LABELS[stage] || stage : '';
  const areaLabel = area
    ? `${area}${isPanoramic && !String(area).toLowerCase().includes('panorâm') ? ' (Panorâmica)' : ''}`
    : isPanoramic
    ? 'Panorâmica'
    : '';
  const areaPart = [areaLabel, stageLabel].filter(Boolean).join(' • ');
  const rawLine1 = `${storeName || 'Loja Auditada'}${areaPart ? `  •  ${areaPart}` : ''}`;
  const rawLine2 = `${dateLabel}${promoterName ? `  •  ${promoterName}` : ''}  •  MERCHANDISING PRO`;

  const maxBoxW = Math.max(180, width - margin * 2);
  const maxTextW = Math.max(120, maxBoxW - padLeft - padRight);

  const fit1 = fitTextToWidth(fontBold, rawLine1, desiredPrimary, minPrimary, maxTextW);
  const fit2 = fitTextToWidth(fontRegular, rawLine2, desiredSecondary, minSecondary, maxTextW);

  const contentW = Math.max(fit1.width, fit2.width);
  const boxW = Math.min(maxBoxW, Math.ceil(contentW + padLeft + padRight));
  const boxH = Math.ceil(padY + fit1.fontSize + lineGap + fit2.fontSize + padY + Math.round(4 * scale));
  const boxX = Math.max(margin, width - boxW - margin);
  const boxY = Math.max(margin, height - boxH - margin);
  const radius = Math.round(10 * scale);

  const textX = boxX + padLeft;
  const line1Baseline = boxY + padY + Math.round(fit1.fontSize * 0.88);
  const line2Baseline = line1Baseline + lineGap + Math.round(fit2.fontSize * 0.92);

  const line1Svg = renderVectorText(fontBold, fit1.text, textX, line1Baseline, fit1.fontSize, '#ffffff', 0.98, 700);
  const line2Svg = renderVectorText(fontRegular, fit2.text, textX, line2Baseline, fit2.fontSize, '#e2e8f0', 0.94, 500);

  const svgOverlay = Buffer.from(`
    <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
      <rect x="${boxX}" y="${boxY}" width="${boxW}" height="${boxH}" rx="${radius}" fill="#0f172a" fill-opacity="0.76" stroke="#ffffff" stroke-opacity="0.24" stroke-width="${Math.max(1, Math.round(1.5 * scale))}"/>
      <rect x="${boxX + Math.round(6 * scale)}" y="${boxY + Math.round(8 * scale)}" width="${accentW}" height="${Math.max(12, boxH - Math.round(16 * scale))}" rx="${Math.round(accentW / 2)}" fill="#3b82f6"/>
      ${line1Svg}
      ${line2Svg}
    </svg>
  `);

  const baseName = path.basename(imagePath, path.extname(imagePath));
  const filename = `wm-${baseName}.jpg`;
  const targetDir = outputDir || path.dirname(imagePath);
  const watermarkedPath = path.join(targetDir, filename);

  await sharp(baseBuffer)
    .composite([{ input: svgOverlay, top: 0, left: 0 }])
    .jpeg({ quality: 96, chromaSubsampling: '4:4:4', mozjpeg: true })
    .toFile(watermarkedPath);

  return {
    watermarkedPath,
    filename,
    mimetype: 'image/jpeg',
    width,
    height,
    isPanoramic,
    watermarkText: `${fit1.text} | ${fit2.text}`,
    usedVectorFont: Boolean(fontBold && fontRegular),
  };
}

/**
 * Normaliza caixas de demarcação para o padrão [ymin, xmin, ymax, xmax] em escala 0..1000.
 * Aceita box_2d em 0..1000, 0..100 (porcentagem), 0..1 (fração) ou { x, y, width, height }.
 */
function normalizeAnnotations(rawList) {
  if (!Array.isArray(rawList)) return [];

  const result = [];
  for (const item of rawList.slice(0, 12)) {
    if (!item || typeof item !== 'object') continue;
    let ymin, xmin, ymax, xmax;

    if (Array.isArray(item.box_2d) && item.box_2d.length === 4) {
      [ymin, xmin, ymax, xmax] = item.box_2d.map(Number);
    } else if (Array.isArray(item.bbox) && item.bbox.length === 4) {
      [ymin, xmin, ymax, xmax] = item.bbox.map(Number);
    } else if (item.x !== undefined && item.y !== undefined && item.width !== undefined && item.height !== undefined) {
      xmin = Number(item.x);
      ymin = Number(item.y);
      xmax = xmin + Number(item.width);
      ymax = ymin + Number(item.height);
    } else {
      continue;
    }

    if ([ymin, xmin, ymax, xmax].some((n) => Number.isNaN(n))) continue;

    const maxCoord = Math.max(ymin, xmin, ymax, xmax);
    if (maxCoord <= 1.0) {
      ymin *= 1000;
      xmin *= 1000;
      ymax *= 1000;
      xmax *= 1000;
    } else if (maxCoord <= 100) {
      ymin *= 10;
      xmin *= 10;
      ymax *= 10;
      xmax *= 10;
    }

    if (ymin > ymax) [ymin, ymax] = [ymax, ymin];
    if (xmin > xmax) [xmin, xmax] = [xmax, xmin];

    ymin = Math.round(clamp(ymin, 0, 970));
    xmin = Math.round(clamp(xmin, 0, 970));
    ymax = Math.round(clamp(ymax, ymin + 30, 1000));
    xmax = Math.round(clamp(xmax, xmin + 30, 1000));

    const category = normalizeCategory(item.category || item.type || item.label);
    const label = String(item.label || CATEGORY_STYLE[category].label).trim().slice(0, 48);

    result.push({
      label,
      category,
      box_2d: [ymin, xmin, ymax, xmax],
    });
  }

  return result;
}

/**
 * Desenha as áreas demarcadas pela IA em alta definição sobre uma cópia da imagem original,
 * incluindo cabeçalho, legendas e rótulos renderizados com fonte vetorial embutida.
 */
async function renderAnnotatedImage({ imagePath, annotations = [], outputDir, planogramScore, storeName, area, capturedAt }) {
  if (!imagePath || !fs.existsSync(imagePath)) return null;

  const sharp = getSharp();
  const { bold: fontBold, regular: fontRegular } = getFonts();
  const baseBuffer = await sharp(imagePath).rotate().toBuffer();
  const meta = await sharp(baseBuffer).metadata();
  const width = meta.width || 1280;
  const height = meta.height || 720;
  const isPanoramic = detectPanoramic(width, height);

  const scale = isPanoramic
    ? Math.max(0.7, Math.min(1.65, height / 850))
    : Math.max(0.75, Math.min(2.2, width / 1200));
  const strokeW = Math.max(3, Math.round(5 * scale));
  const fontSize = Math.max(16, Math.round(24 * scale));
  const headerH = Math.max(44, Math.round(56 * scale));
  const footerH = Math.max(36, Math.round(44 * scale));
  const padX = Math.round(14 * scale);

  const normalized = normalizeAnnotations(annotations);
  const dateLabel = formatBrazilDateTime(capturedAt);
  const svgParts = [];

  const rawHeader = `${storeName || 'PDV'}${area ? ` • ${area}` : ''}${isPanoramic ? ' • PANORÂMICA' : ''} • ${dateLabel} • Planograma ${planogramScore ?? '-'}% (${normalized.length} área(s))`;
  const fitHeader = fitTextToWidth(fontBold, rawHeader, Math.round(fontSize * 0.78), 11, Math.max(120, width - padX * 2));
  svgParts.push(`
    <rect x="0" y="0" width="${width}" height="${headerH}" fill="#0f172a" fill-opacity="0.76"/>
    ${renderVectorText(fontBold, fitHeader.text, padX, Math.round(headerH * 0.66), fitHeader.fontSize, '#ffffff', 0.98, 700)}
  `);

  normalized.forEach((ann, idx) => {
    const [ymin, xmin, ymax, xmax] = ann.box_2d;
    const x = Math.round((xmin / 1000) * width);
    const y = Math.round((ymin / 1000) * height);
    const w = Math.max(24, Math.round(((xmax - xmin) / 1000) * width));
    const h = Math.max(24, Math.round(((ymax - ymin) / 1000) * height));
    const style = CATEGORY_STYLE[ann.category] || CATEGORY_STYLE.exposure;
    const color = style.color;

    const rawPill = `#${idx + 1} ${ann.label}`;
    const pillPadX = Math.round(padX * 0.7);
    const fitPill = fitTextToWidth(fontBold, rawPill, Math.round(fontSize * 0.82), 11, Math.max(80, width - 32 - pillPadX * 2));
    const pillH = Math.round(fitPill.fontSize * 1.85);
    const pillW = Math.min(width - 16, Math.max(Math.round(fontSize * 4), fitPill.width + pillPadX * 2));
    const pillX = clamp(x, 8, Math.max(8, width - pillW - 8));
    const pillY = y - pillH - 4 >= headerH ? y - pillH - 4 : Math.min(height - footerH - pillH - 4, y + 6);

    const cornerLen = Math.min(Math.round(w * 0.25), Math.round(h * 0.25), Math.round(28 * scale));

    svgParts.push(`
      <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${color}" fill-opacity="0.16" stroke="${color}" stroke-width="${strokeW}" rx="${Math.round(8 * scale)}"/>
      <path d="M ${x} ${y + cornerLen} L ${x} ${y} L ${x + cornerLen} ${y}
               M ${x + w - cornerLen} ${y} L ${x + w} ${y} L ${x + w} ${y + cornerLen}
               M ${x} ${y + h - cornerLen} L ${x} ${y + h} L ${x + cornerLen} ${y + h}
               M ${x + w - cornerLen} ${y + h} L ${x + w} ${y + h} L ${x + w} ${y + h - cornerLen}"
            fill="none" stroke="#ffffff" stroke-width="${Math.max(2, Math.round(strokeW * 0.6))}" stroke-linecap="round"/>
      <rect x="${pillX}" y="${pillY}" width="${pillW}" height="${pillH}" fill="${color}" rx="${Math.round(6 * scale)}"/>
      ${renderVectorText(fontBold, fitPill.text, pillX + pillPadX, pillY + Math.round(pillH * 0.72), fitPill.fontSize, '#ffffff', 0.98, 700)}
    `);
  });

  if (normalized.length === 0) {
    const mx = Math.round(width * 0.12);
    const my = Math.round(height * 0.18);
    const mw = Math.round(width * 0.76);
    const mh = Math.round(height * 0.64);
    const fitEmpty = fitTextToWidth(fontBold, 'Área geral de gôndola analisada', Math.round(fontSize * 0.8), 11, Math.max(100, mw - padX * 2));
    const emptyPillW = Math.min(mw, fitEmpty.width + padX * 2);
    const emptyPillH = Math.round(fitEmpty.fontSize * 1.9);
    svgParts.push(`
      <rect x="${mx}" y="${my}" width="${mw}" height="${mh}" fill="#f59e0b" fill-opacity="0.08" stroke="#f59e0b" stroke-width="${strokeW}" stroke-dasharray="${Math.round(14 * scale)},${Math.round(10 * scale)}" rx="${Math.round(10 * scale)}"/>
      <rect x="${mx}" y="${my}" width="${emptyPillW}" height="${emptyPillH}" fill="#f59e0b" rx="${Math.round(6 * scale)}"/>
      ${renderVectorText(fontBold, fitEmpty.text, mx + padX, my + Math.round(emptyPillH * 0.72), fitEmpty.fontSize, '#0f172a', 0.98, 700)}
    `);
  }

  const legendY = height - footerH;
  const rawLegend = 'Legenda: [Vermelho] Ruptura  •  [Azul] Marca/Produto  •  [Amarelo] Exposição/Preço  •  [Roxo] Oportunidade';
  const fitLegend = fitTextToWidth(fontRegular, rawLegend, Math.round(fontSize * 0.72), 10, Math.max(120, width - padX * 2));
  svgParts.push(`
    <rect x="0" y="${legendY}" width="${width}" height="${footerH}" fill="#0f172a" fill-opacity="0.76"/>
    ${renderVectorText(fontRegular, fitLegend.text, padX, legendY + Math.round(footerH * 0.66), fitLegend.fontSize, '#e2e8f0', 0.95, 600)}
  `);

  const svgOverlay = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${svgParts.join('\n')}</svg>`
  );

  const baseName = path.basename(imagePath, path.extname(imagePath));
  const filename = `annotated-${baseName}.jpg`;
  const targetDir = outputDir || path.dirname(imagePath);
  const annotatedPath = path.join(targetDir, filename);

  await sharp(baseBuffer)
    .composite([{ input: svgOverlay, top: 0, left: 0 }])
    .jpeg({ quality: 96, chromaSubsampling: '4:4:4', mozjpeg: true })
    .toFile(annotatedPath);

  return {
    annotatedPath,
    filename,
    mimetype: 'image/jpeg',
    width,
    height,
    isPanoramic,
    annotations: normalized,
    usedVectorFont: Boolean(fontBold && fontRegular),
  };
}

module.exports = {
  applyAuditWatermark,
  detectPanoramic,
  normalizeAnnotations,
  renderAnnotatedImage,
  formatBrazilDateTime,
  fitTextToWidth,
  CATEGORY_STYLE,
};

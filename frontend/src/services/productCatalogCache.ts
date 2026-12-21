import { apiFetch } from './api';
import {
  clearCatalogAndSearchCaches,
  getCatalogRecord,
  setCatalogRecord,
} from './offlineDb';

const CATALOG_STORE_KEY = 'catalog_products_v9';

export interface CachedProduct {
  id: number;
  sku: string;
  ean: string;
  store_code?: string;
  name: string;
  brand_id?: number | null;
  brand_name?: string;
  category?: string;
  unit?: string;
  weight?: string;
  system_price?: number;
  image_url?: string;
  source?: string;
}

export function normalizeProductGtin(value: string): string {
  return String(value || '').replace(/\D/g, '');
}

function computeGtinCheckDigit(body: string): number {
  let sum = 0;
  let weight = 3;
  for (let i = body.length - 1; i >= 0; i -= 1) {
    sum += Number(body[i]) * weight;
    weight = weight === 3 ? 1 : 3;
  }
  return (10 - (sum % 10)) % 10;
}

export function gtin14ToEan13(value: string): string | null {
  const code = normalizeProductGtin(value);
  if (code.length !== 14) return null;
  const base12 = code.slice(1, 13);
  return `${base12}${computeGtinCheckDigit(base12)}`;
}

export function isValidProductGtin(value: string): boolean {
  const code = normalizeProductGtin(value);
  if (![8, 12, 13, 14].includes(code.length)) return false;
  const checkDigit = Number(code[code.length - 1]);
  return computeGtinCheckDigit(code.slice(0, -1)) === checkDigit;
}

export function matchProductGtin(scannedRaw: string, catalogRaw: string): boolean {
  const scanned = normalizeProductGtin(scannedRaw);
  const catalog = normalizeProductGtin(catalogRaw);
  if (!scanned || !catalog) return false;
  if (scanned === catalog) return true;
  // UPC-A (12 dígitos) <-> EAN-13 com zero à esquerda
  if (scanned.length === 12 && catalog.length === 13 && `0${scanned}` === catalog) return true;
  if (scanned.length === 13 && catalog.length === 12 && scanned === `0${catalog}`) return true;
  // GTIN-14 (caixa/fardo ITF-14) <-> EAN-13 da unidade interna
  if (scanned.length === 14 && catalog.length === 13 && gtin14ToEan13(scanned) === catalog) return true;
  if (catalog.length === 14 && scanned.length === 13 && gtin14ToEan13(catalog) === scanned) return true;
  return false;
}

let memoryCatalog: CachedProduct[] = [];
let memorySyncedAt: string | null = null;

export function clearAllSearchAndCatalogCache() {
  memoryCatalog = [];
  memorySyncedAt = null;
  void clearCatalogAndSearchCaches();
}

export function getDeviceCatalog(): CachedProduct[] {
  return memoryCatalog.filter((p) => p.ean && p.ean !== 'A CONFERIR');
}

export function getDeviceCatalogSyncedAt(): string | null {
  return memorySyncedAt;
}

export function saveDeviceCatalog(products: CachedProduct[]) {
  const clean = products.filter((p) => p.ean && p.ean !== 'A CONFERIR');
  memoryCatalog = clean;
  memorySyncedAt = new Date().toISOString();
  void setCatalogRecord(CATALOG_STORE_KEY, clean);
}

export function upsertProductsInDeviceCache(newProducts: CachedProduct[]): CachedProduct[] {
  const current = getDeviceCatalog();
  const byId = new Map<number, CachedProduct>(current.map((p) => [p.id, p]));
  for (const p of newProducts) {
    if (p && p.id) byId.set(p.id, { ...byId.get(p.id), ...p });
  }
  const merged = Array.from(byId.values()).sort((a, b) => a.name.localeCompare(b.name));
  saveDeviceCatalog(merged);
  return merged;
}

/**
 * Carrega o catálogo priorizando IndexedDB (sem estourar a cota de 5MB do localStorage).
 */
export async function loadProductsWithDeviceCache(forceServer = false): Promise<CachedProduct[]> {
  if (!forceServer) {
    if (memoryCatalog.length > 0) return getDeviceCatalog();
    const idbRec = await getCatalogRecord<CachedProduct[]>(CATALOG_STORE_KEY);
    if (idbRec && Array.isArray(idbRec.data) && idbRec.data.length > 0) {
      memoryCatalog = idbRec.data;
      memorySyncedAt = idbRec.updatedAt;
      return getDeviceCatalog();
    }
  }

  const fresh = await apiFetch<CachedProduct[]>('/products');
  if (Array.isArray(fresh) && fresh.length > 0) {
    saveDeviceCatalog(fresh);
  }
  return fresh || [];
}

/**
 * Localiza um produto pelo EAN no cache local; caso não esteja presente, recarrega do banco de dados.
 */
export async function findProductByEanInCatalog(
  ean: string,
  currentProducts: CachedProduct[]
): Promise<{ product: CachedProduct | null; allProducts: CachedProduct[] }> {
  const clean = normalizeProductGtin(ean);
  if (!isValidProductGtin(clean)) return { product: null, allProducts: currentProducts };
  const localMatch = currentProducts.find((p) => matchProductGtin(clean, p.ean));
  if (localMatch) {
    return { product: localMatch, allProducts: currentProducts };
  }

  const refreshed = await loadProductsWithDeviceCache(true);
  const serverMatch = refreshed.find((p) => matchProductGtin(clean, p.ean)) || null;
  return { product: serverMatch, allProducts: refreshed };
}

export async function pullPepsicoFromOpenFoodFacts(): Promise<{
  products: CachedProduct[];
  inserted: number;
  updated: number;
  brands_processed: number;
}> {
  const res = await apiFetch<{ inserted: number; updated: number; brands_processed: number }>(
    '/openfoodfacts/pull-pepsico',
    { method: 'POST' }
  );
  const all = await apiFetch<CachedProduct[]>('/products');
  saveDeviceCatalog(all);
  return {
    products: all,
    inserted: res.inserted || 0,
    updated: res.updated || 0,
    brands_processed: res.brands_processed || 0,
  };
}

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
  return String(value || '').replace(/\\D/g, '');
}

export function isValidProductGtin(value: string): boolean {
  const code = normalizeProductGtin(value);
  if (![8, 12, 13, 14].includes(code.length)) return false;
  const digits = code.split('').map(Number);
  const checkDigit = digits.pop()!;
  let sum = 0;
  let weight = 3;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    sum += digits[i] * weight;
    weight = weight === 3 ? 1 : 3;
  }
  return (10 - (sum % 10)) % 10 === checkDigit;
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
  const localMatch = currentProducts.find((p) => normalizeProductGtin(p.ean) === clean);
  if (localMatch) {
    return { product: localMatch, allProducts: currentProducts };
  }

  const refreshed = await loadProductsWithDeviceCache(true);
  const serverMatch = refreshed.find((p) => normalizeProductGtin(p.ean) === clean) || null;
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

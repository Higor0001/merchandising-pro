import React, { useMemo, useState } from 'react';
import { Barcode, Search, Package } from 'lucide-react';
import { BarcodeScannerModal } from './BarcodeScannerModal';
import {
  findProductByEanInCatalog,
  type CachedProduct,
} from '../services/productCatalogCache';

interface ProductSelectorProps {
  products: CachedProduct[];
  value: string;
  onChange: (productId: string) => void;
  onCatalogUpdated?: (products: CachedProduct[]) => void;
  onNotify?: (type: 'ok' | 'err', msg: string) => void;
  allowEmpty?: boolean;
  emptyLabel?: string;
}

export const ProductSelector: React.FC<ProductSelectorProps> = ({
  products,
  value,
  onChange,
  onCatalogUpdated,
  onNotify,
  allowEmpty = false,
  emptyLabel = 'Selecione um produto (Opcional)',
}) => {
  const [localFilter, setLocalFilter] = useState('');
  const [scannerOpen, setScannerOpen] = useState(false);

  const filteredProducts = useMemo(() => {
    const q = localFilter.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.weight || '').toLowerCase().includes(q) ||
        (p.ean || '').toLowerCase().includes(q) ||
        (p.sku || '').toLowerCase().includes(q) ||
        (p.brand_name || '').toLowerCase().includes(q) ||
        (p.category || '').toLowerCase().includes(q)
    );
  }, [products, localFilter]);

  const selectedProduct = products.find((p) => String(p.id) === String(value));

  const handleBarcodeDetected = async (ean: string) => {
    const q = ean.trim();
    if (!q) return { ok: false, label: 'Código vazio' };
    try {
      const { product, allProducts } = await findProductByEanInCatalog(q, products);
      onCatalogUpdated?.(allProducts);
      if (product) {
        onChange(String(product.id));
        onNotify?.('ok', `Produto identificado: ${product.name}`);
        return { ok: true, label: product.name };
      } else {
        onNotify?.('err', `Produto com EAN ${q} não encontrado no catálogo.`);
        return { ok: false, label: 'Produto não encontrado no catálogo' };
      }
    } catch (err: any) {
      onNotify?.('err', err.message || 'Erro ao buscar EAN no catálogo.');
      return { ok: false, label: 'Erro ao buscar EAN' };
    }
  };

  return (
    <div className="space-y-2.5">
      {/* 1. Pesquisa Local Instantânea no Catálogo Salvo */}
      <div className="flex flex-wrap gap-2">
        <div className="flex-1 min-w-[200px] relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={localFilter}
            onChange={(e) => setLocalFilter(e.target.value)}
            placeholder={`Pesquisar entre ${products.length} produtos cadastrados (nome, gramatura, EAN, marca)...`}
            className="w-full pl-8 pr-3 py-2 border border-slate-300 rounded-xl text-xs bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
        <button
          type="button"
          onClick={() => setScannerOpen(true)}
          className="px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shrink-0"
        >
          <Barcode className="w-4 h-4" /> Ler EAN
        </button>
      </div>

      {/* 2. Seletor dos Produtos Filtrados */}
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full px-3 py-2.5 border border-slate-300 rounded-xl text-sm bg-white font-medium"
      >
        {allowEmpty && <option value="">{emptyLabel}</option>}
        {filteredProducts.length === 0 && !allowEmpty && (
          <option value="">
            {products.length === 0
              ? 'Catálogo vazio — atualize o catálogo em Configurações'
              : `Nenhum produto encontrado para "${localFilter}"`}
          </option>
        )}
        {filteredProducts.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
            {p.weight && !p.name.toLowerCase().includes(p.weight.toLowerCase().replace(/\s+/g, '')) ? ` (${p.weight})` : ''}{' '}
            {p.ean && p.ean !== 'A CONFERIR' ? `• EAN ${p.ean}` : `(${p.sku})`}
          </option>
        ))}
      </select>

      {/* 3. Ficha Completa do Produto Selecionado */}
      {selectedProduct && (
        <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center gap-3 text-xs">
          {selectedProduct.image_url ? (
            <img
              src={selectedProduct.image_url}
              alt={selectedProduct.name}
              className="w-12 h-12 object-contain rounded-lg bg-white border p-0.5 shrink-0"
            />
          ) : (
            <div className="w-12 h-12 rounded-lg bg-slate-200/70 flex items-center justify-center text-slate-500 shrink-0">
              <Package className="w-5 h-5" />
            </div>
          )}
          <div className="flex-1 min-w-0 space-y-0.5">
            <div className="font-bold text-slate-900 truncate">{selectedProduct.name}</div>
            <div className="text-slate-600 flex flex-wrap gap-x-3">
              <span>EAN: <b>{selectedProduct.ean}</b></span>
              {selectedProduct.weight && (
                <span className="px-1.5 py-0.2 rounded bg-blue-100 text-blue-800 font-bold">
                  {selectedProduct.weight}
                </span>
              )}
              {selectedProduct.brand_name && <span>Marca: <b>{selectedProduct.brand_name}</b></span>}
              {selectedProduct.category && <span>Cat: {selectedProduct.category}</span>}
              {selectedProduct.unit && <span>Emb: {selectedProduct.unit}</span>}
            </div>
            {(selectedProduct.store_code || (selectedProduct.system_price ?? 0) > 0) && (
              <div className="text-[11px] text-slate-500 flex flex-wrap gap-x-3">
                {selectedProduct.store_code && <span>Cód. Loja: <b>{selectedProduct.store_code}</b></span>}
                {(selectedProduct.system_price ?? 0) > 0 && (
                  <span>Preço ref.: <b>R$ {Number(selectedProduct.system_price).toFixed(2)}</b></span>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      <BarcodeScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDetected={handleBarcodeDetected}
      />
    </div>
  );
};

'use strict';
/*
 * Parser de cardápio (texto colado ou OCR da foto) — sem IA externa, sem custo.
 * Estrutura categorias, produtos, preços em R$ e adicionais para a
 * importação automática do painel (ou para a revisão opcional). Nada é
 * publicado aqui: item sem preço legível sai com priceCents=null e
 * needsConfirm=true ("confirmar"); o servidor deixa esse item fora da
 * importação (sem preço inventado) e ele aparece no resumo final.
 *
 * Formatos reconhecidos (exemplos):
 *   LANCHES                          <- categoria em maiúsculas (ou "Lanches:")
 *   Smash Clássico ......... R$ 24,90
 *   Pão brioche, carne 160g e queijo <- descrição (linha longa/com vírgulas)
 *   + Ovo frito (até 3) +R$ 3,00     <- adicional com quantidade máxima
 *   + Bacon crocante +R$ 5,00
 *   X-Salada                         <- sem preço: marcar "confirmar"
 * Reutilizável no navegador (window.MenuParser) e em teste Node (module.exports).
 */
(function (global) {
  function priceToCents(raw) {
    if (raw === null || raw === undefined) return null;
    const text = String(raw).replace(/[^\d.,]/g, '');
    if (!text) return null;
    let normalized;
    if (text.includes(',')) {
      // 1.234,56 -> 1234.56 ; 24,90 -> 24.90
      normalized = text.replace(/\./g, '').replace(',', '.');
    } else if (/^\d+\.\d{2}$/.test(text)) {
      normalized = text; // 24.90 (OCR trocou a vírgula)
    } else {
      normalized = text.replace(/\./g, ''); // 1.234 -> 1234 reais
    }
    const value = Number(normalized);
    if (!Number.isFinite(value) || value < 0) return null;
    return Math.round(value * 100);
  }

  // Preço no fim/na linha: R$ 24,90 | +R$ 3,00 | 24,90 (só no fim da linha)
  const PRICE_RE = /(\+?\s*R\$\s*\d{1,3}(?:\.\d{3})*(?:,\d{2})?|\+\s*R\$\s*\d+(?:,\d{2})?|\b\d{1,3}(?:\.\d{3})*,\d{2}\s*$)/i;

  function cleanName(text) {
    return String(text || '')
      .replace(/\(\s*\)/g, ' ')
      .replace(/[.·•\-–—_]{2,}/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^[\s\-–—•·*]+/, '')
      .replace(/[\s\-–—:]+$/, '')
      .trim();
  }
  function isUpperCategory(line) {
    const letters = line.replace(/[^A-Za-zÀ-ÿ]/g, '');
    if (letters.length < 3) return false;
    return letters === letters.toUpperCase() && letters !== letters.toLowerCase();
  }
  function titleCaseCategory(line) {
    // "Lanches:" / "Bebidas geladas:" — curto, sem preço, termina com dois-pontos.
    return /:$/.test(line) && line.length <= 42 && !PRICE_RE.test(line);
  }
  function maxQtyOf(line) {
    const m = /(?:até|ate|max(?:imo|ímo)?|máx(?:imo)?|quantidade\s+m[aá]xima(?:\s+de)?|limite(?:\s+de)?)\s*[:x]?\s*(\d{1,2})/i.exec(line)
      || /\(\s*x\s*(\d{1,2})\s*\)/i.exec(line);
    if (!m) return 1;
    const n = Number(m[1]);
    return Number.isInteger(n) && n >= 1 && n <= 20 ? n : 1;
  }
  function stripQtyHint(name) {
    return cleanName(name
      .replace(/\(\s*(?:até|ate|max[^)]*|máx[^)]*|quantidade[^)]*|limite[^)]*|x\s*\d+)\s*\)/gi, ' ')
      .replace(/\b(?:até|ate)\s+\d{1,2}\b/gi, ' '));
  }
  function looksLikeDescription(line) {
    // Descrição típica: começa minúscula, ou é longa e cheia de vírgulas,
    // ou lista ingredientes ("pão, carne, queijo...").
    if (/^[a-zà-ÿ]/.test(line)) return true;
    if (line.length >= 30 && (line.match(/,/g) || []).length >= 2) return true;
    return false;
  }

  function parseMenuText(text) {
    const categories = [];
    let category = null;
    let product = null;
    let addonMode = false;

    const ensureCategory = (name) => {
      category = { name: cleanName(name) || 'Cardápio', products: [] };
      categories.push(category);
      product = null;
      addonMode = false;
      return category;
    };
    const addProduct = (name, priceCents) => {
      if (!category) ensureCategory('Cardápio');
      product = {
        name: cleanName(name),
        priceCents: priceCents === undefined ? null : priceCents,
        description: '',
        addons: [],
        needsConfirm: priceCents === null || priceCents === undefined,
      };
      if (product.needsConfirm) product.confirm = true;
      category.products.push(product);
      addonMode = false;
      return product;
    };
    const addAddon = (name, priceCents, line) => {
      if (!product) {
        // Adicional solto (sem produto antes): vira produto a confirmar,
        // para aparecer no resumo/revisão em vez de sumir silenciosamente.
        addProduct(name, null);
        return;
      }
      product.addons.push({
        name: stripQtyHint(name),
        priceCents: priceCents === undefined ? null : priceCents,
        maxQty: maxQtyOf(line),
        needsConfirm: priceCents === null || priceCents === undefined,
      });
    };

    const lines = String(text || '').replace(/\r/g, '').split('\n');
    for (const rawLine of lines) {
      const line = rawLine.replace(/\s+/g, ' ').trim();
      if (!line) { continue; }
      if (/^[-=_*•·.]{3,}$/.test(line)) continue;
      if (/^\d{1,3}$/.test(line)) continue; // número de página do OCR

      // Cabeçalho de adicionais: as próximas linhas "+ ..." são adicionais.
      if (/^(adicionais|extras|acompanhamentos extras|turbine|adicione)\s*:?$/i.test(line)) {
        addonMode = true;
        continue;
      }

      const priceMatch = PRICE_RE.exec(line);
      const priceCents = priceMatch ? priceToCents(priceMatch[1]) : null;
      const beforePrice = priceMatch ? cleanName(line.slice(0, priceMatch.index)) : '';
      const isAddonLine = /^\+/.test(line)
        || /^(adicional|extra)\b/i.test(line)
        || (addonMode && priceMatch && /\+/.test(priceMatch[1]));

      if (isAddonLine && (product || priceMatch)) {
        const namePart = (priceMatch ? beforePrice : line)
          .replace(/^\+/, '')
          .replace(/^(adicional|extra)\s*:?\s*/i, '');
        addAddon(namePart, priceMatch ? priceCents : null, line);
        continue;
      }

      if (!priceMatch && (isUpperCategory(line) || titleCaseCategory(line))) {
        ensureCategory(line.replace(/:$/, ''));
        continue;
      }

      if (priceMatch && beforePrice) {
        // Em modo adicionais, linha com +R$ já caiu acima; preço comum é produto.
        addProduct(beforePrice, priceCents);
        const after = cleanName(line.slice(priceMatch.index + priceMatch[1].length));
        if (after && after.length > 3) product.description = after;
        continue;
      }

      if (!priceMatch) {
        if (!category) { ensureCategory(line.replace(/:$/, '')); continue; }
        if (product && looksLikeDescription(line)) {
          product.description = product.description ? `${product.description} ${line}` : line;
          continue;
        }
        // Nome curto sem preço: produto ilegível/sem preço -> confirmar.
        addProduct(line, null);
        continue;
      }
      // Preço sem nome (linha só com valor): não inventa produto.
    }

    // Remove categorias vazias do fim geradas por cabeçalhos repetidos,
    // mas mantém categoria com produto a confirmar.
    const result = categories.filter((c) => c.products.length > 0);
    const pending = [];
    for (const cat of result) {
      for (const prod of cat.products) {
        if (prod.needsConfirm || prod.priceCents === null) pending.push({ category: cat.name, product: prod.name });
        for (const ad of prod.addons) {
          if (ad.needsConfirm || ad.priceCents === null) pending.push({ category: cat.name, product: prod.name, addon: ad.name });
        }
      }
    }
    return { categories: result, pending, needsConfirm: pending.length > 0 };
  }

  const api = { parseMenuText, priceToCents, parsePriceToCents: priceToCents };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (global) global.MenuParser = api;
})(typeof window !== 'undefined' ? window : null);

'use strict';
/* Parser de cardápio: transforma o texto lido da foto (OCR no navegador)
   ou colado pelo dono em categorias/produtos/adicionais estruturados.
   Arquivo próprio e testável: no painel vira window.MenuParser; nos
   testes (Node) é carregado via require (module.exports condicional).

   Regras (pensadas para cardápio brasileiro real):
   - Categoria: linha em MAIÚSCULAS sem preço ("LANCHES") ou título curto
     terminado em ":" sem preço ("Bebidas:").
   - Produto: linha com preço ("X-Burger R$ 24,90", "Batata .... 18,00").
     "Nome - descrição R$ 24,90" separa nome e descrição.
   - Descrição: linha seguinte sem preço, longa ou com vírgulas.
   - Adicional: linha começando com "+" ou contendo "+R$"
     ("+ Ovo frito +R$ 3,00 (até 3)"), ligado ao último produto.
   - Item sem preço legível: entra com priceCents null e
     needsConfirm: true — na importação automática ele NÃO sobe com preço
     inventado (fica fora e aparece no resumo final); na revisão opcional
     o dono pode preencher o preço antes de publicar. */
(function (root) {
  var PRICE_RE = /(?:R\$\s*)?(\d{1,3}(?:\.\d{3})*,\d{2}|\d+,\d{2}|\d+\.\d{2}|\d+)(?!\d)/;

  function priceToCents(text) {
    var m = PRICE_RE.exec(String(text || ''));
    if (!m) return null;
    var raw = m[1];
    var cents;
    if (raw.indexOf(',') >= 0) {
      cents = Math.round(parseFloat(raw.replace(/\./g, '').replace(',', '.')) * 100);
    } else if (raw.indexOf('.') >= 0) {
      cents = Math.round(parseFloat(raw) * 100);
    } else {
      cents = parseInt(raw, 10) * 100;
    }
    return Number.isFinite(cents) ? cents : null;
  }

  /* Acha o preço "de verdade" da linha: com R$ ou no fim da linha.
     Evita confundir "carne 180g" ou "serve 2 pessoas" com preço. */
  function findPrice(line) {
    var withSymbol = /R\$\s*(\d{1,3}(?:\.\d{3})*,\d{2}|\d+,\d{2}|\d+\.\d{2}|\d+)/.exec(line);
    if (withSymbol) return { cents: priceToCents(withSymbol[0]), index: withSymbol.index, length: withSymbol[0].length };
    var atEnd = /(\d{1,3}(?:\.\d{3})*,\d{2}|\d+,\d{2}|\d+\.\d{2})\s*$/.exec(line);
    if (atEnd) return { cents: priceToCents(atEnd[1]), index: atEnd.index, length: atEnd[0].length };
    return null;
  }

  function cleanName(text) {
    return String(text || '')
      .replace(/[.…·•\-–—:;|]+\s*$/g, '')
      .replace(/^\s*[.…·•\-–—:;|]+\s*/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function titleCase(text) {
    return text.toLowerCase().replace(/(^|\s)([a-zà-ÿ])/g, function (_, sp, ch) { return sp + ch.toUpperCase(); });
  }

  function isCategoryLine(line) {
    if (findPrice(line)) return false;
    var letters = line.replace(/[^A-Za-zÀ-ÿ]/g, '');
    if (letters.length >= 3 && line === line.toUpperCase() && !/\d/.test(line)) return true;
    if (/:\s*$/.test(line) && line.length <= 40 && !line.includes(',')) return true;
    return false;
  }

  function maxQtyOf(line) {
    var m = /(?:até|ate|máx\.?|max\.?|máximo|maximo|quantidade)\s*(\d{1,2})/i.exec(line);
    if (!m) return 1;
    var n = parseInt(m[1], 10);
    return Math.min(20, Math.max(1, n || 1));
  }

  function parseAddonLine(line) {
    var price = findPrice(line);
    var namePart = price ? line.slice(0, price.index) : line;
    namePart = namePart
      .replace(/^\s*\+\s*/, '')
      .replace(/^\s*adiciona(?:l|is)\s*:?\s*/i, '')
      .replace(/\+\s*$/, '');
    var name = cleanName(namePart.replace(/\(.*?\)\s*$/, ''));
    if (!name) return null;
    return {
      name: name,
      priceCents: price ? price.cents : null,
      maxQty: maxQtyOf(line),
      needsConfirm: !price,
    };
  }

  function parseMenuText(text) {
    var lines = String(text || '')
      .split(/\r?\n/)
      .map(function (l) { return l.replace(/\s+/g, ' ').trim(); })
      .filter(Boolean);
    var categories = [];
    var currentCategory = null;
    var lastProduct = null;

    function ensureCategory(name) {
      currentCategory = { name: name, products: [] };
      categories.push(currentCategory);
      lastProduct = null;
      return currentCategory;
    }
    function addProduct(product) {
      if (!currentCategory) ensureCategory('Cardápio');
      currentCategory.products.push(product);
      lastProduct = product;
      return product;
    }

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];

      /* Linha só de adicionais ("Adicionais:") — os itens vêm nas próximas. */
      if (/^adiciona(?:l|is)\s*:?\s*$/i.test(line)) continue;

      /* Adicional: começa com "+" ou tem "+R$" / "adicional ... R$". */
      if (/^\+\s*\S/.test(line) || /\+\s*R\$/.test(line) || /^adiciona(?:l|is)\b.*R\$/i.test(line)) {
        var addon = parseAddonLine(line);
        if (addon && lastProduct) { lastProduct.addons.push(addon); continue; }
        if (addon && !lastProduct) continue; // adicional órfão: ignora
      }

      if (isCategoryLine(line)) {
        var catName = cleanName(line.replace(/:\s*$/, ''));
        if (catName === catName.toUpperCase()) catName = titleCase(catName);
        if (catName) ensureCategory(catName);
        continue;
      }

      var price = findPrice(line);
      if (price) {
        var before = cleanName(line.slice(0, price.index));
        var after = cleanName(line.slice(price.index + price.length));
        var name = before;
        var description = after;
        var dash = before.split(/\s+[-–—]\s+/);
        if (dash.length > 1 && dash[0].length <= 40) {
          name = cleanName(dash[0]);
          description = cleanName([dash.slice(1).join(' - '), after].filter(Boolean).join(' '));
        }
        if (!name) continue;
        addProduct({
          name: name,
          priceCents: price.cents,
          description: description || '',
          needsConfirm: false,
          addons: [],
        });
        continue;
      }

      /* Sem preço: descrição do último produto ou item a confirmar. */
      var looksLikeDescription = line.length > 60
        || (line.includes(',') && line.split(' ').length > 4)
        || /^[a-zà-ÿ]/.test(line);
      if (lastProduct && looksLikeDescription && !lastProduct.description) {
        lastProduct.description = cleanName(line);
        continue;
      }
      if (lastProduct && looksLikeDescription) {
        lastProduct.description = cleanName(lastProduct.description + ' ' + line);
        continue;
      }
      /* Linha curta sem preço (ex.: "Batata frita", "Suco natural R$"):
         produto com preço ilegível/ausente — confirmar antes de publicar. */
      var orphanName = cleanName(line.replace(/R\$\s*$/, ''));
      if (orphanName && orphanName.split(' ').length <= 8) {
        addProduct({
          name: orphanName,
          priceCents: null,
          description: '',
          needsConfirm: true,
          addons: [],
        });
      }
    }

    /* Remove categorias vazias no fim (ex.: título sem itens lidos). */
    categories = categories.filter(function (c) { return c.products.length > 0; });
    return { categories: categories };
  }

  var api = { parseMenuText: parseMenuText, priceToCents: priceToCents };
  root.MenuParser = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);

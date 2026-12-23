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

  /* Titulo de categoria pode trazer parenteses com tamanho/detalhe:
     "PIZZAS TRADICIONAIS (MEDIA 6 FATIAS)" e categoria (o numero do
     parenteses nao e preco nem impede o reconhecimento). */
  function categoryTitle(line) {
    return cleanName(String(line || '').replace(/\([^)]*\)\s*:?\s*$/, '').replace(/:\s*$/, ''));
  }
  function isCategoryLine(line) {
    if (findPrice(line)) return false;
    var titulo = categoryTitle(line);
    var letters = titulo.replace(/[^A-Za-zÀ-ÿ]/g, '');
    if (letters.length >= 3 && titulo === titulo.toUpperCase() && !/\d/.test(titulo)) return true;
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
        var catName = categoryTitle(line);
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


  /* Qualidade mínima da leitura (foto OCR/visão) para publicar AUTOMÁTICO.
     Leitura de cardápio em duas colunas pode "concluir" cheia de lixo:
     dezenas de itens sem preço, nomes quebrados ("* Mo óRAS",
     "Chocolate, coco ralado Tradicionais"), categoria genérica "Cardápio".
     Nesse caso o painel NÃO publica: mostra a tela honesta com opções
     (outra foto / revisar e editar / colar texto). Limiares:
     - menos de 3 produtos válidos com preço; OU
     - mais de 40% dos produtos lidos sem preço ou barrados (suspeitos); OU
     - mais de 25% dos nomes quebrados/com lixo; OU
     - metade ou mais numa categoria genérica (Cardápio/Menu/Geral) com
       mais de 25% de itens ruins.
     Cardápio simples e limpo (quase tudo com preço e nome legível) passa. */
  var GENERIC_CATEGORIES = ['cardapio', 'menu', 'geral', 'produtos', 'itens'];
  var GENERIC_PRODUCT_NAMES = ['doces', 'tradicionais', 'especiais', 'bebidas',
    'lanches', 'pizzas', 'cardapio', 'menu', 'adicionais', 'porcoes', 'sobremesas'];
  var CATEGORY_WORDS = ['tradicionais', 'especiais', 'doces', 'bebidas'];

  function normKey(text) {
    return String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase().replace(/\s+/g, ' ').trim();
  }

  /* Nome quebrado/lixo de leitura? Espelha a proteção do servidor e soma
     sinais do caso real: nome que é só o título da seção ("Doces"),
     descrição vazada terminando no título da coluna vizinha
     ("... Tradicionais"), muitos pedaços curtos ("PE F po", "A à N )"). */
  function brokenName(name, isCategory) {
    var s = String(name || '').trim();
    if (!s) return true;
    if (/R\s*\$\s*\d/i.test(s) || /\bRS\s*\d/i.test(s)) return true;
    if (/\b\d{1,4}[.,]\d{2}\b/.test(s)) return true;
    var letters = (s.match(/\p{L}/gu) || []).length;
    if (letters < 2) return true;
    var symbols = s.replace(/[\p{L}\p{N}\s\-'&()./]/gu, '').length;
    if (symbols >= 3 || (symbols >= 2 && symbols / Math.max(1, s.length) > 0.25)) return true;
    var key = normKey(s);
    var words = key.split(' ');
    if (!isCategory) {
      if (GENERIC_PRODUCT_NAMES.indexOf(key) >= 0) return true;
      if (words.length >= 3 && CATEGORY_WORDS.indexOf(words[words.length - 1]) >= 0) return true;
      if (s.indexOf(',') >= 0 && words.length >= 4) return true; // descrição vazada no nome
    }
    var shortTokens = words.filter(function (w) { return w.replace(/[^\p{L}\p{N}]/gu, '').length <= 2; }).length;
    if (words.length >= 3 && shortTokens >= 3) return true;
    if (/^[^\p{L}\p{N}]/u.test(s)) return true; // começa com símbolo/parêntese
    return false;
  }

  function assessImportQuality(categories) {
    var total = 0, valid = 0, noPrice = 0, suspect = 0, broken = 0, genericCat = 0;
    (categories || []).forEach(function (cat) {
      var catBroken = brokenName(cat && cat.name, true);
      var catGeneric = GENERIC_CATEGORIES.indexOf(normKey(cat && cat.name)) >= 0;
      ((cat && cat.products) || []).forEach(function (prod) {
        total++;
        if (catGeneric) genericCat++;
        var nameBroken = catBroken || brokenName(prod && prod.name);
        if (nameBroken) broken++;
        var price = prod ? prod.priceCents : null;
        if (price === null || price === undefined) { noPrice++; return; }
        if (!Number.isInteger(price) || price < 0 || price > 30000 || nameBroken) { suspect++; return; }
        valid++;
      });
    });
    var bad = total - valid;
    var badRatio = total ? bad / total : 1;
    var brokenRatio = total ? broken / total : 1;
    var genericRatio = total ? genericCat / total : 0;
    var reasons = [];
    if (valid < 3) reasons.push('só ' + valid + ' produto(s) válido(s) com preço (mínimo 3)');
    if (total && badRatio > 0.4) reasons.push(Math.round(badRatio * 100) + '% dos itens sem preço ou barrados (limite 40%)');
    if (total && brokenRatio > 0.25) reasons.push(Math.round(brokenRatio * 100) + '% dos nomes quebrados/ilegíveis (limite 25%)');
    if (genericRatio >= 0.5 && badRatio > 0.25) reasons.push('quase tudo caiu numa categoria genérica, sinal de colunas misturadas');
    return {
      ok: reasons.length === 0,
      total: total, valid: valid, noPrice: noPrice, suspect: suspect,
      broken: broken, bad: bad,
      badRatio: badRatio, brokenRatio: brokenRatio, genericRatio: genericRatio,
      reasons: reasons,
    };
  }

  var api = { parseMenuText: parseMenuText, priceToCents: priceToCents, assessImportQuality: assessImportQuality };
  root.MenuParser = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);

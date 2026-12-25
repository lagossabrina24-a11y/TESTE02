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
  /* Erros comuns do leitor em preço: "R5 24,9O", "24, 90", "RS 18.00". */
  function fixPrices(line) {
    return String(line || '')
      .replace(/\bR\s?[$S5§]\s*(?=[\dOolI])/g, 'R$ ')
      .replace(/(\d)\s?[,.]\s?([\dOo]{2})(?![\dOo])/g, function (_, a, b) { return a + ',' + b.replace(/[Oo]/g, '0'); })
      .replace(/R\$ [lI](?=\d)/g, 'R$ 1');
  }
  /* Cardápio que escreve "28" em vez de "28,00": só vale quando é o
     estilo da página inteira (ligado em parseMenuText). */
  var wholePrices = false;
  function findPrice(line) {
    if (wholePrices) {
      var whole = /(?:^|\s)(\d{1,3})\s*$/.exec(line);
      if (whole && parseInt(whole[1], 10) >= 2 && !/(serve|com|para|até|combo|kit|\bx)\s*$/i.test(line.slice(0, whole.index))) {
        return { cents: parseInt(whole[1], 10) * 100, index: whole.index, length: whole[0].length };
      }
    }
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
  var CATEGORY_NAME = /^(nossas? |nossos? )?(pizzas?|lanches?|hamb[uú]rguer(es)?|burgers?|smash burgers?|bebidas?|sucos?|refrigerantes?|cervejas?|drinks?|por[cç][oõ]es|por[cç][aã]o|acompanhamentos?|sobremesas?|doces|a[cç]a[ií]s?|pratos?( feitos?| principais| executivos?)?|marmitas?|marmitex|massas|saladas?|combos?|past[eé]is|salgados|espetinhos|entradas?|adicionais|sandu[ií]ches?|hot ?dogs?|cachorros? quentes?|caldos|carnes|peixes|vitaminas|sorvetes|milk ?shakes|cafés|esfihas)( (salgad|doce|tradiciona|especia|promociona|artesana|gourmet|premium|quente|gelad|frita|fri|naturai|alco[oó]lic)\S*)?$/i;
  function isCategoryLine(line) {
    if (findPrice(line)) return false;
    var titulo = categoryTitle(line);
    if (CATEGORY_NAME.test(titulo)) return true;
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

  /* "Calabresa 35,00 45,00 55,00": vários tamanhos na mesma linha. Vira um
     produto pelo menor preço e adicionais de tamanho com a diferença. */
  var SIZE_WORD = /^(pp|p|m|g|gg|broto|pequen[ao]s?|m[eé]di[ao]s?|grandes?|fam[ií]lia|gigantes?|\d{3,4} ?ml|\d+ fatias)$/i;
  var SIZE_NAMES = { p: 'Pequena', m: 'Média', g: 'Grande', gg: 'Extra grande', pp: 'Broto' };
  function sizeHeader(line) {
    var parts = String(line).replace(/[()|:\/]/g, ' ').replace(/tamanhos?|sabores|sabor/gi, ' ').trim().split(/\s+/);
    if (parts.length < 2 || parts.length > 4 || !parts.every(function (p) { return SIZE_WORD.test(p); })) return null;
    return parts.map(function (p) { return SIZE_NAMES[p.toLowerCase()] || (p.charAt(0).toUpperCase() + p.slice(1).toLowerCase()); });
  }
  function severalPrices(line) {
    var unit = wholePrices ? '\\d{1,3}(?:,\\d{2})?' : '\\d{1,3},\\d{2}';
    var m = new RegExp('((?:(?:R\\$\\s*)?' + unit + '[\\s|/\\-–]*){2,4})$').exec(line);
    if (!m) return null;
    var values = (m[1].match(new RegExp(unit, 'g')) || []).map(priceToCents);
    if (values.length < 2 || values.length > 4) return null;
    for (var i = 1; i < values.length; i++) if (values[i] <= values[i - 1]) return null;
    return { values: values, index: m.index };
  }

  function parseMenuText(text) {
    var lines = String(text || '')
      .split(/\r?\n/)
      .map(function (l) { return fixPrices(l.replace(/\s+/g, ' ').trim()); })
      .filter(Boolean);
    var decimal = lines.filter(function (l) { return /\d[,.]\d{2}\s*$/.test(l); }).length;
    var whole = lines.filter(function (l) { return /[A-Za-zÀ-ÿ).]\s+(R\$ ?)?\d{1,3}\s*$/.test(l) || /ml\s+\d{1,3}\s*$/i.test(l); }).length;
    wholePrices = whole >= 3 && whole > decimal * 2;
    var sizes = null;
    /* Estilo "nome / descrição / preço", um embaixo do outro: tudo entre
       um preço e o próximo é o mesmo produto. */
    function onlyPrice(l) {
      var p = findPrice(l);
      return !!p && !cleanName(l.slice(0, p.index)) && !cleanName(l.slice(p.index + p.length));
    }
    var alone = lines.filter(onlyPrice).length;
    if (alone >= 3 && alone > lines.filter(function (l) { return findPrice(l) && !onlyPrice(l); }).length) {
      var stacked = []; var block = [];
      lines.forEach(function (l, i) {
        if (onlyPrice(l)) {
          if (block.length) {
            stacked.push(block[0].replace(/:\s*$/, '') + ' ' + l);
            if (block.length > 1) stacked.push(block.slice(1).join(' ').replace(/:\s*$/, '').replace(/^./, function (c) { return c.toLowerCase(); }));
          }
          block = [];
        } else if (findPrice(l)) { // nome e preço já na mesma linha
          stacked = stacked.concat(block); block = []; stacked.push(l);
        } else if ((CATEGORY_NAME.test(categoryTitle(l)) && !(lines[i + 1] && onlyPrice(lines[i + 1]))) || (!block.length && isCategoryLine(l) && /:\s*$/.test(l) && !stacked.length)) {
          stacked = stacked.concat(block); block = []; stacked.push(l);
        } else block.push(l);
      });
      lines = stacked.concat(block);
    }
    var categories = [];
    var currentCategory = null;
    var lastProduct = null;
    var inAddons = false; // dentro da seção "Adicionais"
    var sharedAddons = [];

    function ensureCategory(name) {
      inAddons = false;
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
      if (/^(adiciona(?:l|is)|extras?|acr[eé]scimos?)\s*:?\s*$/i.test(line)) { inAddons = true; continue; }

      /* Adicional: começa com "+" ou tem "+R$" / "adicional ... R$". */
      if (/^\+\s*\S/.test(line) || /\+\s*R\$/.test(line) || /^adiciona(?:l|is)\b.*R\$/i.test(line)) {
        var addon = parseAddonLine(line);
        if (addon && lastProduct) { lastProduct.addons.push(addon); continue; }
        if (addon && !lastProduct) continue; // adicional órfão: ignora
      }

      var header = sizeHeader(line);
      if (header) { sizes = header; continue; }

      if (isCategoryLine(line)) {
        var catName = categoryTitle(line);
        if (catName === catName.toUpperCase()) catName = titleCase(catName);
        if (catName) ensureCategory(catName);
        continue;
      }

      /* Seção "Adicionais" com lista própria: vale para os produtos
         principais, não vira produto solto no cardápio. */
      if (inAddons) {
        var shared = parseAddonLine(line);
        if (shared) sharedAddons.push(shared);
        continue;
      }

      var many = severalPrices(line);
      var manyName = many && cleanName(line.slice(0, many.index));
      if (many && manyName) {
        var parts2 = manyName.split(/\s+[-–—]\s+/);
        addProduct({
          name: cleanName(parts2[0]), priceCents: many.values[0],
          description: cleanName(parts2.slice(1).join(' - ')), needsConfirm: false,
          addons: many.values.slice(1).map(function (v, k) {
            return { name: 'Tamanho ' + (sizes && sizes.length === many.values.length ? sizes[k + 1] : (k + 2)), priceCents: v - many.values[0], maxQty: 1, needsConfirm: false };
          }),
        });
        continue;
      }

      var price = findPrice(line);
      /* Preço sozinho na linha pertence ao produto logo acima. */
      if (price && !cleanName(line.slice(0, price.index)) && !cleanName(line.slice(price.index + price.length))) {
        if (lastProduct && lastProduct.priceCents === null) { lastProduct.priceCents = price.cents; lastProduct.needsConfirm = false; }
        continue;
      }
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
        || /^[a-zà-ÿ]/.test(line)
        /* logo abaixo de um produto com preço, "Molho, mussarela e orégano"
           é a descrição dele, não outro produto */
        || (lastProduct && lastProduct.priceCents !== null && !lastProduct.description
          && (line.includes(',') || (/\se\s/.test(line) && line.split(' ').length >= 3)));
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
      if (orphanName.replace(/[^A-Za-zÀ-ÿ]/g, '').length >= 3 && orphanName.split(' ').length <= 8) {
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
    if (sharedAddons.length) {
      var side = /bebida|refrigerante|suco|cerveja|drink|agua|sobremesa|doce|vitamina|cafe|porc|acompanhamento/;
      var main = categories.filter(function (c) { return !side.test(normKey(c.name)); });
      (main.length ? main : categories).forEach(function (c) {
        c.products.forEach(function (prod) {
          sharedAddons.forEach(function (a) {
            if (prod.addons.length < 30 && !prod.addons.some(function (b) { return normKey(b.name) === normKey(a.name); })) {
              prod.addons.push({ name: a.name, priceCents: a.priceCents, maxQty: a.maxQty, needsConfirm: a.needsConfirm });
            }
          });
        });
      });
    }
    return { categories: categories };
  }


  /* ---------- da posição das palavras na foto para linhas de cardápio ----------
     O leitor devolve palavras soltas com a posição de cada uma. Aqui elas
     voltam a ser "nome ... preço": junta o que está na mesma altura, separa
     as colunas de verdade (só quando há preços entre uma e outra) e marca
     título maior que o resto como categoria.
     words: [{ text, confidence, bbox: {x0,y0,x1,y1} }] */
  var PRICE_TOKEN = /^(R\$?|R[S5]|\$)?\s*\d{1,3}([.,]\s?[\dOo]{2})?$/;
  /* Foto tirada de lado: cada altura da página tem uma inclinação própria.
     Mede pela linha de base das palavras e devolve uma função que
     "endireita" a altura de cada palavra. Sem isso, o preço da direita
     cairia na linha do vizinho. */
  function straighten(textLines, H) {
    var pts = [];
    (textLines || []).forEach(function (l) {
      var b = l.baseline; if (!b || l.confidence < 40) return;
      var w = b.x1 - b.x0; if (w < H * 4) return;
      var m = (b.y1 - b.y0) / w; if (Math.abs(m) > 0.2) return;
      pts.push({ x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2, m: m, w: Math.min(w, H * 40) });
    });
    if (pts.length < 3) return function (x, y) { return y; };
    function weightedMedian(list, key) {
      var o = list.slice().sort(function (a, b) { return a[key] - b[key]; }); var t = o.reduce(function (k, p) { return k + p.w; }, 0) / 2;
      for (var i = 0; i < o.length; i++) { t -= o[i].w; if (t <= 0) return o[i][key]; }
      return 0;
    }
    var mid = weightedMedian(pts, 'm');
    var good = pts.filter(function (q) { return Math.abs(q.m - mid) < 0.06; });
    var sw = 0, sy = 0, sm = 0, sx = 0;
    good.forEach(function (q) { sw += q.w; sy += q.y * q.w; sm += q.m * q.w; sx += q.x * q.w; });
    var my = sy / sw, mm = sm / sw, mx = sx / sw, a = 0, c = 0;
    good.forEach(function (q) { a += q.w * (q.y - my) * (q.m - mm); c += q.w * (q.y - my) * (q.y - my); });
    var spread = Math.sqrt(c / sw);
    var k = good.length >= 6 && spread > H * 4 ? a / c : 0;
    if (Math.abs(k * spread) > 0.09) k = 0;
    return function (x, y) { return y - (mm + k * (y - my)) * (x - mx); };
  }
  function linesFromWords(words, textLines) {
    var list = (words || []).map(function (w) {
      var text = String(w.text || '').replace(/[.…·_]{2,}|[|~*«»"“”]/g, '').trim();
      return { text: text, conf: w.confidence, x0: w.bbox.x0, x1: w.bbox.x1, y0: w.bbox.y0, y1: w.bbox.y1, h: w.bbox.y1 - w.bbox.y0, yc: (w.bbox.y0 + w.bbox.y1) / 2 };
    }).filter(function (w) {
      if (!w.text || !/[\p{L}\p{N}$+]/u.test(w.text)) return false;
      if (/^[ceosau.\-–—]{4,}$/i.test(w.text) && !/[aou][^aeou]/i.test(w.text)) return false; // pontilhado lido como letras
      return w.conf >= (/\d/.test(w.text) ? 20 : 35);
    });
    if (!list.length) return [];
    var hs = list.map(function (w) { return w.h; }).sort(function (a, b) { return a - b; });
    var H = hs[Math.floor(hs.length / 2)] || 20;
    list = list.filter(function (w) { return w.h > H * 0.3 && w.h < H * 5; });

    /* 1) linhas por altura; 2) trechos separados por espaço grande */
    function rowsOf(items) {
      var rows = [];
      items.slice().sort(function (a, b) { return a.yc - b.yc; }).forEach(function (w) {
        var row = null;
        for (var i = rows.length - 1; i >= 0 && i >= rows.length - 4; i--) {
          if (Math.abs(rows[i].yc - w.yc) < Math.min(rows[i].h, Math.max(w.h, H * 0.7)) * 0.5) { row = rows[i]; break; }
        }
        if (!row) { row = { yc: w.yc, h: w.h, items: [] }; rows.push(row); }
        row.items.push(w);
        row.yc = row.items.reduce(function (s, k) { return s + k.yc; }, 0) / row.items.length;
        row.h = Math.max(row.h, w.h);
      });
      rows.forEach(function (r) { r.items.sort(function (a, b) { return a.x0 - b.x0; }); });
      return rows.sort(function (a, b) { return a.yc - b.yc; });
    }
    var fix = straighten(textLines, H);
    list.forEach(function (w) { w.yc = fix((w.x0 + w.x1) / 2, w.yc); });
    var segments = [];
    rowsOf(list).forEach(function (row) {
      var cur = null;
      row.items.forEach(function (w) {
        if (cur && w.x0 - cur.x1 < Math.max(row.h, H) * 1.15) { cur.items.push(w); cur.x1 = Math.max(cur.x1, w.x1); } else { cur = { x0: w.x0, x1: w.x1, yc: row.yc, items: [w] }; segments.push(cur); }
      });
    });
    segments.forEach(function (s) {
      s.text = s.items.map(function (w) { return w.text; }).join(' ');
      s.price = PRICE_TOKEN.test(s.text.replace(/\s/g, ''));
    });
    var texts = segments.filter(function (s) { return !s.price && s.text.replace(/[^\p{L}]/gu, '').length >= 3; });
    var prices = segments.filter(function (s) { return s.price || /\d[.,]\d{2}\s*$/.test(s.text); });
    var left = Math.min.apply(null, list.map(function (w) { return w.x0; }));
    var width = Math.max.apply(null, list.map(function (w) { return w.x1; })) - left;

    /* 3) colunas: bordas esquerdas que se repetem */
    var groups = [];
    texts.slice().sort(function (a, b) { return a.x0 - b.x0; }).forEach(function (s) {
      var g = groups[groups.length - 1];
      if (g && s.x0 - g.last < H * 1.2) { g.n++; g.last = s.x0; } else groups.push({ x0: s.x0, last: s.x0, n: 1 });
    });
    var starts = [];
    groups.filter(function (g) { return g.n >= 3 && g.n >= texts.length * 0.12; }).forEach(function (g) {
      var prev = starts[starts.length - 1];
      if (prev === undefined) { starts.push(g.x0); return; }
      var between = prices.filter(function (p) { return p.x0 > prev - H * 1.5 && p.x1 < g.x0 + H * 0.5 && p.x1 > prev + H; }).length;
      if (g.x0 - prev > width * 0.2 && between >= 2) starts.push(g.x0);
    });
    if (!starts.length) starts.push(left);
    var columns = starts.map(function () { return []; });
    segments.forEach(function (s) {
      var k = 0;
      for (var i = 1; i < starts.length; i++) if (s.x0 >= starts[i] - H * 1.5) k = i;
      s.items.forEach(function (w) { columns[k].push(w); });
    });

    /* 4) texto final, coluna por coluna */
    var out = [];
    columns.forEach(function (items) {
      var rows = rowsOf(items);
      /* Preço à direita que ficou fora da altura do nome: volta para o
         nome mais próximo só quando a distância é clara. Se couber em
         dois nomes, o preço é descartado e o item fica "confirmar" —
         melhor sem preço do que com o preço do vizinho. */
      var isPriceRow = function (r) { return PRICE_TOKEN.test(r.items.map(function (w) { return w.text; }).join('')); };
      var isBeside = function (n, r) { return n.items[n.items.length - 1].x1 < r.items[0].x0; };
      var names = rows.filter(function (r) { return !isPriceRow(r); });
      rows.filter(isPriceRow).forEach(function (r) {
        var near = names.filter(function (n) { return isBeside(n, r); })
          .map(function (n) { return { n: n, dy: Math.abs(n.yc - r.yc) }; }).sort(function (a, b) { return a.dy - b.dy; });
        if (!near.length || near[0].dy > r.h * 2.2) return; // preço embaixo do nome: o texto resolve
        var clear = !near[1] || near[0].dy < near[1].dy * 0.45;
        var free = !/\d$/.test(near[0].n.items[near[0].n.items.length - 1].text);
        if (clear && free) near[0].n.items = near[0].n.items.concat(r.items);
        rows.splice(rows.indexOf(r), 1);
      });
      var priced = rows.filter(function (r) { return /\d/.test(r.items[r.items.length - 1].text); }).map(function (r) { return r.h; }).sort(function (a, b) { return a - b; });
      var ref = priced[Math.floor(priced.length / 2)] || H;
      rows.forEach(function (r) {
        var line = r.items.map(function (w) { return w.text; }).join(' ').replace(/\s+([,.;:])/g, '$1');
        line = fixPrices(line);
        var isTitle = r.h > ref * 1.22 && !/\d/.test(line) && !/,/.test(line) && line.length <= 40;
        out.push(isTitle ? line.replace(/[:.\-\s]+$/, '') + ':' : line);
      });
    });
    return out;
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

  var api = { parseMenuText: parseMenuText, linesFromWords: linesFromWords, priceToCents: priceToCents, assessImportQuality: assessImportQuality };
  root.MenuParser = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);

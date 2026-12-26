/**
 * Pizzaria de exemplo, só para testar a prévia. Depende da variável PREVIA,
 * que existe apenas em [previews.vars] do wrangler.toml: o site real nunca
 * recebe esta loja.
 */
import { one, batch } from './db.js';
import { nowIso } from './util.js';

const SLUG = 'bella-massa';
const TAMANHOS = [['Tamanho Pequena', 0, 1], ['Tamanho Média', 800, 1], ['Tamanho Grande', 1600, 1]];
const SALGADOS = [['Cheddar', 500, 2], ['Bacon', 500, 3], ['Calabresa', 500, 3], ['Frango desfiado', 600, 2], ['Cebola', 200, 2], ['Tomate', 250, 2], ['Manjericão', 200, 2], ['Azeitona', 300, 2], ['Milho', 200, 2], ['Champignon', 400, 2]];
const DOCES = [['Morango', 400, 3], ['Banana', 300, 3], ['Confete', 300, 2], ['Leite condensado', 300, 2]];
const LOJA = [
  ['Pizzas salgadas', [...TAMANHOS, ...SALGADOS], [
    ['Calabresa', 'Mussarela, calabresa fatiada e cebola', 4290], ['Marguerita', 'Mussarela, tomate e manjericão', 4190],
    ['Portuguesa', 'Mussarela, presunto, ovos, cebola, ervilha e azeitona', 4690], ['Frango com Catupiry', 'Mussarela, frango desfiado e catupiry', 4590],
    ['Vegetariana', 'Mussarela, brócolis, palmito, champignon, tomate e milho', 4490]]],
  ['Pizzas doces', [...TAMANHOS, ...DOCES], [['Chocolate com Morango', 'Chocolate ao leite e morango', 4490], ['Banana com Canela', 'Banana, leite condensado e canela', 3990]]],
  ['Bebidas', [], [['Refrigerante lata 350 ml', 'Lata gelada', 650]]],
];
export async function garantirPrevia(env) {
  if (env.PREVIA !== 'true') return;
  const ja = await one(env.DB, 'SELECT id, hero_call FROM establishments WHERE slug = ?', SLUG); const frase = ["UPDATE establishments SET hero_call = 'Monte a sua pizza a partir de R$ 41,90', opening_hours = 'das 18h às 23h30' WHERE slug = ?", SLUG];
  if (ja) { if (!ja.hero_call) await batch(env.DB, [frase]); return; }
  const st = [[`INSERT INTO establishments (slug, name, kind, tagline, address, whatsapp, delivery_fee_cents, eta_min, eta_max, free_above_cents, is_open, created_at)
    VALUES (?, 'Bella Massa (exemplo)', 'pizzaria', 'Massa fina, forno bem quente', 'Endereço de teste', '(11) 99999-0000', 600, 35, 55, 8000, 1, ?)`, SLUG, nowIso()]];
  const cat = 'SELECT c.id FROM categories c JOIN establishments e ON e.id = c.establishment_id WHERE e.slug = ? AND c.name = ?';
  LOJA.forEach(([nome, adicionais, produtos], i) => {
    st.push(['INSERT INTO categories (establishment_id, name, sort) SELECT id, ?, ? FROM establishments WHERE slug = ?', nome, i, SLUG]);
    for (const [n, d, preco] of produtos) {
      st.push([`INSERT INTO products (establishment_id, category_id, name, description, price_cents, image, model_kind, available)
        SELECT id, (${cat}), ?, ?, ?, '', 'plate', 1 FROM establishments WHERE slug = ?`, SLUG, nome, n, d, preco, SLUG]);
      for (const [a, valor, max] of adicionais) st.push([`INSERT INTO addons (product_id, name, price_cents, max_qty) SELECT p.id, ?, ?, ? FROM products p WHERE p.category_id = (${cat}) AND p.name = ?`, a, valor, max, SLUG, nome, n]);
    }
  });
  st.push(frase);
  /* duas visitas ao mesmo tempo: a segunda bate no endereço único e desiste */
  await batch(env.DB, st).catch((e) => { if (!/UNIQUE/i.test(String(e && e.message))) throw e; });
}

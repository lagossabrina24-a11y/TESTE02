/* Palco da página inicial: o mesmo motor do cardápio montando, em
   sequência, um lanche, uma pizza, um açaí e um prato. */
import { montar, cenaDoProduto } from '/cliente/montagem.js?v=20261226d';

const PRATOS = [
  ['lanche', 'Hambúrguer da casa', 'carne, cheddar, bacon, tomate, alface'],
  ['pizza', 'Pizza portuguesa', 'presunto, ovo, cebola, azeitona, ervilha'],
  ['tigela', 'Açaí na tigela', 'morango, banana, granola, leite condensado'],
  ['prato', 'Prato feito', 'arroz, feijão, fritas, salada, bife'],
];
const palco = document.getElementById('palco'); const nome = document.getElementById('palcoNome');
const parado = matchMedia('(prefers-reduced-motion: reduce)').matches;
let i = 0; let atual = null; let visivel = true;
async function proximo() {
  if (!visivel || document.hidden) { setTimeout(proximo, 1200); return; }
  const [forma, name, description] = PRATOS[i % PRATOS.length]; i++;
  try {
    const cena = cenaDoProduto({ name, description, baseIngredients: [] }, forma, {});
    const novo = await montar(palco, cena); if (atual) atual.destruir(); atual = novo; nome.textContent = name;
  } catch { return; }
  if (!parado) setTimeout(proximo, 5200);
}
new IntersectionObserver(([e]) => { visivel = e.isIntersecting; }).observe(palco);
proximo();

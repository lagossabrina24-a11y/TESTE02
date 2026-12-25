/* Estúdio de imagens da PRÉVIA: cria foto de ingrediente com o Workers AI
   para montar a biblioteca do cardápio. Só existe onde GERADOR_HASH está
   definido (bloco [previews.vars]); no site real a rota responde 404. */
const MODELO = '@cf/black-forest-labs/flux-2-klein-4b';
export async function gerarImagem(request, env) {
  if (!env.GERADOR_HASH || !env.AI) return new Response('Não encontrado', { status: 404 });
  const chave = request.headers.get('x-chave') || '';
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(chave));
  const hash = [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
  if (hash !== env.GERADOR_HASH) return new Response('Não encontrado', { status: 404 });
  const { prompt, seed, lado, altura, imagens } = await request.json();
  const form = new FormData();
  form.append('prompt', String(prompt).slice(0, 1500));
  form.append('width', String(lado || 1024)); form.append('height', String(altura || lado || 1024));
  (imagens || []).slice(0, 3).forEach((b64, i) => { const u = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); form.append(`input_image_${i}`, new Blob([u], { type: 'image/jpeg' }), `i${i}.jpg`); });
  if (seed) form.append('seed', String(seed));
  const corpo = new Response(form);
  try {
    const r = await env.AI.run(MODELO, { multipart: { body: corpo.body, contentType: corpo.headers.get('content-type') } });
    const bytes = Uint8Array.from(atob(r.image), (c) => c.charCodeAt(0));
    return new Response(bytes, { headers: { 'content-type': bytes[0] === 0xff ? 'image/jpeg' : 'image/png' } });
  } catch (err) { return new Response(String((err && err.message) || err).slice(0, 400), { status: 502 }); }
}

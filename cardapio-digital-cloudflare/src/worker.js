/**
 * Worker único, três frentes separadas (mesma regra da versão Node):
 *   cardapio.<BASE_DOMAIN>  -> só o app do cliente
 *   painel.<BASE_DOMAIN>    -> só o painel do dono (noindex)
 *   admin.<BASE_DOMAIN>     -> só o super-admin (noindex)
 *   api.<BASE_DOMAIN>       -> só a API
 * Sem BASE_DOMAIN (workers.dev): / e /portal/ = portal da plataforma
 * (criar conta / entrar / demonstração), /loja/<slug> = cliente,
 * /painel/ = painel, /admin/ = super-admin, /api = API.
 * No host do cliente (cardapio.*), / continua sendo o cliente e
 * /portal responde 404 — o cardápio nunca aponta para fora dele.
 * O app do cliente nunca recebe arquivos do painel/admin: em host de
 * cliente, /painel e /admin respondem 404.
 *
 * Arquivos estáticos vêm do Workers Assets (public/): pedidos a arquivos
 * são gratuitos e não consomem o limite de requisições do Worker. As
 * rotas de página e da API passam por aqui (run_worker_first).
 */
import { handleApi } from './api.js';
import { gerarImagem } from './gerador.js';
import { ensureSeed } from './seed.js';
import { json } from './util.js';

const CSP = "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; base-uri 'self'; frame-ancestors 'self'";
/* Só o painel carrega bibliotecas sob demanda via CDN (QR Code e OCR da
   importação por foto, no navegador do dono). Cliente, portal e admin
   seguem com a CSP estrita acima.
   'wasm-unsafe-eval' é obrigatório só aqui: sem ele o Chrome (Android)
   bloqueia a compilação do WebAssembly do Tesseract.js e a leitura da
   foto nunca termina. Não é 'unsafe-eval' — só permite compilar Wasm. */
const CSP_PAINEL = "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; "
  + "script-src 'self' 'wasm-unsafe-eval' https://cdn.jsdelivr.net; worker-src 'self' blob: https://cdn.jsdelivr.net; "
  + "connect-src 'self' https://cdn.jsdelivr.net; "
  + "base-uri 'self'; frame-ancestors 'self'";

function securityHeaders(area) {
  const h = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'X-Frame-Options': 'SAMEORIGIN',
    'Content-Security-Policy': area === 'painel' ? CSP_PAINEL : CSP,
  };
  if (area === 'painel' || area === 'admin') h['X-Robots-Tag'] = 'noindex, nofollow';
  return h;
}

function areaForHost(env, host) {
  if (String(env.SERVICE_MODE || 'auto').toLowerCase() === 'single') return null;
  const h = String(host || '').split(':')[0].toLowerCase();
  const base = (env.BASE_DOMAIN || '').toLowerCase();
  if (base && (h === base || h.endsWith(`.${base}`))) {
    if (h.startsWith('painel.')) return 'painel';
    if (h.startsWith('admin.')) return 'admin';
    if (h.startsWith('api.')) return 'api';
    return 'cliente';
  }
  if (h.startsWith('painel.')) return 'painel';
  if (h.startsWith('admin.')) return 'admin';
  if (h.startsWith('api.')) return 'api';
  return null; // fallback por rotas (workers.dev)
}

function corsHeaders(env, request) {
  const origin = request.headers.get('origin') || '';
  const allowed = new Set();
  const base = (env.BASE_DOMAIN || '').toLowerCase();
  if (base) {
    allowed.add(`https://cardapio.${base}`);
    allowed.add(`https://painel.${base}`);
    allowed.add(`https://admin.${base}`);
  }
  if (allowed.has(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
    return {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Admin-Token, X-Setup-Token',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
      Vary: 'Origin',
    };
  }
  return {};
}

function withHeaders(response, extra) {
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(extra)) headers.set(k, v);
  return new Response(response.body, { status: response.status, headers });
}

async function serveAsset(env, request, url, area) {
  // Candidatos: caminho direto (/painel/app.js no modo único) e caminho com
  // prefixo da área (/app.js no host painel.<domínio>).
  const candidates = [url.pathname];
  if (!url.pathname.startsWith(`/${area}/`)) candidates.push(`/${area}${url.pathname}`);
  for (const path of candidates) {
    const req = path === url.pathname ? request : new Request(new URL(path, url.origin), { method: 'GET' });
    const res = await env.ASSETS.fetch(req);
    if (res.status !== 404) {
      /* arquivo com ?v= muda de endereço a cada versão: pode ficar guardado */
      const versionado = url.searchParams.has('v') && !(res.headers.get('content-type') || '').includes('text/html');
      return withHeaders(res, {
        ...securityHeaders(area),
        'Cache-Control': versionado ? 'public, max-age=31536000, immutable' : (url.pathname.startsWith('/painel/ocr/') ? 'public, max-age=604800' : 'no-cache'),
      });
    }
  }
  // SPA: rota sem extensão serve o index do app da área.
  const clean = url.pathname.replace(/^\/+/, '');
  const last = clean.split('/').pop() || '';
  if (!last.includes('.')) {
    const indexReq = new Request(new URL(`/${area}/index.html`, url.origin), { method: 'GET' });
    const indexRes = await env.ASSETS.fetch(indexReq);
    if (indexRes.status !== 404) {
      return withHeaders(indexRes, { ...securityHeaders(area), 'Cache-Control': 'no-cache' });
    }
  }
  return new Response('Não encontrado', { status: 404, headers: securityHeaders(area) });
}

function robots(area) {
  const body = area === 'cliente'
    ? 'User-agent: *\nDisallow: /painel\nDisallow: /admin\n'
    : 'User-agent: *\nDisallow: /\n';
  return new Response(body, { status: 200, headers: { ...securityHeaders(area), 'Content-Type': 'text/plain' } });
}

export default {
  async fetch(request, env) {
    try {
      const url = new URL(request.url);
      const cors = corsHeaders(env, request);
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

      if (url.pathname === '/api/gerador' && request.method === 'POST') return gerarImagem(request, env);
      if (url.pathname.startsWith('/api/')) {
        await ensureSeed(env);
        const res = await handleApi(env, request, url);
        return Object.keys(cors).length ? withHeaders(res, cors) : res;
      }

      const area = areaForHost(env, url.hostname);

      if (area === 'api') {
        return json(200, { service: 'cardapio-digital api', health: '/api/health' });
      }
      if (area === 'admin') {
        if (url.pathname === '/robots.txt') return robots('admin');
        return serveAsset(env, request, url, 'admin');
      }
      if (area === 'painel') {
        if (url.pathname === '/robots.txt') return robots('painel');
        if (url.pathname === '/admin' || url.pathname.startsWith('/admin/')) {
          return new Response('Não encontrado', { status: 404, headers: securityHeaders('painel') });
        }
        return serveAsset(env, request, url, 'painel');
      }
      if (area === 'cliente') {
        if (url.pathname === '/painel' || url.pathname.startsWith('/painel/')
          || url.pathname === '/admin' || url.pathname.startsWith('/admin/')
          || url.pathname === '/portal' || url.pathname.startsWith('/portal/')) {
          return new Response('Não encontrado', { status: 404, headers: securityHeaders('cliente') });
        }
        return serveAsset(env, request, url, 'cliente');
      }

      // Serviço único / fallback por rotas (workers.dev, sem domínio)
      if (url.pathname === '/') return serveAsset(env, request, url, 'portal');
      if (url.pathname === '/portal') return Response.redirect(new URL('/portal/', url).toString(), 302);
      if (url.pathname.startsWith('/portal/')) return serveAsset(env, request, url, 'portal');
      if (url.pathname === '/admin') return Response.redirect(new URL('/admin/', url).toString(), 302);
      if (url.pathname.startsWith('/admin/')) return serveAsset(env, request, url, 'admin');
      if (url.pathname === '/painel') return Response.redirect(new URL('/painel/', url).toString(), 302);
      if (url.pathname.startsWith('/painel/')) return serveAsset(env, request, url, 'painel');
      if (url.pathname === '/robots.txt') return robots('cliente');
      return serveAsset(env, request, url, 'cliente');
    } catch (err) {
      console.error(err);
      return json(500, { error: 'Erro interno do servidor.', code: 'internal' });
    }
  },
};

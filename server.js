'use strict';
/**
 * Servidor único, três frentes separadas pelo Host (agnóstico de domínio):
 *   cardapio.<BASE_DOMAIN>  -> só o app do cliente (public/cliente)
 *   painel.<BASE_DOMAIN>    -> só o app do painel (public/painel), noindex
 *   api.<BASE_DOMAIN>       -> só a API
 * Sem BASE_DOMAIN / SERVICE_MODE=single (link público único): / = portal da
 * plataforma (criar conta/entrar/demonstração), /loja/<slug> = cliente,
 * /painel = painel, /admin = super-admin, /api = API. No host cardapio.*
 * o cliente fica em / e o portal responde 404; painel.* não muda.
 * O app do cliente nunca recebe arquivos do painel: são pastas distintas e o
 * Host cardapio.* responde 404 para qualquer caminho do painel.
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { openDb } = require('./src/db');
const { seedIfEmpty } = require('./src/seed');
const { handleApi } = require('./src/api');
const { ASSETS_DATA } = require('./src/assets-data');

const PORT = Number(process.env.PORT || 3000);
const BASE_DOMAIN = (process.env.BASE_DOMAIN || '').toLowerCase();
const ROOT = __dirname;
const CLIENT_DIR = path.join(ROOT, 'public', 'cliente');
const PANEL_DIR = path.join(ROOT, 'public', 'painel');
const ADMIN_DIR = path.join(ROOT, 'public', 'admin');
const PORTAL_DIR = path.join(ROOT, 'public', 'portal');

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.json': 'application/json', '.txt': 'text/plain; charset=utf-8', '.ico': 'image/x-icon' };

const db = openDb();
if (seedIfEmpty(db)) console.log('Seed aplicado (primeira execução).');

function areaForHost(host) {
  // SERVICE_MODE=single: um endereço só (ex.: subdomínio temporário onrender.com)
  // serve cliente, painel por rota separada e API. É o modo do teste público sem domínio.
  if ((process.env.SERVICE_MODE || 'auto').toLowerCase() === 'single') return null;
  const h = String(host || '').split(':')[0].toLowerCase();
  if (BASE_DOMAIN && (h === BASE_DOMAIN || h.endsWith(`.${BASE_DOMAIN}`))) {
    if (h.startsWith('painel.')) return 'painel';
    if (h.startsWith('admin.')) return 'admin';
    if (h.startsWith('api.')) return 'api';
    return 'cliente';
  }
  if (h.startsWith('painel.')) return 'painel';
  if (h.startsWith('admin.')) return 'admin';
  if (h.startsWith('api.')) return 'api';
  return null; // fallback por rotas
}

function securityHeaders(area) {
  const h = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'X-Frame-Options': 'SAMEORIGIN',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'",
  };
  // Painel: QR Code e OCR (Tesseract.js) são bibliotecas públicas carregadas
  // sob demanda via CDN (sem custo/chave). Só o painel libera o CDN; o
  // cardápio do cliente continua com CSP fechada.
  // 'wasm-unsafe-eval' é obrigatório aqui: o OCR compila WebAssembly no
  // navegador e, sem essa permissão, o Chrome Android bloqueia a compilação
  // e a leitura da foto fica travada para sempre (bug real no celular).
  // Ela libera só compilar WASM — não é 'unsafe-eval' de JavaScript — e vale
  // apenas para o painel; o cliente segue estrito, sem WASM nem CDN.
  if (area === 'painel') {
    h['Content-Security-Policy'] = "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; "
      + "script-src 'self' 'wasm-unsafe-eval' https://cdn.jsdelivr.net; worker-src 'self' blob: https://cdn.jsdelivr.net; "
      + "connect-src 'self' https://cdn.jsdelivr.net https://tessdata.projectnaptha.com";
  }
  if (area === 'painel' || area === 'admin') h['X-Robots-Tag'] = 'noindex, nofollow';
  return h;
}

function cors(req, res) {
  const origin = req.headers.origin || '';
  const allowed = new Set();
  if (BASE_DOMAIN) {
    allowed.add(`https://cardapio.${BASE_DOMAIN}`);
    allowed.add(`https://painel.${BASE_DOMAIN}`);
    allowed.add(`https://admin.${BASE_DOMAIN}`);
  }
  if (allowed.has(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Admin-Token');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Vary', 'Origin');
  }
}

function serveFile(res, filePath, area) {
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404, securityHeaders(area)); res.end('Não encontrado'); return; }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { ...securityHeaders(area), 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': ['.html','.js','.css'].includes(ext) ? 'no-cache' : 'public, max-age=3600' });
    res.end(data);
  });
}

function serveStatic(req, res, baseDir, urlPath, area) {
  const clean = decodeURIComponent(urlPath).replace(/^\/+/, '');
  const target = path.normalize(path.join(baseDir, clean));
  if (!target.startsWith(baseDir)) { res.writeHead(403, securityHeaders(area)); res.end('Proibido'); return; }
  fs.stat(target, (err, st) => {
    if (!err && st.isFile()) return serveFile(res, target, area);
    // Fotos embutidas em base64 (src/assets-data.js): o repositório de teste
    // recebe só arquivos de texto, então as fotos viajam embutidas e são
    // entregues aqui quando o .jpg não está em disco.
    const assetName = clean.startsWith('assets/') ? path.basename(clean) : null;
    if (assetName && ASSETS_DATA[assetName]) {
      const data = Buffer.from(ASSETS_DATA[assetName], 'base64');
      res.writeHead(200, { ...securityHeaders(area), 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=86400' });
      res.end(data);
      return;
    }
    // SPA fallback: rotas sem extensão servem o index do app da área
    if (!path.extname(clean)) return serveFile(res, path.join(baseDir, 'index.html'), area);
    res.writeHead(404, securityHeaders(area)); res.end('Não encontrado');
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    cors(req, res);
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

    const hostArea = areaForHost(req.headers.host);

    if (url.pathname.startsWith('/api/')) {
      if (hostArea === 'cliente' || hostArea === 'painel' || hostArea === 'api' || hostArea === null) {
        await handleApi(db, req, res, url);
        return;
      }
    }

    if (hostArea === 'api') {
      res.writeHead(200, { ...securityHeaders('api'), 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ service: 'cardapio-digital api', health: '/api/health' }));
      return;
    }
    if (hostArea === 'admin') {
      if (url.pathname === '/robots.txt') { res.writeHead(200, { ...securityHeaders('admin'), 'Content-Type': 'text/plain' }); res.end('User-agent: *\nDisallow: /\n'); return; }
      serveStatic(req, res, ADMIN_DIR, url.pathname, 'admin');
      return;
    }
    if (hostArea === 'painel') {
      if (url.pathname === '/robots.txt') { res.writeHead(200, { ...securityHeaders('painel'), 'Content-Type': 'text/plain' }); res.end('User-agent: *\nDisallow: /\n'); return; }
      if (url.pathname === '/admin' || url.pathname.startsWith('/admin/')) { res.writeHead(404, securityHeaders('painel')); res.end('Não encontrado'); return; }
      serveStatic(req, res, PANEL_DIR, url.pathname, 'painel');
      return;
    }
    if (hostArea === 'cliente') {
      if (url.pathname === '/painel' || url.pathname.startsWith('/painel/') || url.pathname === '/admin' || url.pathname.startsWith('/admin/')
        || url.pathname === '/portal' || url.pathname.startsWith('/portal/')) { res.writeHead(404, securityHeaders('cliente')); res.end('Não encontrado'); return; }
      serveStatic(req, res, CLIENT_DIR, url.pathname, 'cliente');
      return;
    }

    // Serviço único / fallback por rotas (teste público sem domínio, ex.: onrender.com)
    // Portal da plataforma na raiz; assets em /portal/* não colidem com os
    // arquivos do cliente (/app.js, /style.css, /assets/*, /loja/<slug>).
    if (url.pathname === '/' && !url.searchParams.get('loja')) {
      serveStatic(req, res, PORTAL_DIR, '/', 'portal');
      return;
    }
    if (url.pathname === '/portal') { res.writeHead(302, { Location: '/portal/' }); res.end(); return; }
    if (url.pathname.startsWith('/portal/')) {
      const sub = url.pathname.replace(/^\/portal/, '') || '/';
      serveStatic(req, res, PORTAL_DIR, sub, 'portal');
      return;
    }
    if (url.pathname === '/admin') { res.writeHead(302, { Location: '/admin/' }); res.end(); return; }
    if (url.pathname.startsWith('/admin/')) {
      const sub = url.pathname.replace(/^\/admin/, '') || '/';
      serveStatic(req, res, ADMIN_DIR, sub, 'admin');
      return;
    }
    if (url.pathname === '/painel') { res.writeHead(302, { Location: '/painel/' }); res.end(); return; }
    if (url.pathname.startsWith('/painel/')) {
      const sub = url.pathname.replace(/^\/painel/, '') || '/';
      serveStatic(req, res, PANEL_DIR, sub, 'painel');
      return;
    }
    if (url.pathname === '/robots.txt') { res.writeHead(200, { ...securityHeaders('cliente'), 'Content-Type': 'text/plain' }); res.end('User-agent: *\nDisallow: /painel\nDisallow: /admin\n'); return; }
    serveStatic(req, res, CLIENT_DIR, url.pathname, 'cliente');
  } catch (err) {
    console.error(err);
    if (!res.headersSent) { res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' }); }
    res.end(JSON.stringify({ error: 'Erro interno do servidor.', code: 'internal' }));
  }
});

server.listen(PORT, () => {
  console.log(`Cardápio Digital externo ouvindo na porta ${PORT}`);
  console.log(BASE_DOMAIN ? `Domínio base: ${BASE_DOMAIN} (cardapio./painel./api.)` : 'Sem BASE_DOMAIN: rotas /loja/<slug>, /painel e /api');
});

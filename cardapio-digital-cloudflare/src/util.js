/**
 * Utilitários compartilhados (Web APIs apenas — roda em Workers e em testes).
 */

export function nowIso() { return new Date().toISOString(); }

export function json(status, obj, extraHeaders) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...(extraHeaders || {}) },
  });
}
export function fail(status, message, code) {
  return json(status, { error: message, code: code || 'error' });
}

export function str(value, max) { return String(value ?? '').trim().slice(0, max); }
export function intIn(value, min, max, fallback) {
  if (value === null || value === undefined || value === '') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}
export function slugify(text) {
  return String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
}
export function money(cents) {
  return (Number(cents || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

const enc = new TextEncoder();
export async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', enc.encode(String(text)));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
/** Comparação em tempo constante via hash (não vaza tamanho). */
export async function secureEqual(a, b) {
  const ha = await crypto.subtle.digest('SHA-256', enc.encode(String(a || '')));
  const hb = await crypto.subtle.digest('SHA-256', enc.encode(String(b || '')));
  const va = new Uint8Array(ha); const vb = new Uint8Array(hb);
  let diff = 0;
  for (let i = 0; i < va.length; i++) diff |= va[i] ^ vb[i];
  return diff === 0;
}
export function randomToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function bytesToB64(bytes) {
  let bin = '';
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < view.length; i += 0x8000) {
    bin += String.fromCharCode(...view.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}
export function b64ToBytes(b64) {
  const bin = atob(String(b64 || ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function clientIp(request) {
  return request.headers.get('cf-connecting-ip')
    || (request.headers.get('x-forwarded-for') || '').split(',')[0].trim()
    || '';
}
export function parseCookies(request) {
  const out = {};
  for (const part of String(request.headers.get('cookie') || '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k) { try { out[k] = decodeURIComponent(v.join('=') || ''); } catch { out[k] = v.join('='); } }
  }
  return out;
}
export function requestToken(request) {
  const h = request.headers.get('authorization') || '';
  if (h.startsWith('Bearer ')) return h.slice(7);
  return parseCookies(request).session || '';
}
export function sessionCookie(name, token, expiresAt, secure) {
  return `${name}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Expires=${new Date(expiresAt).toUTCString()}${secure ? '; Secure' : ''}`;
}
export function clearCookie(name, secure) {
  return `${name}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`;
}

/* Datas no fuso da loja (financeiro hoje/7d/30d). */
export function dayKey(iso, tz) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
}
export function dayLabel(key) { const [, m, d] = key.split('-'); return `${d}/${m}`; }
export function shiftDay(key, delta) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
}

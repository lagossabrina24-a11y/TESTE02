/**
 * Senha do dono com PBKDF2-SHA256 (WebCrypto), sessões com expiração e
 * bloqueio por tentativas — equivalente ao src/auth.js da versão Node.
 *
 * Por que PBKDF2 e não scrypt: o Workers gratuito limita a CPU a 10 ms por
 * requisição (com flexibilidade para estouros raros). scrypt não existe no
 * WebCrypto e uma implementação em JS estouraria o limite. PBKDF2 nativo
 * com 20.000 iterações leva ~5 ms; o bloqueio de tentativas (5 erros em
 * 15 min) compensa a iteração menor. No plano pago, suba PBKDF2_ITERATIONS
 * para 600000 — senhas novas já nascem com o valor novo (o formato guarda
 * as iterações de cada hash).
 *
 * Formato: pbkdf2$<iter>$<salt b64>$<hash b64>
 * Com PASSWORD_PEPPER definido, a senha é pré-misturada com HMAC-SHA256
 * antes do PBKDF2 (protege se o banco vazar sem os segredos).
 */
import { one, run, readMany } from './db.js';
import { nowIso, sha256Hex, randomToken, bytesToB64, b64ToBytes } from './util.js';

const enc = new TextEncoder();

function iterations(env) {
  const n = Number(env.PBKDF2_ITERATIONS || 20000);
  return Number.isFinite(n) && n >= 1000 ? Math.trunc(n) : 20000;
}
async function peppered(env, password) {
  const pepper = env.PASSWORD_PEPPER || '';
  if (!pepper) return String(password);
  const key = await crypto.subtle.importKey('raw', enc.encode(pepper), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(String(password)));
  return bytesToB64(new Uint8Array(sig));
}
async function derive(env, password, saltBytes, iter) {
  const material = await peppered(env, password);
  const key = await crypto.subtle.importKey('raw', enc.encode(material), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: saltBytes, iterations: iter }, key, 256,
  );
  return new Uint8Array(bits);
}

export async function hashPassword(env, password) {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const iter = iterations(env);
  const hash = await derive(env, password, salt, iter);
  return `pbkdf2$${iter}$${bytesToB64(salt)}$${bytesToB64(hash)}`;
}

export async function verifyPassword(env, password, stored) {
  if (!stored || typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;
  try {
    const iter = Number(parts[1]);
    const expected = b64ToBytes(parts[3]);
    const actual = await derive(env, password, b64ToBytes(parts[2]), iter);
    if (actual.length !== expected.length) return false;
    let diff = 0;
    for (let i = 0; i < actual.length; i++) diff |= actual[i] ^ expected[i];
    return diff === 0;
  } catch { return false; }
}

export async function createSession(env, db, establishmentId) {
  const token = randomToken();
  const ttlHours = Number(env.SESSION_TTL_HOURS || 12);
  const expires = new Date(Date.now() + ttlHours * 3600 * 1000);
  await run(db, 'INSERT INTO sessions (token_hash, establishment_id, expires_at, created_at) VALUES (?, ?, ?, ?)',
    await sha256Hex(token), establishmentId, expires.toISOString(), nowIso());
  return { token, expiresAt: expires.toISOString() };
}
export async function getSession(db, token) {
  if (!token) return null;
  const hash = await sha256Hex(token);
  const row = await one(db, 'SELECT * FROM sessions WHERE token_hash = ?', hash);
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    await run(db, 'DELETE FROM sessions WHERE token_hash = ?', hash);
    return null;
  }
  return row;
}
/** Sessão válida e a loja dela, numa única ida ao banco. */
export async function getSessionAndStore(db, token) {
  const hash = await sha256Hex(token);
  const [sessions, stores] = await readMany(db, [
    ['SELECT * FROM sessions WHERE token_hash = ?', hash],
    ['SELECT * FROM establishments WHERE id = (SELECT establishment_id FROM sessions WHERE token_hash = ?)', hash],
  ]);
  if (!sessions[0]) return {};
  if (new Date(sessions[0].expires_at).getTime() < Date.now()) { await destroySession(db, token); return {}; }
  return { session: sessions[0], store: stores[0] || null };
}
export async function destroySession(db, token) {
  if (token) await run(db, 'DELETE FROM sessions WHERE token_hash = ?', await sha256Hex(token));
}

/** Retorna true se (loja, ip) estourou o limite de falhas na janela. */
export async function isLocked(env, db, establishmentId, ip) {
  const windowMin = Number(env.LOGIN_WINDOW_MINUTES || 15);
  const maxFailed = Number(env.LOGIN_MAX_FAILED || 5);
  const since = new Date(Date.now() - windowMin * 60 * 1000).toISOString();
  const row = establishmentId === null
    ? await one(db, 'SELECT COUNT(*) AS n FROM login_attempts WHERE establishment_id IS NULL AND ip = ? AND success = 0 AND created_at >= ?', ip, since)
    : await one(db, 'SELECT COUNT(*) AS n FROM login_attempts WHERE establishment_id = ? AND ip = ? AND success = 0 AND created_at >= ?', establishmentId, ip, since);
  return !!row && row.n >= maxFailed;
}
export async function recordAttempt(db, establishmentId, ip, success) {
  await run(db, 'INSERT INTO login_attempts (establishment_id, ip, success, created_at) VALUES (?, ?, ?, ?)',
    establishmentId, ip, success ? 1 : 0, nowIso());
}
export async function audit(db, establishmentId, action, detail) {
  await run(db, 'INSERT INTO audit_log (establishment_id, action, detail, created_at) VALUES (?, ?, ?, ?)',
    establishmentId, action, String(detail || '').slice(0, 500), nowIso());
}

export function randomTrackingCode() {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  const pick = (i) => alphabet[bytes[i] % alphabet.length];
  return `${pick(0)}${pick(1)}${pick(2)}${pick(3)}-${pick(4)}${pick(5)}${pick(6)}${pick(7)}`;
}

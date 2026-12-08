'use strict';
/** Senha do dono com scrypt (node:crypto), sessões com expiração e bloqueio por tentativas. */
const crypto = require('node:crypto');
const { nowIso } = require('./db');

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };
const SESSION_TTL_HOURS = Number(process.env.SESSION_TTL_HOURS || 12);
const MAX_FAILED = Number(process.env.LOGIN_MAX_FAILED || 5);
const WINDOW_MIN = Number(process.env.LOGIN_WINDOW_MINUTES || 15);

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(password), salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

function verifyPassword(password, stored) {
  if (!stored || typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, n, r, p, saltB64, hashB64] = parts;
  try {
    const expected = Buffer.from(hashB64, 'base64');
    const actual = crypto.scryptSync(String(password), Buffer.from(saltB64, 'base64'), expected.length, {
      N: Number(n), r: Number(r), p: Number(p),
    });
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch { return false; }
}

function sha256(text) { return crypto.createHash('sha256').update(String(text)).digest('hex'); }

function createSession(db, establishmentId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + SESSION_TTL_HOURS * 3600 * 1000);
  db.prepare('INSERT INTO sessions (token_hash, establishment_id, expires_at, created_at) VALUES (?, ?, ?, ?)')
    .run(sha256(token), establishmentId, expires.toISOString(), nowIso());
  return { token, expiresAt: expires.toISOString() };
}

function getSession(db, token) {
  if (!token) return null;
  const row = db.prepare('SELECT * FROM sessions WHERE token_hash = ?').get(sha256(token));
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(row.token_hash);
    return null;
  }
  return row;
}

function destroySession(db, token) {
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
}

/** Retorna true se (loja, ip) estourou o limite de falhas na janela. */
function isLocked(db, establishmentId, ip) {
  const since = new Date(Date.now() - WINDOW_MIN * 60 * 1000).toISOString();
  const row = db.prepare(
    'SELECT COUNT(*) AS n FROM login_attempts WHERE establishment_id = ? AND ip = ? AND success = 0 AND created_at >= ?'
  ).get(establishmentId, ip, since);
  return row && row.n >= MAX_FAILED;
}

function recordAttempt(db, establishmentId, ip, success) {
  db.prepare('INSERT INTO login_attempts (establishment_id, ip, success, created_at) VALUES (?, ?, ?, ?)')
    .run(establishmentId, ip, success ? 1 : 0, nowIso());
}

function audit(db, establishmentId, action, detail) {
  db.prepare('INSERT INTO audit_log (establishment_id, action, detail, created_at) VALUES (?, ?, ?, ?)')
    .run(establishmentId, action, String(detail || '').slice(0, 500), nowIso());
}

function randomTrackingCode() {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const pick = () => alphabet[crypto.randomInt(alphabet.length)];
  return `${pick()}${pick()}${pick()}${pick()}-${pick()}${pick()}${pick()}${pick()}`;
}

module.exports = { hashPassword, verifyPassword, createSession, getSession, destroySession, isLocked, recordAttempt, audit, randomTrackingCode, SESSION_TTL_HOURS };

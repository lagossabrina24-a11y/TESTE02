/**
 * Pagamento — Asaas (Pix real), DESATIVADO sem ASAAS_API_KEY (stub explícito).
 * Porte do src/payments.js da versão Node para fetch/WebCrypto + D1.
 *
 * Sem chave: pedido registrado como 'aguardando_pagamento' (Pix/cartão) ou
 * 'pagar_na_entrega' (dinheiro), payment_ref 'stub-sem-gateway'. Nenhuma
 * cobrança real, nenhum QR fingido.
 *
 * Com chave: customer no Asaas por hash do CPF/CNPJ (o documento nunca é
 * guardado), cobrança Pix com QR Code + copia-e-cola, confirmação pelo
 * webhook POST /api/payments/asaas/webhook (header asaas-access-token).
 * Sandbox: https://api-sandbox.asaas.com/v3 · Produção: https://api.asaas.com/v3
 * ASAAS_BASE_URL sobrescreve a base (testes usam um Asaas falso local).
 */
import { one, run } from './db.js';
import { nowIso, sha256Hex, secureEqual, dayKey } from './util.js';

export function asaasConfig(env) {
  const key = env.ASAAS_API_KEY || '';
  const sandbox = String(env.ASAAS_SANDBOX || 'true').toLowerCase() !== 'false';
  const base = (env.ASAAS_BASE_URL || '').replace(/\/+$/, '')
    || (sandbox ? 'https://api-sandbox.asaas.com/v3' : 'https://api.asaas.com/v3');
  return { key, sandbox, base };
}

function digits(value) { return String(value || '').replace(/\D/g, ''); }

/** Valida CPF (11) ou CNPJ (14) com dígitos verificadores. Retorna os dígitos ou ''. */
export function validCpfCnpj(value) {
  const d = digits(value);
  if (/^(\d)\1+$/.test(d)) return '';
  if (d.length === 11) {
    const check = (len) => {
      let sum = 0;
      for (let i = 0; i < len; i++) sum += Number(d[i]) * (len + 1 - i);
      const rest = (sum * 10) % 11;
      return (rest === 10 ? 0 : rest) === Number(d[len]);
    };
    return check(9) && check(10) ? d : '';
  }
  if (d.length === 14) {
    const check = (len) => {
      let sum = 0;
      let weight = len - 7;
      for (let i = 0; i < len; i++) { sum += Number(d[i]) * weight; weight = weight === 2 ? 9 : weight - 1; }
      const rest = sum % 11;
      return (rest < 2 ? 0 : 11 - rest) === Number(d[len]);
    };
    return check(12) && check(13) ? d : '';
  }
  return '';
}

async function cpfHash(cpfDigits) { return sha256Hex(`cpf:${cpfDigits}`); }

function mobilePhone(whatsapp) {
  let d = digits(whatsapp);
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) d = d.slice(2);
  return d;
}

async function asaasFetch(env, path, { method = 'GET', body } = {}) {
  const { key, base } = asaasConfig(env);
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': 'CardapioDigital/1.0.0',
      access_token: key,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = (data.errors && data.errors[0] && data.errors[0].description) || JSON.stringify(data).slice(0, 200);
    throw new Error(`Asaas recusou (${res.status}): ${detail}`);
  }
  return data;
}

/** Cria ou reutiliza o customer do Asaas (reuso por hash do CPF, por loja). */
async function ensureCustomer(env, db, { store, order, cpfCnpj }) {
  const hash = await cpfHash(cpfCnpj);
  const existing = await one(db, 'SELECT asaas_customer_id FROM asaas_customers WHERE establishment_id = ? AND cpf_hash = ?', store.id, hash);
  if (existing) return existing.asaas_customer_id;
  const created = await asaasFetch(env, '/customers', {
    method: 'POST',
    body: {
      name: order.customer_name,
      cpfCnpj,
      mobilePhone: mobilePhone(order.customer_whatsapp),
      externalReference: `cliente-${hash.slice(0, 16)}`,
      notificationDisabled: true,
    },
  });
  if (!created.id) throw new Error('Asaas não retornou o id do cliente.');
  await run(db, 'INSERT OR IGNORE INTO asaas_customers (establishment_id, cpf_hash, asaas_customer_id, created_at) VALUES (?, ?, ?, ?)',
    store.id, hash, created.id, nowIso());
  return created.id;
}

async function fetchPixQr(env, paymentId) {
  const qr = await asaasFetch(env, `/payments/${encodeURIComponent(paymentId)}/pixQrCode`);
  return {
    pixPayload: qr.payload || '',
    pixQrImage: qr.encodedImage || '',
    pixExpiresAt: qr.expirationDate || '',
  };
}

export async function createCharge(env, db, { order, store, customerCpfCnpj }) {
  const { key } = asaasConfig(env);
  if (order.payment_method === 'dinheiro') {
    return { status: 'pagar_na_entrega', ref: 'dinheiro', pixPayload: '', pixQrImage: '', pixExpiresAt: '', asaasCustomerId: '' };
  }
  if (!key) {
    return { status: 'aguardando_pagamento', ref: 'stub-sem-gateway', pixPayload: '', pixQrImage: '', pixExpiresAt: '', asaasCustomerId: '' };
  }
  const cpfCnpj = validCpfCnpj(customerCpfCnpj);
  if (!cpfCnpj) throw new Error('CPF ou CNPJ válido é necessário para gerar a cobrança.');
  const customerId = await ensureCustomer(env, db, { store, order, cpfCnpj });
  const billingType = order.payment_method === 'pix' ? 'PIX' : 'CREDIT_CARD';
  const payment = await asaasFetch(env, '/payments', {
    method: 'POST',
    body: {
      customer: customerId,
      billingType,
      value: Number((order.total_cents / 100).toFixed(2)),
      dueDate: dayKey(nowIso(), env.TZ_NAME || 'America/Sao_Paulo'),
      description: `Pedido #${order.id} — ${store.name}`,
      externalReference: order.tracking_code,
    },
  });
  if (!payment.id) throw new Error('Asaas não retornou o id da cobrança.');
  const result = {
    status: 'aguardando_pagamento',
    ref: `asaas:${payment.id}`,
    pixPayload: '', pixQrImage: '', pixExpiresAt: '',
    asaasCustomerId: customerId,
  };
  if (billingType === 'PIX') {
    try { Object.assign(result, await fetchPixQr(env, payment.id)); } catch { /* QR buscado depois no acompanhamento */ }
  }
  return result;
}

/** Busca o QR depois, se a cobrança Pix existe mas o QR ainda não foi guardado. */
export async function refreshPixQr(env, db, order) {
  const { key } = asaasConfig(env);
  if (!key || order.payment_method !== 'pix' || order.pix_payload) return order;
  const m = /^asaas:(.+)$/.exec(order.payment_ref || '');
  if (!m) return order;
  try {
    const qr = await fetchPixQr(env, m[1]);
    if (qr.pixPayload) {
      await run(db, 'UPDATE orders SET pix_payload = ?, pix_qr_image = ?, pix_expires_at = ? WHERE id = ?',
        qr.pixPayload, qr.pixQrImage, qr.pixExpiresAt, order.id);
      return one(db, 'SELECT * FROM orders WHERE id = ?', order.id);
    }
  } catch { /* segue sem QR; próxima consulta tenta de novo */ }
  return order;
}

/** Webhook do Asaas: valida o token e atualiza o pagamento do pedido. */
export async function handleAsaasWebhook(env, db, body, headers) {
  const expected = env.ASAAS_WEBHOOK_TOKEN || '';
  if (expected && !(await secureEqual(headers.get('asaas-access-token'), expected))) return { ok: false, status: 401 };
  const payment = body && body.payment;
  if (!payment || (!payment.externalReference && !payment.id)) return { ok: true, status: 200, ignored: true };
  const event = String((body && body.event) || '');
  const status = String(payment.status || '');
  const ref = payment.id ? `asaas:${payment.id}` : '';
  let order = payment.externalReference
    ? await one(db, 'SELECT * FROM orders WHERE tracking_code = ?', payment.externalReference)
    : null;
  if (!order && ref) order = await one(db, 'SELECT * FROM orders WHERE payment_ref = ?', ref);
  if (!order) return { ok: true, status: 200, ignored: true };

  const setStatus = async (next, unlessPaid = false) => {
    if (unlessPaid && order.payment_status === 'pago') return;
    await run(db, 'UPDATE orders SET payment_status = ?, payment_ref = ? WHERE id = ?', next, ref || order.payment_ref, order.id);
  };

  if (['PAYMENT_RECEIVED', 'PAYMENT_CONFIRMED'].includes(event) || ['RECEIVED', 'CONFIRMED'].includes(status)) {
    await setStatus('pago');
  } else if (event === 'PAYMENT_OVERDUE' || status === 'OVERDUE') {
    await setStatus('vencido', true);
  } else if (event === 'PAYMENT_DELETED' || status === 'DELETED') {
    await setStatus('pagamento_cancelado', true);
  } else if (['PAYMENT_REFUNDED', 'PAYMENT_PARTIALLY_REFUNDED'].includes(event) || ['REFUNDED', 'PARTIALLY_REFUNDED'].includes(status)) {
    await setStatus('estornado');
  } else {
    return { ok: true, status: 200, ignored: true };
  }
  return { ok: true, status: 200, updated: true };
}

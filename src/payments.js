'use strict';
/**
 * Pagamento — Asaas (Pix real), DESATIVADO sem ASAAS_API_KEY (stub explícito).
 *
 * Sem chave: o pedido é registrado com payment_status 'aguardando_pagamento'
 * (Pix/cartão) ou 'pagar_na_entrega' (dinheiro) e payment_ref
 * 'stub-sem-gateway'. Nenhuma cobrança real acontece e nenhum QR é gerado.
 *
 * Com chave (docs oficiais em docs.asaas.com, conferidas em 09/12/2026):
 * 1. customer no Asaas — `name` e `cpfCnpj` são obrigatórios; o CPF/CNPJ do
 *    cliente é pedido no checkout só com o gateway ativo, validado (formato +
 *    dígitos verificadores) e NÃO é guardado no nosso banco: guardamos apenas
 *    um hash SHA-256 dele para reutilizar o customer em pedidos futuros.
 * 2. cobrança Pix: POST /payments com customer, billingType PIX, value,
 *    dueDate e externalReference = código de acompanhamento do pedido.
 * 3. QR Code: GET /payments/{id}/pixQrCode -> payload (copia-e-cola),
 *    encodedImage (base64) e expirationDate, guardados no pedido.
 * 4. confirmação: webhook POST /api/payments/asaas/webhook com o token
 *    configurado (header asaas-access-token). Eventos PAYMENT_CONFIRMED /
 *    PAYMENT_RECEIVED marcam 'pago'; PAYMENT_OVERDUE marca 'vencido';
 *    PAYMENT_DELETED marca 'pagamento_cancelado'; estorno marca 'estornado'.
 *
 * Ambientes: sandbox https://api-sandbox.asaas.com/v3, produção
 * https://api.asaas.com/v3. ASAAS_BASE_URL sobrescreve a base (testes usam um
 * Asaas falso local). A conta Asaas de cada loja (subconta/wallet) entra numa
 * evolução futura — aqui a chave é da plataforma para o MVP.
 */
const crypto = require('node:crypto');

function asaasConfig() {
  const key = process.env.ASAAS_API_KEY || '';
  const sandbox = String(process.env.ASAAS_SANDBOX || 'true').toLowerCase() !== 'false';
  const base = (process.env.ASAAS_BASE_URL || '').replace(/\/+$/, '')
    || (sandbox ? 'https://api-sandbox.asaas.com/v3' : 'https://api.asaas.com/v3');
  return { key, sandbox, base };
}

function digits(value) { return String(value || '').replace(/\D/g, ''); }

/** Valida CPF (11) ou CNPJ (14) com dígitos verificadores. Retorna os dígitos ou ''. */
function validCpfCnpj(value) {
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

function cpfHash(cpfDigits) {
  return crypto.createHash('sha256').update(`cpf:${cpfDigits}`).digest('hex');
}

/** Celular no formato que o Asaas espera: DDD + número (sem o 55 do país). */
function mobilePhone(whatsapp) {
  let d = digits(whatsapp);
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) d = d.slice(2);
  return d;
}

function todayInTz() {
  const tz = process.env.TZ_NAME || 'America/Sao_Paulo';
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

async function asaasFetch(path, { method = 'GET', body } = {}) {
  const { key, base } = asaasConfig();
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
async function ensureCustomer(db, { store, order, cpfCnpj }) {
  const hash = cpfHash(cpfCnpj);
  const existing = db.prepare('SELECT asaas_customer_id FROM asaas_customers WHERE establishment_id = ? AND cpf_hash = ?')
    .get(store.id, hash);
  if (existing) return existing.asaas_customer_id;
  const created = await asaasFetch('/customers', {
    method: 'POST',
    body: {
      name: order.customer_name,
      cpfCnpj,
      mobilePhone: mobilePhone(order.customer_whatsapp),
      externalReference: `cliente-${hash.slice(0, 16)}`,
      // A plataforma avisa o cliente pelo WhatsApp; sem duplicar avisos do Asaas.
      notificationDisabled: true,
    },
  });
  if (!created.id) throw new Error('Asaas não retornou o id do cliente.');
  db.prepare('INSERT OR IGNORE INTO asaas_customers (establishment_id, cpf_hash, asaas_customer_id, created_at) VALUES (?, ?, ?, ?)')
    .run(store.id, hash, created.id, new Date().toISOString());
  return created.id;
}

async function fetchPixQr(paymentId) {
  const qr = await asaasFetch(`/payments/${encodeURIComponent(paymentId)}/pixQrCode`);
  return {
    pixPayload: qr.payload || '',
    pixQrImage: qr.encodedImage || '',
    pixExpiresAt: qr.expirationDate || '',
  };
}

async function createCharge({ db, order, store, customerCpfCnpj }) {
  const { key } = asaasConfig();
  if (order.payment_method === 'dinheiro') {
    return { status: 'pagar_na_entrega', ref: 'dinheiro', pixPayload: '', pixQrImage: '', pixExpiresAt: '', asaasCustomerId: '' };
  }
  if (!key) {
    return { status: 'aguardando_pagamento', ref: 'stub-sem-gateway', pixPayload: '', pixQrImage: '', pixExpiresAt: '', asaasCustomerId: '' };
  }
  const cpfCnpj = validCpfCnpj(customerCpfCnpj);
  if (!cpfCnpj) throw new Error('CPF ou CNPJ válido é necessário para gerar a cobrança.');
  const customerId = await ensureCustomer(db, { store, order, cpfCnpj });
  const billingType = order.payment_method === 'pix' ? 'PIX' : 'CREDIT_CARD';
  const payment = await asaasFetch('/payments', {
    method: 'POST',
    body: {
      customer: customerId,
      billingType,
      value: Number((order.total_cents / 100).toFixed(2)),
      dueDate: todayInTz(),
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
    // A cobrança existe mesmo se o QR falhar agora: o acompanhamento tenta de novo.
    try { Object.assign(result, await fetchPixQr(payment.id)); } catch { /* QR buscado depois no acompanhamento */ }
  }
  return result;
}

/** Busca o QR depois, se a cobrança Pix existe mas o QR ainda não foi guardado. */
async function refreshPixQr(db, order) {
  const { key } = asaasConfig();
  if (!key || order.payment_method !== 'pix' || order.pix_payload) return order;
  const m = /^asaas:(.+)$/.exec(order.payment_ref || '');
  if (!m) return order;
  try {
    const qr = await fetchPixQr(m[1]);
    if (qr.pixPayload) {
      db.prepare('UPDATE orders SET pix_payload = ?, pix_qr_image = ?, pix_expires_at = ? WHERE id = ?')
        .run(qr.pixPayload, qr.pixQrImage, qr.pixExpiresAt, order.id);
      return db.prepare('SELECT * FROM orders WHERE id = ?').get(order.id);
    }
  } catch { /* segue sem QR; próxima consulta tenta de novo */ }
  return order;
}

function secureEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a || '')).digest();
  const hb = crypto.createHash('sha256').update(String(b || '')).digest();
  return crypto.timingSafeEqual(ha, hb);
}

/** Webhook do Asaas: valida o token e atualiza o pagamento do pedido. */
function handleAsaasWebhook(db, body, headers) {
  const expected = process.env.ASAAS_WEBHOOK_TOKEN || '';
  if (expected && !secureEqual(headers['asaas-access-token'], expected)) return { ok: false, status: 401 };
  const payment = body && body.payment;
  if (!payment || (!payment.externalReference && !payment.id)) return { ok: true, status: 200, ignored: true };
  const event = String((body && body.event) || '');
  const status = String(payment.status || '');
  const ref = payment.id ? `asaas:${payment.id}` : '';
  const findOrder = () => (payment.externalReference
    ? db.prepare('SELECT * FROM orders WHERE tracking_code = ?').get(payment.externalReference)
    : null) || (ref ? db.prepare('SELECT * FROM orders WHERE payment_ref = ?').get(ref) : null);
  const order = findOrder();
  if (!order) return { ok: true, status: 200, ignored: true };

  const setStatus = (next, { unlessPaid = false } = {}) => {
    if (unlessPaid && order.payment_status === 'pago') return false;
    db.prepare('UPDATE orders SET payment_status = ?, payment_ref = ? WHERE id = ?').run(next, ref || order.payment_ref, order.id);
    return true;
  };

  if (['PAYMENT_RECEIVED', 'PAYMENT_CONFIRMED'].includes(event) || ['RECEIVED', 'CONFIRMED'].includes(status)) {
    setStatus('pago');
  } else if (event === 'PAYMENT_OVERDUE' || status === 'OVERDUE') {
    setStatus('vencido', { unlessPaid: true });
  } else if (event === 'PAYMENT_DELETED' || status === 'DELETED') {
    setStatus('pagamento_cancelado', { unlessPaid: true });
  } else if (['PAYMENT_REFUNDED', 'PAYMENT_PARTIALLY_REFUNDED'].includes(event) || ['REFUNDED', 'PARTIALLY_REFUNDED'].includes(status)) {
    setStatus('estornado');
  } else {
    return { ok: true, status: 200, ignored: true };
  }
  return { ok: true, status: 200, updated: true };
}

module.exports = { createCharge, handleAsaasWebhook, asaasConfig, validCpfCnpj, refreshPixQr };

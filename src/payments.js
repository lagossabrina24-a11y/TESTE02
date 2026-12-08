'use strict';
/**
 * Pagamento — Asaas estruturado, DESATIVADO sem ASAAS_API_KEY (stub explícito).
 *
 * Sem chave: o pedido é registrado com payment_status 'aguardando_pagamento'
 * (Pix/cartão) ou 'pagar_na_entrega' (dinheiro) e payment_ref 'stub-sem-gateway'.
 * Nenhuma cobrança real acontece. Com ASAAS_API_KEY + ASAAS_SANDBOX=true, cria
 * cobrança no ambiente sandbox do Asaas; com ASAAS_SANDBOX=false, produção.
 * A conta Asaas de cada loja (subconta/wallet) entra via ASAAS_WALLET_ID por
 * loja numa evolução futura — aqui a chave é da plataforma para o MVP.
 */
function asaasConfig() {
  const key = process.env.ASAAS_API_KEY || '';
  const sandbox = String(process.env.ASAAS_SANDBOX || 'true').toLowerCase() !== 'false';
  return { key, sandbox, base: sandbox ? 'https://sandbox.asaas.com/api/v3' : 'https://api.asaas.com/v3' };
}

async function createCharge({ order, store }) {
  const { key, base } = asaasConfig();
  if (order.payment_method === 'dinheiro') {
    return { status: 'pagar_na_entrega', ref: 'dinheiro' };
  }
  if (!key) {
    return { status: 'aguardando_pagamento', ref: 'stub-sem-gateway' };
  }
  const billingType = order.payment_method === 'pix' ? 'PIX' : 'CREDIT_CARD';
  const res = await fetch(`${base}/payments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', access_token: key },
    body: JSON.stringify({
      billingType,
      value: order.total_cents / 100,
      dueDate: new Date().toISOString().slice(0, 10),
      description: `Pedido #${order.id} — ${store.name}`,
      externalReference: order.tracking_code,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Asaas recusou a cobrança (${res.status}): ${JSON.stringify(data).slice(0, 300)}`);
  return { status: 'aguardando_pagamento', ref: `asaas:${data.id}` };
}

/** Webhook do Asaas (stub): valida token se ASAAS_WEBHOOK_TOKEN estiver definido. */
function handleAsaasWebhook(db, body, headers) {
  const expected = process.env.ASAAS_WEBHOOK_TOKEN || '';
  if (expected && headers['asaas-access-token'] !== expected) return { ok: false, status: 401 };
  const payment = body && body.payment;
  if (!payment || !payment.externalReference) return { ok: true, status: 200, ignored: true };
  const paid = ['RECEIVED', 'CONFIRMED'].includes(payment.status);
  if (paid) {
    db.prepare("UPDATE orders SET payment_status = 'pago', payment_ref = ? WHERE tracking_code = ?")
      .run(`asaas:${payment.id}`, payment.externalReference);
  }
  return { ok: true, status: 200 };
}

module.exports = { createCharge, handleAsaasWebhook, asaasConfig };

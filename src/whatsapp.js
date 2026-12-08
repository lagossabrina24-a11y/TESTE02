'use strict';
/**
 * WhatsApp — hoje: mensagem registrada + link wa.me de envio manual.
 * API Business (Meta Cloud API) estruturada como stub por variáveis de
 * ambiente: só tenta enviar se WHATSAPP_API_TOKEN e WHATSAPP_PHONE_NUMBER_ID
 * existirem. Sem elas, nenhuma automação é prometida.
 */
const { nowIso } = require('./db');

const STATUS_MESSAGES = {
  novo: (o, s) => `Olá, ${o.customer_name}! Seu pedido #${o.id} na ${s.name} foi recebido e está aguardando confirmação. Código de acompanhamento: ${o.tracking_code}`,
  confirmado: (o, s) => `Seu pedido #${o.id} na ${s.name} foi confirmado e já vai para a cozinha.`,
  preparando: (o, s) => `Seu pedido #${o.id} na ${s.name} está sendo preparado.`,
  saiu_para_entrega: (o, s) => `Seu pedido #${o.id} na ${s.name} saiu para entrega. Tempo estimado: ${s.eta_min}–${s.eta_max} min.`,
  entregue: (o, s) => `Seu pedido #${o.id} na ${s.name} foi entregue. Bom apetite!`,
  cancelado: (o, s) => `Seu pedido #${o.id} na ${s.name} foi cancelado. Qualquer dúvida, fale com a loja.`,
  pronto_retirada: (o, s) => `Seu pedido #${o.id} na ${s.name} está pronto para retirada.`,
};

function digits(phone) { return String(phone || '').replace(/\D/g, ''); }

function waLink(phone, message) {
  const d = digits(phone);
  const full = d.length <= 11 ? `55${d}` : d;
  return `https://wa.me/${full}?text=${encodeURIComponent(message)}`;
}

async function tryBusinessApi(phone, message) {
  const token = process.env.WHATSAPP_API_TOKEN || '';
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID || '';
  if (!token || !phoneNumberId) return 'manual_wa_me';
  try {
    const res = await fetch(`https://graph.facebook.com/v21.0/${phoneNumberId}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ messaging_product: 'whatsapp', to: digits(phone), type: 'text', text: { body: message } }),
    });
    return res.ok ? 'whatsapp_api' : 'manual_wa_me';
  } catch { return 'manual_wa_me'; }
}

async function logOrderMessage(db, order, store) {
  const make = STATUS_MESSAGES[order.status] || STATUS_MESSAGES.novo;
  const message = make(order, store);
  const link = waLink(order.customer_whatsapp, message);
  const channel = await tryBusinessApi(order.customer_whatsapp, message);
  db.prepare('INSERT INTO notifications (order_id, message, channel, wa_link, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(order.id, message, channel, link, nowIso());
  return { message, channel, waLink: link };
}

module.exports = { logOrderMessage, waLink, STATUS_MESSAGES };

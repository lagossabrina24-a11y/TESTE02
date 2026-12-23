/**
 * WhatsApp — fluxo do pedido no modelo de 3 links (porte para Workers + D1).
 *
 * Ao confirmar o pedido, o servidor monta o FORMULÁRIO COMPLETO em texto:
 *  - sem API Business: o checkout mostra o botão wa.me para o WhatsApp da
 *    loja com o formulário preenchido; nada de fingir envio automático;
 *  - com API Business (credenciais por loja, desenho Tech Provider da Meta):
 *    envia o formulário + botões "Confirmar recebido", "Em preparação",
 *    "Saiu para entrega"; os botões voltam pelo webhook e avançam o status.
 * Cada status avisa o cliente (modelos de utilidade ou wa.me do painel).
 * Depois de "entregue", o cliente recebe o "Avalie a loja" com o link.
 *
 * Credenciais por loja: WHATSAPP_TOKEN_<SLUG> e
 * WHATSAPP_PHONE_NUMBER_ID_<SLUG> (slug maiúsculo, hífen vira "_");
 * sem as da loja, valem WHATSAPP_API_TOKEN / WHATSAPP_PHONE_NUMBER_ID.
 */
import { all, run } from './db.js';
import { nowIso, money } from './util.js';

export const STATUS_MESSAGES = {
  novo: (o, s) => `Olá, ${o.customer_name}! Seu pedido #${o.id} na ${s.name} foi recebido e está aguardando confirmação. Código de acompanhamento: ${o.tracking_code}`,
  confirmado: (o, s) => `Olá, ${o.customer_name}! Seu pedido #${o.id} na ${s.name} foi confirmado e já vai para a cozinha.`,
  preparando: (o, s) => `Olá, ${o.customer_name}! Seu pedido #${o.id} na ${s.name} entrou em preparo. Tempo estimado: ${s.eta_min}–${s.eta_max} min.`,
  saiu_para_entrega: (o, s) => `Olá, ${o.customer_name}! Seu pedido #${o.id} na ${s.name} saiu para entrega. Fique de olho na porta.`,
  entregue: (o, s) => `Olá, ${o.customer_name}! Seu pedido #${o.id} na ${s.name} foi entregue. Bom apetite!`,
  cancelado: (o, s) => `Olá, ${o.customer_name}! Seu pedido #${o.id} na ${s.name} foi cancelado. Se já houve pagamento, o estorno segue pela forma de pagamento usada. Qualquer dúvida, responda por aqui.`,
  pronto_retirada: (o, s) => `Olá, ${o.customer_name}! Seu pedido #${o.id} na ${s.name} está pronto para retirada.`,
};

/* Modelos de utilidade da Meta. {{1}} cliente · {{2}} pedido · {{3}} loja · {{4}} tempo */
export const STATUS_TEMPLATES = {
  novo: { name: 'pedido_recebido', params: (o, s) => [o.customer_name, `#${o.id}`, s.name] },
  confirmado: { name: 'pedido_recebido', params: (o, s) => [o.customer_name, `#${o.id}`, s.name] },
  preparando: { name: 'pedido_em_preparo', params: (o, s) => [o.customer_name, `#${o.id}`, s.name, `${s.eta_min}–${s.eta_max} min`] },
  saiu_para_entrega: { name: 'pedido_saiu_entrega', params: (o, s) => [o.customer_name, `#${o.id}`, s.name] },
  entregue: { name: 'pedido_entregue', params: (o, s) => [o.customer_name, `#${o.id}`, s.name] },
  cancelado: { name: 'pedido_cancelado', params: (o, s) => [o.customer_name, `#${o.id}`, s.name] },
};

export const STATUS_CHAIN = ['novo', 'confirmado', 'preparando', 'saiu_para_entrega', 'entregue'];
export const STORE_BUTTONS = [
  { status: 'confirmado', title: 'Confirmar recebido' },
  { status: 'preparando', title: 'Em preparação' },
  { status: 'saiu_para_entrega', title: 'Saiu para entrega' },
];
const PAYMENT_LABELS = { pix: 'Pix', cartao: 'Cartão', dinheiro: 'Dinheiro na entrega' };

function digits(phone) { return String(phone || '').replace(/\D/g, ''); }
export function fullPhone(phone) {
  const d = digits(phone);
  return d.length <= 11 ? `55${d}` : d;
}
export function waLink(phone, message) {
  return `https://wa.me/${fullPhone(phone)}?text=${encodeURIComponent(message)}`;
}
/** Compara telefones tolerando DDI 55 e formatação. */
export function samePhone(a, b) {
  const da = fullPhone(a); const db = fullPhone(b);
  if (!da || !db) return false;
  return da === db || da.endsWith(db.slice(-9)) || db.endsWith(da.slice(-9));
}

export function storeCreds(env, store) {
  const key = String(store.slug || '').toUpperCase().replace(/[^A-Z0-9]+/g, '_');
  const token = env[`WHATSAPP_TOKEN_${key}`] || env.WHATSAPP_API_TOKEN || '';
  const phoneNumberId = env[`WHATSAPP_PHONE_NUMBER_ID_${key}`] || env.WHATSAPP_PHONE_NUMBER_ID || '';
  return { token, phoneNumberId, configured: !!(token && phoneNumberId) };
}

export function publicBaseUrl(env, origin) {
  const explicit = (env.PUBLIC_BASE_URL || '').replace(/\/+$/, '');
  if (explicit) return explicit;
  const base = (env.BASE_DOMAIN || '').toLowerCase();
  if (base) return `https://cardapio.${base}`;
  return (origin || '').replace(/\/+$/, '');
}
export function reviewPath(store, order) { return `/loja/${store.slug}/avaliar/${order.tracking_code}`; }
export function reviewUrl(env, origin, store, order) { return `${publicBaseUrl(env, origin)}${reviewPath(store, order)}`; }
export function reviewMessage(env, origin, order, store) {
  return `Como foi seu pedido #${order.id} na ${store.name}? Avalie a loja (leva 10 segundos): ${reviewUrl(env, origin, store, order)}`;
}

/** Formulário completo do pedido em texto, pronto para o WhatsApp da loja. */
export async function buildOrderForm(db, order, store) {
  const rows = await all(db, `
    SELECT i.id AS item_id, i.product_name, i.qty, i.line_total_cents, i.note, i.removed_ingredients,
           a.addon_name, a.price_cents AS addon_price, a.qty AS addon_qty
    FROM order_items i LEFT JOIN order_item_addons a ON a.order_item_id = i.id
    WHERE i.order_id = ? ORDER BY i.id, a.id`, order.id);
  const lines = [];
  lines.push(`🛎️ Novo pedido — ${store.name}`);
  lines.push(`Pedido #${order.id} · código ${order.tracking_code}`);
  lines.push('');
  lines.push('Itens:');
  let currentItem = null;
  for (const r of rows) {
    if (r.item_id !== currentItem) {
      currentItem = r.item_id;
      lines.push(`${r.qty}x ${r.product_name} — ${money(r.line_total_cents)}`);
      let removidos = [];
      try { removidos = JSON.parse(r.removed_ingredients || '[]'); } catch { removidos = []; }
      if (Array.isArray(removidos) && removidos.length) lines.push(`   sem: ${removidos.join(', ')}`);
      if (r.note) lines.push(`   obs.: ${r.note}`);
    }
    if (r.addon_name) lines.push(`   + ${r.addon_qty}x ${r.addon_name} — ${money(r.addon_price * r.addon_qty)}`);
  }
  lines.push('');
  lines.push(`Subtotal: ${money(order.subtotal_cents)}`);
  lines.push(order.fulfillment === 'retirada' ? 'Retirada no balcão (sem taxa de entrega)' : `Taxa de entrega: ${money(order.delivery_fee_cents)}`);
  if (order.service_fee_cents) lines.push(`Taxa de serviço: ${money(order.service_fee_cents)}`);
  lines.push(`Total: ${money(order.total_cents)}`);
  lines.push(`Pagamento: ${PAYMENT_LABELS[order.payment_method] || order.payment_method}`);
  lines.push('');
  lines.push(`Cliente: ${order.customer_name}`);
  lines.push(`Telefone/WhatsApp: ${order.customer_whatsapp}`);
  if (order.fulfillment === 'entrega') lines.push(`Endereço de entrega: ${order.address}`);
  else lines.push('Entrega: retirada no balcão');
  if (order.note) lines.push(`Observações: ${order.note}`);
  return lines.join('\n');
}

async function graphSend(env, store, payload) {
  const { token, phoneNumberId, configured } = storeCreds(env, store);
  if (!configured) return false;
  const base = (env.WHATSAPP_API_BASE_URL || 'https://graph.facebook.com/v21.0').replace(/\/+$/, '');
  try {
    const res = await fetch(`${base}/${phoneNumberId}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ messaging_product: 'whatsapp', ...payload }),
    });
    return res.ok;
  } catch { return false; }
}

async function record(db, order, recipient, message, channel, link) {
  await run(db, 'INSERT INTO notifications (order_id, message, channel, wa_link, recipient, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    order.id, message, channel, link || '', recipient, nowIso());
}

/**
 * Entrega o formulário do pedido para a loja. Com API: texto + botões de
 * status. Sem API: registra e devolve o wa.me para o checkout.
 */
export async function sendOrderToStore(env, db, order, store) {
  const form = await buildOrderForm(db, order, store);
  const link = waLink(store.whatsapp, form);
  let channel = 'manual_wa_me';
  if (storeCreds(env, store).configured) {
    const sentForm = await graphSend(env, store, { to: fullPhone(store.whatsapp), type: 'text', text: { body: form.slice(0, 4096) } });
    const sentButtons = sentForm && await graphSend(env, store, {
      to: fullPhone(store.whatsapp),
      type: 'interactive',
      interactive: {
        type: 'button',
        body: { text: `Pedido #${order.id} (${money(order.total_cents)}) — toque para atualizar o status:` },
        action: { buttons: STORE_BUTTONS.map((b) => ({ type: 'reply', reply: { id: `order:${order.id}:${b.status}`, title: b.title } })) },
      },
    });
    if (sentForm) channel = 'whatsapp_api';
    await record(db, order, 'loja', form, channel, link);
    if (sentButtons) {
      await record(db, order, 'loja', `Botões de status enviados para a loja (pedido #${order.id}): ${STORE_BUTTONS.map((b) => b.title).join(' · ')}`, 'whatsapp_api', '');
    }
    return { form, waLink: link, channel, buttonsSent: !!sentButtons };
  }
  await record(db, order, 'loja', form, channel, link);
  return { form, waLink: link, channel, buttonsSent: false };
}

/**
 * Avisa o cliente sobre o status atual. Com API usa o modelo de utilidade;
 * sem API registra a mensagem e o wa.me para o dono enviar pelo painel.
 * Em "entregue", acrescenta o pedido de avaliação.
 */
export async function notifyCustomer(env, db, order, store, origin) {
  const make = STATUS_MESSAGES[order.status] || STATUS_MESSAGES.novo;
  let message = make(order, store);
  if (order.status === 'entregue') message = `${message}\n${reviewMessage(env, origin, order, store)}`;
  const link = waLink(order.customer_whatsapp, message);
  let channel = 'manual_wa_me';
  if (storeCreds(env, store).configured) {
    const tpl = STATUS_TEMPLATES[order.status];
    let sent = false;
    if (tpl) {
      sent = await graphSend(env, store, {
        to: fullPhone(order.customer_whatsapp),
        type: 'template',
        template: {
          name: tpl.name, language: { code: 'pt_BR' },
          components: [{ type: 'body', parameters: tpl.params(order, store).map((t) => ({ type: 'text', text: String(t) })) }],
        },
      });
    }
    if (!sent) {
      sent = await graphSend(env, store, { to: fullPhone(order.customer_whatsapp), type: 'text', text: { body: message.slice(0, 4096) } });
    }
    if (sent) channel = 'whatsapp_api';
    await record(db, order, 'cliente', message, channel, link);
    if (order.status === 'entregue' && sent) {
      const rateMsg = reviewMessage(env, origin, order, store);
      const rateSent = await graphSend(env, store, { to: fullPhone(order.customer_whatsapp), type: 'text', text: { body: rateMsg } });
      await record(db, order, 'cliente', rateMsg, rateSent ? 'whatsapp_api' : 'manual_wa_me', waLink(order.customer_whatsapp, rateMsg));
    }
    return { message, channel, waLink: link };
  }
  await record(db, order, 'cliente', message, channel, link);
  return { message, channel, waLink: link };
}

/** Interpreta o payload do webhook da Meta: toques de botão [{orderId, status, from}]. */
export function parseButtonReplies(payload) {
  const out = [];
  for (const entry of Array.isArray(payload?.entry) ? payload.entry : []) {
    for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
      const messages = change?.value?.messages;
      for (const msg of Array.isArray(messages) ? messages : []) {
        const reply = msg?.interactive?.button_reply || msg?.button;
        const id = reply?.id || reply?.payload || '';
        const m = /^order:(\d+):([a-z_]+)$/.exec(String(id));
        if (m) out.push({ orderId: Number(m[1]), status: m[2], from: String(msg.from || '') });
      }
    }
  }
  return out;
}

/** Avança o status pela cadeia do WhatsApp (só para frente). */
export function canAdvance(from, to) {
  const i = STATUS_CHAIN.indexOf(from);
  const j = STATUS_CHAIN.indexOf(to);
  return i >= 0 && j > i;
}

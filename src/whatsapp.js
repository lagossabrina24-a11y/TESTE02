'use strict';
/**
 * WhatsApp — fluxo do pedido no modelo de 3 links.
 *
 * Ao confirmar o pedido, o servidor monta o FORMULÁRIO COMPLETO do pedido
 * em texto e o entrega para a loja:
 *  - sem API Business: o checkout mostra o botão "Enviar pedido para o
 *    WhatsApp da loja" (wa.me/<número da loja> com o formulário preenchido)
 *    e a mensagem fica registrada — nada de fingir envio automático;
 *  - com API Business (credenciais por loja, desenho Tech Provider da Meta):
 *    o servidor envia o formulário para o WhatsApp da loja seguido de uma
 *    mensagem com botões de resposta rápida ("Confirmar recebido",
 *    "Em preparação", "Saiu para entrega"). As respostas chegam pelo webhook
 *    (POST /api/whatsapp/webhook) e avançam o status no painel.
 *
 * Cada mudança de status avisa o cliente: com API, pelos modelos de
 * utilidade do pacote (pedido_recebido, pedido_em_preparo,
 * pedido_saiu_entrega, pedido_entregue, pedido_cancelado); sem API, o
 * painel gera o link wa.me para o cliente com a mensagem pronta. Depois de
 * "entregue", o cliente recebe o pedido de avaliação com o link
 * /loja/<slug>/avaliar/<código do pedido>.
 *
 * Credenciais por loja (variáveis de ambiente, slug em maiúsculas com
 * hífen virando "_"): WHATSAPP_TOKEN_<SLUG> e WHATSAPP_PHONE_NUMBER_ID_<SLUG>;
 * sem as da loja, valem as globais WHATSAPP_API_TOKEN e
 * WHATSAPP_PHONE_NUMBER_ID (piloto com um número só).
 */
const { nowIso } = require('./db');

const GRAPH_BASE = (process.env.WHATSAPP_API_BASE_URL || 'https://graph.facebook.com/v21.0').replace(/\/+$/, '');

const STATUS_MESSAGES = {
  novo: (o, s) => `Olá, ${o.customer_name}! Seu pedido #${o.id} na ${s.name} foi recebido e está aguardando confirmação. Código de acompanhamento: ${o.tracking_code}`,
  confirmado: (o, s) => `Olá, ${o.customer_name}! Seu pedido #${o.id} na ${s.name} foi confirmado e já vai para a cozinha.`,
  preparando: (o, s) => `Olá, ${o.customer_name}! Seu pedido #${o.id} na ${s.name} entrou em preparo. Tempo estimado: ${s.eta_min}–${s.eta_max} min.`,
  saiu_para_entrega: (o, s) => `Olá, ${o.customer_name}! Seu pedido #${o.id} na ${s.name} saiu para entrega. Fique de olho na porta.`,
  entregue: (o, s) => `Olá, ${o.customer_name}! Seu pedido #${o.id} na ${s.name} foi entregue. Bom apetite!`,
  cancelado: (o, s) => `Olá, ${o.customer_name}! Seu pedido #${o.id} na ${s.name} foi cancelado. Se já houve pagamento, o estorno segue pela forma de pagamento usada. Qualquer dúvida, responda por aqui.`,
  pronto_retirada: (o, s) => `Olá, ${o.customer_name}! Seu pedido #${o.id} na ${s.name} está pronto para retirada.`,
};

/* Modelos de utilidade aprovados na Meta (pacote WhatsApp Business).
   Variáveis: {{1}} nome do cliente · {{2}} número do pedido · {{3}} loja ·
   {{4}} tempo estimado · {{5}} valor total. */
const STATUS_TEMPLATES = {
  novo: { name: 'pedido_recebido', params: (o, s) => [o.customer_name, `#${o.id}`, s.name] },
  confirmado: { name: 'pedido_recebido', params: (o, s) => [o.customer_name, `#${o.id}`, s.name] },
  preparando: { name: 'pedido_em_preparo', params: (o, s) => [o.customer_name, `#${o.id}`, s.name, `${s.eta_min}–${s.eta_max} min`] },
  saiu_para_entrega: { name: 'pedido_saiu_entrega', params: (o, s) => [o.customer_name, `#${o.id}`, s.name] },
  entregue: { name: 'pedido_entregue', params: (o, s) => [o.customer_name, `#${o.id}`, s.name] },
  cancelado: { name: 'pedido_cancelado', params: (o, s) => [o.customer_name, `#${o.id}`, s.name] },
};

/* Cadeia de status que os botões do WhatsApp avançam. */
const STATUS_CHAIN = ['novo', 'confirmado', 'preparando', 'saiu_para_entrega', 'entregue'];
const STORE_BUTTONS = [
  { status: 'confirmado', title: 'Confirmar recebido' },
  { status: 'preparando', title: 'Em preparação' },
  { status: 'saiu_para_entrega', title: 'Saiu para entrega' },
];

const PAYMENT_LABELS = { pix: 'Pix', cartao: 'Cartão', dinheiro: 'Dinheiro na entrega' };

function money(cents) {
  return (Number(cents || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}
function digits(phone) { return String(phone || '').replace(/\D/g, ''); }
function fullPhone(phone) {
  const d = digits(phone);
  return d.length <= 11 ? `55${d}` : d;
}
function waLink(phone, message) {
  return `https://wa.me/${fullPhone(phone)}?text=${encodeURIComponent(message)}`;
}
/** Compara telefones tolerando DDI 55 e formatação: últimos 8–11 dígitos. */
function samePhone(a, b) {
  const da = fullPhone(a); const db = fullPhone(b);
  if (!da || !db) return false;
  return da === db || da.endsWith(db.slice(-9)) || db.endsWith(da.slice(-9));
}

function storeCreds(store) {
  const key = String(store.slug || '').toUpperCase().replace(/[^A-Z0-9]+/g, '_');
  const token = process.env[`WHATSAPP_TOKEN_${key}`] || process.env.WHATSAPP_API_TOKEN || '';
  const phoneNumberId = process.env[`WHATSAPP_PHONE_NUMBER_ID_${key}`] || process.env.WHATSAPP_PHONE_NUMBER_ID || '';
  return { token, phoneNumberId, configured: !!(token && phoneNumberId) };
}

function publicBaseUrl() {
  const explicit = (process.env.PUBLIC_BASE_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/+$/, '');
  if (explicit) return explicit;
  const base = (process.env.BASE_DOMAIN || '').toLowerCase();
  return base ? `https://cardapio.${base}` : '';
}
function reviewPath(store, order) { return `/loja/${store.slug}/avaliar/${order.tracking_code}`; }
function reviewUrl(store, order) { return `${publicBaseUrl()}${reviewPath(store, order)}`; }
function reviewMessage(order, store) {
  return `Como foi seu pedido #${order.id} na ${store.name}? Avalie a loja (leva 10 segundos): ${reviewUrl(store, order)}`;
}

/** Formulário completo do pedido em texto, pronto para o WhatsApp da loja. */
function buildOrderForm(db, order, store) {
  const items = db.prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id').all(order.id);
  const lines = [];
  lines.push(`🛎️ Novo pedido — ${store.name}`);
  lines.push(`Pedido #${order.id} · código ${order.tracking_code}`);
  lines.push('');
  lines.push('Itens:');
  for (const it of items) {
    lines.push(`${it.qty}x ${it.product_name} — ${money(it.line_total_cents)}`);
    const addons = db.prepare('SELECT * FROM order_item_addons WHERE order_item_id = ? ORDER BY id').all(it.id);
    for (const a of addons) lines.push(`   + ${a.qty}x ${a.addon_name} — ${money(a.price_cents * a.qty)}`);
    if (it.note) lines.push(`   obs.: ${it.note}`);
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

async function graphSend(store, payload) {
  const { token, phoneNumberId, configured } = storeCreds(store);
  if (!configured) return false;
  try {
    const res = await fetch(`${GRAPH_BASE}/${phoneNumberId}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ messaging_product: 'whatsapp', ...payload }),
    });
    return res.ok;
  } catch { return false; }
}

function record(db, order, recipient, message, channel, link) {
  db.prepare('INSERT INTO notifications (order_id, message, channel, wa_link, recipient, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(order.id, message, channel, link || '', recipient, nowIso());
}

/**
 * Entrega o formulário do pedido para a loja. Com API: texto do formulário +
 * mensagem com os 3 botões de status. Sem API: registra e devolve o wa.me
 * para o checkout mostrar o botão de envio.
 */
async function sendOrderToStore(db, order, store) {
  const form = buildOrderForm(db, order, store);
  const link = waLink(store.whatsapp, form);
  let channel = 'manual_wa_me';
  if (storeCreds(store).configured) {
    const sentForm = await graphSend(store, { to: fullPhone(store.whatsapp), type: 'text', text: { body: form.slice(0, 4096) } });
    const sentButtons = sentForm && await graphSend(store, {
      to: fullPhone(store.whatsapp),
      type: 'interactive',
      interactive: {
        type: 'button',
        body: { text: `Pedido #${order.id} (${money(order.total_cents)}) — toque para atualizar o status:` },
        action: { buttons: STORE_BUTTONS.map((b) => ({ type: 'reply', reply: { id: `order:${order.id}:${b.status}`, title: b.title } })) },
      },
    });
    if (sentForm) channel = 'whatsapp_api';
    record(db, order, 'loja', form, channel, link);
    if (sentButtons) {
      record(db, order, 'loja', `Botões de status enviados para a loja (pedido #${order.id}): ${STORE_BUTTONS.map((b) => b.title).join(' · ')}`, 'whatsapp_api', '');
    }
    return { form, waLink: link, channel, buttonsSent: !!sentButtons };
  }
  record(db, order, 'loja', form, channel, link);
  return { form, waLink: link, channel, buttonsSent: false };
}

/**
 * Avisa o cliente sobre o status atual do pedido. Com API usa o modelo de
 * utilidade correspondente; sem API registra a mensagem e o wa.me pronto
 * para o dono enviar pelo painel. Em "entregue", acrescenta o pedido de
 * avaliação com o link da página de avaliação.
 */
async function notifyCustomer(db, order, store) {
  const make = STATUS_MESSAGES[order.status] || STATUS_MESSAGES.novo;
  let message = make(order, store);
  if (order.status === 'entregue') message = `${message}\n${reviewMessage(order, store)}`;
  const link = waLink(order.customer_whatsapp, message);
  let channel = 'manual_wa_me';
  if (storeCreds(store).configured) {
    const tpl = STATUS_TEMPLATES[order.status];
    let sent = false;
    if (tpl) {
      sent = await graphSend(store, {
        to: fullPhone(order.customer_whatsapp),
        type: 'template',
        template: {
          name: tpl.name, language: { code: 'pt_BR' },
          components: [{ type: 'body', parameters: tpl.params(order, store).map((t) => ({ type: 'text', text: String(t) })) }],
        },
      });
    }
    if (!sent) {
      sent = await graphSend(store, { to: fullPhone(order.customer_whatsapp), type: 'text', text: { body: message.slice(0, 4096) } });
    }
    if (sent) channel = 'whatsapp_api';
    record(db, order, 'cliente', message, channel, link);
    if (order.status === 'entregue' && sent) {
      const rateSent = await graphSend(store, { to: fullPhone(order.customer_whatsapp), type: 'text', text: { body: reviewMessage(order, store) } });
      record(db, order, 'cliente', reviewMessage(order, store), rateSent ? 'whatsapp_api' : 'manual_wa_me', waLink(order.customer_whatsapp, reviewMessage(order, store)));
    }
    return { message, channel, waLink: link };
  }
  record(db, order, 'cliente', message, channel, link);
  return { message, channel, waLink: link };
}

/** Compatibilidade: mensagem de status para o cliente (uso antigo). */
async function logOrderMessage(db, order, store) { return notifyCustomer(db, order, store); }

/**
 * Interpreta um payload do webhook da Meta e devolve os toques de botão
 * [{ orderId, status, from }] vindos do número da loja.
 */
function parseButtonReplies(payload) {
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
function canAdvance(from, to) {
  const i = STATUS_CHAIN.indexOf(from);
  const j = STATUS_CHAIN.indexOf(to);
  return i >= 0 && j > i;
}

module.exports = {
  logOrderMessage, notifyCustomer, sendOrderToStore, buildOrderForm,
  parseButtonReplies, canAdvance, storeCreds, reviewPath, reviewUrl,
  waLink, samePhone, money, STATUS_MESSAGES, STATUS_TEMPLATES, STATUS_CHAIN, STORE_BUTTONS,
};

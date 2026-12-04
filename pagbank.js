// Cliente da API de Pedidos do PagBank (Pix). Roda só no servidor: o token nunca sai daqui.

const config = require('./config');

async function call(method, path, body, extraHeaders = {}) {
  const res = await fetch(`${config.pagbankApiBase}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${config.pagbankToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...extraHeaders,
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!res.ok) {
    const err = new Error(`PagBank ${method} ${path} respondeu ${res.status}`);
    err.status = res.status;
    err.details = json || text.slice(0, 500);
    throw err;
  }
  return json;
}

// Data no formato do PagBank, no horário de Brasília: 2026-12-04T10:30:00-03:00
function brasilia(date) {
  const shifted = new Date(date.getTime() - 3 * 60 * 60 * 1000);
  return `${shifted.toISOString().slice(0, 19)}-03:00`;
}

// Cria um pedido com QR Code Pix. O valor vem SEMPRE da configuração do servidor.
async function createPixOrder({ codigo, referenceId, nome, email, cpf }) {
  const expiraEm = new Date(Date.now() + config.pixMinutes * 60 * 1000);
  const payload = {
    reference_id: referenceId,
    customer: { name: nome, email, tax_id: cpf },
    items: [{ reference_id: 'figurinhas-vitalicio', name: config.productName, quantity: 1, unit_amount: config.priceCents }],
    qr_codes: [{ amount: { value: config.priceCents }, expiration_date: brasilia(expiraEm) }],
    notification_urls: [`${config.baseUrl}/webhook/pagbank`],
  };

  // A mesma chave para o mesmo pedido evita cobranças duplicadas se a chamada for repetida.
  const order = await call('POST', '/orders', payload, { 'x-idempotency-key': codigo });

  const qr = Array.isArray(order?.qr_codes) ? order.qr_codes[0] : null;
  const links = Array.isArray(qr?.links) ? qr.links : [];
  const png = links.find((l) => String(l.rel || '').toUpperCase() === 'QRCODE.PNG');
  if (!order?.id || !qr?.text) {
    const err = new Error('Resposta do PagBank sem id do pedido ou sem código Pix');
    err.details = order;
    throw err;
  }
  return {
    orderId: order.id,
    qrText: qr.text,
    qrPngUrl: png?.href || null,
    expiraEm: qr.expiration_date ? new Date(qr.expiration_date).toISOString() : expiraEm.toISOString(),
  };
}

// Consulta oficial do pedido (fonte da verdade para liberar acesso).
async function getOrder(orderId) {
  if (!/^ORDE_[A-Za-z0-9-]{1,80}$/.test(orderId)) throw new Error('id de pedido inválido');
  return call('GET', `/orders/${encodeURIComponent(orderId)}`);
}

// Pago = alguma cobrança com status PAID e valor pago >= preço do produto.
function paidCharge(order) {
  const charges = Array.isArray(order?.charges) ? order.charges : [];
  return (
    charges.find((c) => {
      if (String(c?.status).toUpperCase() !== 'PAID') return false;
      const paid = Number(c?.amount?.summary?.paid ?? c?.amount?.value ?? 0);
      return paid >= config.priceCents;
    }) || null
  );
}

// Busca a imagem do QR Code no PagBank pelo servidor (o navegador nunca fala com a API).
async function fetchQrPng(url) {
  const allowed = new URL(config.pagbankApiBase).host;
  const u = new URL(url);
  if (u.protocol !== 'https:' && !config.pagbankApiBase.startsWith('http://127.0.0.1')) throw new Error('URL do QR inválida');
  if (u.host !== allowed) throw new Error('Host do QR não permitido');
  const res = await fetch(u, {
    headers: { Authorization: `Bearer ${config.pagbankToken}`, Accept: 'image/png' },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`QR Code respondeu ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > 512 * 1024) throw new Error('QR Code grande demais');
  return buf;
}

module.exports = { createPixOrder, getOrder, paidCharge, fetchQrPng, brasilia };

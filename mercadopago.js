// Cliente da API de Pagamentos do Mercado Pago (Pix). Roda só no servidor: o token nunca sai daqui.

const crypto = require('node:crypto');
const config = require('./config');

async function call(method, path, body, extraHeaders = {}) {
  const res = await fetch(`${config.mpApiBase}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${config.mpAccessToken}`,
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
    const err = new Error(`Mercado Pago ${method} ${path} respondeu ${res.status}`);
    err.status = res.status;
    err.details = json || text.slice(0, 500);
    throw err;
  }
  return json;
}

// Data no formato aceito pelo Mercado Pago, no horário de Brasília: 2026-12-04T10:30:00.000-03:00
function brasilia(date) {
  const shifted = new Date(date.getTime() - 3 * 60 * 60 * 1000);
  return `${shifted.toISOString().slice(0, 23)}-03:00`;
}

// Cria um pagamento Pix. O valor vem SEMPRE da configuração do servidor.
async function createPix({ codigo, referenceId, nome, email, cpf }) {
  const expiraEm = new Date(Date.now() + config.pixMinutes * 60 * 1000);
  const [first, ...rest] = nome.split(' ');
  const payload = {
    transaction_amount: config.priceCents / 100,
    description: config.productName,
    payment_method_id: 'pix',
    external_reference: referenceId,
    date_of_expiration: brasilia(expiraEm),
    notification_url: `${config.baseUrl}/webhook/mercadopago`,
    payer: {
      email,
      first_name: first,
      last_name: rest.join(' ') || first,
      identification: { type: 'CPF', number: cpf },
    },
  };

  // Mesma chave para o mesmo pedido: evita cobrança duplicada se a chamada se repetir.
  const p = await call('POST', '/v1/payments', payload, { 'X-Idempotency-Key': codigo });
  const td = p?.point_of_interaction?.transaction_data;
  if (!p?.id || !td?.qr_code) {
    const err = new Error('Resposta do Mercado Pago sem id ou sem código Pix');
    err.details = p;
    throw err;
  }
  return {
    orderId: String(p.id),
    qrText: td.qr_code,
    qrBase64: td.qr_code_base64 || null,
    expiraEm: p.date_of_expiration ? new Date(p.date_of_expiration).toISOString() : expiraEm.toISOString(),
  };
}

// Consulta oficial do pagamento (fonte da verdade para liberar acesso).
async function getPayment(id) {
  if (!/^\d{1,30}$/.test(String(id))) throw new Error('id de pagamento inválido');
  return call('GET', `/v1/payments/${id}`);
}

// Pago = status "approved" e valor >= preço do produto.
function isPaid(payment) {
  if (String(payment?.status) !== 'approved') return false;
  const valor = Math.round(Number(payment?.transaction_amount || 0) * 100);
  return valor >= config.priceCents;
}

// Validação da assinatura do webhook (x-signature: "ts=...,v1=...").
// Manifesto: id:<data.id>;request-id:<x-request-id>;ts:<ts>;  → HMAC-SHA256 hex com a assinatura secreta.
function validSignature({ secret, xSignature, xRequestId, dataId }) {
  if (!secret || typeof xSignature !== 'string') return false;
  let ts = null;
  let v1 = null;
  for (const part of xSignature.split(',')) {
    const [k, v] = part.split('=').map((s) => (s || '').trim());
    if (k === 'ts') ts = v;
    if (k === 'v1') v1 = v;
  }
  if (!ts || !v1) return false;
  let manifest = '';
  if (dataId) manifest += `id:${String(dataId).toLowerCase()};`;
  if (xRequestId) manifest += `request-id:${xRequestId};`;
  manifest += `ts:${ts};`;
  const expected = Buffer.from(crypto.createHmac('sha256', secret).update(manifest).digest('hex'));
  const received = Buffer.from(v1.toLowerCase());
  return expected.length === received.length && crypto.timingSafeEqual(expected, received);
}

module.exports = { createPix, getPayment, isPaid, validSignature, brasilia };

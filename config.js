// Configuração lida SOMENTE de variáveis de ambiente do servidor.
// Nada daqui é enviado ao navegador (exceto preço e nome do produto, que são públicos).

function required(name) {
  const value = process.env[name];
  if (!value || !value.trim()) {
    throw new Error(`Variável de ambiente obrigatória ausente: ${name}`);
  }
  return value.trim();
}

const config = {
  port: Number(process.env.PORT || 3000),
  // Access Token do Mercado Pago (de produção começa com APP_USR-)
  mpAccessToken: required('MP_ACCESS_TOKEN'),
  // Assinatura secreta dos webhooks (Suas integrações > sua aplicação > Webhooks)
  mpWebhookSecret: (process.env.MP_WEBHOOK_SECRET || '').trim(),
  mpApiBase: process.env.MP_API_BASE?.trim() || 'https://api.mercadopago.com',
  // Endereço público HTTPS deste servidor, sem barra no final.
  baseUrl: required('BASE_URL').replace(/\/+$/, ''),
  whatsappGroupUrl: required('WHATSAPP_GROUP_URL'),
  siteUrl: (process.env.SITE_URL || '').trim(),
  // Produto: o valor vem SÓ daqui. O navegador nunca envia preço.
  productName: process.env.PRODUCT_NAME || 'Acesso Vitalício – +10.000 figurinhas com áudio',
  priceCents: Number(process.env.PRICE_CENTS || 999),
  databaseFile: process.env.DATABASE_FILE || './data/pedidos.db',
  pixMinutes: Number(process.env.PIX_EXPIRATION_MINUTES || 30),
  pollSeconds: Number(process.env.STATUS_CHECK_SECONDS || 5),
  // Pixel da Meta (ID público). Troque pela variável META_PIXEL_ID se quiser outro.
  metaPixelId: (process.env.META_PIXEL_ID || '4224918117728606').replace(/\D/g, ''),
};

if (!/^https?:\/\//.test(config.baseUrl)) {
  throw new Error('BASE_URL precisa começar com https:// (ex.: https://seu-servidor.up.railway.app)');
}
if (!Number.isInteger(config.priceCents) || config.priceCents <= 0) {
  throw new Error('PRICE_CENTS deve ser um inteiro positivo (ex.: 999 para R$ 9,99)');
}
if (!Number.isFinite(config.pixMinutes) || config.pixMinutes < 30 || config.pixMinutes > 1440) {
  // O Mercado Pago aceita expiração do Pix entre 30 minutos e 30 dias.
  config.pixMinutes = Math.min(Math.max(config.pixMinutes || 30, 30), 1440);
}

config.priceLabel = (config.priceCents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
config.providerName = 'Mercado Pago';

module.exports = config;

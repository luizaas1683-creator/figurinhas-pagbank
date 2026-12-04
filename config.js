// Configuração lida SOMENTE de variáveis de ambiente do servidor.
// Nada daqui é enviado ao navegador (exceto preço e nome do produto, que são públicos).

function required(name) {
  const value = process.env[name];
  if (!value || !value.trim()) {
    throw new Error(`Variável de ambiente obrigatória ausente: ${name}`);
  }
  return value.trim();
}

const env = (process.env.PAGBANK_ENV || 'sandbox').trim().toLowerCase();
if (env !== 'sandbox' && env !== 'production') {
  throw new Error('PAGBANK_ENV deve ser "sandbox" ou "production"');
}

const config = {
  port: Number(process.env.PORT || 3000),
  pagbankEnv: env,
  pagbankToken: required('PAGBANK_TOKEN'),
  pagbankApiBase:
    process.env.PAGBANK_API_BASE?.trim() ||
    (env === 'production' ? 'https://api.pagseguro.com' : 'https://sandbox.api.pagseguro.com'),
  // Endereço público HTTPS deste servidor, sem barra no final.
  baseUrl: required('BASE_URL').replace(/\/+$/, ''),
  whatsappGroupUrl: required('WHATSAPP_GROUP_URL'),
  siteUrl: (process.env.SITE_URL || '').trim(),
  // Produto: o valor vem SÓ daqui. O navegador nunca envia preço.
  productName: process.env.PRODUCT_NAME || 'Acesso Vitalício – +10.000 figurinhas com áudio',
  priceCents: Number(process.env.PRICE_CENTS || 999),
  // Banco de dados SQLite (use um volume persistente na hospedagem).
  databaseFile: process.env.DATABASE_FILE || './data/pedidos.db',
  // Validade do QR Code Pix, em minutos.
  pixMinutes: Number(process.env.PIX_EXPIRATION_MINUTES || 30),
  // De quanto em quanto tempo, no mínimo, o backend consulta o PagBank para um mesmo pedido.
  pollSeconds: Number(process.env.STATUS_CHECK_SECONDS || 5),
};

if (!Number.isInteger(config.priceCents) || config.priceCents <= 0) {
  throw new Error('PRICE_CENTS deve ser um inteiro positivo (ex.: 999 para R$ 9,99)');
}
if (!Number.isFinite(config.pixMinutes) || config.pixMinutes < 5 || config.pixMinutes > 1440) {
  throw new Error('PIX_EXPIRATION_MINUTES deve ficar entre 5 e 1440');
}
if (env === 'production' && !/^https:\/\//.test(config.baseUrl)) {
  throw new Error('Em produção, BASE_URL precisa começar com https://');
}

config.priceLabel = (config.priceCents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

module.exports = config;

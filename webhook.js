// Validação da autenticidade das notificações do PagBank.
// O header x-authenticity-token traz SHA-256 (hex) de "<token>-<corpo cru>".
// O corpo precisa ser o recebido, byte a byte, sem reformatar o JSON.

const crypto = require('node:crypto');

function expectedSignature(token, rawBody) {
  return crypto
    .createHash('sha256')
    .update(Buffer.concat([Buffer.from(`${token}-`, 'utf8'), rawBody]))
    .digest('hex');
}

function isAuthentic(token, rawBody, headerValue) {
  if (!headerValue || typeof headerValue !== 'string') return false;
  const expected = Buffer.from(expectedSignature(token, rawBody), 'utf8');
  const received = Buffer.from(headerValue.trim().toLowerCase(), 'utf8');
  if (expected.length !== received.length) return false;
  return crypto.timingSafeEqual(expected, received);
}

module.exports = { isAuthentic, expectedSignature };

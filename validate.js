// Validação dos dados do comprador. O Mercado Pago pede nome, e-mail e CPF no pagamento Pix.

function onlyDigits(s) {
  return String(s || '').replace(/\D/g, '');
}

function validCpf(raw) {
  const cpf = onlyDigits(raw);
  if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false;
  for (const len of [9, 10]) {
    let sum = 0;
    for (let i = 0; i < len; i++) sum += Number(cpf[i]) * (len + 1 - i);
    const dv = ((sum * 10) % 11) % 10;
    if (dv !== Number(cpf[len])) return false;
  }
  return true;
}

function validateBuyer(input) {
  const errors = {};
  const nome = String(input?.nome || '').trim().replace(/\s+/g, ' ');
  const email = String(input?.email || '').trim().toLowerCase();
  const cpf = onlyDigits(input?.cpf);

  if (nome.length < 3 || nome.length > 120 || !/\s/.test(nome) || /[<>{}]/.test(nome)) errors.nome = 'Digite seu nome completo.';
  if (email.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) errors.email = 'Digite um e-mail válido.';
  if (!validCpf(cpf)) errors.cpf = 'Digite um CPF válido.';

  return { ok: Object.keys(errors).length === 0, errors, data: { nome, email, cpf } };
}

module.exports = { validateBuyer, validCpf };

// Servidor de pagamentos Pix (Mercado Pago) para o site Figurinhas com Áudio.
// Sem dependências externas: Node.js 22.13+ (usa o SQLite nativo do Node).

const http = require('node:http');
const crypto = require('node:crypto');
const config = require('./config');
const { Repo, STATUS } = require('./db');
const mp = require('./mercadopago');
const { validateBuyer } = require('./validate');
const pages = require('./pages');

const repo = new Repo(config.databaseFile);
const CODIGO_RE = /^[A-Za-z0-9_-]{22}$/;

// ---------- utilidades ----------

function log(...args) {
  console.log(new Date().toISOString(), ...args);
}

function headers(res, nonce) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Cache-Control', 'no-store');
  if (nonce) {
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'none'",
        `script-src 'nonce-${nonce}' https://connect.facebook.net`,
        "style-src 'unsafe-inline' https://fonts.googleapis.com",
        'font-src https://fonts.gstatic.com',
        "connect-src 'self' https://www.facebook.com https://connect.facebook.net",
        "img-src 'self' https://www.facebook.com",
        "base-uri 'none'",
        "form-action 'none'",
        "frame-ancestors 'none'",
      ].join('; ')
    );
  }
}

function html(res, status, render) {
  const nonce = crypto.randomBytes(16).toString('base64');
  headers(res, nonce);
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(render(nonce));
}

function json(res, status, obj) {
  headers(res);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

function redirect(res, location) {
  headers(res);
  res.writeHead(302, { Location: location });
  res.end();
}

function readBody(req, max) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > max) {
        reject(Object.assign(new Error('corpo grande demais'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// Limite de criação de cobranças por IP.
const hits = new Map();
function rateLimited(ip, max = 6) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < 10 * 60_000);
  list.push(now);
  hits.set(ip, list);
  return list.length > max;
}
setInterval(() => {
  const now = Date.now();
  for (const [ip, list] of hits) if (!list.some((t) => now - t < 10 * 60_000)) hits.delete(ip);
}, 60_000).unref();

function clientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  return (typeof fwd === 'string' && fwd.split(',')[0].trim()) || req.socket.remoteAddress || '?';
}

function pedidoValido(codigo) {
  return CODIGO_RE.test(codigo) ? repo.get(codigo) : null;
}

// ---------- consulta ao Mercado Pago (backend) ----------

const emAndamento = new Map();

// Confere o pagamento direto no Mercado Pago. Nunca confia no navegador.
async function reconciliar(pedido, { forcar = false } = {}) {
  if (!pedido || pedido.status !== STATUS.PENDENTE || !pedido.order_id) return pedido;
  const ultima = pedido.ultima_consulta ? Date.parse(pedido.ultima_consulta) : 0;
  if (!forcar && Date.now() - ultima < config.pollSeconds * 1000) return pedido;
  if (emAndamento.has(pedido.codigo)) return emAndamento.get(pedido.codigo);

  const p = (async () => {
    repo.touch(pedido.codigo);
    try {
      const pay = await mp.getPayment(pedido.order_id);
      if (pay?.external_reference !== pedido.reference_id) throw new Error('external_reference não confere');
      if (mp.isPaid(pay)) {
        if (repo.markPaid(pedido.codigo, { chargeId: String(pay.id), pagoEm: pay.date_approved, origem: 'consulta' })) {
          log('PAGAMENTO CONFIRMADO (consulta)', { ref: pedido.reference_id, pagamento: pedido.order_id });
        }
      } else if (['cancelled', 'rejected', 'expired'].includes(pay?.status) ||
                 (pedido.expira_em && Date.now() > Date.parse(pedido.expira_em) + 2 * 60_000)) {
        repo.markExpired(pedido.codigo);
        log('pedido expirado/cancelado sem pagamento', { ref: pedido.reference_id, status: pay?.status });
      }
    } catch (err) {
      log('falha ao consultar pagamento', pedido.reference_id, err.message);
    }
    return repo.get(pedido.codigo);
  })();
  emAndamento.set(pedido.codigo, p);
  try {
    return await p;
  } finally {
    emAndamento.delete(pedido.codigo);
  }
}

// ---------- rotas ----------

async function criarPedido(req, res) {
  if (rateLimited(clientIp(req))) {
    return json(res, 429, { mensagem: 'Muitas tentativas. Espere alguns minutos e tente de novo.' });
  }
  let input;
  try {
    input = JSON.parse((await readBody(req, 10 * 1024)).toString('utf8'));
  } catch {
    return json(res, 400, { mensagem: 'Dados inválidos.' });
  }
  // Qualquer campo de valor/preço enviado pelo navegador é ignorado.
  const v = validateBuyer(input);
  if (!v.ok) return json(res, 422, { mensagem: 'Confira os campos destacados.', erros: v.errors });

  const codigo = crypto.randomBytes(16).toString('base64url');
  const referenceId = `FIG-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  repo.create({
    codigo,
    referenceId,
    valorCentavos: config.priceCents,
    produto: config.productName,
    nome: v.data.nome,
    email: v.data.email,
    cpfFinal: v.data.cpf.slice(-2),
  });

  try {
    const pix = await mp.createPix({ codigo, referenceId, ...v.data });
    repo.setPix(codigo, pix);
    log('pix criado', { ref: referenceId, pagamento: pix.orderId });
    return json(res, 201, { codigo });
  } catch (err) {
    log('erro ao criar pix', err.message, JSON.stringify(err.details || ''));
    repo.setErro(codigo, `${err.status || ''} ${err.message}`);
    return json(res, 502, { mensagem: 'Não foi possível gerar o Pix agora. Nenhum valor foi cobrado. Tente de novo.' });
  }
}

async function paginaPedido(req, res, codigo) {
  let pedido = pedidoValido(codigo);
  if (!pedido) {
    return html(res, 404, (n) => pages.errorPage({ titulo: 'Pedido não encontrado', mensagem: 'Confira o link ou faça uma nova compra.', nonce: n }));
  }
  pedido = await reconciliar(pedido);
  return html(res, 200, (n) => pages.pedidoPage({ pedido, nonce: n }));
}

function qrcode(req, res, codigo) {
  const pedido = pedidoValido(codigo);
  if (!pedido || pedido.status !== STATUS.PENDENTE || !pedido.qr_base64) return json(res, 404, { erro: 'indisponível' });
  const png = Buffer.from(pedido.qr_base64, 'base64');
  headers(res);
  res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': png.length });
  return res.end(png);
}

async function statusPedido(req, res, codigo) {
  let pedido = pedidoValido(codigo);
  if (!pedido) return json(res, 404, { status: 'NAO_ENCONTRADO' });
  pedido = await reconciliar(pedido);
  return json(res, 200, { status: pedido.status, expiraEm: pedido.expira_em });
}

async function webhook(req, res, url) {
  let raw;
  try {
    raw = await readBody(req, 256 * 1024);
  } catch (err) {
    return json(res, err.status || 400, { ok: false });
  }
  let body = {};
  try {
    body = raw.length ? JSON.parse(raw.toString('utf8')) : {};
  } catch {
    body = {};
  }

  const tipo = url.searchParams.get('type') || url.searchParams.get('topic') || body?.type || body?.topic;
  const dataId = url.searchParams.get('data.id') || url.searchParams.get('id') || body?.data?.id;
  if (tipo && tipo !== 'payment') return json(res, 200, { ok: true, ignorado: true });
  if (!dataId || !/^\d{1,30}$/.test(String(dataId))) return json(res, 200, { ok: true, ignorado: true });

  // Autenticidade: assinatura x-signature com a assinatura secreta da aplicação.
  if (config.mpWebhookSecret) {
    const ok = mp.validSignature({
      secret: config.mpWebhookSecret,
      xSignature: req.headers['x-signature'],
      xRequestId: req.headers['x-request-id'],
      dataId: url.searchParams.get('data.id') || dataId,
    });
    if (!ok) {
      log('webhook REJEITADO: assinatura inválida ou ausente');
      return json(res, 401, { ok: false });
    }
  }

  // Idempotência: a mesma notificação (mesmo request-id) só é processada uma vez.
  const chave = crypto
    .createHash('sha256')
    .update(`${dataId}|${req.headers['x-request-id'] || ''}|${raw.toString('utf8')}`)
    .digest('hex');
  if (!repo.registerNotification(chave, String(dataId))) return json(res, 200, { ok: true, duplicado: true });

  try {
    // Fonte da verdade: consulta oficial, não o corpo da notificação.
    const pay = await mp.getPayment(dataId);
    const pedido = repo.findByOrderId(String(pay.id)) || repo.findByReferenceId(pay.external_reference);
    if (!pedido || pedido.reference_id !== pay.external_reference) {
      repo.notificationResult(chave, 'pedido desconhecido');
      log('webhook: pagamento desconhecido', { id: dataId, ref: pay?.external_reference });
      return json(res, 200, { ok: true, desconhecido: true });
    }
    if (mp.isPaid(pay)) {
      const primeiraVez = repo.markPaid(pedido.codigo, { chargeId: String(pay.id), pagoEm: pay.date_approved, origem: 'webhook' });
      repo.notificationResult(chave, primeiraVez ? 'pago' : 'ja estava pago');
      if (primeiraVez) log('PAGAMENTO CONFIRMADO (webhook)', { ref: pedido.reference_id, pagamento: String(pay.id) });
    } else {
      repo.event(pedido.codigo, 'NOTIFICACAO', pay.status);
      repo.notificationResult(chave, `nao pago: ${pay.status}`);
    }
    return json(res, 200, { ok: true });
  } catch (err) {
    repo.forgetNotification(chave); // deixa o Mercado Pago reenviar
    log('erro ao processar webhook', err.message, JSON.stringify(err.details || ''));
    return json(res, 500, { ok: false });
  }
}

function acesso(req, res, codigo) {
  const pedido = pedidoValido(codigo);
  if (!pedido) return redirect(res, '/checkout');
  if (pedido.status !== STATUS.PAGO) return redirect(res, `/pedido/${codigo}`);
  if (repo.markReleased(codigo)) log('ACESSO LIBERADO', { ref: pedido.reference_id });
  return html(res, 200, (n) => pages.acessoPage({ nonce: n }));
}

// ---------- roteador ----------

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    const m = req.method;
    let x;

    if (m === 'GET' && p === '/health') return json(res, 200, { ok: true, pagamento: 'mercadopago' });
    if (m === 'GET' && (p === '/checkout' || p === '/checkout/')) return html(res, 200, (n) => pages.checkoutPage({ nonce: n }));
    if (m === 'GET' && p === '/comprar') return redirect(res, '/checkout');
    if (m === 'POST' && p === '/api/pedidos') return await criarPedido(req, res);
    if (m === 'POST' && p === '/webhook/mercadopago') return await webhook(req, res, url);
    if (m === 'GET' && (x = p.match(/^\/pedido\/([^/]+)\/qrcode\.png$/))) return qrcode(req, res, x[1]);
    if (m === 'GET' && (x = p.match(/^\/pedido\/([^/]+)$/))) return await paginaPedido(req, res, x[1]);
    if (m === 'GET' && (x = p.match(/^\/api\/pedido\/([^/]+)\/status$/))) return await statusPedido(req, res, x[1]);
    if (m === 'GET' && (x = p.match(/^\/acesso\/([^/]+)$/))) return acesso(req, res, x[1]);
    if (m === 'GET' && p === '/') return redirect(res, config.siteUrl || '/checkout');

    return json(res, 404, { erro: 'não encontrado' });
  } catch (err) {
    log('erro inesperado', err);
    if (!res.headersSent) json(res, 500, { erro: 'erro interno' });
  }
});

if (require.main === module) {
  server.listen(config.port, () => {
    log(`Servidor no ar na porta ${config.port} (pagamento: Mercado Pago)`);
    log(`Botão de compra do site: ${config.baseUrl}/checkout`);
    log(`Webhook: ${config.baseUrl}/webhook/mercadopago`);
    if (!config.mpWebhookSecret) log('AVISO: MP_WEBHOOK_SECRET não definido. Os webhooks não terão a assinatura verificada (o pagamento continua sendo confirmado na API).');
  });
}

module.exports = { server, repo };

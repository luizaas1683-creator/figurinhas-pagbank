// Páginas do fluxo de pagamento, no mesmo visual do site de vendas.
//   /checkout              -> Checkout PIX (dados do comprador)
//   /pedido/:codigo        -> Aguardando pagamento (QR + copia e cola) e Pagamento aprovado
//   /acesso/:codigo        -> Acesso liberado (único lugar com o link do grupo, só para pedidos PAGOS)

const config = require('./config');

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

const ICON_SOUND = '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#25D366" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H2v6h4l5 4V5z"></path><path d="M15.5 8.5a5 5 0 0 1 0 7"></path><path d="M19 5a10 10 0 0 1 0 14"></path></svg>';
const ICON_CHECK = '<svg width="46" height="46" viewBox="0 0 24 24" fill="none" stroke="#7EF0AA" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>';
const ICON_LOCK = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"></rect><path d="M8 11V7a4 4 0 0 1 8 0v4"></path></svg>';

const CSS = `
*{box-sizing:border-box}
body{margin:0;background:#0B0F0D;color:#F2F5F3;font-family:Inter,system-ui,sans-serif;font-size:16px;line-height:1.55;min-height:100vh;display:flex;flex-direction:column}
header{border-bottom:1px solid #1C2722}
.bar{max-width:760px;margin:0 auto;padding:18px 24px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.brand{display:flex;align-items:center;gap:10px;font-family:'Bricolage Grotesque',sans-serif;font-weight:800;font-size:22px;color:#F2F5F3;text-decoration:none}
.secure{display:flex;align-items:center;gap:8px;color:#9FE8BC;font-size:14px;font-weight:600}
main{flex:1;max-width:760px;width:100%;margin:0 auto;padding:40px 24px 64px}
.center{text-align:center}
.badge{display:inline-block;font-weight:800;font-size:14px;padding:6px 14px;border-radius:999px;margin-bottom:14px}
.badge.wait{background:#1F4D33;color:#CFF5DD}.badge.ok{background:#FFE066;color:#3D2E00}.badge.err{background:#4D1F1F;color:#FFD5D5}
h1{font-family:'Bricolage Grotesque',sans-serif;font-weight:800;font-size:clamp(30px,5.5vw,44px);line-height:1.08;margin:0 0 12px}
h2{font-size:19px;margin:0 0 14px}
p{color:#B9C4BE;margin:0 0 20px}
.lead{font-size:18px;max-width:540px;margin-left:auto;margin-right:auto}
.card{background:#121A16;border:1px solid #22302A;border-radius:20px;padding:24px;margin-top:20px}
.light{background:#F2F5F3;color:#0B0F0D;border-radius:20px;padding:22px 24px}
.row{display:flex;justify-content:space-between;align-items:baseline;gap:12px}
.price{font-family:'Bricolage Grotesque',sans-serif;font-weight:800;font-size:34px}
.muted{color:#5E6963;font-size:14px}
label{display:flex;flex-direction:column;gap:6px;font-size:14px;font-weight:600;color:#CFD8D3;margin-bottom:14px}
input,textarea{font:inherit;background:#0B0F0D;border:1px solid #2A3A31;border-radius:12px;padding:13px 14px;color:#F2F5F3;min-height:48px;width:100%}
input:focus,textarea:focus{outline:2px solid #25D366;outline-offset:1px}
input[aria-invalid=true]{border-color:#FF8A8A}
.err-msg{color:#FFB3B3;font-size:13px;font-weight:600;min-height:0}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:10px;background:#25D366;color:#06170D;text-decoration:none;border:none;border-radius:16px;padding:18px 28px;font-weight:800;font-size:19px;min-height:56px;cursor:pointer;width:100%}
.btn[disabled]{opacity:.6;cursor:wait}
.btn.ghost{background:transparent;color:#CFF5DD;border:2px solid #2A3A31;width:auto}
.btn.small{font-size:16px;padding:12px 18px;min-height:48px;width:auto;border-radius:12px}
.qr{width:240px;height:240px;background:#fff;border-radius:16px;padding:10px;margin:0 auto 16px;display:block}
.copy{display:flex;gap:8px}
.copy textarea{resize:none;height:76px;font-size:13px;color:#A3AEA8}
.spin{width:22px;height:22px;border-radius:999px;border:3px solid #22302A;border-top-color:#25D366;animation:spin 1s linear infinite;flex:none}
.waitline{display:flex;align-items:center;justify-content:center;gap:10px;color:#CFF5DD;font-weight:600;margin-top:18px}
.circle{width:88px;height:88px;border-radius:999px;margin:0 auto 22px;display:flex;align-items:center;justify-content:center;background:#1F4D33;border:3px solid #25D366}
.steps{margin:0;padding-left:20px;color:#CFD8D3}.steps li{margin-bottom:6px}
@keyframes spin{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion:reduce){.spin{animation:none}}
footer{border-top:1px solid #1C2722;color:#8A968F;font-size:14px;text-align:center;padding:24px}
[hidden]{display:none!important}
`;

function layout({ title, body, nonce, script = '' }) {
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(title)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:wght@800&family=Inter:wght@400;600;700;800&display=swap" rel="stylesheet">
<style>${CSS}</style>
${pixel(nonce)}
</head>
<body>
<header><div class="bar">
<a class="brand" href="${esc(config.siteUrl || '#')}">${ICON_SOUND} Figurinhas com Áudio</a>
<span class="secure">${ICON_LOCK} Pagamento seguro via Mercado Pago</span>
</div></header>
<main>${body}</main>
<footer>© 2026 Figurinhas com Áudio • Dúvidas? Fale comigo direto.</footer>
${script ? `<script nonce="${nonce}">${script}</script>` : ''}
</body>
</html>`;
}

// Pixel da Meta (só o ID, que é público). Define window.fbq com segurança.
function pixel(nonce) {
  if (!config.metaPixelId) return '';
  const id = JSON.stringify(config.metaPixelId);
  return `<script nonce="${nonce}">
!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');
fbq('init', ${id});
fbq('track', 'PageView');
</script>`;
}

const VALOR = (config.priceCents / 100).toFixed(2);

function resumo() {
  return `<div class="light">
<div class="row"><strong>${esc(config.productName)}</strong></div>
<div class="row" style="margin-top:10px"><span class="muted">Total (pagamento único)</span><span class="price">${esc(config.priceLabel)}</span></div>
</div>`;
}

// 1) CHECKOUT PIX
function checkoutPage({ nonce }) {
  const body = `
<div class="center">
<div class="badge wait">CHECKOUT PIX</div>
<h1>Finalize sua compra</h1>
<p class="lead">Preencha seus dados para gerar o Pix. O Mercado Pago pede nome, e-mail e CPF em todo pagamento Pix.</p>
</div>
${resumo()}
<form id="form" class="card" novalidate>
<h2>Seus dados</h2>
<label>Nome completo<input name="nome" autocomplete="name" required maxlength="120"><span class="err-msg" data-err="nome"></span></label>
<label>E-mail<input name="email" type="email" autocomplete="email" required maxlength="120"><span class="err-msg" data-err="email"></span></label>
<label>CPF<input name="cpf" inputmode="numeric" autocomplete="off" placeholder="000.000.000-00" required maxlength="14"><span class="err-msg" data-err="cpf"></span></label>
<p class="err-msg" id="geral" role="alert"></p>
<button class="btn" id="enviar" type="submit">Gerar Pix de ${esc(config.priceLabel)}</button>
<p class="muted" style="margin:14px 0 0;color:#8A968F;text-align:center">Seu CPF é enviado só ao Mercado Pago e não fica salvo no nosso sistema.</p>
</form>`;

  const script = `
(function(){
  var form = document.getElementById('form'), btn = document.getElementById('enviar'), geral = document.getElementById('geral');
  var cpf = form.elements.cpf;
  cpf.addEventListener('input', function(){
    var d = cpf.value.replace(/\\D/g,'').slice(0,11), o = d;
    if (d.length > 9) o = d.slice(0,3)+'.'+d.slice(3,6)+'.'+d.slice(6,9)+'-'+d.slice(9);
    else if (d.length > 6) o = d.slice(0,3)+'.'+d.slice(3,6)+'.'+d.slice(6);
    else if (d.length > 3) o = d.slice(0,3)+'.'+d.slice(3);
    cpf.value = o;
  });
  function erros(e){
    ['nome','email','cpf'].forEach(function(k){
      var el = form.querySelector('[data-err="'+k+'"]'); el.textContent = (e && e[k]) || '';
      form.elements[k].setAttribute('aria-invalid', e && e[k] ? 'true' : 'false');
    });
  }
  form.addEventListener('submit', function(ev){
    ev.preventDefault(); erros(null); geral.textContent = '';
    btn.disabled = true; btn.textContent = 'Gerando Pix...';
    fetch('/api/pedidos', { method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({ nome: form.elements.nome.value, email: form.elements.email.value, cpf: form.elements.cpf.value }) })
    .then(function(r){ return r.json().then(function(d){ return { ok: r.ok, d: d }; }); })
    .then(function(x){
      if (x.ok && x.d.codigo) {
        try { if (window.fbq) fbq('track', 'InitiateCheckout', { value: ${VALOR}, currency: 'BRL', content_name: ${JSON.stringify(config.productName)} }, { eventID: 'ic_' + x.d.codigo }); } catch (e) {}
        setTimeout(function(){ location.href = '/pedido/' + encodeURIComponent(x.d.codigo); }, 300);
        return;
      }
      erros(x.d.erros); geral.textContent = x.d.mensagem || '';
      btn.disabled = false; btn.textContent = ${JSON.stringify(`Gerar Pix de ${config.priceLabel}`)};
    })
    .catch(function(){ geral.textContent = 'Não foi possível conectar. Tente de novo.'; btn.disabled = false; btn.textContent = ${JSON.stringify(`Gerar Pix de ${config.priceLabel}`)}; });
  });
})();`;
  return layout({ title: 'Checkout PIX – Figurinhas com Áudio', body, nonce, script });
}

// 2) AGUARDANDO PAGAMENTO + 3) PAGAMENTO APROVADO (mesma URL, troca sozinha)
function pedidoPage({ pedido, nonce }) {
  const codigo = pedido.codigo;
  const st = pedido.status;
  const body = `
<section id="s-pendente"${st === 'PENDENTE' ? '' : ' hidden'}>
<div class="center">
<div class="badge wait">AGUARDANDO PAGAMENTO</div>
<h1>Pague com Pix para liberar seu acesso</h1>
<p class="lead">Abra o app do seu banco, escolha <strong>Pix › Ler QR Code</strong> ou use o <strong>Pix copia e cola</strong>.</p>
</div>
${resumo()}
<div class="card center">
<img class="qr" src="/pedido/${esc(codigo)}/qrcode.png" alt="QR Code do Pix de ${esc(config.priceLabel)}" width="240" height="240">
<label style="text-align:left">Pix copia e cola
<div class="copy"><textarea id="pix" readonly aria-label="Código Pix copia e cola">${esc(pedido.qr_text)}</textarea></div>
</label>
<button class="btn" id="copiar" type="button">Copiar código Pix</button>
<div class="waitline" aria-live="polite"><span class="spin" aria-hidden="true"></span><span id="msg">Aguardando confirmação do Mercado Pago...</span></div>
<p class="muted" style="color:#8A968F;margin:12px 0 0">Este Pix vence em <strong id="tempo">--:--</strong>. Não feche esta página.</p>
</div>
</section>

<section id="s-pago" class="center"${st === 'PAGO' ? '' : ' hidden'}>
<div class="circle">${ICON_CHECK}</div>
<div class="badge ok">PAGAMENTO APROVADO</div>
<h1>Pagamento confirmado!</h1>
<p class="lead">O Mercado Pago confirmou seu Pix de ${esc(config.priceLabel)}. Seu acesso às <strong style="color:#F2F5F3">+10.000 figurinhas com áudio</strong> está liberado.</p>
<a class="btn" href="/acesso/${esc(codigo)}" style="max-width:420px">Liberar meu acesso ao grupo</a>
</section>

<section id="s-expirado" class="center"${st === 'EXPIRADO' ? '' : ' hidden'}>
<div class="badge err">PIX EXPIRADO</div>
<h1>Este Pix venceu</h1>
<p class="lead">O pagamento não foi confirmado dentro do prazo, então o acesso não foi liberado. Gere um novo Pix para comprar.</p>
<a class="btn" href="/checkout" style="max-width:420px">Gerar novo Pix</a>
</section>

<section id="s-erro" class="center"${st === 'ERRO' ? '' : ' hidden'}>
<div class="badge err">ERRO</div>
<h1>Não foi possível gerar o Pix</h1>
<p class="lead">Nenhum valor foi cobrado. Tente novamente.</p>
<a class="btn" href="/checkout" style="max-width:420px">Tentar de novo</a>
</section>`;

  const script = `
(function(){
  var codigo = ${JSON.stringify(codigo)};
  var expira = ${JSON.stringify(pedido.expira_em || null)};
  var estado = ${JSON.stringify(st)};
  // Evento de compra para o Pixel: uma vez por pedido (eventID evita duplicar na Meta).
  function compra(){
    var k = 'fb_compra_' + codigo, ja = false;
    try { ja = localStorage.getItem(k) === '1'; } catch (e) {}
    if (ja) return;
    try { if (window.fbq) fbq('track', 'Purchase', { value: ${VALOR}, currency: 'BRL', content_name: ${JSON.stringify(config.productName)} }, { eventID: 'compra_' + codigo }); } catch (e) {}
    try { localStorage.setItem(k, '1'); } catch (e) {}
  }
  function mostrar(s){
    estado = s;
    ['PENDENTE','PAGO','EXPIRADO','ERRO'].forEach(function(k){ document.getElementById('s-'+k.toLowerCase()).hidden = (k !== s); });
    if (s === 'PAGO') { document.title = 'Pagamento aprovado'; compra(); }
  }
  if (estado === 'PAGO') compra();
  var copiar = document.getElementById('copiar');
  if (copiar) copiar.addEventListener('click', function(){
    var t = document.getElementById('pix');
    var done = function(){ copiar.textContent = 'Código copiado!'; setTimeout(function(){ copiar.textContent = 'Copiar código Pix'; }, 2500); };
    if (navigator.clipboard) navigator.clipboard.writeText(t.value).then(done, function(){ t.select(); document.execCommand('copy'); done(); });
    else { t.select(); document.execCommand('copy'); done(); }
  });
  var tempo = document.getElementById('tempo');
  function relogio(){
    if (!expira || !tempo) return;
    var ms = new Date(expira).getTime() - Date.now();
    if (ms < 0) ms = 0;
    var m = Math.floor(ms/60000), s = Math.floor(ms/1000)%60;
    tempo.textContent = (m<10?'0':'')+m+':'+(s<10?'0':'')+s;
  }
  relogio(); setInterval(relogio, 1000);
  var n = 0;
  function checar(){
    if (estado !== 'PENDENTE') return;
    n++;
    fetch('/api/pedido/' + encodeURIComponent(codigo) + '/status', { cache:'no-store' })
      .then(function(r){ return r.ok ? r.json() : null; })
      .then(function(d){ if (d && d.status && d.status !== estado) mostrar(d.status); agendar(); })
      .catch(agendar);
  }
  function agendar(){ if (estado === 'PENDENTE') setTimeout(checar, n < 100 ? 4000 : 15000); }
  agendar();
})();`;

  const titles = { PENDENTE: 'Aguardando pagamento', PAGO: 'Pagamento aprovado', EXPIRADO: 'Pix expirado', ERRO: 'Erro no pagamento' };
  return layout({ title: titles[st] || 'Pedido', body, nonce, script });
}

// 4) ACESSO LIBERADO — só é gerada para pedidos PAGOS.
function acessoPage({ nonce }) {
  const body = `
<div class="center">
<div class="circle">${ICON_CHECK}</div>
<div class="badge ok">ACESSO LIBERADO</div>
<h1>Bem-vindo ao grupo das figurinhas!</h1>
<p class="lead">Toque no botão para entrar no grupo do WhatsApp com as suas <strong style="color:#F2F5F3">+10.000 figurinhas com áudio</strong>. O acesso é vitalício.</p>
<a class="btn" href="${esc(config.whatsappGroupUrl)}" target="_blank" rel="noopener noreferrer" style="max-width:420px">Entrar no grupo do WhatsApp</a>
</div>
<div class="card">
<h2>Como salvar as figurinhas</h2>
<ol class="steps">
<li>Entre no grupo pelo botão acima.</li>
<li>Toque na figurinha que você quer.</li>
<li>Escolha "Adicionar aos favoritos". Pronto: ela fica salva para mandar em qualquer conversa.</li>
</ol>
</div>
<p class="muted center" style="color:#8A968F;margin-top:18px">Guarde o link desta página para voltar quando quiser.</p>`;
  return layout({ title: 'Acesso liberado', body, nonce });
}

function errorPage({ titulo, mensagem, nonce }) {
  const body = `<div class="center">
<div class="badge err">OPS</div>
<h1>${esc(titulo)}</h1>
<p class="lead">${esc(mensagem)}</p>
<a class="btn ghost" href="/checkout">Ir para o checkout</a>
</div>`;
  return layout({ title: titulo, body, nonce });
}

module.exports = { checkoutPage, pedidoPage, acessoPage, errorPage };

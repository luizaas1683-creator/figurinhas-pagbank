# Figurinhas com Áudio – pagamento Pix com o PagBank

Servidor de pagamentos que **se acopla ao site que já existe**, sem reconstruí-lo. Ele usa a **API de Pedidos do PagBank** para gerar um Pix (QR Code e copia e cola) e libera o grupo do WhatsApp **somente depois que o PagBank confirma o pagamento (PAID)**.

- Sem pacotes para instalar: só **Node.js 22.13 ou mais novo**.
- Banco de dados **SQLite** (nativo do Node), num único arquivo.

## Estrutura do projeto

| Parte | Tecnologia | O que muda |
|---|---|---|
| Site de vendas | Página do Claude Design (`Main.dc.html`), estática | **Só o link dos botões de compra** (campo `payLink`) |
| Servidor de pagamentos | Node.js (`node:http`) + SQLite | Este projeto |

| Arquivo | Função |
|---|---|
| `server.js` | Rotas e regras do fluxo |
| `src/config.js` | Lê as variáveis de ambiente |
| `src/db.js` | Banco SQLite: `pedidos`, `eventos` (histórico) e `notificacoes` (idempotência) |
| `src/pagbank.js` | Cria o pedido Pix, consulta o pedido e busca a imagem do QR Code |
| `src/webhook.js` | Valida a assinatura das notificações |
| `src/validate.js` | Valida nome, e-mail e CPF |
| `src/pages.js` | Páginas: Checkout PIX, Aguardando, Aprovado, Acesso liberado |
| `test/fluxo.test.js` | Teste do fluxo inteiro com um PagBank simulado |

## Fluxo

1. O cliente clica em **Comprar** no site → abre `/checkout` (**Checkout PIX**) e informa nome, e-mail e CPF, que o PagBank exige.
2. O servidor cria um **pedido individual** com código único e chama `POST /orders` no PagBank com o QR Code Pix. O **valor vem só do servidor** (`PRICE_CENTS`): qualquer valor enviado pelo navegador é ignorado.
3. A página `/pedido/<código>` (**Aguardando pagamento**) mostra o **QR Code** e o **Pix copia e cola**, com o tempo de validade.
4. O PagBank chama `/webhook/pagbank`. O servidor:
   - confere a assinatura `x-authenticity-token`, que é o SHA-256 de `token-corpo`;
   - ignora notificações repetidas, comparando o hash do corpo;
   - **consulta o pedido na API oficial** (`GET /orders/{id}`) e só aceita se houver cobrança `PAID` com valor ≥ preço;
   - marca o pedido como `PAGO` uma única vez.
5. Enquanto isso, a página do pedido pergunta o status ao **backend**, que também consulta o PagBank. Se o webhook atrasar, o pagamento é confirmado do mesmo jeito.
6. Quando o pedido fica `PAGO`, a página troca para **Pagamento aprovado** com o botão "Liberar meu acesso ao grupo".
7. `/acesso/<código>` (**Acesso liberado**) mostra o botão do grupo do WhatsApp. **Essa é a única página com o link do grupo**, e ela só abre para pedidos `PAGO`. A liberação fica registrada uma única vez.
8. Se o Pix vencer sem pagamento, o pedido vira `EXPIRADO` e o grupo não é liberado.

**Status dos pedidos:** `PENDENTE` → `PAGO` ou `EXPIRADO`, ou `ERRO` se o PagBank recusar a criação do Pix. Tudo fica registrado nas tabelas `pedidos` e `eventos`.

**Segurança:**
- O token fica só nas variáveis de ambiente.
- O CPF completo vai só para o PagBank: o banco guarda apenas os 2 últimos dígitos.
- A criação de Pix tem limite por IP.
- As páginas usam CSP restritiva.

## Configurações no painel do PagBank

1. **Conta de sandbox (testes):** crie no portal de desenvolvedores do PagBank (developer.pagbank.com.br) e gere o **token do sandbox**.
2. **Token de produção:** na sua conta PagBank, gere o token de integração na área de integrações da conta. Guarde-o só na hospedagem.
3. **Chave Pix:** a conta de produção precisa ter **pelo menos uma chave Pix cadastrada**, porque o QR Code é gerado sobre ela.
4. **Webhook:** não precisa cadastrar URL no painel. O servidor envia `notification_urls` em cada pedido, apontando para `BASE_URL/webhook/pagbank`. Esse endereço precisa ser **público e HTTPS**.
5. **Se você trocar o token**, atualize `PAGBANK_TOKEN` na hospedagem. Ele também é usado para validar a assinatura dos webhooks.

## Variáveis de ambiente

| Variável | Obrigatória | Exemplo / valor |
|---|---|---|
| `PAGBANK_ENV` | sim | `sandbox` para testes, `production` para vendas reais |
| `PAGBANK_TOKEN` | sim | token do PagBank (do mesmo ambiente acima) |
| `BASE_URL` | sim | `https://seu-servidor.up.railway.app` (sem barra no final) |
| `WHATSAPP_GROUP_URL` | sim | `https://chat.whatsapp.com/LneXBRF0hg16llXYNePs42?s=cl&p=i&iam=2` |
| `SITE_URL` | não | `https://claude.ai/artifact/J7EAdVA9AKY8ETfL1WDnsX#play-Main` |
| `PRICE_CENTS` | não | `999` (R$ 9,99) |
| `PRODUCT_NAME` | não | `Acesso Vitalício – +10.000 figurinhas com áudio` |
| `DATABASE_FILE` | não* | `/data/pedidos.db` (*use um volume persistente na hospedagem) |
| `PIX_EXPIRATION_MINUTES` | não | `30` |
| `STATUS_CHECK_SECONDS` | não | `5` |
| `PORT` | não | definida pela hospedagem |

## Publicar (Railway)

1. Suba esta pasta para um repositório **privado** no GitHub. O `.gitignore` já deixa de fora o `.env` e o banco.
2. Railway › **New Project › Deploy from GitHub repo**.
3. Em **Variables**, cadastre as variáveis acima.
4. Em **Settings › Networking**, gere o domínio público e coloque-o em `BASE_URL`.
5. Crie um **Volume** montado em `/data` e use `DATABASE_FILE=/data/pedidos.db`.
6. Abra `BASE_URL/health`. Deve aparecer `{"ok":true,"env":"sandbox"}`.

## Ligar o site

No site de vendas, troque o `payLink` (Tweaks) por:

```
https://SEU-SERVIDOR/checkout
```

Os 4 botões de compra passam a abrir o Checkout PIX. Nada mais no site muda.

## Testar

- **Automático:** `npm test`. Simula o PagBank e confere:
  - o valor do navegador é ignorado;
  - uma assinatura falsa é recusada;
  - um webhook dizendo PAID sem confirmação da API não libera;
  - um valor menor não libera;
  - notificações repetidas não duplicam nada;
  - a liberação é registrada uma única vez;
  - sem webhook, a consulta do backend confirma;
  - um Pix vencido não libera.
- **Sandbox:** faça uma compra, pague o Pix de teste e acompanhe os logs. Devem aparecer `pix criado`, `PAGAMENTO CONFIRMADO` e `ACESSO LIBERADO`.

**No primeiro teste real, confira nos logs:**
- `webhook REJEITADO: assinatura inválida`: o log mostra os nomes dos headers recebidos. Se o PagBank estiver usando outro header de assinatura na sua conta, me mande esses nomes, sem o token. Mesmo assim, o pagamento é confirmado pela consulta do backend.
- `erro ao criar pix` com status 400: o log traz a mensagem do PagBank sobre o campo que faltou.

## Limite que continua existindo

Quem entra no grupo pode repassar o link. Deixe ligado **"Aprovar novos participantes"** no grupo e redefina o link de vez em quando. Depois de redefinir, atualize `WHATSAPP_GROUP_URL`.

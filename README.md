# Figurinhas com Áudio – pagamento Pix com o Mercado Pago

Servidor que gera o Pix (QR Code e copia e cola) pela **API de Pagamentos do Mercado Pago** e libera o grupo do WhatsApp **somente depois que o Mercado Pago confirma o pagamento (`approved`)**. Sem pacotes para instalar: Node.js 22.13+ e SQLite nativo.

## Fluxo

1. Botão **Comprar** no site → `/checkout` (nome, e-mail, CPF).
2. O servidor cria o pedido (código único) e chama `POST /v1/payments` com `payment_method_id: "pix"`. O **valor vem só do servidor** (`PRICE_CENTS`) e cada pedido usa uma `X-Idempotency-Key` própria.
3. `/pedido/<código>` mostra o QR Code e o Pix copia e cola.
4. O Mercado Pago avisa em `/webhook/mercadopago`. O servidor confere a assinatura `x-signature` (HMAC-SHA256 com `MP_WEBHOOK_SECRET`), ignora notificações repetidas e **consulta o pagamento na API** (`GET /v1/payments/{id}`). Só aceita `status = approved` com valor ≥ preço e `external_reference` igual ao do pedido.
5. A página do pedido também consulta o backend, que consulta o Mercado Pago: se o webhook atrasar, confirma do mesmo jeito.
6. Pedido `PAGO` → "Pagamento aprovado" → `/acesso/<código>` (**Acesso liberado**, único lugar com o link do grupo).
7. Pix cancelado/expirado → não libera.

## Configurar no Mercado Pago

1. Tenha uma **chave Pix cadastrada** na sua conta Mercado Pago.
2. Entre em **mercadopago.com.br/developers › Suas integrações › Criar aplicação** (tipo: pagamentos online / Checkout Transparente).
3. Na aplicação, em **Credenciais de produção**, copie o **Access Token** (`APP_USR-...`) → `MP_ACCESS_TOKEN`.
4. Na aplicação, em **Webhooks › Configurar notificações**: URL de produção `https://SEU-SERVIDOR/webhook/mercadopago`, evento **Pagamentos**. Salve e revele a **assinatura secreta** → `MP_WEBHOOK_SECRET`.

## Variáveis de ambiente

| Variável | Obrigatória | Valor |
|---|---|---|
| `MP_ACCESS_TOKEN` | sim | Access Token de produção (`APP_USR-...`) |
| `MP_WEBHOOK_SECRET` | recomendada | assinatura secreta dos webhooks |
| `BASE_URL` | sim | `https://heartfelt-learning-production.up.railway.app` |
| `WHATSAPP_GROUP_URL` | sim | link do grupo |
| `SITE_URL` | não | link da página de vendas |
| `PRICE_CENTS` | não | `999` |
| `DATABASE_FILE` | não | `/data/pedidos.db` (volume) |
| `PIX_EXPIRATION_MINUTES` | não | `30` (mínimo 30) |

As variáveis `PAGBANK_ENV` e `PAGBANK_TOKEN` não são mais usadas e podem ser apagadas.

## Logs úteis

`pix criado`, `PAGAMENTO CONFIRMADO`, `ACESSO LIBERADO`. Em caso de erro: `erro ao criar pix ...` traz a resposta do Mercado Pago.

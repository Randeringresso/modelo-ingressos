# 4. Implementação no servidor — passo a passo

Duas implementações prontas, com a mesma lógica:

| Opção | Arquivos | Para quem |
|---|---|---|
| **Supabase Edge Functions** (Deno) | `server/supabase/functions/capi`, `server/supabase/functions/order`, `server/supabase/migrations/001_orders.sql` | quem quer subir rápido sem servidor próprio |
| **Node.js** (sem dependências) | `server/node/tracking.js` + `server/node/server.example.js` (Express) | quem já tem back-end Node |

Back-end em PHP, Python, Java, .NET: porte `server/node/tracking.js` — são 3 chamadas HTTP POST com JSON; a lógica de normalização e hash está toda comentada.

## Passo 1 — Credenciais

| Plataforma | Onde pegar | Variável |
|---|---|---|
| Meta | Gerenciador de Eventos → seu Pixel → Configurações → **API de Conversões → Gerar token de acesso** | `META_PIXEL_ID`, `META_CAPI_TOKEN` |
| Meta (teste) | Gerenciador de Eventos → **Testar eventos** → código `TESTxxxx` | `META_TEST_EVENT_CODE` (**apague em produção**) |
| TikTok | Events Manager → Pixel → Settings → **Generate Access Token** | `TIKTOK_PIXEL_ID`, `TIKTOK_ACCESS_TOKEN`, `TIKTOK_TEST_EVENT_CODE` |
| GA4 | Admin → Fluxos de dados → fluxo Web → **Chaves secretas da API do Measurement Protocol** | `GA4_MEASUREMENT_ID`, `GA4_API_SECRET` |
| Webhook | você define | `WEBHOOK_SECRET` |

Tokens **só no servidor** (variáveis de ambiente / secrets). Nunca no HTML, no GTM ou no Git.

## Passo 2 — Endpoint do funil: `POST /capi`

Recebe do navegador (corpo gerado pela `lib`):

```json
{
  "event_name": "AddToCart", "ga4_name": "add_to_cart", "event_id": "6f1c…",
  "event_source_url": "https://…", "user_agent": "…", "fbp": "fb.1.…", "fbc": "fb.1.…", "ttp": "…", "ttclid": "…",
  "user_data": { "external_id": "<sha256>", "em": "<sha256>", "ph": "<sha256>", "ph_e164": "<sha256>", "fn": "…", "ln": "…", "zp": "…", "ct": "…", "st": "…", "country": "…" },
  "custom_data": { "currency": "BRL", "value": 80, "content_ids": ["…"], "contents": [ … ], "sector_name": "Pista", "batch_name": "2º lote" },
  "tiktok_event": "AddToCart", "tiktok_properties": { … }
}
```

O que o servidor faz:
1. Recusa nomes fora da lista permitida (evita lixo e abuso).
2. Mantém o que já vem em SHA-256; faz hash do que vier em texto (fallback).
3. Acrescenta `client_ip_address` (do `X-Forwarded-For`) e `client_user_agent`.
4. Envia para `graph.facebook.com/v23.0/<PIXEL>/events` com `action_source: "website"` e o **mesmo `event_id`**.
5. Se o TikTok estiver configurado, envia para `business-api.tiktok.com/open_api/v1.3/event/track/`.

## Passo 3 — Criação do pedido

Ao criar o pedido (no momento de gerar PIX/boleto ou de enviar o cartão):

1. **Recalcule** itens e preços a partir do seu catálogo (setor, lote, tipo). Nunca use o preço do navegador.
2. Monte os itens no formato GA4 (`item_category2` = setor, `item_category3` = tipo, `item_variant` = lote — veja `order/index.ts`).
3. Salve no pedido: `buyer` (texto), `attribution` (o objeto `IngressoTracking.attribution()` + IP + user-agent) e `purchase_event_id = "purchase_" + id`.
4. Devolva `order_id`, `status`, `subtotal`, `fee`, `items`, `purchase_event_id` para o navegador.

Tabela pronta: `server/supabase/migrations/001_orders.sql`. Se você já tem tabela de pedidos, **só acrescente** as colunas `attribution jsonb`, `purchase_event_id text` e `server_results jsonb`.

## Passo 4 — Webhook do gateway → Purchase

No endpoint que o seu gateway chama quando o pagamento muda de status:

```js
// 1. valide a assinatura do gateway (cada um tem a sua)
// 2. busque o pedido
if (statusDoGateway === "approved" && pedido.status !== "approved") {   // ← idempotência
  pedido.status = "approved";
  pedido.server_results = await sendPurchase(pedido);                    // Meta + TikTok + GA4 de uma vez
  await salvar(pedido);
}
```

| Gateway | Status de aprovado (referência) |
|---|---|
| Mercado Pago | `payment.status === "approved"` |
| Pagar.me | evento `order.paid` / `charge.paid` |
| Asaas | evento `PAYMENT_RECEIVED` ou `PAYMENT_CONFIRMED` |
| Stripe | `checkout.session.completed` com `payment_status: "paid"` / `payment_intent.succeeded` |
| PagSeguro/PagBank | charge `status: "PAID"` |

> Confirme na documentação do seu gateway — nomes mudam entre versões de API.

**Por que no webhook e não na página de obrigado?** PIX é pago no app do banco, muitas vezes com a aba fechada. Bloqueadores de anúncio e iOS cortam o Pixel. O webhook sempre chega.

## Passo 5 — Estorno (opcional)

Cancelamento/chargeback → `sendRefund(pedido)` (GA4 `refund`). Meta e TikTok não têm evento de estorno; para elas, use as exclusões de conversão da plataforma se necessário.

## Passo 6 — Deploy

### Supabase
```bash
supabase link --project-ref SEU_REF
supabase db push                                   # cria a tabela orders
supabase secrets set --env-file server/supabase/.env
supabase functions deploy capi  --no-verify-jwt
supabase functions deploy order --no-verify-jwt
```
URLs: `https://SEU_REF.supabase.co/functions/v1/capi` e `…/order?action=create|get|webhook|refund|catalog`.

### Node
```bash
cd server/node && cp .env.example .env   # preencha
npm i express && node --env-file=.env server.example.js
```

## Passo 7 — Segurança e produção

- [ ] `META_TEST_EVENT_CODE` e `TIKTOK_TEST_EVENT_CODE` **apagados** (com eles, os eventos não contam para campanhas).
- [ ] `ALLOWED_ORIGIN` com o seu domínio (CORS).
- [ ] Webhook validando assinatura/segredo do gateway.
- [ ] Idempotência no webhook (o gateway reenvia).
- [ ] Logs de `server_results` guardados (auditoria: dá para provar o que foi enviado).
- [ ] Rate limit no `/capi` (opcional, recomendado).

## Google Ads pelo servidor (opcional)

O modelo envia a conversão de compra do Google Ads **pelo navegador (GTM) com Enhanced Conversions** (hash do e-mail/telefone) — é o suficiente para a maioria. Para também mandar pelo servidor:

- **Mais simples:** importe a conversão `purchase` do GA4 no Google Ads (Ferramentas → Conversões → Importar → GA4). Como o GA4 recebe o `purchase` pelo Measurement Protocol, a venda do PIX pago depois também chega.
- **Completo:** API do Google Ads, `ConversionUploadService.uploadClickConversions` com o `gclid`/`gbraid`/`wbraid` salvo em `attribution` e o e-mail com hash. Exige conta de desenvolvedor da API e não está implementado aqui.

Escolha **uma** das duas para a mesma ação de conversão, ou marque apenas uma como “principal”, para não contar em dobro.

# Rastreamento para sites de venda de ingressos

Kit completo para implementar, em qualquer bilheteria/gateway de ingressos, o mesmo rastreamento do site modelo:
**Meta (Pixel + API de Conversões), Google (GA4 + Google Ads com Enhanced Conversions via GTM) e TikTok (Pixel + Events API)** — pelo **navegador e pelo servidor**, com desduplicação por `event_id`, Consent Mode v2/LGPD e suporte a **setor, lote, tipo de ingresso, data/sessão, assento e cupom**.

🔗 **Demonstração ao vivo:** https://randeringresso.github.io/modelo-ingressos/ — abra o *Painel de rastreamento* no rodapé e faça uma compra de teste (PIX simulado, nada é cobrado).

---

## O que é rastreado

| Etapa do funil | dataLayer (GA4) | Meta | TikTok | Servidor |
|---|---|---|---|---|
| Qualquer página | `page_view` | PageView | page | ✅ |
| Lista de eventos | `view_item_list` | ViewContent | ViewContent | ✅ |
| Página do evento | `view_item` | ViewContent | ViewContent | ✅ |
| Escolha do setor | `select_sector` | SelectSector | SelectSector | ✅ |
| Escolha do lote | `select_ticket_batch` | SelectTicketBatch | SelectTicketBatch | ✅ |
| `+` / `−` ingresso | `add_to_cart` / `remove_from_cart` | AddToCart / RemoveFromCart | AddToCart | ✅ |
| Iniciar compra | `begin_checkout` | InitiateCheckout | InitiateCheckout | ✅ |
| Forma de pagamento | `add_payment_info` | AddPaymentInfo | AddPaymentInfo | ✅ |
| PIX gerado | `pix_generated` | PixGenerated | PlaceAnOrder | ✅ |
| **Pagamento aprovado** | `purchase` | Purchase | Purchase | ✅ **webhook** (Meta + TikTok + GA4) |

**Opcionais prontos** (use se o seu site tiver a função): busca, data/sessão, mapa de assentos, cupom, cadastro, login, boleto, pagamento recusado, lista de espera, lead e estorno → [docs/06](docs/06-funcionalidades-opcionais.md).

## Guia de implementação (siga na ordem)

1. [Arquitetura e regras](docs/01-arquitetura.md) — como navegador e servidor se conversam, desduplicação, consentimento
2. [Plano de eventos](docs/02-plano-de-eventos.md) — especificação de cada evento, parâmetros obrigatórios e opcionais, formatos
3. [Implementação no navegador](docs/03-implementacao-navegador.md) — código para cada função do site
4. [Implementação no servidor](docs/04-implementacao-servidor.md) — API de Conversões, Events API, Measurement Protocol, webhook do gateway
5. [Configuração do GTM](docs/05-gtm.md) — variáveis, acionadores e tags GA4/Google Ads
6. [Mapa por funcionalidade + opcionais](docs/06-funcionalidades-opcionais.md) — checklist do que implementar no seu site
7. [Testes e validação](docs/07-testes-e-validacao.md) — roteiro de QA e go-live

## Início rápido

```html
<head>
  <script src="lib/ingresso-tracking.js"></script>
  <script>
    IngressoTracking.init({ META_PIXEL_ID: "…", TIKTOK_PIXEL_ID: "…", SERVER_ENDPOINT: "https://seu-back/capi" });
  </script>
  <!-- snippet do GTM aqui -->
</head>
```

```js
const T = IngressoTracking;
T.setEventContext({ event_code: "SHOW_001", event_name: "Meu Show", event_city: "São Paulo", event_date: "2027-05-10" });
T.pageView("event_detail");
const it = T.item({ item_id: "show001-pista-l1-inteira", price: 120, sector_name: "Pista", batch_name: "1º lote", ticket_type: "Inteira" }, { event_name: "Meu Show", organizer: "Produtora X" }, 1);
T.track("add_to_cart", T.ecommerce([it]));
```

No servidor, quando o gateway aprovar o pagamento:

```js
const { sendPurchase } = require("./server/node/tracking");
await sendPurchase(pedido);   // Meta CAPI + TikTok Events API + GA4 MP, event_id = "purchase_" + pedido.id
```

## Estrutura do repositório

```
index.html                         site modelo (GitHub Pages) com painel de depuração
lib/ingresso-tracking.js           camada de eventos reutilizável (sem dependências)
server/
  supabase/functions/capi/         funil → Meta CAPI (+ TikTok)          (Deno / Edge Function)
  supabase/functions/order/        pedido + webhook → Purchase           (Deno / Edge Function)
  supabase/migrations/001_orders.sql
  node/tracking.js                 mesma lógica para Node 18+
  node/server.example.js           exemplo Express: /capi, /orders, /webhooks/gateway
examples/
  datalayer-events.json            push real de cada evento (gerado pela lib)
  capi-request-from-browser.json   corpo que o navegador manda ao /capi
  server-payloads.json             o que o servidor manda a Meta, TikTok e GA4 no Purchase
docs/                              guia passo a passo
```

## Requisitos

- Pixel da Meta + token da API de Conversões
- Contêiner do Google Tag Manager com GA4 (e Google Ads, se usar)
- Pixel do TikTok + token da Events API (opcional)
- Um back-end que crie o pedido e receba o webhook do gateway (Supabase ou Node prontos aqui; outras linguagens: porte `server/node/tracking.js`)

## Privacidade

Dados pessoais (e-mail, telefone, nome, CEP, cidade, UF) são normalizados e criptografados com SHA-256 antes de ir a qualquer plataforma; o dataLayer só recebe hashes. Pixels só carregam após o consentimento. Revise a sua política de privacidade e a base legal (LGPD) antes de publicar.

## Licença

MIT — use, adapte e distribua.

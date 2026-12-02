# 1. Arquitetura do rastreamento

## Visão geral

```
                    ┌──────────────────────── NAVEGADOR ────────────────────────┐
 ação do usuário →  │ IngressoTracking.track("add_to_cart", ecommerce)          │
                    │   ├─ dataLayer.push(...)  → GTM → GA4 + Google Ads         │
                    │   ├─ fbq("track", "AddToCart", ..., {eventID})  → Meta     │
                    │   ├─ ttq.track("AddToCart", ..., {event_id})    → TikTok   │
                    │   └─ POST /capi  (mesmo event_id) ────────────┐            │
                    └────────────────────────────────────────────────┼───────────┘
                                                                     ▼
                    ┌──────────────────────── SERVIDOR ─────────────────────────┐
                    │ /capi      → Meta API de Conversões + TikTok Events API    │
                    │ /order     → cria pedido e GUARDA atribuição (fbp, fbc,    │
                    │              ttclid, ga_client_id, gclid, UTMs, IP, UA)    │
                    │ webhook    → pagamento aprovado → Purchase:                │
                    │              Meta CAPI + TikTok Events API + GA4 MP        │
                    └────────────────────────────────────────────────────────────┘
```

## As 6 regras que fazem tudo funcionar

1. **Um evento, um `event_id`.** O mesmo identificador vai ao Pixel (`eventID`), ao TikTok (`event_id`), ao dataLayer e ao servidor. É assim que Meta e TikTok **desduplicam** navegador + servidor e contam 1 evento só.
2. **Purchase só existe com pagamento aprovado.** Gerar PIX/boleto é `pix_generated` / `boleto_generated` (pedido pendente), nunca `purchase`. O Purchase do servidor sai do **webhook do gateway**; o do navegador só dispara na página de obrigado **depois** de consultar o status do pedido no back-end.
3. **`event_id` do Purchase é determinístico:** `purchase_<id_do_pedido>`. O servidor e o navegador chegam ao mesmo valor sem combinar nada, mesmo com horas de diferença (PIX pago depois).
4. **Atribuição guardada no pedido.** Na criação do pedido o navegador manda `attribution()` (cookies `_fbp`, `_fbc`, `_ttp`, `ttclid`, `gclid`, `client_id` do GA4, UTMs, primeiro/último toque) e o servidor acrescenta IP e user-agent. O webhook chega sem navegador — é desse registro que ele tira os identificadores.
5. **Preço e valor vêm do back-end.** `value` = Σ `price × quantity` dos ingressos (já com desconto), **sem** taxa de serviço. A taxa vai em `event_context.fee`. Nunca confie no preço que o navegador manda.
6. **Dado pessoal nunca em texto nas tags.** E-mail, telefone, nome, CEP, cidade e UF são normalizados e criptografados com SHA-256 no navegador (`setBuyer`) e no servidor. O dataLayer só recebe hashes (`user_data.sha256_*`). O cadastro em texto fica no banco e no `sessionStorage`, nunca no `localStorage`.

## Consentimento (LGPD + Consent Mode v2)

- Antes de qualquer tag: `gtag('consent','default', { ad_storage, analytics_storage, ad_user_data, ad_personalization: 'denied' })`.
- Pixels da Meta e do TikTok **só carregam depois do aceite**.
- Eventos ocorridos antes do aceite vão ao dataLayer na hora e ficam numa **fila**; no aceite são reenviados a Meta/TikTok/servidor **com o mesmo `event_id`** de quando aconteceram.
- Recusa: a fila é descartada e `fbq('consent','revoke')`.
- O GA4 em modo negado continua recebendo *pings* sem cookie (modelagem do Google).

> Se o seu site já tem uma CMP (Cookiebot, OneTrust, Usercentrics, banner próprio), chame `IngressoTracking.consent("granted" | "denied")` no callback dela.

## Onde cada coisa roda

| Peça | Arquivo de referência | Onde roda |
|---|---|---|
| Camada de eventos | `lib/ingresso-tracking.js` | navegador |
| Tags GA4 / Google Ads / Vinculador | contêiner GTM ([guia](05-gtm.md)) | navegador |
| Funil → Meta CAPI + TikTok | `server/supabase/functions/capi` ou `server/node/tracking.js` (`handleFunnelEvent`) | servidor |
| Pedido + webhook → Purchase | `server/supabase/functions/order` ou `server/node/tracking.js` (`sendPurchase`) | servidor |
| Tabela de pedidos | `server/supabase/migrations/001_orders.sql` | banco |
| Site de demonstração | `index.html` | GitHub Pages |

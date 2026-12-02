# 3. Implementação no navegador — passo a passo

Pré-requisitos: IDs do **Pixel da Meta**, **Pixel do TikTok** (opcional), contêiner **GTM** com GA4/Ads ([guia 5](05-gtm.md)) e o endpoint `/capi` publicado ([guia 4](04-implementacao-servidor.md)).

## Passo 1 — Carregar a camada no `<head>` (antes do GTM)

```html
<head>
  <script src="/js/ingresso-tracking.js"></script>
  <script>
    IngressoTracking.init({
      META_PIXEL_ID:   "123456789012345",
      TIKTOK_PIXEL_ID: "CXXXXXXXXXXXXXXXXXXX",          // "" = desligado
      SERVER_ENDPOINT: "https://api.seusite.com.br/capi", // "" = sem servidor
      CURRENCY: "BRL",
      SITE: "Sua Bilheteria",
      DEBUG: false                                       // true = loga cada evento no console
    });
  </script>
  <!-- snippet padrão do GTM logo depois -->
  <script>(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer','GTM-XXXXXXX');</script>
</head>
```

O `init` já faz: Consent Mode v2 negado por padrão, captura de UTMs e click IDs (primeiro e último toque), cookie `_fbc` a partir de `fbclid`, e carrega os pixels se o consentimento já foi dado antes.

> **Remova** o Pixel da Meta/TikTok que estiver instalado direto no HTML ou no GTM — a camada carrega os dois. Pixel duplicado = evento duplicado.

## Passo 2 — Ligar o banner de cookies

```js
document.querySelector("#aceitar").onclick = () => IngressoTracking.consent("granted");
document.querySelector("#recusar").onclick = () => IngressoTracking.consent("denied");
if (!IngressoTracking.consentStatus) mostrarBanner();
```

## Passo 3 — Contexto do evento (show) nas páginas de evento

Na página de detalhe, **antes** do primeiro `track`, informe os dados do show (de preferência renderizados pelo back-end):

```js
IngressoTracking.setEventContext({
  event_code: "SHOW_2027_001", event_name: "Festival Noite de Verão 2027",
  artist_name: "Line-up Noite de Verão", producer_id: "PROD_001", producer_name: "Ingresso Certo Produções",
  organizer: "Ingresso Certo Produções", event_city: "Brasília", event_state: "DF",
  event_date: "2027-02-20", event_genre: "Festival", venue_name: "Arena Lago Sul"
});
```

Na home/listas: `IngressoTracking.setEventContext(null)`.

## Passo 4 — Um disparo por função do site

O helper `item(ingresso, evento, quantidade)` monta o item GA4 com setor, lote e tipo; `ecommerce(items, extras)` calcula o `value`.

```js
const T = IngressoTracking;
```

### 4.1 Toda tela → `page_view`
```js
T.pageView("event_detail");   // home | event_detail | checkout | thank_you | search | account
```
Em SPA (React/Vue/Next), chame no listener de troca de rota — não no carregamento inicial apenas.

### 4.2 Lista de eventos → `view_item_list`
```js
T.track("view_item_list", {
  item_list_id: "home", item_list_name: "Próximos eventos",
  items: eventos.map((ev, i) => ({ ...T.item(menorPreco(ev), ev, 1), index: i, item_list_id: "home" }))
});
```

### 4.3 Página do evento → `view_item`
```js
const it = T.item(menorPreco(ev), ev, 1);
T.track("view_item", T.ecommerce([it]));
```

### 4.4 Clique no setor → `select_sector`
```js
const its = setor.lotes.flatMap(l => l.ingressos.map(t => T.item({ ...t, sector_name: setor.nome, batch_name: l.nome }, ev, 1)));
T.track("select_sector", T.ecommerce(its, { sector_id: setor.id, sector_name: setor.nome }));
```

### 4.5 Clique no lote → `select_ticket_batch`
```js
const its = lote.ingressos.map(t => T.item({ ...t, sector_name: setor.nome, batch_name: lote.nome }, ev, 1));
T.track("select_ticket_batch", T.ecommerce(its, { sector_id: setor.id, sector_name: setor.nome, batch_id: lote.id, batch_name: lote.nome }));
```

### 4.6 `+` / `−` quantidade → `add_to_cart` / `remove_from_cart`
```js
const it = T.item(ingresso, ev, 1);   // sempre quantity 1 por clique
T.track(somou ? "add_to_cart" : "remove_from_cart", T.ecommerce([it]));
```
Se o seu site tem um seletor de quantidade (dropdown) em vez de `+`/`−`, dispare com a **diferença** (`quantity: novo - antigo`) e o `value` correspondente.

### 4.7 Botão Continuar/Comprar → `begin_checkout`
```js
T.track("begin_checkout", T.ecommerce(itensDoCarrinho, cupom ? { coupon: cupom } : {}));
```

### 4.8 Formulário de identificação → `setBuyer`
```js
await T.setBuyer({ email, phone, first_name, last_name, postal_code, city, state });
```
Faz o hash SHA-256, reinicializa o Pixel com *Advanced Matching*, chama `ttq.identify` e passa a incluir `user_data` (hashes) nos eventos seguintes. **Não** dispara evento sozinho.

### 4.9 Escolha da forma de pagamento → `add_payment_info`
```js
T.track("add_payment_info", T.ecommerce(itensDoCarrinho, { payment_type: "pix" }));
```

### 4.10 Criação do pedido (PIX/boleto gerado) → `pix_generated`
```js
const pedido = await fetch("/orders", { method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ items, buyer, payment_type: "pix", coupon, attribution: T.attribution() })   // ← atribuição VAI NO PEDIDO
}).then(r => r.json());

T.track("pix_generated", { transaction_id: pedido.order_id, currency: "BRL", value: pedido.subtotal, payment_type: "pix", items: pedido.items },
  { context: { payment_status: pedido.status, fee: pedido.fee }, extra: { pix_expires_at: pedido.pix_expires_at } });
```

### 4.11 Página de obrigado → `purchase`
```js
const o = await fetch("/orders/" + id).then(r => r.json());     // status vem do back-end
if (o.status !== "approved") return voltarParaTelaDoPix();
if (!localStorage.getItem("purchase_sent_" + o.order_id)) {      // não repetir em F5
  localStorage.setItem("purchase_sent_" + o.order_id, "1");
  T.track("purchase", {
    transaction_id: o.order_id, affiliation: "Sua Bilheteria", value: o.subtotal, tax: 0, shipping: 0,
    currency: o.currency, coupon: o.coupon || undefined, payment_type: o.payment_type, items: o.items
  }, { event_id: o.purchase_event_id, context: { payment_status: o.status, fee: o.fee }, extra: { paid_at: o.paid_at } });
}
```
- `event_id: o.purchase_event_id` (`purchase_<pedido>`) é **obrigatório** aqui: é o que casa com o Purchase do webhook.
- A camada **não** manda o `purchase` ao `/capi` (`SERVER_SKIP`) — o servidor já mandou pelo webhook.
- PIX pago em outro aparelho/horas depois: a página de obrigado pode nunca abrir. Tudo bem: o webhook já contou a venda.

## Passo 5 — Se o site é SPA ou usa framework

| Stack | Onde colocar |
|---|---|
| Next.js | `init` num `<Script strategy="beforeInteractive">` no `layout`; `pageView` em `useEffect` ligado a `usePathname()` |
| React (Vite/CRA) | `init` no `index.html`; `pageView` no listener do React Router (`useLocation`) |
| Vue / Nuxt | `init` no `head`; `pageView` em `router.afterEach` |
| WordPress / WooCommerce | arquivo em `wp_enqueue_script` com prioridade alta no `wp_head`; disparos nos hooks do tema/checkout |
| HTML server-side (PHP, Laravel, Django) | `init` no layout; `setEventContext` renderizado pelo template |

## Passo 6 — Conferir

Abra com `DEBUG: true` e siga o [checklist de testes](07-testes-e-validacao.md). O `index.html` deste repositório tem um **painel de rastreamento** que mostra, por evento, o `event_id`, o que foi ao navegador e a resposta do servidor — use-o como referência do comportamento esperado.

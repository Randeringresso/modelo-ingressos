# 2. Plano de eventos (especificação)

Nomes no dataLayer seguem o padrão **GA4**. A camada converte para Meta e TikTok automaticamente.
Legenda da coluna Servidor: **CAPI** = vai ao `/capi` pelo navegador · **Webhook** = sai do back-end quando o pagamento aprova · — = só navegador.

## 2.1 Eventos principais (presentes no modelo)

| # | dataLayer (GA4) | Meta | TikTok | Servidor | Quando dispara |
|---|---|---|---|---|---|
| 1 | `page_view` | PageView | `ttq.page()` | CAPI | toda tela (inclusive troca de rota em SPA) |
| 2 | `view_item_list` | ViewContent | ViewContent | CAPI | lista de eventos (home, busca, categoria, agenda) |
| 3 | `view_item` | ViewContent | ViewContent | CAPI | página do evento abriu |
| 4 | `select_sector` | SelectSector *(custom)* | SelectSector | CAPI | clicou num setor |
| 5 | `select_ticket_batch` | SelectTicketBatch *(custom)* | SelectTicketBatch | CAPI | clicou num lote |
| 6 | `add_to_cart` | AddToCart | AddToCart | CAPI | `+` em um tipo de ingresso (1 evento por clique, quantity 1) |
| 7 | `remove_from_cart` | RemoveFromCart *(custom)* | — | CAPI | `−` em um tipo de ingresso |
| 8 | `begin_checkout` | InitiateCheckout | InitiateCheckout | CAPI | botão “Continuar/Comprar” com carrinho cheio |
| 9 | `add_payment_info` | AddPaymentInfo | AddPaymentInfo | CAPI | escolheu a forma de pagamento |
| 10 | `pix_generated` | PixGenerated *(custom)* | PlaceAnOrder | CAPI | pedido criado e QR Code PIX exibido |
| 11 | `purchase` | Purchase | Purchase | **Webhook** (Meta + TikTok + GA4 MP) | pagamento **aprovado** (página de obrigado no navegador) |

Mais 2 pushes de apoio, sem plataforma: **contexto da página** (sem `event`, antes do GTM e a cada tela) e `consent_update`.

## 2.2 Estrutura padrão de cada push

```js
dataLayer.push({ ecommerce: null });          // limpa o objeto anterior (obrigatório no GA4)
dataLayer.push({
  event: "add_to_cart",
  event_id: "6f1c…-uuid",                     // o mesmo do Pixel, TikTok e servidor
  event_context: {                            // dados do EVENTO (show), iguais em todo o funil
    event_code: "SHOW_2027_001", event_name: "Festival Noite de Verão 2027",
    artist_name: "…", producer_id: "PROD_001", producer_name: "…",
    event_city: "Brasília", event_state: "DF", event_date: "2027-02-20",
    event_genre: "Festival", venue_name: "Arena Lago Sul"
  },
  ecommerce: {
    currency: "BRL", value: 80.00,
    items: [{
      item_id: "nv27-pista-l2-inteira",                       // SKU único: evento+setor+lote+tipo
      item_name: "Festival Noite de Verão 2027 - Pista - Inteira",
      item_brand: "Ingresso Certo Produções",                 // produtora
      item_category: "Ingresso",
      item_category2: "Pista",                                // SETOR
      item_category3: "Inteira",                              // TIPO (inteira/meia/promo)
      item_variant: "2º lote",                                // LOTE
      affiliation: "Ingresso Certo",                          // nome da bilheteria
      price: 80.00, quantity: 1
    }]
  }
});
```

**Formatos obrigatórios:** `value` e `price` como número (não string, ponto decimal); `quantity` inteiro; `item_id` string; `currency` ISO (`BRL`).

## 2.3 Parâmetros por evento

| Evento | Obrigatórios | Opcionais (quando existirem no site) |
|---|---|---|
| `page_view` | `page_type` (`home`, `event_detail`, `checkout`, `thank_you`, `search`, `account`…) | `event_context` nas páginas de um evento |
| `view_item_list` | `item_list_id`, `item_list_name`, `items[]` (1 por evento, menor preço, com `index`) | `item_list_id` da categoria/cidade/busca |
| `view_item` | `currency`, `value`, `items[]` (ingresso de menor preço) | `event_context` completo |
| `select_sector` | `sector_id`, `sector_name`, `items[]` (todos os ingressos do setor), `value` | `session_date` |
| `select_ticket_batch` | `sector_id`, `sector_name`, `batch_id`, `batch_name`, `items[]`, `value` | `batch_ends_at`, `batch_remaining` |
| `add_to_cart` / `remove_from_cart` | `currency`, `value` (= price × 1), `items[1]` | `seat_id`, `session_date` no item |
| `begin_checkout` | `currency`, `value` (subtotal), `items[]` (carrinho inteiro) | `coupon` |
| `add_payment_info` | `currency`, `value`, `items[]`, `payment_type` (`pix`, `credit_card`, `boleto`, `debit_card`, `wallet`) | `installments` |
| `pix_generated` | `transaction_id` (id do pedido), `currency`, `value`, `payment_type`, `items[]` | `pix_expires_at` (raiz), `event_context.fee` |
| `purchase` | `transaction_id`, `value`, `currency`, `items[]`, `payment_type`, `tax`, `shipping` | `coupon`, `affiliation`, `user_data` (hashes), `paid_at` |

### Como os opcionais viajam para cada plataforma

| Campo | GA4 (dataLayer) | Meta `custom_data` | TikTok `properties` |
|---|---|---|---|
| Setor | `item_category2` + `ecommerce.sector_name` | `sector_name`, `sector_id` | dentro de `content_name` |
| Lote | `item_variant` + `ecommerce.batch_name` | `batch_name`, `batch_id` | dentro de `contents` |
| Tipo (inteira/meia) | `item_category3` | via `content_ids` (SKU) | via `content_id` |
| Data/sessão | `item_category4` | `session_date` | — |
| Assento | `item_category5` | `seat_id` | — |
| Cupom | `ecommerce.coupon` | `coupon` | — |
| Pedido | `transaction_id` | `order_id` | `order_id` |
| Forma de pagamento | `payment_type` | `payment_type` | — |
| Dados do show | `event_context.*` | `event_code`, `event_city`, `event_date`, `event_genre`, `producer_id` | — |

> No GA4, para relatar `sector_name`, `batch_name`, `payment_type` e campos de `event_context`, crie **dimensões personalizadas** (Admin → Definições personalizadas) com escopo de evento. `item_category2..5` e `item_variant` já são dimensões de item nativas.

## 2.4 Identificação do comprador (hash)

| Dado | Normalização antes do SHA-256 | Meta | TikTok | Google (Enhanced Conversions) |
|---|---|---|---|---|
| E-mail | trim + minúsculas | `em` | `email` | `sha256_email_address` |
| Telefone | só dígitos, prefixo 55 | `ph` | `phone_number` = hash de `+55…` | `sha256_phone_number` = hash de `+55…` |
| Nome / sobrenome | minúsculas, sem acento | `fn` / `ln` | — | `address.sha256_first_name` / `sha256_last_name` |
| CEP | só dígitos | `zp` | — | — |
| Cidade | minúsculas, sem acento, só letras | `ct` | — | `address.city` (texto) |
| UF | 2 letras minúsculas | `st` | — | `address.region` (texto) |
| País | `br` | `country` | — | `address.country` = `BR` |
| ID anônimo | UUID do navegador | `external_id` | `external_id` | — |

Cookies/IDs de clique (sem hash): `_fbp`, `_fbc` (criado a partir de `fbclid`), `_ttp`, `ttclid`, `gclid`/`gbraid`/`wbraid`, `_ga` (→ `client_id` do GA4), IP e user-agent (só no servidor).

## 2.5 Regras de valor

- `value` = soma de `price × quantity` dos itens do evento (ingressos com desconto do cupom já aplicado).
- **Taxa de serviço fica fora do `value`** (vai em `event_context.fee`). Se a sua operação quer otimizar campanhas pela receita bruta, mude isso em **um lugar só** (servidor) e documente.
- `add_to_cart`/`remove_from_cart`: `value` = preço de 1 unidade (o evento é por clique).
- `select_sector`/`select_ticket_batch`: `value` = soma dos preços unitários listados (indicativo).

## 2.6 Exemplos de payload

Veja [`examples/datalayer-events.json`](../examples/datalayer-events.json) com um push completo de cada evento, e [`examples/server-payloads.json`](../examples/server-payloads.json) com o que o servidor manda à Meta, ao TikTok e ao GA4.

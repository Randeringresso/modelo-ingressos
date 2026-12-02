# 6. Mapa por funcionalidade do site (e os eventos opcionais)

Use esta tabela como **checklist**: para cada coisa que existe no site, implemente o evento correspondente. Se a funcionalidade **não existe** no seu site, ignore a linha — os eventos opcionais já estão mapeados na `lib` e no servidor, prontos para quando ela for criada.

## 6.1 Checklist

| Funcionalidade no site | Evento | Obrigatório? | Status no modelo |
|---|---|---|---|
| Qualquer tela / rota | `page_view` | sim | ✅ implementado |
| Home, agenda, categoria, cidade | `view_item_list` | sim | ✅ |
| Busca de eventos | `search` | se existir | ➕ opcional |
| Página do evento | `view_item` | sim | ✅ |
| Escolha de **data/sessão** (evento de vários dias) | `select_event_date` | se existir | ➕ opcional |
| Escolha de **setor** | `select_sector` | se existir | ✅ |
| Escolha de **lote** | `select_ticket_batch` | se existir | ✅ |
| **Mapa de assentos** | `select_seat` | se existir | ➕ opcional |
| `+` / `−` quantidade | `add_to_cart` / `remove_from_cart` | sim | ✅ |
| Cupom de desconto | `apply_coupon` + `coupon` nos eventos seguintes | se existir | ➕ opcional |
| Botão Comprar/Continuar | `begin_checkout` | sim | ✅ |
| Cadastro de conta | `sign_up` | se existir | ➕ opcional |
| Login | `login` | se existir | ➕ opcional |
| Formulário de identificação no checkout | `setBuyer()` (sem evento) | sim | ✅ |
| Escolha da forma de pagamento | `add_payment_info` | sim | ✅ |
| PIX gerado | `pix_generated` | se houver PIX | ✅ |
| Boleto gerado | `boleto_generated` | se houver boleto | ➕ opcional |
| Cartão recusado / erro de pagamento | `payment_failed` | recomendado | ➕ opcional |
| Pagamento aprovado | `purchase` (navegador + webhook) | **sim** | ✅ |
| Esgotado → lista de espera / avise-me | `join_waitlist` | se existir | ➕ opcional |
| Newsletter / formulário de contato / grupo VIP | `generate_lead` | se existir | ➕ opcional |
| Cancelamento / estorno | `refund` (servidor) | recomendado | ➕ opcional |

## 6.2 Como implementar cada opcional

Todos usam `IngressoTracking.track(...)`. O mapeamento para Meta/TikTok já está em `MAP` (na `lib`) e na lista permitida do servidor.

### Busca — `search`
```js
T.track("search", { search_term: termo, currency: "BRL", value: 0, items: resultados.map((ev,i) => ({ ...T.item(menorPreco(ev), ev, 1), index: i })) });
```
Meta: `Search` (com `search_term`) · TikTok: `Search` (com `query`).

### Data/sessão — `select_event_date`
Quando o mesmo evento tem vários dias/horários (festival de 3 dias, peça com sessões):
```js
T.track("select_event_date", T.ecommerce(itensDaSessao, { session_date: "2027-02-21T18:00" }));
```
E inclua `session_date` em cada ingresso para cair em `item_category4`: `T.item({ ...ingresso, session_date: "2027-02-21" }, ev, 1)`.
**Dica de SKU:** inclua a data no `item_id` (`nv27-0221-pista-l2-inteira`) para o catálogo da Meta diferenciar.

### Assento marcado — `select_seat`
```js
T.track("select_seat", T.ecommerce([T.item({ ...ingresso, seat_id: "B-12" }, ev, 1)], { sector_name: setor.nome, seat_id: "B-12" }));
```
O `add_to_cart` seguinte leva `seat_id` no item (`item_category5`). Não crie um `item_id` por assento — mantenha o SKU por setor+lote+tipo e use `seat_id` como atributo.

### Cupom — `apply_coupon`
```js
T.track("apply_coupon", T.ecommerce(itensComDesconto, { coupon: "VERAO10", discount: 16.00 }));
```
A partir daí passe `coupon` em `begin_checkout`, `add_payment_info`, `pix_generated` e `purchase`; o `price` dos itens já deve vir **com** desconto. Guarde o cupom no pedido (coluna `coupon`) para o webhook mandar.

### Cadastro / login — `sign_up`, `login`
```js
await T.setBuyer(dadosDoCadastro);
T.track("sign_up", null, { extra: { method: "email" } });   // Meta: CompleteRegistration · TikTok: CompleteRegistration
T.track("login",   null, { extra: { method: "google" } });
```
Num site com login, troque o `external_id` anônimo pelo **id do cliente** (com hash) assim que ele logar — melhora muito a correspondência entre aparelhos. Basta chamar `T.setUserId(idDoCliente)` antes do `setBuyer`.

### Boleto — `boleto_generated`
Igual ao `pix_generated`, com `payment_type: "boleto"`. TikTok: `PlaceAnOrder`.

### Pagamento recusado — `payment_failed`
```js
T.track("payment_failed", T.ecommerce(itens, { payment_type: "credit_card", transaction_id: pedido.order_id }), { context: { failure_reason: "cartao_recusado" } });
```
Útil para remarketing de quem tentou e não conseguiu. **Nunca** mande dados do cartão.

### Lista de espera — `join_waitlist`
```js
await T.setBuyer({ email, phone });
T.track("join_waitlist", T.ecommerce([T.item(ingressoEsgotado, ev, 1)], { sector_name: setor.nome, batch_name: lote.nome }));
```

### Lead (newsletter, contato, grupo VIP) — `generate_lead`
```js
await T.setBuyer({ email, phone });
T.track("generate_lead", { currency: "BRL", value: 0 }, { extra: { lead_source: "newsletter_rodape" } });   // Meta: Lead · TikTok: SubmitForm
```

### Estorno — `refund`
Só pelo servidor: `order?action=refund` (Supabase) ou `sendRefund(pedido)` (Node).

## 6.3 Carrinho com vários eventos

Se o seu site permite ingressos de shows diferentes no mesmo carrinho:
- Cada item carrega o próprio `item_name`/`item_brand` (o helper `T.item(ingresso, evento, q)` aceita o evento por item).
- Deixe `event_context` só com dados comuns (ou `null`) no `begin_checkout` em diante.
- No servidor, `content_name` vira a lista de eventos.

## 6.4 Promoter / afiliado / PDV

Se o site vende por link de promoter (`?promoter=JOAO`), capture o parâmetro, salve na atribuição do pedido e passe em `event_context.promoter_id`. Para Meta, inclua em `custom_data.promoter_id` (custom data aceita campos livres).

## 6.5 Criando um evento totalmente novo

1. Adicione o nome em `MAP` na `lib` (`nome_ga4: ["NomeMeta", "custom", "NomeTikTok" | null]`).
2. Adicione `"NomeMeta"` na lista `ALLOWED` / `FUNNEL_ALLOWED` do servidor.
3. Crie o acionador no GTM (ou inclua no regex `CE - funil ingressos`).
4. Documente na tabela 6.1.

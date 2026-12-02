# 7. Testes e validação

## 7.1 Ferramentas

| Plataforma | Onde testar |
|---|---|
| dataLayer / GA4 / Ads | GTM → **Visualizar** (Tag Assistant) · GA4 → Admin → **DebugView** |
| Meta | Gerenciador de Eventos → **Testar eventos** (com `META_TEST_EVENT_CODE` no servidor) · extensão Meta Pixel Helper |
| TikTok | Events Manager → **Test Events** (com `TIKTOK_TEST_EVENT_CODE`) · TikTok Pixel Helper |
| Servidor | logs da função / `server_results` gravado no pedido |
| Modelo | `index.html` → **Painel de rastreamento** (rodapé) |

## 7.2 Roteiro do funil (faça com URL de campanha)

Abra: `https://seusite/?utm_source=teste&utm_medium=paid_social&utm_campaign=qa&fbclid=TESTE123&gclid=TESTE456&ttclid=TESTE789`

| # | Ação | Esperado |
|---|---|---|
| 1 | Abrir sem aceitar cookies | `page_view` + `view_item_list` no dataLayer; **nada** na Meta/TikTok ainda |
| 2 | Aceitar cookies | os eventos do passo 1 aparecem na Meta/TikTok **com o mesmo `event_id`** que estava no dataLayer |
| 3 | Abrir um evento | `page_view` + `view_item` com `event_context` |
| 4 | Clicar setor e lote | `select_sector` e `select_ticket_batch` com `sector_name` / `batch_name` |
| 5 | `+` duas vezes, `−` uma | 2× `add_to_cart`, 1× `remove_from_cart`, `quantity: 1` cada |
| 6 | Continuar | `begin_checkout` com o carrinho inteiro e `value` = subtotal |
| 7 | Preencher identificação | nenhum evento; Pixel reinicializado com hashes (Pixel Helper → *Advanced Matching*) |
| 8 | Escolher PIX | `add_payment_info` com `payment_type: "pix"` |
| 9 | Gerar PIX | `pix_generated` com `transaction_id`; **nenhum** Purchase |
| 10 | Aprovar pagamento (webhook) | Purchase **Servidor** na Meta, Purchase no TikTok, `purchase` no GA4 (MP) |
| 11 | Página de obrigado | `purchase` no navegador com `event_id = purchase_<pedido>`; na Meta aparece **Navegador + Servidor, desduplicado** |
| 12 | F5 na página de obrigado | **nenhum** novo `purchase` |
| 13 | Reenviar o mesmo webhook | servidor responde `already: true`; nada é reenviado |

## 7.3 Conferências por plataforma

**Meta (Testar eventos)**
- [ ] Cada evento aparece como *Navegador* e *Servidor* e com o selo **Desduplicado**.
- [ ] Parâmetros de correspondência no servidor: `em`, `ph`, `fn`, `ln`, `ct`, `st`, `zp`, `country`, `external_id`, `fbp`, `fbc`, IP, user-agent.
- [ ] `fbc` presente quando a URL tinha `fbclid`.
- [ ] *Qualidade da correspondência do evento* (EMQ) do Purchase ≥ 7 após alguns dias.

**GA4 (DebugView)**
- [ ] `purchase` com `transaction_id`, `value`, `currency`, itens com `item_category2` (setor) e `item_variant` (lote).
- [ ] Monetização → Compras de e-commerce mostra a receita sem a taxa.

**Google Ads**
- [ ] Conversão *Compra* com status “Registrando conversões”; *Conversões otimizadas* “Ativas” (diagnóstico).

**TikTok**
- [ ] Purchase com `event_id` igual no Pixel e na Events API (desduplicado); `ttclid` presente quando veio na URL.

## 7.4 Erros comuns

| Sintoma | Causa provável |
|---|---|
| Purchase em dobro na Meta | `event_id` diferente entre navegador e servidor, ou Pixel instalado duas vezes (GTM + código) |
| Purchase sem valor | `value` como string (`"80,00"`) em vez de número |
| Venda de PIX não aparece | Purchase só no navegador; falta o envio no webhook |
| Venda contada antes de pagar | `purchase` disparado ao gerar o PIX/boleto |
| `fbc` sempre vazio | `fbclid` perdido em redirect; capture antes de redirecionar |
| Eventos “de teste” em produção | `META_TEST_EVENT_CODE` esquecido no servidor |
| CAPI erro 190 | token expirado ou de outro Pixel |
| GA4 MP 204 mas nada no relatório | `client_id` vazio/errado (cookie `_ga` não existia: usuário recusou cookies) |

## 7.5 Go-live

- [ ] Códigos de teste apagados (Meta e TikTok)
- [ ] `ALLOWED_ORIGIN` = domínio de produção
- [ ] `environment: "production"` no contexto da página (se você usa esse campo)
- [ ] GTM publicado
- [ ] Domínio verificado no Business Manager da Meta e eventos priorizados (Purchase no topo)
- [ ] Política de privacidade citando Meta, Google e TikTok

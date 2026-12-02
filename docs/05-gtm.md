# 5. Configuração do Google Tag Manager (GA4 + Google Ads)

Meta e TikTok **não** vão no GTM (a camada JS cuida deles, com `event_id` e fila de consentimento). No GTM ficam só as tags do Google, lendo o dataLayer.

## 5.1 Variáveis (Variáveis → Variáveis definidas pelo usuário → Variável da camada de dados)

| Nome no GTM | Nome da variável na camada | Versão |
|---|---|---|
| `DL - event_id` | `event_id` | 2 |
| `DL - page_type` | `page_type` | 2 |
| `DL - transaction_id` | `ecommerce.transaction_id` | 2 |
| `DL - value` | `ecommerce.value` | 2 |
| `DL - currency` | `ecommerce.currency` | 2 |
| `DL - items` | `ecommerce.items` | 2 |
| `DL - payment_type` | `ecommerce.payment_type` | 2 |
| `DL - coupon` | `ecommerce.coupon` | 2 |
| `DL - sector_name` | `ecommerce.sector_name` | 2 |
| `DL - batch_name` | `ecommerce.batch_name` | 2 |
| `DL - event_code` | `event_context.event_code` | 2 |
| `DL - event_name` | `event_context.event_name` | 2 |
| `DL - event_city` | `event_context.event_city` | 2 |
| `DL - event_date` | `event_context.event_date` | 2 |
| `DL - producer_id` | `event_context.producer_id` | 2 |
| `DL - fee` | `event_context.fee` | 2 |
| `DL - user_data` | `user_data` | 2 |

Crie também a variável **Dados fornecidos pelo usuário** (`User-Provided Data`) → tipo *Código* → `{{DL - user_data}}` (o objeto já vem com `sha256_email_address`, `sha256_phone_number` e `address`).

## 5.2 Acionadores (Evento personalizado)

| Acionador | Nome do evento |
|---|---|
| `CE - ecommerce` | `view_item_list|view_item|add_to_cart|remove_from_cart|begin_checkout|add_payment_info|purchase` (marque **usar regex**) |
| `CE - funil ingressos` | `select_sector|select_ticket_batch|pix_generated` (regex) |
| `CE - page_view` | `page_view` |
| `CE - purchase` | `purchase` |

## 5.3 Tags

| Tag | Tipo | Configuração | Acionador |
|---|---|---|---|
| **Google tag** | Google tag | ID `G-XXXX`; em *Configurações* → `send_page_view: false` (o page_view vem do dataLayer) | Initialization – All Pages |
| **GA4 - page_view** | Evento GA4 | nome `page_view`; parâmetros `page_type`, `event_id` | `CE - page_view` |
| **GA4 - ecommerce** | Evento GA4 | nome `{{Event}}`; ✔ *Enviar dados de comércio eletrônico* (origem: camada de dados); parâmetros `event_id`, `payment_type`, `coupon`, `event_code`, `event_name`, `event_city`, `event_date`, `producer_id` | `CE - ecommerce` |
| **GA4 - funil ingressos** | Evento GA4 | nome `{{Event}}`; ✔ ecommerce; parâmetros `sector_name`, `batch_name`, `event_id`, `event_code` | `CE - funil ingressos` |
| **Vinculador de conversões** | Conversion Linker | padrão | All Pages |
| **Ads - Compra** | Acompanhamento de conversões do Google Ads | ID `AW-XXXX`, rótulo da conversão; valor `{{DL - value}}`; ID da transação `{{DL - transaction_id}}`; moeda `{{DL - currency}}`; ✔ *Incluir dados fornecidos pelo usuário* → `Dados fornecidos pelo usuário`; ✔ dados do carrinho (opcional) | `CE - purchase` |
| **Ads - Remarketing** (opcional) | Remarketing do Google Ads | ID `AW-XXXX`; ✔ dados do evento do dataLayer | `CE - ecommerce` |

Consentimento: em *Configurações avançadas → Configurações de consentimento* de cada tag, deixe *Não é necessário consentimento adicional* — o Consent Mode v2 já está configurado na página e as tags do Google respeitam `ad_storage`/`analytics_storage` sozinhas.

## 5.4 Dimensões personalizadas no GA4

Admin → Definições personalizadas → Criar dimensão (escopo **Evento**): `page_type`, `payment_type`, `sector_name`, `batch_name`, `event_code`, `event_name`, `event_city`, `event_date`, `producer_id`, `event_id`.
Escopo **Item** (se quiser além de category2..5/variant): `item_category4` e `item_category5` já são nativos.

## 5.5 Desduplicação no GA4

O `purchase` pode chegar duas vezes ao GA4: pelo navegador (GTM) e pelo servidor (Measurement Protocol). O GA4 desduplica compras com o **mesmo `transaction_id`** — por isso os dois usam o id do pedido. Se você vir duplicidade nos relatórios, desligue um dos lados (normalmente o MP, deixando-o só para pedidos em que a página de obrigado não abriu).

## 5.6 Publicação

Visualizar → percorra o funil do [checklist](07-testes-e-validacao.md) → confira no Tag Assistant que cada `event` aciona a tag certa uma vez → Enviar → Publicar.

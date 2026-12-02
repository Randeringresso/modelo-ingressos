-- Tabela de pedidos usada pela função "order".
-- RLS ligado e SEM políticas: só a service_role (dentro da Edge Function) lê e escreve.
create table if not exists public.orders (
  id                text primary key,                 -- ex.: PED-MX6LZL3Y5PM
  status            text not null default 'pending',  -- pending | approved | refunded | expired
  event_slug        text not null,
  items             jsonb not null,                   -- itens no formato GA4 (setor, lote, tipo...)
  subtotal          numeric not null,                 -- soma dos ingressos  → value dos eventos
  fee               numeric not null default 0,       -- taxa de serviço     → fora do value
  value             numeric not null,                 -- total cobrado (subtotal + taxa)
  currency          text not null default 'BRL',
  payment_type      text not null default 'pix',
  coupon            text,
  buyer             jsonb not null default '{}'::jsonb,   -- dados pessoais: só no banco, nunca no dataLayer
  attribution       jsonb not null default '{}'::jsonb,   -- fbp, fbc, ttclid, ttp, gclid, ga_client_id, utm, ip, user_agent
  purchase_event_id text not null,                      -- "purchase_" || id → mesmo event_id no navegador e no servidor
  server_results    jsonb,                              -- respostas de Meta / TikTok / GA4 (auditoria)
  created_at        timestamptz not null default now(),
  paid_at           timestamptz
);
alter table public.orders enable row level security;
create index if not exists orders_status_idx on public.orders (status);

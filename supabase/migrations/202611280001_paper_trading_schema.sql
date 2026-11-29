-- CryptoLab Paper Trading: private persistence schema
-- Run this once in Supabase SQL Editor.
-- The browser anon/publishable key receives no direct table access.
-- Server-side services must use SUPABASE_SERVICE_ROLE_KEY as a secret.

create table if not exists public.paper_state (
  id text primary key default 'main' check (id = 'main'),
  capital numeric not null default 500 check (capital >= 0),
  cash numeric not null default 500 check (cash >= 0),
  positions jsonb not null default '{}'::jsonb,
  peak numeric not null default 500 check (peak >= 0),
  auto_enabled boolean not null default false,
  processed jsonb not null default '{}'::jsonb,
  decisions jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.paper_trades (
  id text primary key,
  symbol text not null check (symbol in ('BTC','ETH','SOL','BNB','XRP')),
  side text not null check (side in ('COMPRA','VENTA')),
  price numeric not null check (price > 0),
  qty numeric not null check (qty > 0),
  fee numeric not null default 0 check (fee >= 0),
  executed_at timestamptz not null,
  reason text not null default ''
);

create index if not exists paper_trades_executed_at_idx
  on public.paper_trades (executed_at desc);

alter table public.paper_state enable row level security;
alter table public.paper_trades enable row level security;

revoke all on table public.paper_state from anon, authenticated;
revoke all on table public.paper_trades from anon, authenticated;

grant all on table public.paper_state to service_role;
grant all on table public.paper_trades to service_role;

insert into public.paper_state (id)
values ('main')
on conflict (id) do nothing;

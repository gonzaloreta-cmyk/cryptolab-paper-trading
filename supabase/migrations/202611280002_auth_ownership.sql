-- CryptoLab: ownership and row-level security for authenticated users.
-- Safe to run more than once. The initial placeholder state contains no user data.

delete from public.paper_state where id = 'main';

alter table public.paper_state
  add column if not exists user_id uuid references auth.users(id) on delete cascade;

alter table public.paper_trades
  add column if not exists user_id uuid references auth.users(id) on delete cascade;

-- Replace the original single-row primary key with one state row per user.
alter table public.paper_state drop constraint if exists paper_state_pkey;
alter table public.paper_state drop constraint if exists paper_state_id_check;
alter table public.paper_state alter column id drop default;
alter table public.paper_state alter column id drop not null;
alter table public.paper_state drop constraint if exists paper_state_user_id_key;
alter table public.paper_state
  add constraint paper_state_user_id_key unique (user_id);

-- Enable row-level security and recreate owner-only policies.
alter table public.paper_state enable row level security;
alter table public.paper_trades enable row level security;

drop policy if exists "Users can read own paper state" on public.paper_state;
drop policy if exists "Users can insert own paper state" on public.paper_state;
drop policy if exists "Users can update own paper state" on public.paper_state;
create policy "Users can read own paper state" on public.paper_state
  for select to authenticated using (auth.uid() = user_id);
create policy "Users can insert own paper state" on public.paper_state
  for insert to authenticated with check (auth.uid() = user_id);
create policy "Users can update own paper state" on public.paper_state
  for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "Users can read own paper trades" on public.paper_trades;
drop policy if exists "Users can insert own paper trades" on public.paper_trades;
drop policy if exists "Users can delete own paper trades" on public.paper_trades;
create policy "Users can read own paper trades" on public.paper_trades
  for select to authenticated using (auth.uid() = user_id);
create policy "Users can insert own paper trades" on public.paper_trades
  for insert to authenticated with check (auth.uid() = user_id);
create policy "Users can delete own paper trades" on public.paper_trades
  for delete to authenticated using (auth.uid() = user_id);

grant select, insert, update on public.paper_state to authenticated;
grant select, insert, delete on public.paper_trades to authenticated;

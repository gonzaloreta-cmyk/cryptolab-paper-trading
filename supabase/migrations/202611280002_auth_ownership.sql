-- CryptoLab: bind paper data to authenticated Supabase users.
-- Existing placeholder state is empty; remove it before changing the primary key.
delete from public.paper_state where id = 'main' and updated_at <= now();

alter table public.paper_state
  add column if not exists user_id uuid references auth.users(id) on delete cascade;

alter table public.paper_trades
  add column if not exists user_id uuid references auth.users(id) on delete cascade;

-- Re-key state per authenticated user.
alter table public.paper_state drop constraint if exists paper_state_pkey;
alter table public.paper_state drop constraint if exists paper_state_id_check;
alter table public.paper_state alter column id drop default;
alter table public.paper_state alter column id drop not null;
do $
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'paper_state_user_id_key'
      and conrelid = 'public.paper_state'::regclass
  ) then
    alter table public.paper_state
      add constraint paper_state_user_id_key unique (user_id);
  end if;
end $;

-- State is private to its owner. Service-role workers bypass RLS.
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
grant select, insert, delete on public.paper_trades to authenticated;alter table public.paper_state
  drop constraint if exists paper_state_user_id_key;
alter table public.paper_state
  add constraint paper_state_user_id_key unique (user_id);ptoLab: bind paper data to authenticated Supabase users.
-- Existing placeholder state is empty; remove it before changing the primary key.
delete from public.paper_state where id = 'main' and updated_at <= now();

alter table public.paper_state
  add column if not exists user_id uuid references auth.users(id) on delete cascade;

alter table public.paper_trades
  add column if not exists user_id uuid references auth.users(id) on delete cascade;

-- Re-key state per authenticated user.
alter table public.paper_state drop constraint if exists paper_state_pkey;
alter table public.paper_state drop constraint if exists paper_state_id_check;
alter table public.paper_state alter column id drop default;
alter table public.paper_state alter column id drop not null;
do $
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'paper_state_user_id_key'
      and conrelid = 'public.paper_state'::regclass
  ) then
    alter table public.paper_state
      add constraint paper_state_user_id_key unique (user_id);
  end if;
end $;

-- State is private to its owner. Service-role workers bypass RLS.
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

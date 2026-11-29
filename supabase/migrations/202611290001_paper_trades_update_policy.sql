-- CryptoLab: allow users to update only their own paper trade rows.
-- Required by the client's upsert(..., { onConflict: 'id' }) synchronization.
alter table public.paper_trades enable row level security;

drop policy if exists "Users can update own paper trades" on public.paper_trades;
create policy "Users can update own paper trades" on public.paper_trades
  for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

grant update on public.paper_trades to authenticated;

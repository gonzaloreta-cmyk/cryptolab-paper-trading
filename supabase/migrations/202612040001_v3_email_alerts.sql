-- CryptoLab V3 email alerts. Existing accounts receive alerts by default;
-- users can disable them from the V3 panel.
alter table public.paper_state
  add column if not exists v3_alerts_enabled boolean not null default true,
  add column if not exists v3_alerts_sent jsonb not null default '{}'::jsonb;

comment on column public.paper_state.v3_alerts_enabled is
  'Whether V3 signal emails are enabled for this authenticated user.';
comment on column public.paper_state.v3_alerts_sent is
  'Last emailed V3 signal fingerprint per asset, used to prevent duplicate emails.';

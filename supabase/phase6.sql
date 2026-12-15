-- Phase 6: separate encrypted Google credentials; no existing tables are modified.
begin;
create table if not exists public.coleto_google_connection (
  id text primary key check (id = 'owner'),
  encrypted_refresh text not null,
  scopes text[] not null,
  connected_at timestamptz not null default now()
);
alter table public.coleto_google_connection enable row level security;
revoke all on public.coleto_google_connection from public, anon, authenticated;
grant select, insert, update, delete on public.coleto_google_connection to service_role;
commit;

-- COLETO Phase 5: append-only owner snapshots. Safe to run repeatedly.
-- No existing tables, history, or authorization are modified.
begin;
create table if not exists public.coleto_workspace_snapshots (
 revision bigint primary key check (revision > 0),
 payload jsonb not null check (jsonb_typeof(payload) = 'object'),
 created_at timestamptz not null default now()
);
alter table public.coleto_workspace_snapshots enable row level security;
revoke all on public.coleto_workspace_snapshots from public, anon, authenticated;
grant select,insert on public.coleto_workspace_snapshots to service_role;
commit;
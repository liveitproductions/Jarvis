create table if not exists public.coleto_scheduled_reports (id text primary key, module text not null, title text not null, body text not null, sources jsonb not null default '[]', status text not null, created_at timestamptz not null default now());
alter table public.coleto_scheduled_reports enable row level security;
revoke all on public.coleto_scheduled_reports from anon, authenticated;
grant select,insert,update on public.coleto_scheduled_reports to service_role;

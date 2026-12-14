create table if not exists public.coleto_memory (
 id uuid primary key default gen_random_uuid(),
 scope text not null,
 kind text not null check (kind in ('user','assistant','memory')),
 body text not null check (length(body)<=24000),
 created_at timestamptz not null default now()
);
create index if not exists coleto_memory_scope_date on public.coleto_memory(scope,created_at desc);
alter table public.coleto_memory enable row level security;
revoke all on public.coleto_memory from anon, authenticated;
grant select,insert,delete on public.coleto_memory to service_role;
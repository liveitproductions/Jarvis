create table if not exists public.coleto_tasks (
 id uuid primary key default gen_random_uuid(), scope text not null, agent text not null, body text not null, priority text not null default 'normal', due_at timestamptz, status text not null default 'pending' check(status in ('pending','approved','running','review','complete','failed','rejected')), result jsonb, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
alter table public.coleto_tasks enable row level security;
revoke all on public.coleto_tasks from anon, authenticated;
grant select,insert,update on public.coleto_tasks to service_role;
-- Notifications the server's checker found for each user (server/notify/): the in-app notification list, and the
-- record that keeps an event from being sent twice (unique key per user). Only the checker writes rows, as
-- service_role; users read and clear their own.
create table public.push_log (
  id bigint generated always as identity primary key,
  owner_id text not null references auth."user"(id) on delete cascade,
  key text not null check (length(key) <= 300),
  kind text not null check (length(kind) <= 32),
  title text not null,
  body text not null,
  url text not null,
  symbol text,
  data jsonb,
  pushed boolean not null default false,
  created_at timestamptz not null default now(),
  unique (owner_id, key)
);

create index push_log_owner_created_idx on public.push_log (owner_id, created_at desc);

alter table public.push_log enable row level security;

create policy "push_log_select_own" on public.push_log for select to authenticated
  using ((select auth.uid()) = owner_id);
create policy "push_log_delete_own" on public.push_log for delete to authenticated
  using ((select auth.uid()) = owner_id);

grant select, delete on public.push_log to authenticated;

-- The checker's own state between runs (last prices, when each slow check last ran). No user access.
create table public.push_runtime (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.push_runtime enable row level security;

-- service_role bypasses row level security; make sure it also holds the table privileges where the role exists.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant select, insert, update, delete on public.push_log, public.push_runtime, public.push_subscriptions, public.user_state to service_role;
  end if;
end
$$;

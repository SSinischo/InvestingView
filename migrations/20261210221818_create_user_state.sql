-- Per-user synced app state (watchlists, layouts, drawings, alerts, screens, settings, notes, paper trades):
-- one JSON document per store key, last write wins on the client's updatedAt. Each user sees only their own rows.
create table public.user_state (
  owner_id text not null default auth.uid() references auth."user"(id) on delete cascade,
  key text not null check (key ~ '^[A-Za-z0-9_-]{1,64}$'),
  value jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (owner_id, key)
);

alter table public.user_state enable row level security;

create policy "own_select" on public.user_state for select to authenticated
  using ((select auth.uid()) = owner_id);
create policy "own_insert" on public.user_state for insert to authenticated
  with check ((select auth.uid()) = owner_id);
create policy "own_update" on public.user_state for update to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
create policy "own_delete" on public.user_state for delete to authenticated
  using ((select auth.uid()) = owner_id);

grant select, insert, update, delete on public.user_state to authenticated;

-- Devices that turned on push notifications (Settings > Notifications): one row per user and browser push
-- subscription. The server reads a user's rows with that user's own token to send them a notification.
create table public.push_subscriptions (
  owner_id text not null default auth.uid() references auth."user"(id) on delete cascade,
  endpoint text not null check (endpoint ~ '^https://' and length(endpoint) <= 1024),
  p256dh text not null check (length(p256dh) between 1 and 256),
  auth text not null check (length(auth) between 1 and 64),
  user_agent text check (length(user_agent) <= 512),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (owner_id, endpoint)
);

alter table public.push_subscriptions enable row level security;

create policy "push_select_own" on public.push_subscriptions for select to authenticated
  using ((select auth.uid()) = owner_id);
create policy "push_insert_own" on public.push_subscriptions for insert to authenticated
  with check ((select auth.uid()) = owner_id);
create policy "push_update_own" on public.push_subscriptions for update to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
create policy "push_delete_own" on public.push_subscriptions for delete to authenticated
  using ((select auth.uid()) = owner_id);

grant select, insert, update, delete on public.push_subscriptions to authenticated;

-- Diagnostics reports sent from Settings > Diagnostics (src/pages/DiagPage.tsx): what the device reports about its
-- viewport, safe areas and keyboard, an event log, a note and optional screenshots, for debugging layout problems
-- on real phones. Users send and see only their own; the server reads them with the notifier secret.
create table public.diag_reports (
  id bigint generated always as identity primary key,
  owner_id text not null default auth.uid() references auth."user"(id) on delete cascade,
  report jsonb not null check (octet_length(report::text) <= 1000000),
  images jsonb not null default '[]'::jsonb check (octet_length(images::text) <= 8000000),
  created_at timestamptz not null default now()
);

create index diag_reports_created_idx on public.diag_reports (created_at desc);

alter table public.diag_reports enable row level security;

create policy "diag_insert_own" on public.diag_reports for insert to authenticated
  with check ((select auth.uid()) = owner_id);
create policy "diag_select_own" on public.diag_reports for select to authenticated
  using ((select auth.uid()) = owner_id);
create policy "diag_delete_own" on public.diag_reports for delete to authenticated
  using ((select auth.uid()) = owner_id);

grant select, insert, delete on public.diag_reports to authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant select, delete on public.diag_reports to service_role;
  end if;
end
$$;

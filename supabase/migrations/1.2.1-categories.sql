-- Family Expense Tracker 1.2.1. Additive; run as postgres in the existing project.
begin;
select pg_advisory_xact_lock(61400282);
create table if not exists public.category_revisions (
  family_id uuid not null references public.family_key_checks(family_id),
  category_id uuid not null,
  revision integer not null check (revision > 0),
  previous_revision integer generated always as (nullif(revision - 1, 0)) stored,
  operation_id uuid not null,
  actor uuid not null default auth.uid() references auth.users(id),
  version smallint not null default 1 check (version = 1),
  nonce text not null check (nonce ~ '^[A-Za-z0-9+/]{16}$'),
  ciphertext text not null check (length(ciphertext) between 24 and 65536 and ciphertext ~ '^[A-Za-z0-9+/]+={0,2}$'),
  primary key (family_id, category_id, revision),
  unique (family_id, operation_id),
  unique (family_id, nonce),
  foreign key (family_id, category_id, previous_revision)
    references public.category_revisions(family_id, category_id, revision)
);
alter table public.category_revisions enable row level security;
drop policy if exists read_category on public.category_revisions;
create policy read_category on public.category_revisions for select to authenticated
  using (family_id in (select family_id from public.family_members where user_id=(select auth.uid())));
drop policy if exists append_category on public.category_revisions;
create policy append_category on public.category_revisions for insert to authenticated
  with check (actor=(select auth.uid()) and family_id in (select family_id from public.family_members where user_id=(select auth.uid())));
revoke all on public.category_revisions from public, anon, authenticated, service_role;
grant select on public.category_revisions to authenticated;
grant insert (family_id,category_id,revision,operation_id,actor,nonce,ciphertext) on public.category_revisions to authenticated;
notify pgrst, 'reload schema';
commit;

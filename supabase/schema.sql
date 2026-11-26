-- Install as postgres in a dedicated Family Expense Tracker project.
begin;
select pg_advisory_xact_lock(61400281);

-- Do not silently cut a populated plaintext installation off from its clients.
do $$
begin
  if to_regclass('public.expenses') is not null then
    lock table public.expenses in access exclusive mode;
    if exists (select from public.expenses) then
      raise exception 'Previous expenses exist. Export and migrate on devices before switching; installation rolled back.';
    end if;
    revoke all on public.expenses from public, anon, authenticated, service_role;
  end if;
end $$;

create table if not exists public.families (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'Семья',
  created_at timestamptz not null default now()
);
create table if not exists public.family_members (
  family_id uuid not null references public.families(id),
  user_id uuid not null references auth.users(id),
  role text not null default 'member' check (role in ('member','owner')),
  primary key (family_id, user_id)
);
create unique index if not exists tracker_one_family_per_account on public.family_members(user_id);

-- A fingerprint of a random 256-bit key. Only devices receive the key itself.
create table if not exists public.family_key_checks (
  family_id uuid primary key references public.families(id),
  fingerprint text not null check (fingerprint ~ '^[0-9a-f]{64}$')
);
-- Full encrypted snapshots, including deletion markers. Concurrent children
-- compete for one revision. Divergent clients must explicitly resolve a conflict.
create table if not exists public.expense_revisions (
  family_id uuid not null references public.family_key_checks(family_id),
  expense_id uuid not null,
  revision integer not null check (revision > 0),
  previous_revision integer generated always as (nullif(revision - 1, 0)) stored,
  operation_id uuid not null,
  actor uuid not null default auth.uid() references auth.users(id),
  version smallint not null default 1 check (version = 1),
  nonce text not null check (nonce ~ '^[A-Za-z0-9+/]{16}$'),
  ciphertext text not null check (length(ciphertext) between 24 and 65536 and ciphertext ~ '^[A-Za-z0-9+/]+={0,2}$'),
  primary key (family_id, expense_id, revision),
  unique (family_id, operation_id),
  unique (family_id, nonce),
  foreign key (family_id, expense_id, previous_revision)
    references public.expense_revisions(family_id, expense_id, revision)
);
alter table public.families enable row level security;
alter table public.family_members enable row level security;
alter table public.family_key_checks enable row level security;
alter table public.expense_revisions enable row level security;
-- Replace the two old permissive policies from v1. No client can add members.
drop policy if exists "members view family" on public.families;
drop policy if exists "members view memberships" on public.family_members;
drop policy if exists my_membership on public.family_members;
create policy my_membership on public.family_members for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists my_family on public.families;
create policy my_family on public.families for select to authenticated
  using (id in (select family_id from public.family_members));
drop policy if exists read_key_check on public.family_key_checks;
create policy read_key_check on public.family_key_checks for select to authenticated
  using (family_id in (select family_id from public.family_members));
drop policy if exists initialize_key on public.family_key_checks;
create policy initialize_key on public.family_key_checks for insert to authenticated
  with check (family_id in (select family_id from public.family_members));
drop policy if exists read_revisions on public.expense_revisions;
create policy read_revisions on public.expense_revisions for select to authenticated
  using (family_id in (select family_id from public.family_members));
drop policy if exists append_revision on public.expense_revisions;
create policy append_revision on public.expense_revisions for insert to authenticated
  with check (actor = (select auth.uid()) and family_id in (select family_id from public.family_members));

revoke all on public.families, public.family_members, public.family_key_checks, public.expense_revisions
  from public, anon, authenticated, service_role;
grant usage on schema public to authenticated;
grant select on public.families, public.family_members, public.family_key_checks, public.expense_revisions to authenticated;
grant insert (family_id, fingerprint) on public.family_key_checks to authenticated;
grant insert (family_id, expense_id, revision, operation_id, actor, nonce, ciphertext) on public.expense_revisions to authenticated;
do $$ begin
  if to_regprocedure('public.is_family_member(uuid)') is not null then
    revoke all on function public.is_family_member(uuid) from public, anon, authenticated, service_role;
  end if;
end $$;
notify pgrst, 'reload schema';
commit;

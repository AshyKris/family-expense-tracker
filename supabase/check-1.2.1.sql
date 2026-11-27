-- Run after 1.2.1-categories.sql. One row, every column should be true.
select
  (select count(*) = 6 and bool_and(relrowsecurity)
   from pg_class where relnamespace = 'public'::regnamespace
   and relname in ('families','family_members','family_key_checks',
     'expense_revisions','budget_revisions','category_revisions')) as all_six_rls,
  (select count(*)=2 and count(*) filter (where cmd='SELECT' and policyname='read_category')=1
    and count(*) filter (where cmd='INSERT' and policyname='append_category')=1
    and bool_and(roles=array['authenticated']::name[])
   from pg_policies where schemaname='public' and tablename='category_revisions') as member_policies,
  not has_any_column_privilege('anon','public.category_revisions','SELECT, INSERT, UPDATE, REFERENCES')
    and not has_table_privilege('anon','public.category_revisions','DELETE, TRUNCATE, TRIGGER') as anon_blocked,
  has_table_privilege('authenticated','public.category_revisions','SELECT')
    and (select bool_and(has_column_privilege('authenticated','public.category_revisions',c,'INSERT'))
         from unnest(array['family_id','category_id','revision','operation_id','actor','nonce','ciphertext']) c)
    and not has_column_privilege('authenticated','public.category_revisions','previous_revision','INSERT')
    and not has_column_privilege('authenticated','public.category_revisions','version','INSERT')
    and not has_any_column_privilege('authenticated','public.category_revisions','UPDATE')
    and not has_table_privilege('authenticated','public.category_revisions','DELETE, TRUNCATE, TRIGGER')
    as member_read_and_append_only;

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

test('budget migration preserves v1, is repeatable, enforces roles, family isolation and append-only versions',async t=>{
  const db=new PGlite();t.after(()=>db.close());
  const sql=await readFile('supabase/schema.sql','utf8');
  const migration=await readFile('supabase/migrations/1.2.0-budget.sql','utf8');
  await db.exec("create role anon; create role authenticated; create role service_role; create schema auth; create table auth.users(id uuid primary key); create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$; grant usage on schema auth to authenticated;");
  await db.exec(sql);
  const [user,partner,stranger,family,budget]=Array.from({length:5},()=>crypto.randomUUID());
  const query=(s,params=[])=>db.query(s,params);
  for(const uid of [user,partner,stranger])await query('insert into auth.users values($1)',[uid]);
  await query('insert into families(id) values($1)',[family]);
  await query('insert into family_members(family_id,user_id) values($1,$2),($1,$3)',[family,user,partner]);
  await query('insert into family_key_checks values($1,$2)',[family,'a'.repeat(64)]);
  async function login(uid){await db.exec('reset role;set role authenticated');await query("select set_config('test.uid',$1,false)",[uid])}
  async function append(table,id,n,actor){
    return query('insert into '+table+'_revisions(family_id,'+table+'_id,revision,operation_id,actor,nonce,ciphertext) values($1,$2,$3,$4,$5,$6,$7)',
      [family,id,n,crypto.randomUUID(),actor,crypto.randomUUID().replaceAll('-','').slice(0,16),'A'.repeat(24)]);
  }
  await login(user);await append('expense',budget,1,user);
  await db.exec('reset role');await db.exec(migration);await db.exec(migration);
  await login(user);assert.equal((await query('select * from expense_revisions')).rows.length,1);
  await append('budget',budget,1,user);await login(partner);await append('budget',budget,2,partner);
  assert.equal((await query('select * from budget_revisions')).rows.length,2);
  await assert.rejects(()=>append('budget',budget,2,partner),{code:'23505'});
  await assert.rejects(()=>append('budget',budget,4,partner),{code:'23503'});
  await assert.rejects(()=>append('budget',budget,3,user),{code:'42501'});
  await assert.rejects(()=>query('delete from budget_revisions'),{code:'42501'});
  await login(stranger);assert.equal((await query('select * from budget_revisions')).rows.length,0);
  await assert.rejects(()=>append('budget',budget,3,stranger),{code:'42501'});
  await db.exec('reset role');
  const categories=await readFile('supabase/migrations/1.2.1-categories.sql','utf8');
  await db.exec(categories);await db.exec(categories);
  const checks=await query(await readFile('supabase/check-1.2.1.sql','utf8'));
  assert.ok(Object.values(checks.rows[0]).every(x=>x===true));
  await login(user);await append('category',budget,1,user);
  await login(partner);await append('category',budget,2,partner);
  assert.equal((await query('select * from category_revisions')).rows.length,2);
  assert.equal((await query('select * from expense_revisions')).rows.length,1);
  await assert.rejects(()=>append('category',budget,3,user),{code:'42501'});
  await assert.rejects(()=>append('category',budget,2,partner),{code:'23505'});
  await assert.rejects(()=>append('category',budget,4,partner),{code:'23503'});
  for(const statement of ['delete from category_revisions','update category_revisions set nonce=nonce'])
    await assert.rejects(()=>query(statement),{code:'42501'});
  await login(stranger);assert.equal((await query('select * from category_revisions')).rows.length,0);
  await assert.rejects(()=>append('category',budget,3,stranger),{code:'42501'});
  await db.exec('reset role');
  const icons=await readFile('supabase/migrations/1.2.2-icons.sql','utf8');
  await db.exec(icons);await db.exec(icons);
  const iconChecks=await query(await readFile('supabase/check-1.2.2.sql','utf8'));
  assert.ok(Object.values(iconChecks.rows[0]).every(x=>x===true));
  await login(user);await append('icon',budget,1,user);
  await login(partner);await append('icon',budget,2,partner);
  assert.equal((await query('select * from icon_revisions')).rows.length,2);
  assert.equal((await query('select * from expense_revisions')).rows.length,1);
  await assert.rejects(()=>append('icon',budget,3,user),{code:'42501'});
  await assert.rejects(()=>append('icon',budget,2,partner),{code:'23505'});
  await assert.rejects(()=>append('icon',budget,4,partner),{code:'23503'});
  for(const statement of ['delete from icon_revisions','update icon_revisions set nonce=nonce'])
    await assert.rejects(()=>query(statement),{code:'42501'});
  await login(stranger);assert.equal((await query('select * from icon_revisions')).rows.length,0);
  await assert.rejects(()=>append('icon',budget,3,stranger),{code:'42501'});
  await db.exec('reset role;set role anon');
  for(const table of ['families','family_members','family_key_checks','expense_revisions','budget_revisions','category_revisions','icon_revisions'])
    await assert.rejects(()=>query('select * from '+table),{code:'42501'});
});

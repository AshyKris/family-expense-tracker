import test from 'node:test';
import assert from 'node:assert/strict';
import {newKey,unlock,seal,open,makeVault} from '../src/vault.js';
import {budgetId,budgetProgress,cents,previousMonth} from '../src/editorial.js';

function transport(){
  const tables=new Map();
  const api={tables,from(table){
    if(!tables.has(table))tables.set(table,[]);
    const rows=tables.get(table),filters={};
    const id=table==='budget_revisions'?'budget_id':'expense_id';
    return {select(){return this},eq(k,v){filters[k]=v;return this},order(){return this},
      async range(){await api.pause;return {data:rows.filter(r=>r.family_id===filters.family_id)}},
      maybeSingle(){return {data:rows.find(row=>Object.entries(filters).every(([k,v])=>row[k]===v))}},
      insert(row){
        if(api.fail)throw Error('timeout');
        if(rows.some(r=>r[id]===row[id] && r.revision===row.revision))return {error:{code:'23505'}};
        rows.push(row);
        if(api.lost){api.lost=false;throw Error('lost ACK')}return {};
      }};
  }};return api;
}
async function setup(kind){
  const disk=new Map();
  globalThis.localStorage={getItem:k=>disk.get(k)||null,setItem:(k,v)=>disk.set(k,v)};
  const api=transport(),keys=await unlock(newKey()),{key}=keys,device=user=>makeVault(api,user,'family',keys,kind);
  return {disk,api,key,device,a:await device('a'),b:await device('b')};
}
test('money parsing, boundaries, previous month and independent month identities',async()=>{
  for(const input of ['0','-1','Infinity','2.222','1e4',''])assert.throws(()=>cents(input));
  assert.equal(cents('5000,09'),500009);assert.equal(cents('10.10'),1010);
  assert.equal(previousMonth('2026-01'),'2025-12');
  assert.notEqual(await budgetId('family','2026-01'),await budgetId('family','2026-02'));
  assert.equal(budgetProgress(0,null),null);
  for(const [spent,band] of [[0,0],[50,1],[75,2],[90,3],[100,3],[120,4]]){
    assert.deepEqual(budgetProgress(spent,100),{percent:spent,width:Math.min(100,spent),balance:100-spent,band});
  }
});
test('offline restart, slow pull, simultaneous adds, timeout and lost ACK',async()=>{
  const {a,b,api,device,disk}=await setup('expense');
  let release;
  api.pause=new Promise(r=>release=r);
  const pull=a.sync();
  await a.enqueue({id:'one',note:'private-content'},null);
  await b.enqueue({id:'two',note:'second'},null);
  release();await pull;
  api.fail=true;await assert.rejects(()=>b.sync());assert.equal(b.pending(),1);
  const reopened=await device('b');
  api.fail=false;api.lost=true;await assert.rejects(()=>reopened.sync());
  const oldEnvelope=api.tables.get('expense_revisions')[1];
  await reopened.sync();await a.sync();assert.equal(reopened.pending(),0);
  assert.equal(api.tables.get('expense_revisions').length,2);
  assert.ok(a.rows().some(x=>x._operation===oldEnvelope.operation_id));
  assert.ok(!JSON.stringify([...disk.values()]).includes('private-content'));
  assert.ok(!JSON.stringify([...api.tables.values()]).includes('private-content'));
});
for(const deletion of [false,true])test('offline edit branch survives competing '+(deletion?'delete':'edit'),async()=>{
  const {a,b}=await setup('expense');
  await a.enqueue({id:'x',note:'first'},null);await a.sync();await b.sync();
  const head=b.rows()[0]._operation;
  await a.enqueue({id:'x',note:'remote'},head);await a.sync();
  await b.enqueue({id:'x',note:'step one'},head);
  await b.enqueue({id:'x',note:'local final',deleted_at:deletion?'now':null},b.rows()[0]._operation);
  await assert.rejects(()=>b.sync(),/Конфликт/);await b.sync();await a.sync();
  assert.equal(a.rows().length,2);assert.ok(a.rows().some(r=>r.note==='remote'));
  assert.ok(a.rows().some(r=>r.note.includes('local final')&&!r.deleted_at));
});
test('encrypted monthly conflict, reopen, explicit resolution and removal',async()=>{
  const {a,b,device,api}=await setup('budget'),id=await budgetId('family','2026-11');
  await a.enqueue({id,month:'2026-11',amount_cents:42123},null);
  await b.enqueue({id,month:'2026-11',amount_cents:88899},null);
  await a.sync();await assert.rejects(()=>b.sync(),/Конфликт/);
  const resumed=await device('b');assert.equal(resumed.conflicts()[id].amount_cents,88899);
  await resumed.resolve(resumed.conflicts()[id],resumed.rows()[0]._operation);
  await resumed.sync();await a.sync();assert.equal(a.rows()[0].amount_cents,88899);
  await a.resolve({...a.rows()[0],amount_cents:null},a.rows()[0]._operation);
  await a.sync();await b.sync();assert.equal(b.rows()[0].amount_cents,null);
  assert.equal(api.tables.size,1);assert.ok(!JSON.stringify([...api.tables.values()]).includes('amount_cents'));
});
test('opens a v1 cache and submits original pending envelope unchanged',async()=>{
  const {key,device,disk,api}=await setup('expense');
  const slot='family-vault-v1:family:a',value={id:crypto.randomUUID(),note:'legacy'};
  const box={family_id:'family',expense_id:value.id,actor:'a',revision:1,operation_id:crypto.randomUUID()};
  Object.assign(box,await seal(key,value,['expense',1,'family',value.id,1,box.operation_id,'a']));
  disk.set(slot,JSON.stringify(await seal(key,{heads:{},queue:[{box,value}]},['cache',slot])));
  const reopened=await device('a');assert.equal(reopened.rows()[0].id,value.id);
  await reopened.sync();assert.deepEqual(api.tables.get('expense_revisions')[0],box);
  const archive=await reopened.archive({expenses:[value]});
  assert.deepEqual(await reopened.readArchive(archive),{expenses:[value]});
  const other=await unlock(newKey());
  await assert.rejects(()=>makeVault(api,'a','family',other),{name:'OperationError'});
});

test('identical 96-bit IV in two tables uses independent keys; budget retries replay original envelope',async t=>{
  const {api}=await setup('expense');
  const secret=newKey(), first=await unlock(secret), second=await unlock(secret);
  const purchase=await makeVault(api,'a','family',first);
  const limit=await makeVault(api,'a','family',first,'budget');
  const peer=await makeVault(api,'b','family',second,'budget');
  const value={id:crypto.randomUUID(),amount_cents:3402};
  // Force the cross-table collision in this isolated test only.
  const random=t.mock.method(crypto,'getRandomValues',iv=>iv.fill(19));
  try {await purchase.enqueue(value,null);await limit.enqueue(value,null)} finally {random.mock.restore()}
  await purchase.sync();api.lost=true;await assert.rejects(()=>limit.sync());
  const row=api.tables.get('budget_revisions')[0],expense=api.tables.get('expense_revisions')[0];
  assert.equal(Buffer.from(row.nonce,'base64').length,12);
  assert.equal(row.nonce,expense.nonce);
  // Exclude GCM tags: different AAD alone cannot change the encrypted message.
  const message=box=>Buffer.from(box.ciphertext,'base64').subarray(0,-16);
  assert.notDeepEqual(message(row),message(expense));
  const context=['budget',1,'family',value.id,row.revision,row.operation_id,'a'];
  await assert.rejects(()=>open(first.key,row,context),{name:'OperationError'});
  const original={...row};
  await limit.sync();assert.equal(limit.pending(),0);
  assert.deepEqual(api.tables.get('budget_revisions'),[original]);
  await peer.sync();assert.equal(peer.rows()[0].amount_cents,3402);
  const wrongFamily=await makeVault(api,'b','another-family',second,'budget');
  assert.deepEqual(wrongFamily.rows(),[]);
});

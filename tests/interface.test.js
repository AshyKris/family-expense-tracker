import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {build} from 'esbuild';
import {localDay,previousMonth} from '../src/editorial.js';

// Execute the actual UI bundle against a disposable DOM; no desktop browser,
// network, Supabase session, or real device storage is involved.
test('entry, duplicate submit, editing, date filters, budgets, charts and themes',async t=>{
  const bundle=await build({entryPoints:['src/main.js'],bundle:true,format:'iife',write:false,
    loader:{'.css':'empty'},define:{'import.meta.env':'{}'}});
  const dom=new JSDOM('<main id="app"></main>',{url:'https://example.test/family-expense-tracker/',runScripts:'outside-only'});
  t.after(()=>dom.window.close());
  const w=dom.window,document=w.document,alerts=[];
  Object.assign(w,{TextEncoder,TextDecoder,fetch,Headers,Response,Request});
  Object.defineProperty(w,'crypto',{value:crypto});
  w.confirm=()=>true;w.alert=message=>alerts.push(message);
  const dialogs=w.HTMLDialogElement.prototype;
  dialogs.showModal=function(){this.setAttribute('open','')};
  dialogs.close=function(){this.removeAttribute('open');this.dispatchEvent(new w.Event('close'))};
  Object.defineProperty(w.HTMLElement.prototype,'inert',{
    get(){return this.hasAttribute('inert')},set(value){this.toggleAttribute('inert',value)}});
  w.eval(bundle.outputFiles[0].text);
  const $=s=>document.querySelector(s),all=s=>[...document.querySelectorAll(s)];
  const click=s=>$(s).click(),tab=name=>click('[data-tab="'+name+'"]');
  const event=(el,type)=>el.dispatchEvent(new w.Event(type,{bubbles:true,cancelable:true}));
  const set=(s,value,type='input')=>{const el=$(s);el.value=value;event(el,type)};
  const wait=async predicate=>{for(let i=0;i<60&&!predicate();i++)await new Promise(r=>setTimeout(r,5));assert.ok(predicate())};
  const month=localDay().slice(0,7);
  assert.equal(all('[name=recipient]').length,4);assert.equal(all('[name=category]').length,8);
  assert.equal($('#sync-panel').inert,true);click('#indicator');assert.equal($('#sync-panel').inert,false);
  click('#indicator');set('#range','75');assert.equal($('#amount').value,'75');
  set('#amount','175,45');assert.equal($('#range').value,'150');
  click('[name=category][value="Кот"]');click('[name=recipient][value="Моди"]');set('#note','Vet');
  event($('#expense-form'),'submit');event($('#expense-form'),'submit');
  await wait(()=>JSON.parse(w.localStorage.getItem('family-expenses-local-v1')||'[]').length===1);
  await new Promise(r=>setTimeout(r,0));
  tab('history');assert.equal(all('.entry').length,1);assert.match($('.entry').textContent,/Madi/);
  set('#fp','Christian');assert.equal(all('.entry').length,0);click('#reset');
  set('#from','2100-01-01');assert.equal(all('.entry').length,0);click('#reset');
  click('[data-edit]');assert.equal($('#amount').value,'175.45');
  set('#amount','180.12');event($('#expense-form'),'submit');await wait(()=>$('#amount').value==='');
  tab('stats');assert.equal(all('.chartrow').length,8);
  assert.deepEqual(all('.legend li span').map(x=>x.textContent),['Together','Madi','Kristian','Rustik']);
  assert.match($('.donut-label').textContent,/180,12/);
  click('[data-budget]');set('#bm',previousMonth(month),'change');set('#ba','200');event($('dialog form'),'submit');await wait(()=>!$('dialog'));
  click('[data-budget]');click('#carry');assert.equal($('#ba').value,'200');
  event($('dialog form'),'submit');await wait(()=>!$('dialog'));assert.match($('.track i').style.width,/90/);
  tab('more');for(const theme of ['dark','light','system']){click('[data-theme-option="'+theme+'"]');assert.equal(w.localStorage.getItem('tracker-theme'),theme)}
  assert.match($('#updates').textContent,/1\.2\.4/);
  tab('history');click('[data-del]');await wait(()=>all('.entry').length===0);
  tab('stats');assert.equal($('.track i').style.width,'0%');
  click('[data-budget]');click('#clear-limit');await wait(()=>!$('dialog'));assert.equal($('.track'),null);
  assert.deepEqual(alerts,[]);
});

test('category creation keeps draft, deletion preserves expense totals, manual reassignment clears the group',async t=>{
  const bundle=await build({entryPoints:['src/main.js'],bundle:true,format:'iife',write:false,loader:{'.css':'empty'},define:{'import.meta.env':'{}'}});
  const dom=new JSDOM('<main id="app"></main>',{url:'https://example.test',runScripts:'outside-only'});t.after(()=>dom.window.close());
  const w=dom.window,d=w.document;Object.assign(w,{TextEncoder,TextDecoder,fetch,Request,Response,Headers});
  Object.defineProperty(w,'crypto',{value:crypto});
  const confirmations=[],alerts=[];w.confirm=s=>{confirmations.push(s);return true};w.alert=s=>alerts.push(s);
  w.HTMLDialogElement.prototype.showModal=function(){this.setAttribute('open','')};
  w.HTMLDialogElement.prototype.close=function(){this.onclose?.()};
  w.eval(bundle.outputFiles[0].text);
  const $=s=>d.querySelector(s), click=s=>$(s).click(),tab=name=>click('[data-tab="'+name+'"]');
  const event=(el,type)=>el.dispatchEvent(new w.Event(type,{bubbles:true,cancelable:true}));
  const fill=(s,v)=>{$(s).value=v;event($(s),'input')};
  const wait=async fn=>{for(let i=0;i<80&&!fn();i++)await new Promise(r=>setTimeout(r,5));assert.ok(fn())};
  fill('#amount','12,35');fill('#note','Draft');tab('more');tab('add');assert.equal($('#note').value,'Draft');
  click('.wheel-heading button');click('[data-new-category]');assert.equal(d.querySelectorAll('[data-icon]').length,32);
  click('[data-icon="plane"]');
  fill('#category-name',' <Family> ');click('.swatches label:nth-child(4) input');event($('.category-editor'),'submit');
  await wait(()=>!$('dialog'));
  const id=$('[name=category]:checked').value;assert.equal($('#amount').value,'12,35');
  assert.equal($('#category-choices').textContent.includes('<Family>'),true);
  event($('#expense-form'),'submit');await wait(()=>$('#amount').value==='');
  tab('history');assert.equal($('#feedback').textContent,'');fill('#fc',id);assert.match($('.entry').textContent,/<Family>/);
  tab('more');click('#categories');click('[data-rename="'+id+'"]');fill('#category-name','Longer name');event($('.category-editor'),'submit');await wait(()=>!$('dialog'));
  const snapshot=()=>JSON.parse(w.localStorage.getItem('family-expenses-local-v1'));
  const before=snapshot();assert.equal(JSON.parse(w.localStorage.getItem('tracker-local-icons')).find(x=>x.category===id).icon,'plane');
  click('[data-rename="Транспорт"]');click('[data-icon="bike"]');event($('.category-editor'),'submit');await wait(()=>!$('dialog'));
  assert.equal(JSON.parse(w.localStorage.getItem('tracker-local-icons')).find(x=>x.category==='Транспорт').icon,'bike');assert.deepEqual(snapshot(),before);
  click('[data-drop]');await wait(()=>!$('[data-drop]'));
  assert.match(confirmations.at(-1),/Longer name.*1/);assert.deepEqual(snapshot(),before);
  tab('stats');assert.match($('.total strong').textContent,/12,35/);assert.match($('#panel').textContent,/Без категории/);
  click('[data-length="12"]');assert.equal(d.querySelectorAll('.trend-point').length,12);
  tab('history');fill('#fc','uncategorized');assert.match($('.entry').textContent,/Без категории/);
  click('[data-edit]');click('[name=category][value="Кот"]');event($('#expense-form'),'submit');await wait(()=>$('#amount').value==='');
  tab('stats');assert.doesNotMatch($('#panel').textContent,/Без категории/);assert.equal(snapshot()[0].id,before[0].id);
  assert.match($('.total strong').textContent,/12,35/);
  tab('history');fill('#from','2100-01-01');assert.match($('#rows').textContent,/За выбранный период нет расходов/);
  // Re-import older active metadata alongside a tombstone and a late expense.
  tab('more');const late=crypto.randomUUID();
  const tsv=['id\tamount_eur\tcategory\trecipient\tdate\tnote\trecord_type\tname\tcolor\tdeleted',
    [id,'','','','','','category','Old name','#91AF80','false'].join('\t'),
    [late,'1.23',id,'Together',localDay(),'late','expense'].join('\t')].join('\n');
  Object.defineProperty($('#import'),'files',{value:[{text:async()=>tsv}]});
  event($('#import'),'change');await wait(()=>snapshot().length===2);
  tab('history');fill('#fc','uncategorized');assert.equal(d.querySelectorAll('.entry').length,1);
  assert.match($('.entry').textContent,/late/);assert.equal(snapshot().find(x=>x.id===late).category,id);
});

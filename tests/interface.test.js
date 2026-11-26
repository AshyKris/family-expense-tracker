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
  assert.match($('#updates').textContent,/1\.2\.0/);
  tab('history');click('[data-del]');await wait(()=>all('.entry').length===0);
  tab('stats');assert.equal($('.track i').style.width,'0%');
  click('[data-budget]');click('#clear-limit');await wait(()=>!$('dialog'));assert.equal($('.track'),null);
  assert.deepEqual(alerts,[]);
});

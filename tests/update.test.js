import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {JSDOM} from 'jsdom';

test('install caches the versioned shell, survives offline, changes controller only on request',async()=>{
  const scope='https://example.test/family-expense-tracker/', callbacks={},storage=new Map();
  let activations=0,claims=0,claimedUrl;
  const resources=Object.fromEntries(['./','./index.html','./icon.svg','./manifest.webmanifest','./assets/app.js'].map(u=>[u,'sha256-'+Buffer.alloc(32).toString('base64')]));
  const code=(await readFile('public/sw.js','utf8')).replace('/* bundle resources */ {}',JSON.stringify(resources));
  const cache={async addAll(requests){for(const req of requests){assert.ok(req.url.startsWith(scope));assert.ok(req.integrity);storage.set(req.url,req.url)}},
    match:req=>storage.get(req.url||req)};
  const retained='unrelated-site-assets',old='family-expenses:/family-expense-tracker/:v1';
  const removed=[];
  vm.runInNewContext(code,{URL,Request,caches:{open:async()=>cache,keys:async()=>[old,retained],delete:async k=>removed.push(k)},
    self:{registration:{scope},clients:{claim:async()=>claims++},skipWaiting:async()=>activations++,addEventListener:(k,cb)=>callbacks[k]=cb},
    fetch:async()=>{throw Error('offline')}});
  async function dispatch(type,props={}){let task;callbacks[type]({...props,waitUntil:p=>task=p,respondWith:p=>task=p});return task}
  await dispatch('install');assert.equal(activations,0);
  assert.equal(await dispatch('fetch',{request:{method:'GET',url:scope,mode:'navigate'}}),scope+'index.html');
  assert.equal(await dispatch('fetch',{request:{method:'GET',url:scope+'assets/app.js'}}),scope+'assets/app.js');
  await dispatch('message',{data:{type:'ACTIVATE_UPDATE'}});assert.equal(activations,1);
  await dispatch('activate');assert.equal(claims,1);assert.deepEqual(removed,[old]);
  assert.equal(await dispatch('fetch',{request:{method:'GET',url:'https://project.supabase.co/rest/v1/'}}),undefined);
  const manifest=JSON.parse(await readFile('public/manifest.webmanifest','utf8'));
  for(const field of ['id','scope','start_url'])assert.equal(new URL(manifest[field],scope).href,scope);
});
test('waiting update requires an explicit tap and refuses a dirty editor',async t=>{
  const dom=new JSDOM('<body></body>',{url:'https://example.test/'});t.after(()=>dom.window.close());
  let can=false,activation=0,reloaded=0,warnings=0,change;
  const reg={waiting:{postMessage:()=>activation++},addEventListener(){},update:async()=>{}};
  const navigator={serviceWorker:{controller:{},register:async()=>reg,addEventListener:(type,callback)=>{if(type==='controllerchange')change=callback}}};
  const code=(await readFile('src/updates.js','utf8')).replaceAll('export async function','async function').replaceAll('import.meta.env.PROD','true');
  const context={document:dom.window.document,navigator,location:{reload:()=>reloaded++},alert:()=>warnings++};
  vm.runInNewContext(code,context);
  await context.setupUpdates(()=>can,()=>{});
  change();assert.equal(reloaded,0);
  dom.window.document.querySelector('button').click();assert.equal(warnings,1);assert.equal(activation,0);
  can=true;dom.window.document.querySelector('button').click();assert.equal(activation,1);
  change();assert.equal(reloaded,1);
});

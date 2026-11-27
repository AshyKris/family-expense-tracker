import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import {newKey,unlock} from '../src/vault.js';
import {registerDevice,wrapDevice,unwrapDevice,saveDeviceBox,readDeviceBox,removeDeviceBox,platformReady} from '../src/biometric.js';

globalThis.location={origin:'https://unit.example'};
function authenticator(){
  const id=crypto.getRandomValues(new Uint8Array(24)),result=crypto.getRandomValues(new Uint8Array(32));
  const seen=[];
  return {seen,async create({publicKey:p}){
    assert.equal(p.authenticatorSelection.userVerification,'required');assert.equal(p.authenticatorSelection.authenticatorAttachment,'platform');
    seen.push(Buffer.from(p.challenge).toString('hex'));
    return {rawId:id,authenticatorAttachment:'platform',getClientExtensionResults:()=>({prf:{enabled:!this.unsupported}})};
  },async get({publicKey:p}){
    if(this.cancel)throw new DOMException('Cancelled','NotAllowedError');
    assert.equal(p.userVerification,'required');assert.deepEqual(new Uint8Array(p.allowCredentials[0].id),id);
    seen.push(Buffer.from(p.challenge).toString('hex'));
    const flags=new Uint8Array(37);flags[32]=this.unverified?1:5;
    return {rawId:id,authenticatorAttachment:'platform',response:{authenticatorData:flags,
      clientDataJSON:new TextEncoder().encode(JSON.stringify({type:'webauthn.get',origin:location.origin,challenge:Buffer.from(p.challenge).toString('base64url')}))},
      getClientExtensionResults:()=>({prf:this.noResult?{}:{results:{first:result}}})};
  }};
}
test('device-only envelope persists across reload, offline unlock and disabling preserves other state',async()=>{
  const family=crypto.randomUUID(),user=crypto.randomUUID(),secret=newKey(),auth=authenticator();
  const settings=await registerDevice(family,user,auth),box=await wrapDevice(settings,secret,auth);
  assert.ok(!JSON.stringify(box).includes(secret));assert.deepEqual(Object.keys(box).sort(),['ciphertext','credential','family','nonce','salt','user','version'].sort());
  await saveDeviceBox(box);assert.equal(await readDeviceBox(family,'other'),undefined);
  const saved=await readDeviceBox(family,user),clear=await unwrapDevice(saved,family,user,auth);
  assert.equal((await unlock(clear)).fingerprint,(await unlock(secret)).fingerprint);
  assert.equal(new Set(auth.seen).size,auth.seen.length);
  await assert.rejects(()=>unwrapDevice(saved,'other',user,auth));await assert.rejects(()=>unwrapDevice(saved,family,'other',auth));
  await assert.rejects(()=>unwrapDevice({...saved,nonce:Buffer.alloc(12,29).toString('base64')},family,user,auth));
  await assert.rejects(()=>unwrapDevice({...saved,ciphertext:'AAAA'},family,user,auth));
  auth.cancel=true;await assert.rejects(()=>unwrapDevice(saved,family,user,auth),{name:'NotAllowedError'});
  assert.deepEqual(await readDeviceBox(family,user),box);
  const other={...box,user:'second'};await saveDeviceBox(other);
  await removeDeviceBox(family,user);assert.equal(await readDeviceBox(family,user),undefined);assert.deepEqual(await readDeviceBox(family,'second'),other);
});
test('a platform checkbox, an empty PRF result, or an unverified assertion cannot enable biometric access',async()=>{
  const auth=authenticator();auth.unsupported=true;
  await assert.rejects(()=>registerDevice('f','u',auth),/PRF/);auth.unsupported=false;
  const settings=await registerDevice('f','u',auth);auth.noResult=true;
  await assert.rejects(()=>wrapDevice(settings,newKey(),auth),/PRF/);
  auth.noResult=false;auth.unverified=true;
  await assert.rejects(()=>wrapDevice(settings,newKey(),auth),/PRF/);assert.equal(await readDeviceBox('f','u'),undefined);
  assert.equal(await platformReady(),false);
});

test('installed app flow with simulated PRF: enrollment, offline reopen, cancellation, manual fallback, disable and logout',async t=>{
  const {JSDOM,VirtualConsole}=await import('jsdom'),{build}=await import('esbuild');
  const {outputFiles}=await build({entryPoints:['src/main.js'],bundle:true,format:'iife',write:false,loader:{'.css':'empty'},
    define:{'import.meta.env':JSON.stringify({VITE_SUPABASE_URL:'https://unit.supabase.co',VITE_SUPABASE_ANON_KEY:'public-test'})},
    plugins:[{name:'offline-test-auth',setup(b){
      b.onResolve({filter:/^@supabase\/supabase-js$/},()=>({path:'fixture',namespace:'offline'}));
      b.onLoad({filter:/.*/,namespace:'offline'},()=>({contents:'export const createClient=()=>({auth:{signOut:async()=>({})},from(){throw Error("Unexpected network call")}})'}));
    }}]});
  const family=crypto.randomUUID(),user=crypto.randomUUID(),secret=newKey(),fp=(await unlock(secret)).fingerprint,auth=authenticator();
  const disk=new Map([['tracker-last-unlocked',JSON.stringify({family,user,fingerprint:fp})]]);
  const wait=async f=>{for(let i=0;i<150&&!await f();i++)await new Promise(r=>setTimeout(r,5));assert.ok(await f())};
  function launch(){
    const virtualConsole=new VirtualConsole();
    virtualConsole.on('jsdomError',err=>{if(!err.message.startsWith('Not implemented: navigation'))throw err});
    const dom=new JSDOM('<main id="app"></main>',{url:location.origin,runScripts:'outside-only',virtualConsole});t.after(()=>dom.window.close());
    const w=dom.window,d=w.document,alerts=[];
    Object.assign(w,{TextEncoder,TextDecoder,Uint8Array,ArrayBuffer,fetch,Request,Response,Headers,indexedDB,isSecureContext:true});
    Object.defineProperty(w,'crypto',{value:crypto});
    w.PublicKeyCredential={isUserVerifyingPlatformAuthenticatorAvailable:async()=>true};
    Object.defineProperties(w.navigator,{onLine:{value:false},credentials:{value:auth},locks:{value:{request:(k,o,work)=>{void work({})}}}});
    Object.defineProperty(w,'localStorage',{value:{getItem:k=>disk.get(k)||null,setItem:(k,v)=>disk.set(k,String(v)),removeItem:k=>disk.delete(k)}});
    w.confirm=()=>true;w.alert=m=>alerts.push(m);
    w.HTMLDialogElement.prototype.showModal=function(){this.setAttribute('open','')};
    w.HTMLDialogElement.prototype.close=function(){this.onclose?.()};
    w.eval(outputFiles[0].text);
    const $=s=>d.querySelector(s),click=s=>$(s).click();
    return {w,$,click,alerts,manual:async()=>{if($('#manual-secret'))click('#manual-secret');$('#secret').value=secret;$('#unlock').dispatchEvent(new w.Event('submit',{cancelable:true}));await wait(()=>$('#expense-form'))}};
  }
  const first=launch();await wait(()=>first.$('#unlock'));await first.manual();
  first.$('#amount').value='1.11';first.$('#expense-form').dispatchEvent(new first.w.Event('submit',{cancelable:true}));
  await wait(()=>first.$('#amount').value==='');
  first.click('[data-tab=more]');first.click('#biometric');await wait(()=>first.$('#verify-device'));first.click('#verify-device');
  await wait(()=>first.$('#biometric')?.getAttribute('aria-checked')==='true');
  const slot='family-vault-v1:'+family+':'+user,queue=disk.get(slot);assert.ok(queue);assert.ok(!queue.includes('amount_cents'));
  first.w.dispatchEvent(new first.w.Event('pagehide'));assert.equal(first.$('#app').textContent,'');
  const second=launch();await wait(()=>second.$('#open-device'));auth.cancel=true;second.click('#open-device');await wait(()=>second.alerts.length);
  assert.equal(second.$('#expense-form'),null);auth.cancel=false;second.click('#open-device');await wait(()=>second.$('#expense-form'));
  second.click('[data-tab=history]');assert.match(second.$('.entry').textContent,/1,11/);
  second.click('[data-tab=more]');second.click('#biometric');await wait(async()=>!await readDeviceBox(family,user));
  assert.equal(disk.get(slot),queue);second.w.dispatchEvent(new second.w.Event('pagehide'));
  const third=launch();await wait(()=>third.$('#unlock'));assert.equal(third.$('#open-device'),null);await third.manual();
  third.click('[data-tab=more]');third.click('#biometric');await wait(()=>third.$('#verify-device'));third.click('#verify-device');
  await wait(()=>third.$('#biometric')?.getAttribute('aria-checked')==='true');
  third.w.dispatchEvent(new third.w.Event('pagehide'));const last=launch();await wait(()=>last.$('#open-device'));
  await last.manual();last.click('[data-tab=more]');last.click('#signout');
  await wait(()=>!disk.has('tracker-last-unlocked'));assert.equal(await readDeviceBox(family,user),undefined);assert.equal(disk.get(slot),queue);
});

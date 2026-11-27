import {open,seal} from './vault.js';

const text=new TextEncoder();
const random=()=>crypto.getRandomValues(new Uint8Array(32));
const encode=b=>btoa(String.fromCharCode(...new Uint8Array(b)));
const decode=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const binding=(family,user)=>JSON.stringify([family,user]);
const context=box=>['family-expense-tracker/biometric-wrap/v1',box.family,box.user,box.credential,box.salt];
const unavailable=()=>Error('Защищённая разблокировка PRF недоступна. Используйте семейный ключ.');

export async function platformReady() {
  try {
    const capabilities=await globalThis.PublicKeyCredential?.getClientCapabilities?.();
    if(capabilities?.['extension:prf']===false)return false;
    return !!(globalThis.isSecureContext && globalThis.indexedDB && navigator.credentials &&
      await globalThis.PublicKeyCredential?.isUserVerifyingPlatformAuthenticatorAvailable?.());
  } catch {return false}
}
function storeBox(family,user,action,box) {
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open('family-expense-device-access',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('containers');
    request.onerror=()=>reject(request.error);
    request.onsuccess=()=>{
      const db=request.result;
      db.onversionchange=()=>db.close();
      const tx=db.transaction('containers',action==='get'?'readonly':'readwrite');
      const store=tx.objectStore('containers'), id=binding(family,user);
      const result=action==='put'?store.put(box,id):action==='delete'?store.delete(id):store.get(id);
      tx.oncomplete=()=>{db.close();resolve(result.result)};
      tx.onabort=()=>{db.close();reject(tx.error||Error('Не удалось сохранить настройку этого устройства.'))};
    };
  });
}
export const readDeviceBox=(family,user)=>storeBox(family,user,'get');
export const saveDeviceBox=box=>storeBox(box.family,box.user,'put',box);
export const removeDeviceBox=(family,user)=>storeBox(family,user,'delete');

// Registration alone never enables unlock. An actual user-verified assertion
// and 32 bytes of PRF output must succeed before the container can be saved.
export async function registerDevice(family,user,credentials=navigator.credentials) {
  const salt=random();
  const credential=await credentials.create({publicKey:{
    challenge:random(),rp:{name:'Семейные расходы'},
    user:{id:random(),name:'Семейные расходы',displayName:'Семейные расходы'},
    pubKeyCredParams:[{type:'public-key',alg:-7},{type:'public-key',alg:-257}],
    authenticatorSelection:{authenticatorAttachment:'platform',residentKey:'required',userVerification:'required'},
    attestation:'none',extensions:{prf:{}}
  }});
  if (!credential || credential.authenticatorAttachment==='cross-platform' || !credential.getClientExtensionResults().prf?.enabled) throw unavailable();
  return {version:1,family,user,credential:encode(credential.rawId),salt:encode(salt)};
}
async function wrappingKey(box,family,user,credentials) {
  if(box?.version!==1 || box.family!==family || box.user!==user || decode(box.salt).length!==32) throw unavailable();
  const challenge=random(), salt=decode(box.salt);
  const assertion=await credentials.get({publicKey:{challenge,userVerification:'required',
    allowCredentials:[{type:'public-key',id:decode(box.credential),transports:['internal']}],
    extensions:{prf:{eval:{first:salt}}}
  }});
  if(!assertion || assertion.authenticatorAttachment==='cross-platform' || encode(assertion.rawId)!==box.credential) throw unavailable();
  const response=assertion.response;
  const client=JSON.parse(new TextDecoder().decode(response.clientDataJSON));
  const expected=encode(challenge).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
  const flags=new Uint8Array(response.authenticatorData)[32];
  if(client.type!=='webauthn.get' || client.origin!==location.origin || client.crossOrigin || client.challenge!==expected || (flags&5)!==5) throw unavailable();
  const bytes=assertion.getClientExtensionResults().prf?.results?.first;
  if(bytes?.byteLength!==32) throw unavailable();
  const material=await crypto.subtle.importKey('raw',bytes,'HKDF',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt,info:text.encode(JSON.stringify(context(box)))},
    material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
export async function wrapDevice(box,secret,credentials=navigator.credentials) {
  const key=await wrappingKey(box,box.family,box.user,credentials);
  return {...box,...await seal(key,secret,context(box))};
}
export async function unwrapDevice(box,family,user,credentials=navigator.credentials) {
  const key=await wrappingKey(box,family,user,credentials);
  return open(key,box,context(box));
}

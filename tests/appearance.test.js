import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {validate,ranges,accent,ratio,applyAppearance,appearanceControls} from '../src/appearance.js';
import {PALETTE} from '../src/categories.js';
test('all ranges clamp finite values, light accents remain readable, dark uses relative HSL',()=>{
 const base=validate(null);
 assert.equal(base.glow,false);assert.equal(base.radius,6);assert.equal(base.strength,35);
 for(const [k,[,lo,hi,def]] of Object.entries(ranges)){
   assert.equal(validate({[k]:Infinity})[k],def);assert.equal(validate({[k]:lo-1})[k],lo);assert.equal(validate({[k]:hi+1})[k],hi);
 }
 assert.equal(accent('#819FBF',base,true,'#292929'),'#89add3');
 for(const color of PALETTE)for(const surface of ['#ffffff','#000000','#666666','#888888'])
   for(const bright of [-60,15,80])for(const sat of [-100,40,200])
     assert.ok(ratio(accent(color,{...base,bright,sat},false,surface),surface)>=4.5);
});
test('independent profiles, glow toggles and scoped resets',t=>{
 const dom=new JSDOM('<section id="prefs"></section>',{url:'https://unit.example'});t.after(()=>dom.window.close());
 Object.assign(globalThis,{window:dom.window,document:dom.window.document,localStorage:dom.window.localStorage});
 const root=document.documentElement,mount=document.querySelector('#prefs');
 function theme(v){root.dataset.theme=v;appearanceControls(mount,'')}
 function change(k,v){const el=mount.querySelector('[data-pref="'+k+'"]');if(el.type==='checkbox')el.checked=v;else el.value=v;el.dispatchEvent(new window.Event('input',{bubbles:true}))}
 theme('dark');change('glow',true);change('strength',200);change('radius',28);change('bg',-100);change('weight',500);
 assert.match(root.style.getPropertyValue('--halo'),/44.8/);assert.equal(root.style.getPropertyValue('--surface'),'#000000');
 change('glow',false);assert.equal(root.style.getPropertyValue('--halo'),'none');assert.equal(mount.querySelector('[data-pref=strength]').value,'200');
 theme('light');assert.equal(mount.querySelector('[data-pref=strength]').value,'35');change('density','Свободная');theme('dark');
 mount.querySelector('[data-reset=surface]').click();assert.equal(mount.querySelector('[data-pref=weight]').value,'500');assert.equal(mount.querySelector('[data-pref=bg]').value,'0');
 mount.querySelector('[data-reset=profile]').click();theme('light');assert.equal(mount.querySelector('[data-pref=density]').value,'Свободная');
 window.matchMedia=()=>({matches:true});root.dataset.theme='system';applyAppearance();assert.equal(root.style.getPropertyValue('--surface'),'#191919');
});
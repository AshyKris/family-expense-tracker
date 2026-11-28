const key='family-tracker-appearance-v1';
export const ranges={
 text:['Основной текст',50,120,100],secondary:['Второстепенный текст',40,120,100],
 bright:['Яркость активных цветов',-60,80,15],sat:['Насыщенность активных цветов',-100,200,40],fill:['Непрозрачность плашек',0,100,20],
 bg:['Яркость фона',-100,100,0],card:['Яркость карточек',-100,100,0],cardAlpha:['Непрозрачность карточек',0,100,100],
 field:['Яркость полей и полок',-100,100,0],fieldAlpha:['Непрозрачность полей и полок',0,100,100],
 strength:['Интенсивность',0,200,35],radius:['Радиус',1,28,6]};
const surfaceKeys=['bg','card','cardAlpha','field','fieldAlpha'];
const fonts=['SF Pro','Helvetica Neue','Inter','Roboto','Manrope','Onest','IBM Plex Sans','Golos Text'];
const defaults={font:'Helvetica Neue',weight:400,density:'Стандартная',glow:false,...Object.fromEntries(Object.entries(ranges).map(([k,r])=>[k,r[3]]))};
export function validate(value){
  const p={...defaults};
  for(const [k,[,lo,hi]] of Object.entries(ranges))if(Number.isFinite(value?.[k]))p[k]=Math.min(hi,Math.max(lo,Math.round(value[k])));
  for(const [k,values] of Object.entries({font:fonts,weight:[300,400,500],density:['Компактная','Стандартная','Свободная'],glow:[true,false]}))if(values.includes(value?.[k]))p[k]=value[k];
  return p;
}
let profiles={};try{const data=JSON.parse(localStorage.getItem(key));if(data?.version===1)profiles=data}catch{}
const theme=()=>{const t=document.documentElement.dataset.theme;return (t==='system'?window.matchMedia?.('(prefers-color-scheme:dark)').matches:t==='dark')?'dark':'light'};
function profile(){return profiles[theme()]=validate(profiles[theme()])}
const rgb=hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));
const hex=a=>'#'+a.map(x=>Math.round(x).toString(16).padStart(2,'0')).join('');
const mix=(a,b,t)=>hex(rgb(a).map((v,i)=>v+(rgb(b)[i]-v)*t));
const brighten=(a,v)=>mix(a,v<0?'#000000':'#ffffff',Math.abs(v)/100);
function lum(c){return rgb(c).reduce((n,x,i)=>{const v=x/255;return n+[.2126,.7152,.0722][i]*(v<=.04045?v/12.92:((v+.055)/1.055)**2.4)},0)}
export function ratio(a,b){const x=lum(a),y=lum(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)}
function legible(color,bg){
  if(ratio(color,bg)>=4.5)return color;
  const pole=lum(bg)>.179?'#000000':'#ffffff';
  for(let i=1;i<=100;i++){const candidate=mix(color,pole,i/100);if(ratio(candidate,bg)>=4.5)return candidate}return pole;
}
export function accent(base,p,dark,bg){
  const [r,g,b]=rgb(base).map(v=>v/255),max=Math.max(r,g,b),min=Math.min(r,g,b),delta=max-min,l=(max+min)/2;
  const hue=!delta?0:max===r?(g-b)/delta:max===g?(b-r)/delta+2:(r-g)/delta+4;
  const s=Math.min(1,(delta?delta/(1-Math.abs(2*l-1)):0)*(1+p.sat/100));
  let light=p.bright>=0?l+(1-l)*p.bright/100:l*(1+p.bright/100);if(!dark)light=Math.min(.35,light);
  const channel=n=>{const k=((n+hue*2)%12+12)%12;return 255*(light-s*Math.min(light,1-light)*Math.max(-1,Math.min(k-3,9-k,1)))};
  return legible(hex([0,8,4].map(channel)),bg);
}
export function applyAppearance(){
 const root=document.documentElement,p=profile(),dark=theme()==='dark',set=(k,v)=>root.style.setProperty('--'+k,v);
 const bg=brighten(dark?'#191919':'#F8F8F6',p.bg);
 const card=mix(bg,brighten(dark?'#242424':'#FFFFFF',p.card),p.cardAlpha/100);
 const field=mix(card,brighten(dark?'#292929':'#F0F0EE',p.field),p.fieldAlpha/100);
 for(const [name,color] of Object.entries({surface:bg,input:card,elevated:field})){
   set(name,color);
   for(const [label,k,original] of [['ink','text',dark?'#F1EEE9':'#242424'],['muted','secondary',dark?'#A6A6A6':'#666666']]){
    const wanted=p[k]<=100?mix(color,original,p[k]/100):mix(original,lum(color)>.179?'#000000':'#ffffff',(p[k]-100)/20);
    set(name+'-'+label,legible(wanted,color));
   }
 }
 set('signout-ink',legible(dark?'#CB9298':'#A45E64',card));
 set('ink','var(--surface-ink)');set('muted','var(--surface-muted)');
 set('ui-font',p.font==='SF Pro'?'-apple-system,system-ui,sans-serif':'"'+p.font+'",Helvetica,Arial,sans-serif');
 set('weight',p.weight);set('gap',({'Компактная':10,'Стандартная':16,'Свободная':22}[p.density])+'px');set('pad',({'Компактная':10,'Стандартная':12,'Свободная':16}[p.density])+'px');
 set('tile-fill',p.fill+'%');set('tile-fill-selected',p.fill+'%');
 for(const color of ['#91AF80','#D0A078','#819FBF','#A99BBE','#CB9298','#B69A76','#83B6B3','#A4A5AC','#D8C17C','#B77D5D','#D9A0B7','#79BDB5','#91B58A','#858585']){
    set('accent-'+color.slice(1),accent(color,p,dark,field));
    set('grid-'+color.slice(1),accent(color,p,dark,mix(field,color,p.fill/100)));
 }
 const layer=(r,a)=>'0 0 '+r+'px color-mix(in srgb,currentColor '+a+'%,transparent)';
 set('halo',p.glow&&p.strength?layer(p.radius,Math.min(100,p.strength))+(p.strength>100?','+layer(p.radius*1.6,p.strength-100):''):'none');
 set('halo-filter',p.glow&&p.strength?'drop-shadow('+layer(p.radius,Math.min(100,p.strength))+')'+(p.strength>100?' drop-shadow('+layer(p.radius*1.6,p.strength-100)+')':''):'none');
}
export function appearanceControls(mount,preview){
 const p=profile();const group=(title,body)=>'<details><summary>'+title+'</summary>'+body+'</details>';
 const select=(key,values)=>'<label>'+({font:'Гарнитура',weight:'Толщина текста',density:'Плотность'}[key])+'<select data-pref="'+key+'">'+values.map(v=>'<option '+(p[key]===v?'selected':'')+'>'+v+'</option>').join('')+'</select></label>';
 const sliders=keys=>keys.map(k=>{const [label,min,max,base]=ranges[k],unit=k==='radius'?' px':'%';return '<label>'+label+' <output data-out="'+k+'">'+p[k]+unit+'</output><input data-pref="'+k+'" type="range" step="1" min="'+min+'" max="'+max+'" value="'+p[k]+'"><small>Исходное '+base+unit+'</small></label>'}).join('');
 mount.innerHTML='<p>Редактируется '+(theme()==='dark'?'тёмная':'светлая')+' тема. Контраст ограничивает крайние значения.</p>'+preview+group('Типографика',select('font',fonts)+select('weight',[300,400,500]))+group('Яркость нейтрального текста',sliders(['text','secondary']))+group('Цветовые акценты',sliders(['bright','sat','fill']))+group('Фон и поверхности',sliders(surfaceKeys)+'<button data-reset="surface">Сбросить фон и поверхности</button>')+group('Свечение активных элементов','<label><input type="checkbox" data-pref="glow"> Glow</label>'+sliders(['strength','radius']))+group('Плотность интерфейса',select('density',['Компактная','Стандартная','Свободная']))+'<button data-reset="profile">Сбросить текущую тему</button>';
 const fontHint=document.createElement('small');mount.querySelector('[data-pref=weight]').after(fontHint);
 const update=()=>{const p=profile();fontHint.textContent=p.font==='Golos Text'&&p.weight===300?'У Golos Text минимальное начертание Regular 400.':'';for(const el of mount.querySelectorAll('[data-pref]')){const k=el.dataset.pref;if(k==='glow')el.checked=p.glow;else el.value=p[k];if(['strength','radius'].includes(k))el.disabled=!p.glow;const out=mount.querySelector('[data-out="'+k+'"]');if(out)out.textContent=p[k]+(k==='radius'?' px':'%')}applyAppearance()};
 function save(p){profiles[theme()]=validate(p);localStorage.setItem(key,JSON.stringify({...profiles,version:1}));update()}
 mount.oninput=e=>{const k=e.target.dataset.pref;if(!k)return;save({...profile(),[k]:k==='glow'?e.target.checked:k in ranges||k==='weight'?Number(e.target.value):e.target.value})};
 mount.onclick=e=>{const reset=e.target.closest('[data-reset]')?.dataset.reset;if(!reset)return;const p=profile();for(const k of reset==='profile'?Object.keys(defaults):surfaceKeys)p[k]=defaults[k];save(p)};
 update();
}

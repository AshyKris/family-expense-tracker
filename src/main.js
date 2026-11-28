import './style.css';
import './fonts.css';
import {applyAppearance,appearanceControls} from './appearance.js';
import { createClient } from '@supabase/supabase-js';
import {makeVault, newKey, unlock} from './vault.js';

import {categories,icon,cents,localDay,previousMonth,budgetId,budgetProgress} from './editorial.js';
import {setupUpdates,checkUpdates} from './updates.js';
import {version} from '../package.json';
import {PALETTE,UNASSIGNED,UNKNOWN,validId,categoryInfo,categoryInput,importedCategory,exportTSV} from './categories.js';
import {dailyBudget,monthTitle,progressColor,spendingTrend} from './metrics.js';
import {platformReady,readDeviceBox,saveDeviceBox,removeDeviceBox,registerDevice,wrapDevice,unwrapDevice} from './biometric.js';
import {catalogue,builtinIcons,glyph} from './category-icons.js';
import {mountWheel} from './wheel.js';
let wheel,expanded=false,draft=null;
const CATS=Object.keys(categories);
let categoryVault=null, custom=[], deviceBox=null, manuallyUnlocked=false, canBiometric=false, trendLength=6;
// Reserved UUIDv8 keys for built-ins; custom categories retain their own UUIDv4.
const builtinOrder=['Продукты','Кафе и рестораны','Транспорт','Дом и быт','Здоровье','Кот','Развлечения','Другое'];
const iconKey=id=>builtinOrder.includes(id)?'cdd6565d-6080-8ef4-9000-'+String(builtinOrder.indexOf(id)+1).padStart(12,'0'):id;
let icons=[],iconVault=null;
const iconRecord=id=>icons.find(r=>r.id===iconKey(id)&&r.category===id);
function info(id){const result=categoryInfo(id,custom),chosen=iconRecord(id)?.icon;
  return {...result,icon:result.id===id && Object.hasOwn(catalogue,chosen)?chosen:Object.hasOwn(builtinIcons,id)?builtinIcons[id]:'tag'};}
async function writeIcon(category,icon,expected){
  if(!Object.hasOwn(catalogue,icon)||!(CATS.includes(category)||validId(category)))throw Error('Неизвестная иконка или категория.');
  const row={id:iconKey(category),category,icon};
  if(iconVault){await iconVault.resolve(row,expected);refreshRows();void synchronize()}
  else {icons=[...icons.filter(x=>x.id!==row.id),row];localStorage.setItem('tracker-local-icons',JSON.stringify(icons))}
}
const activeOptions=()=>[...CATS.map(id=>[id,id]),...custom.filter(c=>!c.deleted).map(c=>[c.id,c.name])];
function groupOptions(rows) {
  const ids=new Set(rows.filter(x=>!x.deleted_at).map(x=>info(x.category).id));
  const options=activeOptions();
  if(ids.has(UNASSIGNED))options.push([UNASSIGNED,'Без категории']);
  if(ids.has(UNKNOWN))options.push([UNKNOWN,'Категория уточняется']);
  return options;
}

let budgetVault, familySecret, currentTab='add', statsMonth=localDay().slice(0,7), saving=false, dirty=false;
let limits=[], lastSync=null, syncError=false, retry=0, timer;
function hasLocalBudgets(){ return JSON.parse(localStorage.getItem('tracker-local-budgets')||'[]'); }
const pct=n=>n.toLocaleString('ru-RU',{maximumFractionDigits:1})+'%';
const sum=rows=>rows.reduce((total,row)=>total+row.amount_cents,0);
const monthRows=month=>expenses.filter(row=>!row.deleted_at && row.spent_on.startsWith(month));
const budgetFor=month=>limits.find(row=>row.month===month);
const pending=()=>(vault?.pending()||0)+(budgetVault?.pending()||0)+(categoryVault?.pending()||0)+(iconVault?.pending()||0);
document.documentElement.dataset.theme=localStorage.getItem('tracker-theme')||'system';
const PEOPLE=['Christian','Моди','Растик','Together'];
// Persisted identifiers are deliberately independent of the visible labels.
const LABELS={'Christian':'Kristian','Моди':'Madi','Растик':'Rustik','Together':'Together'};
const personLabel=id=>LABELS[id]||id;
const personId=label=>Object.keys(LABELS).find(id=>LABELS[id]===label)||label;
const hasCloud=Boolean(import.meta.env.VITE_SUPABASE_URL&&import.meta.env.VITE_SUPABASE_ANON_KEY&&!import.meta.env.VITE_SUPABASE_URL.includes('YOUR'));
if (!hasCloud) {icons=JSON.parse(localStorage.getItem('tracker-local-icons')||'[]');limits=hasLocalBudgets();custom=JSON.parse(localStorage.getItem('tracker-local-categories')||'[]')}
async function timedFetch(url,init={}) {
  const cancel=new AbortController();
  const timeout=setTimeout(()=>cancel.abort(),15000);
  const abort=()=>cancel.abort();
  if(init.signal?.aborted) abort();
  else init.signal?.addEventListener('abort',abort,{once:true});
  try {
    const response=await fetch(url,{...init,signal:cancel.signal});
    // Keep the deadline until the JSON body arrives, including on slow connections.
    const body=response.body ? await response.arrayBuffer() : null;
    return new Response(body,{status:response.status,statusText:response.statusText,headers:response.headers});
  }
  finally { clearTimeout(timeout);init.signal?.removeEventListener('abort',abort); }
}
const supabase=hasCloud?createClient(import.meta.env.VITE_SUPABASE_URL,import.meta.env.VITE_SUPABASE_ANON_KEY,{global:{fetch:timedFetch}}):null;
const key='family-expenses-local-v1';
let expenses=hasCloud ? [] : JSON.parse(localStorage.getItem(key)||'[]'), user=null, familyId='', editing=null;
let vault = null, chain = Promise.resolve();
function serialized(job) {
  const result = chain.then(job);
  chain = result.catch(() => {});
  return result;
}
function refreshRows() {
  if(!vault)return;
  const previousCustom=JSON.stringify([custom,icons]);icons=iconVault.rows();
  custom=categoryVault.rows();
  const categoriesChanged=previousCustom!==JSON.stringify([custom,icons]);
  expenses = vault.rows();
  limits = budgetVault.rows();
  renderTotal();
  const tab = document.querySelector('nav .active')?.dataset.tab;
  paintSync();
  if (tab === 'history') {
    // Preserve selected filters during polling.
    if(categoriesChanged || $('#fc')?.innerHTML!==historyOptions()) {
      const filter=$('#fc'), id=filter.value;
      filter.innerHTML=historyOptions();filter.value=[...filter.options].some(o=>o.value===id)?id:'';
    }
    $('.filters')?.dispatchEvent(new Event('input'));
  }
  if (tab === 'stats' && !document.querySelector('#stats-month:focus')) stats();
  if(tab==='add' && categoriesChanged){wheel?.commit();refreshChoices()}
  if(tab==='more') {showConflicts();if(document.querySelector('#my-categories')) drawCategoryList()}
}
async function record(value, expected = null) {
  if (hasCloud) {
    await serialized(async () => { await vault.enqueue(value,expected); refreshRows(); });
    void synchronize();
  } else {
    const index = expenses.findIndex(row=>row.id === value.id);
    if (index < 0) expenses.unshift(value); else expenses[index] = value;
    save(); renderTotal();
  }
}
const $=s=>document.querySelector(s); const euro=c=>new Intl.NumberFormat('ru-RU',{style:'currency',currency:'EUR'}).format(c/100);
const save=()=>localStorage.setItem(key,JSON.stringify(expenses)); const uuid=()=>crypto.randomUUID();
function today(){return localDay()}
function base(){
  $('#app').innerHTML=`<div class="sticky"><header><h1>Расходы</h1><button id="indicator" aria-expanded="false" aria-controls="sync-panel"><i></i><span></span> ⌄</button></header>
  <div id="sync-panel" inert><div><small>В очереди <b id="count"></b></small><small>Последний обмен <b id="last"></b></small><button id="manual">${icon("refresh")} Синхронизировать сейчас</button></div></div>
  <nav>${['Добавить','История','Статистика','Ещё'].map((name,i)=>`<button data-tab="${['add','history','stats','more'][i]}">${name}</button>`).join('')}</nav></div><div class="tab-sections"><div id="summary"></div><section id="panel"></section></div><output id="feedback" aria-live="polite"></output>`;
  $('#indicator').onclick=()=>{const p=$('#sync-panel');p.inert=!p.inert;$('#indicator').setAttribute('aria-expanded',String(!p.inert))};
  $('#manual').onclick=()=>synchronize();show('add');paintSync();
}
function show(tab){
  if($('#expense-form')){wheel?.commit();if(dirty||editing)draft={amount:$('#amount').value,date:$('#date').value,note:$('#note').value,category:$('[name=category]:checked')?.value,recipient:$('[name=recipient]:checked')?.value,editing}}
  wheel?.dispose();wheel=null;currentTab=tab;notice('');
  if(tab==='add'&&editing&&draft?.editing?.id!==editing.id)draft=null;
  if(tab==='add'&&draft)editing=draft.editing;
  if(tab!=='add')editing=null;
  document.querySelectorAll('nav button').forEach(b=>b.classList.toggle('active',b.dataset.tab===tab));
  if(tab==='add')form(); if(tab==='history')history(); if(tab==='stats')stats(); if(tab==='more')more();renderTotal();
}
function paintSync(){
  if(!$('#indicator'))return;
  const status=!vault?'Локально':!navigator.onLine?'Офлайн':syncing?'Синхронизация':syncError?'Ошибка синхронизации':Object.keys(budgetVault?.conflicts()||{}).length?'Сверить лимит':Object.keys(categoryVault?.conflicts()||{}).length?'Сверить категории':Object.keys(iconVault?.conflicts()||{}).length?'Сверить иконки':pending()||!lastSync?'Ожидание':'Синхронизировано';
  $('#indicator').dataset.status=status;$('#indicator span').textContent=status;
  $('#last').textContent=lastSync?new Date(lastSync).toLocaleTimeString('ru-RU'):'—';
  $('#count').textContent=pending();$('#manual').disabled=!vault||syncing;
}
let noticeTimer;
function notice(message){
  clearTimeout(noticeTimer);
  if($('#feedback'))$('#feedback').textContent=message;
  if(message==='Расход сохранён')noticeTimer=setTimeout(()=>notice(''),2500);
}
function categoryTone(color){const i=PALETTE.indexOf(color);return i<0?'var(--without-category)':'var(--cat-'+i+')'}
function tone(kind, value) {
  if(kind==='cat') return 'style="--tone:'+categoryTone(info(value).color)+';--selected:var(--grid-'+info(value).color.slice(1)+')"';
  const index = (kind === 'cat' ? CATS : PEOPLE).indexOf(value);
  return index < 0 ? '' : `style="--tone:var(--${kind}-${index});--selected:var(--accent-${['79BDB5','D9A0B7','B77D5D','91B58A'][index]})"`;
}

function choices(name, title, kind, options, selected) {
  return `<fieldset><legend>${title}</legend><div class="choices">
    ${options.map(([value, label]) => `<label class="tile tinted" ${tone(kind, value)}>
      <input type="radio" name="${name}" value="${escapeHtml(value)}" ${value === selected ? 'checked' : ''}>
      ${kind==='cat'?glyph(info(value).icon):icon(value==='Together'?'star':'person')}<span>${escapeHtml(label)}</span>
    </label>`).join('')}
    ${kind==='cat'?'<button type="button" class="new-tile" data-new-category>＋ Категория</button>':''}
  </div></fieldset>`;
}

function categoryChoices(selected){
  const options=activeOptions();
  if(selected && !options.some(([id])=>id===selected)) options.push([selected,info(selected).name]);
  return choices('category','Категория','cat',options,selected);
}
function refreshChoices(selected){
  const slot=$('#category-choices');if(!slot)return;
  const id=selected ?? $('[name=category]:checked')?.value;
  wheel?.dispose();
  slot.innerHTML=categoryChoices(editing?.category===id||activeOptions().some(([v])=>v===id)?id:CATS[0]);
  wheel=mountWheel(slot,{info,glyph,escape:escapeHtml,expanded,onInput:()=>{dirty=true},onExpand:value=>{
    const current=$('[name=category]:checked')?.value;expanded=value;refreshChoices(current);
    slot.querySelector(value?'.wheel-heading button':'.wheel')?.focus({preventScroll:true});
  }});
}
const optionHTML=(values,label)=>'<option value="">'+label+'</option>'+values.map(([v,n])=>'<option value="'+escapeHtml(v)+'">'+escapeHtml(n)+'</option>').join('');
const historyOptions=()=>optionHTML(groupOptions(expenses),'Все категории');
const recipientOptions = PEOPLE.map(id => [id, personLabel(id)]);

function form() {
  const expense = editing || {category: CATS[0], recipient: 'Together', spent_on: today(), amount_cents: 0, note: ''};
  $('#panel').innerHTML = `<form id="expense-form">
    <div class="amount-card"><label>Сумма, EUR<input required id="amount" inputmode="decimal" value="${expense.amount_cents ? expense.amount_cents / 100 : ''}" placeholder="0,00"></label>
    <input aria-label="Сумма в евро" id="range" type="range" min="0" max="150" value="${Math.min(150,Math.round(expense.amount_cents/100))}">
    <div class="ticks"><span>0 €</span><span>50 €</span><span>100 €</span><span>150 €</span></div>
    <div class="dates"><label>Дата<input required id="date" type="date" value="${escapeHtml(expense.spent_on)}"></label>
    <label>Комментарий<input id="note" maxlength="160" value="${escapeHtml(expense.note)}" placeholder="Необязательно"></label></div></div>
    <div id="category-choices">${categoryChoices(expense.category)}</div>
    ${choices('recipient','Для кого','person',recipientOptions,expense.recipient)}
    <button class="primary">${editing ? 'Сохранить изменения' : 'Добавить расход'}</button>
    ${editing ? '<button type="button" id="cancel">Отмена</button>' : ''}
  </form>`;
  if(draft){$('#amount').value=draft.amount;$('#date').value=draft.date;$('#note').value=draft.note;
    document.querySelectorAll('[name=recipient]').forEach(r=>r.checked=r.value===draft.recipient);
    $('#range').value=Math.min(150,Number(draft.amount.replace(',','.'))||0)}
  refreshChoices(draft?.category||expense.category);
  $('#range').oninput = event => $('#amount').value = event.target.value;
  $('#amount').oninput=()=>{const value=Number($('#amount').value.replace(',','.'));if(Number.isFinite(value))$('#range').value=Math.min(150,value)};
  $('#expense-form').oninput=()=>{dirty=true};
  $('#expense-form').onsubmit = submit;
  $('#cancel')?.addEventListener('click', () => { editing = null;draft=null;expanded=false;dirty=false; form(); });
}
function escapeHtml(v){return String(v).replace(/[&<>'"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]))}
async function submit(event) {
  event.preventDefault();
  if(saving)return;
  saving=true;
  const button = event.submitter;
  if (button) button.disabled = true;
  try {
    wheel?.commit();const choice=$('[name=category]:checked');if(!choice)throw Error('Выберите активную категорию.');
    const now = new Date().toISOString();
    const value = {...editing, id:editing?.id || uuid(), family_id:familyId || 'local',
      created_by:editing?.created_by || user?.id || 'local', created_at:editing?.created_at || now,
      updated_at:now, deleted_at:null, category:choice.value,
      recipient:$('[name=recipient]:checked').value, amount_cents:cents($('#amount').value),
      spent_on:$('#date').value, note:$('#note').value.trim()};
    await record(value,editing?._operation || null);
    editing = null;draft=null;expanded=false;dirty=false; if(currentTab==='add'){form();notice('Расход сохранён')}
  } catch (error) { alert(error.message); }
  finally { saving=false; if (button) button.disabled = false; }
}
function history() {
  $('#panel').innerHTML=`<form class="filters"><div class="filter-line"><input aria-label="Месяц" id="month" type="month" value="${today().slice(0,7)}"><div class="filter-category"><i id="filter-icon"></i><select aria-label="Категория" id="fc">${historyOptions()}</select></div><select aria-label="Для кого" id="fp">${optionHTML(recipientOptions,'Для всех')}</select></div><details><summary>Произвольный период</summary><div class="dates"><label>С даты<input id="from" type="date"></label><label>По дату<input id="to" type="date"></label></div><button type="button" id="reset">Сбросить фильтры</button></details></form><div id="rows"></div>`;
  $('#reset').onclick=()=>{for(const id of ['month','fc','fp','from','to'])$('#'+id).value='';draw()};
  $('.filters').oninput=event=>{if(['from','to'].includes(event.target.id))$('#month').value='';if(event.target.id==='month')$('#from').value=$('#to').value=''};
  function draw() {
    const from=$('#from').value,to=$('#to').value,month=$('#month').value;
    const category=$('#fc').value,recipient=$('#fp').value;
    const filter=$('#fc'), filterIcon=$('#filter-icon');
    filterIcon.innerHTML=glyph(category?info(category).icon:'tag');filter.title=filter.selectedOptions[0]?.textContent||'';
    filter.parentElement.style.setProperty('--tone',category?categoryTone(info(category).color):'var(--cat-7)');
    $('#fp').style.setProperty('--tone',recipient?'var(--person-'+PEOPLE.indexOf(recipient)+')':'var(--cat-7)');
    const rows=expenses.filter(expense=>!expense.deleted_at && expense.spent_on.startsWith(month)
      && (!from||expense.spent_on>=from)&&(!to||expense.spent_on<=to)
      && (!category||category===info(expense.category).id)&&(!recipient||recipient===expense.recipient)

    ).sort((a, b) => b.spent_on.localeCompare(a.spent_on));

    const yesterday=new Date();yesterday.setDate(yesterday.getDate()-1);
    $('#rows').innerHTML=`<div class="line"><span>Операций: ${rows.length}</span><b>${euro(sum(rows))}</b></div>`+rows.map((x,i)=>{
      const d=x.spent_on,dayLabel=d===today()?'Сегодня, ':d===localDay(yesterday)?'Вчера, ':'';
      const parsed=new Date(d+'T12:00:00');
      const dateLabel=Number.isNaN(parsed.valueOf())?d:parsed.toLocaleDateString('ru-RU',{day:'numeric',month:'long',...(d.slice(0,4)!==today().slice(0,4)?{year:'numeric'}:{})});
      const group=i&&rows[i-1].spent_on===d?'':`<h3>${dayLabel}${escapeHtml(dateLabel)}</h3>`;
      return group+`<article class="entry"><i class="badge tinted" ${tone('cat',x.category)}>${glyph(info(x.category).icon)}</i>
      <div><b>${escapeHtml(x.note||info(x.category).name)}</b><small>${escapeHtml(info(x.category).name)} · <span class="tag tinted" ${tone('person',x.recipient)}>${escapeHtml(personLabel(x.recipient))}</span></small></div>
      <aside><b>−${euro(x.amount_cents)}</b><div><button aria-label="Редактировать" data-edit="${escapeHtml(x.id)}">${icon('edit')}</button><button aria-label="Удалить" data-del="${escapeHtml(x.id)}">${icon('trash')}</button></div></aside></article>`;
    }).join('')+(rows.length?'':'<p class="empty">За выбранный период нет расходов</p>');

    document.querySelectorAll('[data-edit]').forEach(button => button.onclick = () => {
      editing = expenses.find(expense => expense.id === button.dataset.edit);
      show('add');
    });
    document.querySelectorAll('[data-del]').forEach(button => button.onclick = () => remove(button.dataset.del));
  }

  $('.filters').addEventListener('input', draw);
  draw();
}
async function remove(id) {
  if (!confirm('Удалить этот расход?')) return;
  const row = expenses.find(x=>x.id===id);
  try { await record({...row,deleted_at:new Date().toISOString()},row._operation); history(); }
  catch (error) { alert(error.message); }
}
function summary(month){
  const used=sum(monthRows(month)),limit=budgetFor(month)?.amount_cents,p=budgetProgress(used,limit);
  const daily=dailyBudget(month,limit,used);
  return `<section class="total" data-month="${month}"><small>${monthTitle(month)}</small><strong>${euro(used)}</strong>
    <button data-budget="${month}"><span>${limit?'Лимит месяца':'Установить лимит'}</span><span class="limit-amount">${limit?euro(limit):''} ${icon('edit')}</span></button>
    ${p?`<div class="track"><i style="width:${p.width}%;color:${progressColor(p.percent)};background:${progressColor(p.percent)}"></i></div>
    <div class="line"><small>${pct(p.percent)} использовано</small><small>${p.balance<0?'Превышение':'Осталось'} ${euro(Math.abs(p.balance))}</small></div>`:''}${daily?`<div class="daily"><span>Доступно на день<small>До конца месяца · ${daily.days} дн.</small></span><b>${euro(daily.cents)}</b></div>`:''}</section>`;
}
function progressSnapshot(){
  const bar=$('.total .track i');
  return bar && {month:bar.closest('.total').dataset.month,width:bar.style.width,backgroundColor:bar.style.backgroundColor};
}
function transitionProgress(old){
  const next=progressSnapshot(), bar=$('.total .track i');
  if(!old||!next||old.month!==next.month||!bar.animate || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)return;
  if(old.width!==next.width||old.backgroundColor!==next.backgroundColor)
    bar.animate([{width:old.width,backgroundColor:old.backgroundColor},{width:next.width,backgroundColor:next.backgroundColor}],{duration:210,easing:'ease-out'});
}
function renderTotal(){
  if(!$('#summary'))return;
  const old=progressSnapshot(),html=currentTab==='add'?summary(today().slice(0,7)):'';
  if($('#summary').innerHTML!==html)$('#summary').innerHTML=html;
  if(currentTab==='add')transitionProgress(old);
}
function stats(){
  const old=progressSnapshot();
  const rows=monthRows(statsMonth), total=sum(rows),share=n=>total?n/total*100:0;
  const groups=groupOptions(rows).map(([id,label])=>[id,sum(rows.filter(x=>info(x.category).id===id)),label]);
  const max=Math.max(1,...groups.map(x=>x[1]));
  const people=['Together','Моди','Christian','Растик'].map(id=>[id,sum(rows.filter(x=>x.recipient===id))]);
  let start=0;const segments=[];
  for(const [id,n] of people){if(!n)continue;const end=start+share(n),gap=Math.min(.6,(end-start)/6);
    segments.push(`color-mix(in srgb,var(--person-${PEOPLE.indexOf(id)}) 88%,transparent) ${start}% ${end-gap}%,transparent ${end-gap}% ${end}%`);start=end}
  $('#panel').innerHTML=`<input aria-label="Месяц статистики" id="stats-month" type="month" value="${statsMonth}">${summary(statsMonth)}
    <h2>Расходы по категориям</h2>${groups.map(([c,n,label])=>`<div class="chartrow" ${tone('cat',c)}><span>${glyph(info(c).icon)} ${escapeHtml(label)}</span><b>${euro(n)}</b><small>${pct(share(n))}</small><div class="bar-track"><i style="width:${100*n/max}%"></i></div></div>`).join('')}
    <h2>Расходы по участникам</h2><div class="distribution"><div class="donut" style="--ring:${segments.length?'conic-gradient('+segments.join(',')+')':'var(--line)'}"><div class="donut-label"><b>${euro(total)}</b><small>Всего</small></div></div>
    <ul class="legend">${people.map(([id,n])=>`<li ${tone('person',id)}><span>${personLabel(id)}</span><b>${euro(n)}</b><small>${pct(share(n))}</small></li>`).join('')}</ul></div>${trendCard()}`;
  document.querySelectorAll('[data-length]').forEach(b=>b.onclick=()=>{trendLength=Number(b.dataset.length);stats()});
  transitionProgress(old);
  $('#stats-month').onchange=e=>{if(e.target.value){statsMonth=e.target.value;stats()}};
}
function trendCard(){
  const trend=spendingTrend(expenses,trendLength), max=Math.max(1,...trend.points.map(p=>p.cents||0));
  const amount=value=>value===null?'—':euro(value);
  return `<section class="trend"><header><h2>Динамика расходов</h2><div class="switch-period">${[6,12].map(n=>`<button data-length="${n}" aria-pressed="${n===trendLength}">${n} мес.</button>`).join('')}</div></header>
    <small>Среднее за завершённые месяцы</small><strong>${amount(trend.average)}</strong>
    ${trend.current===null?'<p>Пока нет расходов для сравнения.</p>':`<div class="trend-bars" style="--months:${trendLength}">${trend.points.map((p,i)=>`<div class="trend-point" title="${monthTitle(p.month)} · ${p.cents===null?'Нет истории':euro(p.cents)}" aria-label="${monthTitle(p.month)} · ${p.cents===null?'Нет истории':euro(p.cents)}"><div><i class="${i===trendLength-1?'current':''}" style="height:${100*(p.cents||0)/max}%"></i></div><small>${p.label}</small></div>`).join('')}</div>
    ${trend.average===null?'<p>Пока нет завершённых месяцев для сравнения.</p>':''}`}
    <div class="trend-totals"><span>Прошлый месяц<b>${amount(trend.previous)}</b></span><span>Текущий месяц<b>${amount(trend.current)}</b></span></div><small>Текущий месяц ещё не завершён</small></section>`;
}
async function writeCategory(row,expected=null) {
  if(categoryVault) {
    await serialized(()=>categoryVault.resolve(row,expected));
    refreshRows();void synchronize();
  } else {
    const prior=custom.find(c=>c.id===row.id);
    if(prior?.deleted&&!row.deleted) throw Error('Категория уже удалена.');
    const next=[...custom.filter(c=>c.id!==row.id),row];
    localStorage.setItem('tracker-local-categories',JSON.stringify(next));custom=next;
    if(currentTab==='add')refreshChoices();
    if($('#my-categories'))drawCategoryList();
  }
}
function drawCategoryList(){
  const section=$('#my-categories');
  const active=[...CATS.map(id=>({id,name:id,builtin:true})),...custom.filter(c=>!c.deleted)];
  section.innerHTML='<h2>Мои категории</h2>'+active.map(c=>{
    const count=expenses.filter(x=>!x.deleted_at&&x.category===c.id).length;
    return `<div class="cat-row"><i class="badge tinted" ${tone('cat',c.id)}>${glyph(info(c.id).icon)}</i><span>${escapeHtml(c.name)}<small>Расходов: ${count}</small></span><button data-rename="${escapeHtml(c.id)}" aria-label="Редактировать категорию">${icon('edit')}</button>${c.builtin?'':`<button data-drop="${escapeHtml(c.id)}" aria-label="Удалить категорию">${icon('trash')}</button>`}</div>`;
  }).join('')+(active.length?'':'<p>Пользовательских категорий пока нет.</p>')+'<button data-new-category>＋ Категория</button>';
}
function categoryEditor(id){
  const builtin=CATS.includes(id),old=builtin?info(id):custom.find(c=>c.id===id);
  const newId=id||uuid();const expectedIcon=iconRecord(id)?._operation||null, initialIcon=info(id).icon;let selectedIcon=initialIcon;
  if(id && (!old||old.deleted))return;
  const alternate=categoryVault?.conflicts()[id];
  const dialog=document.createElement('dialog');document.body.append(dialog);
  dialog.innerHTML=`<form class="category-editor"><h2>${old?'Изменить категорию':'Новая категория'}</h2>
    <label>Название<input required maxlength="100" id="category-name" ${builtin?'readonly':''} value="${escapeHtml(old?.name||'')}"></label>
    <fieldset ${builtin?'hidden disabled':''}><legend>Цвет</legend><div class="swatches">${PALETTE.map((c,i)=>`<label style="--tone:${categoryTone(c)}"><input type="radio" name="cat-color" value="${c}" aria-label="Цвет ${i+1}, ${c}" ${(old?.color||PALETTE[0])===c?'checked':''}><span>✓</span></label>`).join('')}</div></fieldset>
    <fieldset><legend>Иконка</legend><div class="icon-grid">${Object.entries(catalogue).map(([code,[,label]])=>`<button type="button" aria-label="${label}" data-icon="${code}" aria-pressed="${code===selectedIcon}">${glyph(code)}</button>`).join('')}</div></fieldset>
    <button type="button" id="reset-icon">Вернуть исходную иконку</button><small>Предпросмотр</small><div class="tile tinted" id="category-preview">${icon('tag')} <span></span></div>
    ${alternate?`<p>Есть другая правка: ${escapeHtml(alternate.name)}.</p><button type="button" id="use-alternate">Подставить мою правку</button>`:''}
    <p role="status" class="form-error"></p><div class="dialog-actions"><button type="button" id="cancel-category">Отмена</button><button class="primary">Сохранить</button></div></form>`;
  dialog.onclose=()=>dialog.remove();dialog.showModal();
  const name=$('#category-name'), color=()=>dialog.querySelector('[name=cat-color]:checked').value;
  function preview(){const tile=$('#category-preview');tile.style.setProperty('--tone',categoryTone(color()));tile.querySelector('svg').outerHTML=glyph(selectedIcon);tile.querySelector('span').textContent=name.value.trim()||'Моя категория'}
  function choose(code){selectedIcon=code;dialog.querySelectorAll('[data-icon]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.icon===code)));preview()}
  dialog.querySelectorAll('[data-icon]').forEach(b=>b.onclick=()=>choose(b.dataset.icon));
  $('#reset-icon').onclick=()=>choose(builtinIcons[id]||'tag');
  const competing=iconVault?.conflicts()[iconKey(id)];
  if(competing&&Object.hasOwn(catalogue,competing.icon)){
    const b=document.createElement('button');b.type='button';b.textContent='Моя конфликтующая иконка · '+catalogue[competing.icon][1];b.onclick=()=>choose(competing.icon);$('#reset-icon').after(b);
  }
  dialog.oninput=preview;preview();
  $('#use-alternate')?.addEventListener('click',()=>{name.value=alternate.name;dialog.querySelectorAll('[name=cat-color]').forEach(r=>r.checked=r.value===alternate.color);preview()});
  $('#cancel-category').onclick=()=>dialog.close();
  dialog.querySelector('form').onsubmit=async event=>{
    event.preventDefault();if(saving)return;saving=true;
    try {
      const row=builtin?old:categoryInput(old?.id||newId,name.value,color(),custom);
      const current=custom.find(c=>c.id===row.id);
      if(current?.deleted)throw Error('Категория уже удалена.');
      const changed=old ? row.name!==old.name||row.color!==old.color : !current||row.name!==current.name||row.color!==current.color;
      if(!builtin && (changed||alternate))await writeCategory(row,old?._operation||null);
      if(selectedIcon!==initialIcon||competing)await writeIcon(row.id,selectedIcon,expectedIcon);
      if($('#my-categories'))drawCategoryList();
      if(currentTab==='add'){expanded=false;refreshChoices(row.id);dirty=true}
      dialog.close();
    }catch(err){dialog.querySelector('.form-error').textContent=err.message}finally{saving=false}
  };
}
async function deleteCategory(id){
  const row=custom.find(c=>c.id===id&&!c.deleted);if(!row||saving)return;
  const count=expenses.filter(x=>x.category===id&&!x.deleted_at).length;
  if(!confirm('Удалить категорию «'+row.name+'»? На устройстве расходов: '+count+'. Они сохранятся в группе «Без категории». Офлайн список может быть неполным.'))return;
  saving=true;
  try{await writeCategory({id,deleted:true},row._operation||null)}catch(e){notice(e.message)}finally{saving=false}
}
function showConflicts(){
  const section=$('#unresolved');
  if(!section)return;
  section.replaceChildren();
  const names=new Map();
  for(const row of custom.filter(c=>!c.deleted)){
    const name=row.name.normalize('NFKC').trim().replace(/\s+/gu,' ').toLocaleLowerCase('ru-RU');
    names.set(name,[...(names.get(name)||[]),row]);
  }
  for(const group of names.values())if(group.length>1){
    for(const [index,row] of group.entries()){
      const button=document.createElement('button');button.dataset.rename=row.id;
      button.textContent='Совпало название · '+row.name+' ('+(index+1)+'/'+group.length+')';section.append(button);
    }
  }
  for(const row of Object.values(iconVault?.conflicts()||{})){if(!activeOptions().some(([id])=>id===row.category))continue;
    const b=document.createElement('button');b.dataset.rename=row.category;b.textContent='Сверить иконки · '+info(row.category).name;section.append(b)}
  for(const row of Object.values(categoryVault?.conflicts()||{})){
    const b=document.createElement('button');b.dataset.rename=row.id;b.textContent='Сверить категорию · '+info(row.id).name;section.append(b);
  }
  for(const {month} of Object.values(budgetVault?.conflicts() || {})){
    if(!/^\d{4}-\d{2}$/.test(month))continue;
    const button=document.createElement('button');
    button.dataset.budget=month;button.textContent='Сверить два лимита · '+month;
    section.append(button);
  }
}
function more(){
  const openGroups=new Set([...document.querySelectorAll('.settings details[open]')].map(d=>d.dataset.group||d.querySelector('summary')?.textContent));
  $('#panel').innerHTML=`<div class="settings"><fieldset><legend>Оформление</legend>${['light','dark','system'].map((v,i)=>`<button data-theme-option="${v}" aria-pressed="${document.documentElement.dataset.theme===v}">${['Светлая','Тёмная','Системная'][i]}</button>`).join('')}</fieldset>
    <div class="setting-group"><button data-budget="${statsMonth}">Месячный лимит</button><button id="categories">Мои категории</button><div id="unresolved"></div><section id="category-section"></section></div>${vault?`<div class="setting-group"><button id="biometric" role="switch" aria-checked="${!!deviceBox}" ${!canBiometric&&!deviceBox?'disabled':''}>Разблокировка Face ID <small>${deviceBox?'Включена':canBiometric?'Включить':'Недоступна'}</small></button><button id="lock-history">Заблокировать историю</button></div>`:''}<div class="setting-group">${vault?'<button id="archive">Резервное копирование</button><label class="file">Восстановить копию<input id="restore" type="file" accept=".json"></label>':''}
    <label class="file">Импорт истории<input id="import" type="file" accept=".tsv"></label><button id="export">Экспорт истории</button>
    ${vault?'<button id="manage">Управление семейным ключом</button>':''}</div><div class="setting-group"><button id="updates">Проверить обновления <small>v${version}</small></button><details><summary>О приложении</summary>Семейные расходы · v${version}</details></div>${vault?'<button id="signout">Выйти из аккаунта</button>':''}</div>`;
  for(const [selector,symbol] of Object.entries({
    '.settings legend':'moon','.settings button[data-budget]':'calendar','#categories':'tag','#biometric':'face','#lock-history':'key','#archive':'cloud',
    '.file:has(#restore)':'download','.file:has(#import)':'upload','#export':'download',
    '#manage':'key','#updates':'refresh','.settings summary':'info','#signout':'leave'
  })) $(selector)?.insertAdjacentHTML('afterbegin',icon(symbol));
  showConflicts();
  document.querySelectorAll('[data-theme-option]').forEach(b=>b.onclick=()=>{document.documentElement.dataset.theme=b.dataset.themeOption;localStorage.setItem('tracker-theme',b.dataset.themeOption);more()});
  const settings=$('.settings'),groups=[...settings.children].filter(el=>el.tagName==='FIELDSET'||el.classList.contains('setting-group'));
  const titles=['Оформление','Бюджет и категории',...(vault?['Безопасность']:[]),'Данные','Приложение'];
  const captions={'Оформление':'Тема, шрифты, поверхности и акценты','Бюджет и категории':'Лимит расходов, мои категории','Безопасность':'Разблокировка и семейный ключ','Данные':'Импорт, экспорт и резервные копии','Приложение':'Версия и обновления'};
  const symbols={'Оформление':'moon','Бюджет и категории':'calendar','Безопасность':'key','Данные':'download','Приложение':'info'};
  groups.forEach((el,i)=>{const title=titles[i],d=document.createElement('details');d.dataset.group=title;el.before(d);
    d.innerHTML='<summary>'+icon(symbols[title])+'<span>'+title+'<small>'+captions[title]+'</small></span></summary>';d.append(el);
    if(title==='Оформление'){el.querySelector('legend').textContent='Тема';const mount=document.createElement('div');mount.id='appearance';d.append(mount);
      const preview='<div class="appearance-preview"><small>Живой предпросмотр</small><div class="sample-budget">Месячный бюджет<div class="track"><i></i></div></div><div class="wheel-shell sample-wheel">'+glyph('bus-front')+' Транспорт</div><div class="sample-tile">'+glyph('bus-front')+' Транспорт</div><div class="sample-people"><span>Kristian</span> · Madi · Rustik · Together</div></div>';
      appearanceControls(mount,preview);}
    if(title==='Безопасность'&&$('#manage'))el.append($('#manage'));
  });
  settings.querySelectorAll('details').forEach(d=>d.open=openGroups.has(d.dataset.group||d.querySelector('summary')?.textContent));
  $('#categories').onclick=()=>{
    const section=$('#category-section');if(section.firstChild){section.replaceChildren();return}
    section.innerHTML='<div id="my-categories"></div>';drawCategoryList();
  };
  $('#biometric')?.addEventListener('click',configureBiometric);
  $('#lock-history')?.addEventListener('click',()=>{if(!saving)lockDevice()});
  $('#export').onclick=()=>{if(confirm('TSV содержит открытые суммы, комментарии и названия категорий. Скачать?'))backup()};
  $('#import').onchange=importFile;$('#updates').onclick=()=>checkUpdates(notice);
  $('#signout')?.addEventListener('click',logout);
  $('#manage')?.addEventListener('click',()=>alert('Ключ текущей семьи (храните в менеджере паролей):\n'+familySecret));
  $('#archive')?.addEventListener('click',async()=>{try{
    const data=await vault.archive({version:3,expenses,limits,icons,iconConflicts:iconVault.conflicts(),categories:custom,categoryConflicts:categoryVault.conflicts(),conflicts:budgetVault.conflicts()});
    const url=URL.createObjectURL(new Blob([JSON.stringify(data)]));const a=document.createElement('a');a.href=url;a.download='family-'+today()+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);
  }catch(e){notice(e.message)}});
  $('#restore')?.addEventListener('change',async e=>{if(saving)return;saving=true;try{
    const data=await vault.readArchive(JSON.parse(await e.target.files[0].text()));
    if(!confirm('Добавить отсутствующие расходы и лимиты из этой копии?'))return;
    for(const row of data.categories||[])await mergeCategory(row);
    for(const row of Object.values(data.categoryConflicts||{}))if(custom.some(c=>c.id===row.id&&!c.deleted))await categoryVault.restoreConflict(row);
    for(const row of data.icons||[])if(row.id===iconKey(row.category)&&!iconRecord(row.category)&&Object.hasOwn(catalogue,row.icon))await writeIcon(row.category,row.icon,null);
    for(const row of Object.values(data.iconConflicts||{}))if(row.id===iconKey(row.category)&&Object.hasOwn(catalogue,row.icon))await iconVault.restoreConflict(row);
    for(const row of data.expenses)if(!expenses.some(x=>x.id===row.id))await record(row);
    for(const row of data.limits||[])if(!budgetFor(row.month))await writeBudget(row.month,row.amount_cents,null);
    for(const row of Object.values(data.conflicts||{}))await budgetVault.restoreConflict(row);
    notice('Копия обработана');
  }catch(err){notice('Не удалось восстановить копию: '+err.message)}finally{saving=false}});
}
async function mergeCategory(row){
  const current=custom.find(c=>c.id===row.id), incoming=importedCategory(row,current);
  if(incoming)await writeCategory(incoming,current?._operation||null);
}
function backup(){const text=exportTSV(expenses,custom);const a=document.createElement('a');const url=URL.createObjectURL(new Blob([text],{type:'text/tab-separated-values'}));a.href=url;a.download=`expenses-${today()}.tsv`;a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);}
async function importFile(event) {
  if(saving)return;saving=true;
  try {
  const [header,...rows]=(await event.target.files[0].text()).trim().split(/\r?\n/);
  const fields=header.replace(/^\uFEFF/,'').split('\t');
  let added = 0, skipped = 0;
    for (const line of rows) {
      const cells=line.split('\t');
      const item=Object.fromEntries(fields.map((field,i)=>[field,cells[i] || '']));
      if(item.record_type==='category'){if(!['false','true'].includes(item.deleted)){skipped++;continue}
        await mergeCategory({id:item.id,name:item.name,color:item.color,deleted:item.deleted==='true'});continue}
      let amount; try {amount=cents(item.amount_eur)} catch {skipped++;continue}
      if (!(amount>0) || !/^\d{4}-\d{2}-\d{2}$/.test(item.date) || expenses.some(x=>x.id===item.id)) { skipped++; continue; }
      const id=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(item.id) ? item.id : uuid();
      const now=new Date().toISOString();
      await record({id,amount_cents:amount,category:validId(item.category)||CATS.includes(item.category)?item.category:custom.find(c=>!c.deleted&&c.name===item.category)?.id||'Другое',
        recipient:PEOPLE.includes(personId(item.recipient))?personId(item.recipient):'Together',
        spent_on:item.date,note:item.note||'',family_id:familyId||'local',created_by:user?.id||'local',
        created_at:now,updated_at:now,deleted_at:null});
      added++;
    }
    alert('Добавлено: '+added+'. Пропущено: '+skipped+'.');
  } catch (error) { alert(error.message); }finally{saving=false}
}
let syncing=false;
function schedule(delay){clearTimeout(timer);timer=setTimeout(()=>synchronize(),delay)}
async function synchronize(){
  if(!vault||syncing)return;
  if(!navigator.onLine||document.hidden){paintSync();schedule(20000);return}
  syncing=true;paintSync();
  try{
    await vault.sync();await budgetVault.sync();await categoryVault.sync();await iconVault.sync();lastSync=Date.now();retry=0;syncError=false;
  }catch(e){syncError=true;retry++;if(String(e.message).startsWith('Конфликт'))notice(e.message)}
  finally{syncing=false;refreshRows();paintSync();
    schedule(retry?Math.min(120000,1500*2**Math.min(7,retry))*(.8+Math.random()*.4):pending()?100:20000)}
}
async function writeBudget(month,amount,expected){
  const id=await budgetId(familyId||'local',month),value={id,month,amount_cents:amount};
  if(budgetVault){await budgetVault.resolve(value,expected);limits=budgetVault.rows();paintSync();void synchronize()}
  else{limits=[...limits.filter(row=>row.id!==id),value];localStorage.setItem('tracker-local-budgets',JSON.stringify(limits))}
  renderTotal();if(currentTab==='stats')stats();
}
function budgetEditor(initial){
  const dialog=document.createElement('dialog');document.body.append(dialog);
  dialog.innerHTML=`<form><h2>Месячный лимит</h2><label>Месяц<input required type="month" id="bm" value="${initial}"></label><label>Лимит, EUR<input id="ba" inputmode="decimal"></label><p id="conflict"></p><button type="button" id="carry">Из предыдущего месяца</button><button class="primary">Сохранить</button><button type="button" id="clear-limit">Удалить лимит</button><button type="button" id="close-limit">Закрыть</button></form>`;
  let expected;
  function load(){
    const row=budgetFor($('#bm').value),conflict=Object.values(budgetVault?.conflicts()||{}).find(v=>v.month===$('#bm').value);
    expected=row?._operation||null;$('#ba').value=row?.amount_cents?row.amount_cents/100:'';
    $('#conflict').textContent=conflict?`Конфликт. Общий лимит: ${euro(row?.amount_cents||0)}. Ваш вариант: ${euro(conflict.amount_cents||0)}. Сохраните выбранную сумму или удалите лимит.`:'';
  }
  dialog.onclose=()=>dialog.remove();dialog.showModal();load();$('#bm').onchange=load;
  $('#carry').onclick=()=>{const prior=budgetFor(previousMonth($('#bm').value));if(prior?.amount_cents)$('#ba').value=prior.amount_cents/100;else alert('В предыдущем месяце нет лимита.')};
  async function apply(clear){if(saving)return;saving=true;try{
    if(!/^\d{4}-\d{2}$/.test($('#bm').value))throw Error('Выберите месяц');
    await writeBudget($('#bm').value,clear?null:cents($('#ba').value),expected);dialog.close();notice('Лимит сохранён');
  }catch(e){alert(e.message)}finally{saving=false}}
  $('dialog form').onsubmit=e=>{e.preventDefault();apply(false)};$('#clear-limit').onclick=()=>{if(confirm('Удалить лимит этого месяца?'))apply(true)};
  $('#close-limit').onclick=()=>dialog.close();
}
const deviceAccount = 'tracker-last-unlocked';
const revokeSlot=()=> 'tracker-revoke-device:'+familyId+':'+user.id;
function clearUnlocked(){
  clearTimeout(timer);clearTimeout(noticeTimer);
  vault=null;budgetVault=null;categoryVault=null;iconVault=null;icons=[];familySecret=null;editing=null;draft=null;expanded=false;dirty=false;wheel?.dispose();wheel=null;
  expenses=[];limits=[];custom=[];deviceBox=null;manuallyUnlocked=false;lastSync=null;syncError=false;
  document.querySelectorAll('dialog').forEach(d=>d.remove());
  if($('#app'))$('#app').replaceChildren();
}
function lockDevice(){clearUnlocked();location.reload()}
async function configureBiometric(){
  if(saving)return;
  if(deviceBox){
    if(!confirm('Отключить разблокировку Face ID на этом устройстве?'))return;
    try{await removeDeviceBox(familyId,user.id);deviceBox=null;more()}catch{notice('Не удалось удалить настройку устройства.')}
    return;
  }
  if(!manuallyUnlocked){notice('Для включения Face ID заблокируйте историю и откройте её семейным ключом.');return}
  saving=true;
  try{
    const params=await registerDevice(familyId,user.id);
    const dialog=document.createElement('dialog');document.body.append(dialog);
    dialog.innerHTML='<h2>Разблокировка Face ID</h2><p>Подтвердите проверку на этом устройстве. Система может предложить код-пароль.</p><button class="primary" id="verify-device">Подтвердить</button><button id="cancel-device">Отмена</button>';
    dialog.onclose=()=>dialog.remove();dialog.showModal();
    $('#cancel-device').onclick=()=>dialog.close();
    $('#verify-device').onclick=async()=>{
      if(saving)return;saving=true;
      const button=$('#verify-device');button.disabled=true;
      try{
        const box=await wrapDevice(params,familySecret);
        await saveDeviceBox(box);deviceBox=box;dialog.close();more();
      }catch{dialog.close();notice('Системная проверка не завершена или PRF недоступен. Семейный ключ доступен.')}
      finally{saving=false;button.disabled=false}
    };
  }catch{notice('Системная проверка не завершена или PRF недоступен. Семейный ключ доступен.')}
  finally{saving=false}
}
async function logout() {
  if(saving)return;
  if(user&&familyId) {
    localStorage.setItem(revokeSlot(),'1');
    try{await removeDeviceBox(familyId,user.id);localStorage.removeItem(revokeSlot())}catch{/* Retry cleanup before any future biometric access. */}
  }
  clearUnlocked();
  localStorage.removeItem(deviceAccount);
  try {
    const {error}=await supabase.auth.signOut({scope:'local'});
    if(error)throw error;
  }catch{
    const ref=new URL(import.meta.env.VITE_SUPABASE_URL).hostname.split('.')[0];
    localStorage.removeItem('sb-'+ref+'-auth-token');
  }
  location.reload();
}
function login() {
  $('#app').innerHTML='<h1>Семейные расходы</h1><form id="login"><label>Email<input required type="email" autocomplete="username" id="email"></label><label>Пароль<input required type="password" autocomplete="current-password" id="pass"></label><button class="primary">Войти</button></form>';
  $('#login').onsubmit=async event=>{
    event.preventDefault();
    const {error}=await supabase.auth.signInWithPassword({email:$('#email').value,password:$('#pass').value});
    if (error) alert(error.message); else location.reload();
  };
}
async function unlockScreen(offline) {
  const account=JSON.parse(localStorage.getItem(deviceAccount)||'null');
  if (offline) {
    if (!account) throw Error('Для первого входа подключитесь к интернету.');
    user={id:account.user}; familyId=account.family;
  } else {
    const session=await supabase.auth.getSession();
    if (!session.data.session) return login();
    user=session.data.session.user;
    const member=await supabase.from('family_members').select('family_id').eq('user_id',user.id).single();
    if (member.error && member.status === 0 && account?.user===user.id) return unlockScreen(true);
    if (member.error) throw Error('Не удалось проверить членство в семье. Проверьте доступ и сеть.');
    familyId=member.data.family_id;
  }
  let check=offline ? account.fingerprint : null;
  if (!offline) {
    const result=await supabase.from('family_key_checks').select('fingerprint').eq('family_id',familyId).maybeSingle();
    if (result.error && result.status===0 && account?.user===user.id && account.family===familyId) return unlockScreen(true);
    if (result.error) throw result.error;
    check=result.data?.fingerprint;
  }
  canBiometric=await platformReady();
  try{
    if(localStorage.getItem(revokeSlot())){await removeDeviceBox(familyId,user.id);localStorage.removeItem(revokeSlot())}
    deviceBox=await readDeviceBox(familyId,user.id);
  }catch{deviceBox=null;canBiometric=false}
  const offer=!!(check&&deviceBox&&canBiometric);
  $('#app').innerHTML=`<section class="lock-screen"><h1>Семейные расходы</h1>${offer?`<div class="face-icon">${icon('face')}</div><p>История расходов защищена</p><button class="primary" id="open-device">${icon('face')} Открыть через Face ID</button><button id="manual-secret">Использовать семейный ключ</button>`:''}<form id="unlock" ${offer?'hidden':''}><label>Семейный ключ<input required id="secret" type="password" autocapitalize="none" spellcheck="false"></label>
    ${check?'':'<button type="button" id="generate">Создать ключ</button><p>Сохраните ключ в менеджере паролей и передайте второму участнику лично. Для обоих iPhone нужен один ключ.</p>'}
    <button class="primary">Открыть историю</button></form><button id="leave">Выйти из аккаунта</button></section>`;
  $('#manual-secret')?.addEventListener('click',()=>{$('#unlock').hidden=false;$('#secret').focus()});
  $('#leave').onclick=logout;
  $('#generate')?.addEventListener('click',()=>{ $('#secret').type='text'; $('#secret').value=newKey(); });
  $('#unlock').onsubmit=event=>{event.preventDefault();void openHistory(false)};
  $('#open-device')?.addEventListener('click',()=>openHistory(true));
  async function openHistory(biometric){
    if(saving)return;
    saving=true;
    const unlockButton=$('#unlock .primary');
    unlockButton.disabled=true;
    try {
      const secret=biometric?await unwrapDevice(deviceBox,familyId,user.id):$('#secret').value.trim();
      const keys=await unlock(secret);
      const {fingerprint}=keys;
      if (!check) {
        const inserted=await supabase.from('family_key_checks').insert({family_id:familyId,fingerprint});
        if (inserted.error) throw Error('Не удалось зарегистрировать ключ. Обновите страницу и используйте общий ключ семьи.');
        check=fingerprint;
      }
      if (check!==fingerprint) throw Error('Ключ не подходит для этой семьи.');
      const opened=await Promise.all(['expense','budget','category','icon'].map(kind=>makeVault(supabase,user.id,familyId,keys,kind)));
      [vault,budgetVault,categoryVault,iconVault]=opened;
      localStorage.setItem(deviceAccount,JSON.stringify({user:user.id,family:familyId,fingerprint}));
      icons=iconVault.rows();familySecret=secret;manuallyUnlocked=!biometric;custom=categoryVault.rows();
      limits=budgetVault.rows();expenses=vault.rows(); base();
      window.addEventListener('online',synchronize);
      window.addEventListener('focus',synchronize);
      window.addEventListener('offline',paintSync);
      document.addEventListener('visibilitychange',()=>{if(!document.hidden)void synchronize()});
      void synchronize();
    } catch (error) { alert(biometric?'История заблокирована. Повторите проверку или используйте семейный ключ.':error.message); }
    finally {saving=false; unlockButton.disabled=false}
  };
}
async function init() {
  function themeChrome(){
    applyAppearance();
    const theme=document.documentElement.dataset.theme;
    const dark=theme==='dark'||(theme==='system'&&window.matchMedia?.('(prefers-color-scheme: dark)').matches);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content',dark?'#191919':'#F8F8F6');
  }
  new MutationObserver(themeChrome).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener('change',()=>{themeChrome();if(currentTab==='more'&&$('#appearance'))more()});themeChrome();
  setupUpdates(()=>!saving&&!dirty&&!editing&&!document.querySelector('dialog[open]') && !document.querySelector('#login input:focus,#secret:focus'),notice);
  let displayedDay=today(), calendarTimer;
  function calendar(){
    const day=today();
    if(day!==displayedDay) {
      if(statsMonth===displayedDay.slice(0,7))statsMonth=day.slice(0,7);
      if($('#date')&&!dirty&&!editing)$('#date').value=day;
      if($('#month')?.value===displayedDay.slice(0,7)){$('#month').value=day.slice(0,7);$('.filters').dispatchEvent(new Event('input'))}
      displayedDay=day;renderTotal();
      if(currentTab==='stats'&&$('#panel'))stats();
    }
    const now=new Date(),midnight=new Date(now.getFullYear(),now.getMonth(),now.getDate()+1);
    clearTimeout(calendarTimer);calendarTimer=setTimeout(calendar,midnight-now+30);
  }
  window.addEventListener('focus',calendar);document.addEventListener('visibilitychange',()=>{if(!document.hidden)calendar()});calendar();
  if (!hasCloud) return base();
  let resumeLocked=false;
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden && deviceBox && vault && !saving && !dirty && !editing && !document.querySelector('dialog[open]')){
      resumeLocked=true;clearUnlocked();
    } else if(!document.hidden && resumeLocked)location.reload();
  });
  window.addEventListener('pagehide',clearUnlocked);
  window.addEventListener('pageshow',event=>{if(event.persisted)location.reload()});
  try {
    if (!navigator.locks) throw Error('Для защищённого режима обновите Safari/iOS.');
    await navigator.locks.request('tracker-open-vault',{ifAvailable:true},async lock=>{
      if (!lock) throw Error('Трекер уже открыт на этом устройстве. Закройте другую вкладку.');
      await unlockScreen(!navigator.onLine);
      await new Promise(()=>{});
    });
  } catch (error) { $('#app').textContent=error.message+' Откройте приложение повторно.'; }
}
document.addEventListener('click',e=>{const b=e.target.closest('[data-tab]');if(b&&!saving){if(b.dataset.tab===currentTab)return;show(b.dataset.tab)}const budget=e.target.closest('[data-budget]');if(budget)budgetEditor(budget.dataset.budget);if(e.target.closest('[data-new-category]'))categoryEditor();const rename=e.target.closest('[data-rename]'),drop=e.target.closest('[data-drop]');if(rename)categoryEditor(rename.dataset.rename);if(drop)void deleteCategory(drop.dataset.drop)});init();


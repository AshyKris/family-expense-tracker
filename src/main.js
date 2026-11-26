import './style.css';
import { createClient } from '@supabase/supabase-js';
import {makeVault, newKey, unlock} from './vault.js';

import {categories,icon,cents,localDay,previousMonth,budgetId,budgetProgress} from './editorial.js';
import {setupUpdates,checkUpdates} from './updates.js';
import {version} from '../package.json';
const CATS=Object.keys(categories);
let budgetVault, familySecret, currentTab='add', statsMonth=localDay().slice(0,7), saving=false, dirty=false;
let limits=[], lastSync=null, syncError=false, retry=0, timer;
function hasLocalBudgets(){ return JSON.parse(localStorage.getItem('tracker-local-budgets')||'[]'); }
const pct=n=>n.toLocaleString('ru-RU',{maximumFractionDigits:1})+'%';
const sum=rows=>rows.reduce((total,row)=>total+row.amount_cents,0);
const monthRows=month=>expenses.filter(row=>!row.deleted_at && row.spent_on.startsWith(month));
const budgetFor=month=>limits.find(row=>row.month===month);
const pending=()=>(vault?.pending()||0)+(budgetVault?.pending()||0);
document.documentElement.dataset.theme=localStorage.getItem('tracker-theme')||'system';
const PEOPLE=['Christian','Моди','Растик','Together'];
// Persisted identifiers are deliberately independent of the visible labels.
const LABELS={'Christian':'Kristian','Моди':'Madi','Растик':'Rustik','Together':'Together'};
const personLabel=id=>LABELS[id]||id;
const personId=label=>Object.keys(LABELS).find(id=>LABELS[id]===label)||label;
const hasCloud=Boolean(import.meta.env.VITE_SUPABASE_URL&&import.meta.env.VITE_SUPABASE_ANON_KEY&&!import.meta.env.VITE_SUPABASE_URL.includes('YOUR'));
if (!hasCloud) limits=hasLocalBudgets();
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
  expenses = vault.rows();
  limits = budgetVault.rows();
  renderTotal();
  const tab = document.querySelector('nav .active')?.dataset.tab;
  paintSync();
  if (tab === 'history') {
    // Preserve selected filters during polling.
    $('.filters')?.dispatchEvent(new Event('input'));
  }
  if (tab === 'stats' && !document.querySelector('#stats-month:focus')) stats();
  if (tab === 'more') showConflicts();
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
  $('#app').innerHTML=`<header><h1>Расходы</h1><button id="indicator" aria-expanded="false" aria-controls="sync-panel"><i></i><span></span> ⌄</button></header>
  <div id="sync-panel" inert><div><small>В очереди <b id="count"></b></small><small>Последний обмен <b id="last"></b></small><button id="manual">Синхронизировать сейчас</button></div></div>
  <div id="summary"></div><nav>${['Добавить','История','Статистика','Ещё'].map((name,i)=>`<button data-tab="${['add','history','stats','more'][i]}">${name}</button>`).join('')}</nav><section id="panel"></section><output id="feedback" aria-live="polite"></output>`;
  $('#indicator').onclick=()=>{const p=$('#sync-panel');p.inert=!p.inert;$('#indicator').setAttribute('aria-expanded',String(!p.inert))};
  $('#manual').onclick=()=>synchronize();show('add');paintSync();
}
function show(tab){
  currentTab=tab;dirty=false;
  if(tab!=='add') editing=null;
  document.querySelectorAll('nav button').forEach(b=>b.classList.toggle('active',b.dataset.tab===tab));
  if(tab==='add')form(); if(tab==='history')history(); if(tab==='stats')stats(); if(tab==='more')more();renderTotal();
}
function paintSync(){
  if(!$('#indicator'))return;
  const status=!vault?'Локально':!navigator.onLine?'Офлайн':syncing?'Синхронизация':syncError?'Ошибка синхронизации':Object.keys(budgetVault?.conflicts()||{}).length?'Сверить лимит':pending()||!lastSync?'Ожидание':'Синхронизировано';
  $('#indicator').dataset.status=status;$('#indicator span').textContent=status;
  $('#last').textContent=lastSync?new Date(lastSync).toLocaleTimeString('ru-RU'):'—';
  $('#count').textContent=pending();$('#manual').disabled=!vault||syncing;
}
function notice(message){if($('#feedback'))$('#feedback').textContent=message}
function tone(kind, value) {
  const index = (kind === 'cat' ? CATS : PEOPLE).indexOf(value);
  return index < 0 ? '' : `style="--tone:var(--${kind}-${index})"`;
}

function choices(name, title, kind, options, selected) {
  return `<fieldset><legend>${title}</legend><div class="choices">
    ${options.map(([value, label]) => `<label class="tile tinted" ${tone(kind, value)}>
      <input type="radio" name="${name}" value="${value}" ${value === selected ? 'checked' : ''}>
      ${icon(kind==='cat'?categories[value]||'dots':value==='Together'?'star':'person')}<span>${label}</span>
    </label>`).join('')}
  </div></fieldset>`;
}

const categoryOptions = CATS.map(category => [category, category]);
const recipientOptions = PEOPLE.map(id => [id, personLabel(id)]);

function form() {
  const expense = editing || {category: CATS[0], recipient: 'Together', spent_on: today(), amount_cents: 0, note: ''};
  $('#panel').innerHTML = `<form id="expense-form">
    <label>Сумма, EUR<input required id="amount" inputmode="decimal" value="${expense.amount_cents ? expense.amount_cents / 100 : ''}" placeholder="0,00"></label>
    <input aria-label="Сумма в евро" id="range" type="range" min="0" max="150" value="${Math.min(150,Math.round(expense.amount_cents/100))}">
    <div class="ticks"><span>0 €</span><span>50 €</span><span>100 €</span><span>150 €</span></div>
    <div class="dates"><label>Дата<input required id="date" type="date" value="${escapeHtml(expense.spent_on)}"></label>
    <label>Комментарий<input id="note" maxlength="160" value="${escapeHtml(expense.note)}" placeholder="Например: Lidl"></label></div>
    ${choices('category','Категория','cat',categoryOptions,expense.category)}
    ${choices('recipient','Для кого','person',recipientOptions,expense.recipient)}
    <button class="primary">${editing ? 'Сохранить изменения' : 'Добавить расход'}</button>
    ${editing ? '<button type="button" id="cancel">Отмена</button>' : ''}
  </form>`;
  $('#range').oninput = event => $('#amount').value = event.target.value;
  $('#amount').oninput=()=>{const value=Number($('#amount').value.replace(',','.'));if(Number.isFinite(value))$('#range').value=Math.min(150,value)};
  $('#expense-form').oninput=()=>{dirty=true};
  $('#expense-form').onsubmit = submit;
  $('#cancel')?.addEventListener('click', () => { editing = null; dirty=false; form(); });
}
function escapeHtml(v){return String(v).replace(/[&<>'"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]))}
async function submit(event) {
  event.preventDefault();
  if(saving)return;
  saving=true;
  const button = event.submitter;
  if (button) button.disabled = true;
  try {
    const now = new Date().toISOString();
    const value = {...editing, id:editing?.id || uuid(), family_id:familyId || 'local',
      created_by:editing?.created_by || user?.id || 'local', created_at:editing?.created_at || now,
      updated_at:now, deleted_at:null, category:$('[name=category]:checked').value,
      recipient:$('[name=recipient]:checked').value, amount_cents:cents($('#amount').value),
      spent_on:$('#date').value, note:$('#note').value.trim()};
    await record(value,editing?._operation || null);
    editing = null; dirty=false; form(); notice('Расход сохранён');
  } catch (error) { alert(error.message); }
  finally { saving=false; if (button) button.disabled = false; }
}
function history() {
  const options=(values,label)=>'<option value="">'+label+'</option>'+values.map(([v,n])=>`<option value="${v}">${n}</option>`).join('');
  $('#panel').innerHTML=`<form class="filters"><div class="filter-line"><input aria-label="Месяц" id="month" type="month" value="${today().slice(0,7)}"><div class="filter-category"><i id="filter-icon"></i><select aria-label="Категория" id="fc">${options(categoryOptions,'Категория')}</select></div><select aria-label="Для кого" id="fp">${options(recipientOptions,'Для кого')}</select></div><details><summary>Период и сброс</summary><div class="dates"><label>С даты<input id="from" type="date"></label><label>По дату<input id="to" type="date"></label></div><button type="button" id="reset">Сбросить фильтры</button></details></form><div id="rows"></div>`;
  $('#reset').onclick=()=>{for(const id of ['month','fc','fp','from','to'])$('#'+id).value='';draw()};
  $('.filters').oninput=event=>{if(['from','to'].includes(event.target.id))$('#month').value='';if(event.target.id==='month')$('#from').value=$('#to').value=''};
  function draw() {
    const from=$('#from').value,to=$('#to').value,month=$('#month').value;
    const category=$('#fc').value,recipient=$('#fp').value;
    const filter=$('#fc'), filterIcon=$('#filter-icon');
    filterIcon.innerHTML=icon(categories[category]||'dots');
    filter.parentElement.style.setProperty('--tone','var(--cat-'+(category?CATS.indexOf(category):7)+')');
    $('#fp').style.setProperty('--tone',recipient?'var(--person-'+PEOPLE.indexOf(recipient)+')':'var(--cat-7)');
    const rows=expenses.filter(expense=>!expense.deleted_at && expense.spent_on.startsWith(month)
      && (!from||expense.spent_on>=from)&&(!to||expense.spent_on<=to)
      && (!category||category===expense.category)&&(!recipient||recipient===expense.recipient)

    ).sort((a, b) => b.spent_on.localeCompare(a.spent_on));

    const yesterday=new Date();yesterday.setDate(yesterday.getDate()-1);
    $('#rows').innerHTML=`<div class="line"><span>Операций: ${rows.length}</span><b>${euro(sum(rows))}</b></div>`+rows.map((x,i)=>{
      const d=x.spent_on,dayLabel=d===today()?'Сегодня, ':d===localDay(yesterday)?'Вчера, ':'';
      const parsed=new Date(d+'T12:00:00');
      const dateLabel=Number.isNaN(parsed.valueOf())?d:parsed.toLocaleDateString('ru-RU',{day:'numeric',month:'long',...(d.slice(0,4)!==today().slice(0,4)?{year:'numeric'}:{})});
      const group=i&&rows[i-1].spent_on===d?'':`<h3>${dayLabel}${escapeHtml(dateLabel)}</h3>`;
      return group+`<article class="entry"><i class="badge tinted" ${tone('cat',x.category)}>${icon(categories[x.category]||'dots')}</i>
      <div><b>${escapeHtml(x.note||x.category)}</b><small>${escapeHtml(x.category)} · <span class="tag tinted" ${tone('person',x.recipient)}>${escapeHtml(personLabel(x.recipient))}</span></small></div>
      <aside><b>−${euro(x.amount_cents)}</b><div><button aria-label="Редактировать" data-edit="${escapeHtml(x.id)}">${icon('edit')}</button><button aria-label="Удалить" data-del="${escapeHtml(x.id)}">${icon('trash')}</button></div></aside></article>`;
    }).join('');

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
  return `<section class="total"><small>За месяц · ${escapeHtml(month)}</small><strong>${euro(used)}</strong>
    <button data-budget="${month}">${limit?'Лимит месяца '+euro(limit):'Установить лимит'} ${icon('edit')}</button>
    ${p?`<div class="track"><i style="width:${p.width}%;background:var(--band-${p.band})"></i></div>
    <div class="line"><small>${pct(p.percent)} использовано</small><small>${p.balance<0?'Превышение':'Осталось'} ${euro(Math.abs(p.balance))}</small></div>`:''}</section>`;
}
function renderTotal(){if($('#summary'))$('#summary').innerHTML=currentTab==='add'?summary(today().slice(0,7)):''}
function stats(){
  const rows=monthRows(statsMonth), total=sum(rows),share=n=>total?n/total*100:0;
  const groups=CATS.map(c=>[c,sum(rows.filter(x=>x.category===c))]);
  const max=Math.max(1,...groups.map(x=>x[1]));
  const people=['Together','Моди','Christian','Растик'].map(id=>[id,sum(rows.filter(x=>x.recipient===id))]);
  let start=0;const segments=[];
  for(const [id,n] of people){if(!n)continue;const end=start+share(n),gap=Math.min(.6,(end-start)/6);
    segments.push(`color-mix(in srgb,var(--person-${PEOPLE.indexOf(id)}) 88%,transparent) ${start}% ${end-gap}%,transparent ${end-gap}% ${end}%`);start=end}
  $('#panel').innerHTML=`<input aria-label="Месяц статистики" id="stats-month" type="month" value="${statsMonth}">${summary(statsMonth)}
    <h2>Расходы по категориям</h2>${groups.map(([c,n])=>`<div class="chartrow" ${tone('cat',c)}><span>${icon(categories[c])} ${c}</span><i style="width:${100*n/max}%"></i><b>${euro(n)}</b><small>${pct(share(n))}</small></div>`).join('')}
    <h2>Расходы по участникам</h2><div class="distribution"><div class="donut" style="--ring:${segments.length?'conic-gradient('+segments.join(',')+')':'var(--line)'}"><div class="donut-label"><b>${euro(total)}</b><small>Всего</small></div></div>
    <ul class="legend">${people.map(([id,n])=>`<li ${tone('person',id)}><span>${personLabel(id)}</span><b>${euro(n)}</b><small>${pct(share(n))}</small></li>`).join('')}</ul></div>`;
  $('#stats-month').onchange=e=>{if(e.target.value){statsMonth=e.target.value;stats()}};
}
function showConflicts(){
  const section=$('#unresolved');
  if(!section)return;
  section.replaceChildren();
  for(const {month} of Object.values(budgetVault?.conflicts() || {})){
    if(!/^\d{4}-\d{2}$/.test(month))continue;
    const button=document.createElement('button');
    button.dataset.budget=month;button.textContent='Сверить два лимита · '+month;
    section.append(button);
  }
}
function more(){
  $('#panel').innerHTML=`<div class="settings"><fieldset><legend>Оформление</legend>${['light','dark','system'].map((v,i)=>`<button data-theme-option="${v}" aria-pressed="${document.documentElement.dataset.theme===v}">${['Светлая','Тёмная','Системная'][i]}</button>`).join('')}</fieldset>
    <button data-budget="${statsMonth}">Месячный лимит</button><div id="unresolved"></div>${vault?'<button id="archive">Резервное копирование</button><label class="file">Восстановить копию<input id="restore" type="file" accept=".json"></label>':''}
    <label class="file">Импорт истории<input id="import" type="file" accept=".tsv"></label><button id="export">Экспорт истории</button>
    ${vault?'<button id="manage">Управление семейным ключом</button>':''}<button id="updates">Проверить обновления <small>v${version}</small></button><details><summary>О приложении</summary>Семейные расходы · v${version}</details>${vault?'<button id="signout">Выйти из аккаунта</button>':''}</div>`;
  for(const [selector,symbol] of Object.entries({
    '.settings legend':'moon','.settings>button[data-budget]':'calendar','#archive':'cloud',
    '.file:has(#restore)':'download','.file:has(#import)':'upload','#export':'download',
    '#manage':'key','#updates':'refresh','.settings summary':'info','#signout':'leave'
  })) $(selector)?.insertAdjacentHTML('afterbegin',icon(symbol));
  showConflicts();
  document.querySelectorAll('[data-theme-option]').forEach(b=>b.onclick=()=>{document.documentElement.dataset.theme=b.dataset.themeOption;localStorage.setItem('tracker-theme',b.dataset.themeOption);more()});
  $('#export').onclick=()=>{if(confirm('TSV содержит незашифрованные суммы и комментарии. Скачать?'))backup()};
  $('#import').onchange=importFile;$('#updates').onclick=()=>checkUpdates(notice);
  $('#signout')?.addEventListener('click',logout);
  $('#manage')?.addEventListener('click',()=>alert('Ключ текущей семьи (храните в менеджере паролей):\n'+familySecret));
  $('#archive')?.addEventListener('click',async()=>{try{
    const data=await vault.archive({version:1,expenses,limits,conflicts:budgetVault.conflicts()});
    const url=URL.createObjectURL(new Blob([JSON.stringify(data)]));const a=document.createElement('a');a.href=url;a.download='family-'+today()+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);
  }catch(e){notice(e.message)}});
  $('#restore')?.addEventListener('change',async e=>{try{
    const data=await vault.readArchive(JSON.parse(await e.target.files[0].text()));
    if(!confirm('Добавить отсутствующие расходы и лимиты из этой копии?'))return;
    for(const row of data.expenses)if(!expenses.some(x=>x.id===row.id))await record(row);
    for(const row of data.limits)if(!budgetFor(row.month))await writeBudget(row.month,row.amount_cents,null);
    for(const row of Object.values(data.conflicts||{}))await budgetVault.restoreConflict(row);
    notice('Копия обработана');
  }catch(err){notice('Не удалось восстановить копию: '+err.message)}});
}
function backup(){const text=['id\tamount_eur\tcategory\trecipient\tdate\tnote',...expenses.filter(x=>!x.deleted_at).map(x=>[x.id,(x.amount_cents/100).toFixed(2),x.category,x.recipient,x.spent_on,x.note.replaceAll('\t',' ')].join('\t'))].join('\n');const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([text],{type:'text/tab-separated-values'}));a.download=`expenses-${today()}.tsv`;a.click();}
async function importFile(event) {
  const [header,...rows]=(await event.target.files[0].text()).trim().split(/\r?\n/);
  const fields=header.replace(/^\uFEFF/,'').split('\t');
  let added = 0, skipped = 0;
  try {
    for (const line of rows) {
      const cells=line.split('\t');
      const item=Object.fromEntries(fields.map((field,i)=>[field,cells[i] || '']));
      let amount; try {amount=cents(item.amount_eur)} catch {skipped++;continue}
      if (!(amount>0) || !/^\d{4}-\d{2}-\d{2}$/.test(item.date) || expenses.some(x=>x.id===item.id)) { skipped++; continue; }
      const id=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(item.id) ? item.id : uuid();
      const now=new Date().toISOString();
      await record({id,amount_cents:amount,category:CATS.includes(item.category)?item.category:'Другое',
        recipient:PEOPLE.includes(personId(item.recipient))?personId(item.recipient):'Together',
        spent_on:item.date,note:item.note||'',family_id:familyId||'local',created_by:user?.id||'local',
        created_at:now,updated_at:now,deleted_at:null});
      added++;
    }
    alert('Добавлено: '+added+'. Пропущено: '+skipped+'.');
  } catch (error) { alert(error.message); }
}
let syncing=false;
function schedule(delay){clearTimeout(timer);timer=setTimeout(()=>synchronize(),delay)}
async function synchronize(){
  if(!vault||syncing)return;
  if(!navigator.onLine||document.hidden){paintSync();schedule(20000);return}
  syncing=true;paintSync();
  try{
    await vault.sync();await budgetVault.sync();lastSync=Date.now();retry=0;syncError=false;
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
async function logout() {
  localStorage.removeItem(deviceAccount);
  await supabase.auth.signOut({scope:'local'});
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
  $('#app').innerHTML=`<h1>Семейные расходы</h1><form id="unlock"><label>Семейный ключ<input required id="secret" type="password" autocapitalize="none" spellcheck="false"></label>
    ${check?'':'<button type="button" id="generate">Создать ключ</button><p>Сохраните ключ в менеджере паролей и передайте второму участнику лично. Для обоих iPhone нужен один ключ.</p>'}
    <button class="primary">Открыть историю</button></form><button id="leave">Выйти</button>`;
  $('#leave').onclick=logout;
  $('#generate')?.addEventListener('click',()=>{ $('#secret').type='text'; $('#secret').value=newKey(); });
  $('#unlock').onsubmit=async event=>{
    event.preventDefault();
    if(saving)return;
    saving=true;
    const unlockButton=$('#unlock .primary');
    unlockButton.disabled=true;
    try {
      const keys=await unlock($('#secret').value);
      const {fingerprint}=keys;
      if (!check) {
        const inserted=await supabase.from('family_key_checks').insert({family_id:familyId,fingerprint});
        if (inserted.error) throw Error('Не удалось зарегистрировать ключ. Обновите страницу и используйте общий ключ семьи.');
        check=fingerprint;
      }
      if (check!==fingerprint) throw Error('Ключ не подходит для этой семьи.');
      vault=await makeVault(supabase,user.id,familyId,keys);
      localStorage.setItem(deviceAccount,JSON.stringify({user:user.id,family:familyId,fingerprint}));
      budgetVault=await makeVault(supabase,user.id,familyId,keys,'budget');familySecret=$('#secret').value.trim();
      limits=budgetVault.rows();expenses=vault.rows(); base();
      window.addEventListener('online',synchronize);
      window.addEventListener('focus',synchronize);
      window.addEventListener('offline',paintSync);
      document.addEventListener('visibilitychange',()=>{if(!document.hidden)void synchronize()});
      void synchronize();
    } catch (error) { alert(error.message); }
    finally {saving=false; unlockButton.disabled=false}
  };
}
async function init() {
  function themeChrome(){
    const theme=document.documentElement.dataset.theme;
    const dark=theme==='dark'||(theme==='system'&&window.matchMedia?.('(prefers-color-scheme: dark)').matches);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content',dark?'#191919':'#F8F8F6');
  }
  new MutationObserver(themeChrome).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener('change',themeChrome);themeChrome();
  setupUpdates(()=>!saving&&!dirty&&!editing&&!document.querySelector('dialog[open]') && !document.querySelector('#login input:focus,#secret:focus'),notice);
  if (!hasCloud) return base();
  try {
    if (!navigator.locks) throw Error('Для защищённого режима обновите Safari/iOS.');
    await navigator.locks.request('tracker-open-vault',{ifAvailable:true},async lock=>{
      if (!lock) throw Error('Трекер уже открыт на этом устройстве. Закройте другую вкладку.');
      await unlockScreen(!navigator.onLine);
      await new Promise(()=>{});
    });
  } catch (error) { $('#app').textContent=error.message+' Откройте приложение повторно.'; }
}
document.addEventListener('click',e=>{const b=e.target.closest('[data-tab]');if(b&&!saving){if(dirty&&!confirm('Отменить несохранённый ввод?'))return;if(currentTab==='add')editing=null;show(b.dataset.tab)}const budget=e.target.closest('[data-budget]');if(budget)budgetEditor(budget.dataset.budget)});init();


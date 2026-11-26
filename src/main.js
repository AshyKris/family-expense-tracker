import './style.css';
import { createClient } from '@supabase/supabase-js';
import {makeVault, newKey, unlock} from './vault.js';

const CATS=['Продукты','Кафе и рестораны','Транспорт','Дом и быт','Здоровье','Кот','Развлечения','Другое'];
const PEOPLE=['Christian','Моди','Растик','Together'];
// Persisted identifiers are deliberately independent of the visible labels.
const LABELS={'Christian':'Kristian','Моди':'Madi','Растик':'Rustik','Together':'Together'};
const personLabel=id=>LABELS[id]||id;
const personId=label=>Object.keys(LABELS).find(id=>LABELS[id]===label)||label;
const hasCloud=Boolean(import.meta.env.VITE_SUPABASE_URL&&import.meta.env.VITE_SUPABASE_ANON_KEY&&!import.meta.env.VITE_SUPABASE_URL.includes('YOUR'));
const supabase=hasCloud?createClient(import.meta.env.VITE_SUPABASE_URL,import.meta.env.VITE_SUPABASE_ANON_KEY):null;
const key='family-expenses-local-v1', queueKey='family-expenses-queue-v1';
let expenses=hasCloud ? [] : JSON.parse(localStorage.getItem(key)||'[]'), user=null, familyId='', editing=null;
let vault = null, chain = Promise.resolve();
function serialized(job) {
  const result = chain.then(job);
  chain = result.catch(() => {});
  return result;
}
function refreshRows() {
  expenses = vault.rows();
  renderTotal();
  const tab = document.querySelector('nav .active')?.dataset.tab;
  if (tab === 'history' && !document.querySelector('.filters:focus-within')) {
    // Preserve selected filters during polling.
    $('.filters')?.dispatchEvent(new Event('input'));
  }
  if (tab === 'stats') stats();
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
function today(){return new Date().toISOString().slice(0,10)}
function base(){ document.querySelector('#app').innerHTML=`<header><div><small>СЕМЕЙНЫЙ БЮДЖЕТ</small><h1>Расходы</h1></div><span id="cloud">${hasCloud?'● Синхронизация':'● Локальный режим'}</span></header><section class="total"><small id="period">За этот месяц</small><strong id="total">0 €</strong><span id="sync"></span></section><nav><button data-tab="add" class="active">Добавить</button><button data-tab="history">История</button><button data-tab="stats">Статистика</button><button data-tab="more">Ещё</button></nav><section id="panel"></section>`; show('add'); }
function show(tab){document.querySelectorAll('nav button').forEach(b=>b.classList.toggle('active',b.dataset.tab===tab)); if(tab==='add') form(); if(tab==='history') history(); if(tab==='stats') stats(); if(tab==='more') more(); renderTotal();}
function tone(kind, value) {
  const index = (kind === 'cat' ? CATS : PEOPLE).indexOf(value);
  return index < 0 ? '' : `style="--tone:var(--${kind}-${index})"`;
}

function choices(name, title, kind, options, selected) {
  return `<fieldset><legend>${title}</legend><div class="choices">
    ${options.map(([value, label]) => `<label class="tile tinted" ${tone(kind, value)}>
      <input type="radio" name="${name}" value="${value}" ${value === selected ? 'checked' : ''}>
      <span>${label}</span>
    </label>`).join('')}
  </div></fieldset>`;
}

const categoryOptions = CATS.map(category => [category, category]);
const recipientOptions = PEOPLE.map(id => [id, personLabel(id)]);

function form() {
  const expense = editing || {category: CATS[0], recipient: 'Together', spent_on: today(), amount_cents: 0, note: ''};
  $('#panel').innerHTML = `<form id="expense-form">
    <label>Сумма, EUR<input required id="amount" inputmode="decimal" type="number" min="0.01" step="0.01"
      value="${expense.amount_cents ? expense.amount_cents / 100 : ''}" placeholder="0,00"></label>
    <input aria-label="Сумма в евро" id="range" type="range" min="0" max="500" value="${Math.min(500, Math.round(expense.amount_cents / 100))}">
    ${choices('category', 'Категория', 'cat', categoryOptions, CATS.includes(expense.category) ? expense.category : 'Другое')}
    ${choices('recipient', 'Для кого', 'person', recipientOptions, PEOPLE.includes(expense.recipient) ? expense.recipient : 'Together')}
    <label>Дата<input id="date" type="date" value="${escapeHtml(expense.spent_on)}"></label>
    <label>Комментарий<input id="note" maxlength="160" value="${escapeHtml(expense.note)}" placeholder="Необязательно"></label>
    <button class="primary">${editing ? 'Сохранить изменения' : 'Добавить расход'}</button>
    ${editing ? '<button type="button" id="cancel">Отмена</button>' : ''}
  </form>`;
  $('#range').oninput = event => $('#amount').value = event.target.value;
  $('#expense-form').onsubmit = submit;
  $('#cancel')?.addEventListener('click', () => { editing = null; form(); });
}
function escapeHtml(v){return String(v).replace(/[&<>'"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]))}
async function submit(event) {
  event.preventDefault();
  const button = event.submitter;
  if (button) button.disabled = true;
  try {
    const now = new Date().toISOString();
    const value = {...editing, id:editing?.id || uuid(), family_id:familyId || 'local',
      created_by:editing?.created_by || user?.id || 'local', created_at:editing?.created_at || now,
      updated_at:now, deleted_at:null, category:$('[name=category]:checked').value,
      recipient:$('[name=recipient]:checked').value, amount_cents:Math.round(Number($('#amount').value)*100),
      spent_on:$('#date').value, note:$('#note').value.trim()};
    await record(value,editing?._operation || null);
    editing = null; form();
  } catch (error) { alert(error.message); }
  finally { if (button) button.disabled = false; }
}
function history() {
  $('#panel').innerHTML = `<div class="filters">
    <div class="dates"><label>С даты<input id="from" type="date"></label><label>По дату<input id="to" type="date"></label></div>
    <details><summary>Категория и назначение</summary>
      ${choices('filter-cat', 'Категория', 'cat', [['', 'Все категории'], ...categoryOptions], '')}
      ${choices('filter-person', 'Для кого', 'person', [['', 'Все'], ...recipientOptions], '')}
    </details>
  </div><div id="rows"></div>`;

  function draw() {
    const from = $('#from').value;
    const to = $('#to').value;
    const category = $('[name=filter-cat]:checked').value;
    const recipient = $('[name=filter-person]:checked').value;
    const rows = expenses.filter(expense =>
      !expense.deleted_at && (!from || expense.spent_on >= from) && (!to || expense.spent_on <= to)
      && (!category || expense.category === category) && (!recipient || expense.recipient === recipient)
    ).sort((a, b) => b.spent_on.localeCompare(a.spent_on));

    $('#rows').innerHTML = rows.map(expense => `
      <article class="row tinted" ${tone('cat', expense.category)}>
        <div class="expense-labels">
          <b class="tag tinted" ${tone('cat', expense.category)}>${escapeHtml(expense.category)}</b>
          <span class="tag tinted" ${tone('person', expense.recipient)}>${escapeHtml(personLabel(expense.recipient))}</span>
        </div>
        <strong>${euro(expense.amount_cents)}</strong>
        <small>${escapeHtml(expense.spent_on)}${expense.note ? ' · ' + escapeHtml(expense.note) : ''}</small>
        <div class="row-actions">
          <button type="button" aria-label="Редактировать расход" data-edit="${escapeHtml(expense.id)}">✎</button>
          <button type="button" aria-label="Удалить расход" data-del="${escapeHtml(expense.id)}">×</button>
        </div>
      </article>`).join('') || '<p class="empty">Расходов пока нет</p>';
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
function stats() {
  const month = today().slice(0, 7);
  const active = expenses.filter(expense => !expense.deleted_at && expense.spent_on.startsWith(month));
  const totals = CATS.map((category, index) => ({
    category, index,
    amount: active.filter(expense => expense.category === category).reduce((sum, expense) => sum + expense.amount_cents, 0),
  })).filter(item => item.amount > 0);
  const total = totals.reduce((sum, item) => sum + item.amount, 0);
  const max = Math.max(1, ...totals.map(item => item.amount));
  let position = 0;
  const segments = totals.map(({index, amount}) => {
    const start = position;
    const share = amount / total * 100;
    position += share;
    const gap = totals.length > 1 ? Math.min(0.8, share * 0.2) : 0;
    const end = position - gap;
    const color = `color-mix(in srgb, var(--cat-${index}) var(--ring-fill), transparent)`;
    return `${color} ${start}% ${end}%, transparent ${end}% ${position}%`;
  });
  const ring = total ? `conic-gradient(${segments.join(', ')})` : 'var(--chart-empty)';

  $('#panel').innerHTML = `<h2>${new Intl.DateTimeFormat('ru-RU', {month:'long',year:'numeric'}).format(new Date())}</h2>
    <div class="donut" style="--ring:${ring}">
      <div class="donut-label"><b>${euro(total)}</b><small>за месяц</small></div>
    </div>
    ${totals.length ? `
      <div class="bars" aria-hidden="true">
        ${totals.map(({category, amount}, index) => `<div class="bar-track" ${tone('cat', category)}>
          <i style="--height:${amount / max * 100}%"></i><span>${index + 1}</span>
        </div>`).join('')}
      </div>
      <ul class="legend" aria-label="Расходы по категориям">
        ${totals.map(({category, amount}, index) => `<li class="tag tinted" ${tone('cat', category)}>
          <span>${index + 1}. ${category}</span><b>${euro(amount)}</b>
        </li>`).join('')}
      </ul>` : '<p class="empty">Добавьте расходы, чтобы увидеть статистику.</p>'}`;
}
function more(){$('#panel').innerHTML=`<div class="actions"><button id="export">Скачать резервную копию</button><label class="file">Импорт TSV<input id="import" type="file" accept=".tsv,text/tab-separated-values"></label>${hasCloud?`<button id="signout">Выйти (${user?.email||'не выполнен вход'})</button>`:'<p>Для общей базы добавьте настройки Supabase в файл <code>.env</code> и опубликуйте проект.</p>'}</div>`;$('#export').onclick=backup;$('#import').onchange=importFile;$('#signout')?.addEventListener('click',()=>logout());}
function renderTotal(){const sum=expenses.filter(x=>!x.deleted_at&&x.spent_on.slice(0,7)===today().slice(0,7)).reduce((s,x)=>s+x.amount_cents,0);$('#total').textContent=euro(sum);}
function backup(){const text=['id\tamount_eur\tcategory\trecipient\tdate\tnote',...expenses.filter(x=>!x.deleted_at).map(x=>[x.id,(x.amount_cents/100).toFixed(2),x.category,x.recipient,x.spent_on,x.note.replaceAll('\t',' ')].join('\t'))].join('\n');const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([text],{type:'text/tab-separated-values'}));a.download=`expenses-${today()}.tsv`;a.click();}
async function importFile(event) {
  const [header,...rows]=(await event.target.files[0].text()).trim().split(/\r?\n/);
  const fields=header.replace(/^\uFEFF/,'').split('\t');
  let added = 0, skipped = 0;
  try {
    for (const line of rows) {
      const cells=line.split('\t');
      const item=Object.fromEntries(fields.map((field,i)=>[field,cells[i] || '']));
      const cents=Math.round(Number(item.amount_eur?.replace(',','.'))*100);
      if (!(cents>0) || !/^\d{4}-\d{2}-\d{2}$/.test(item.date) || expenses.some(x=>x.id===item.id)) { skipped++; continue; }
      const id=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(item.id) ? item.id : uuid();
      const now=new Date().toISOString();
      await record({id,amount_cents:cents,category:CATS.includes(item.category)?item.category:'Другое',
        recipient:PEOPLE.includes(personId(item.recipient))?personId(item.recipient):'Together',
        spent_on:item.date,note:item.note||'',family_id:familyId||'local',created_by:user?.id||'local',
        created_at:now,updated_at:now,deleted_at:null});
      added++;
    }
    alert('Добавлено: '+added+'. Пропущено: '+skipped+'.');
  } catch (error) { alert(error.message); }
}
let syncing = false;
async function synchronize() {
  if (!vault || syncing) return;
  const status = $('#sync');
  if (!navigator.onLine) { status.textContent='Без сети · в очереди: '+vault.pending(); return; }
  syncing = true;
  try {
    await serialized(async () => { await vault.sync(); refreshRows(); });
    status.textContent='Синхронизировано';
  } catch (error) {
    refreshRows();
    status.textContent=error.message+' · в очереди: '+vault.pending();
    if (error.message.startsWith('Конфликт:')) alert(error.message);
  } finally { syncing=false; }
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
    if (member.error) throw Error('Не удалось проверить членство в семье. Проверьте доступ и сеть.');
    familyId=member.data.family_id;
  }
  let check=offline ? account.fingerprint : null;
  if (!offline) {
    const result=await supabase.from('family_key_checks').select('fingerprint').eq('family_id',familyId).maybeSingle();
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
    try {
      const {key:secret,fingerprint}=await unlock($('#secret').value);
      if (!check) {
        const inserted=await supabase.from('family_key_checks').insert({family_id:familyId,fingerprint});
        if (inserted.error) throw Error('Не удалось зарегистрировать ключ. Обновите страницу и используйте общий ключ семьи.');
        check=fingerprint;
      }
      if (check!==fingerprint) throw Error('Ключ не подходит для этой семьи.');
      vault=await makeVault(supabase,user.id,familyId,secret);
      localStorage.setItem(deviceAccount,JSON.stringify({user:user.id,family:familyId,fingerprint}));
      expenses=vault.rows(); base();
      window.addEventListener('online',synchronize);
      window.addEventListener('focus',synchronize);
      setInterval(()=>{if(!document.hidden) void synchronize();},20000);
      void synchronize();
    } catch (error) { alert(error.message); }
  };
}
async function init() {
  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    navigator.serviceWorker.register('./sw.js', {scope:'./'}).catch(() => {
      alert('Не удалось подготовить офлайн-режим. Откройте приложение снова при подключении к сети.');
    });
  }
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
document.addEventListener('click',e=>{const b=e.target.closest('[data-tab]');if(b)show(b.dataset.tab)});init();


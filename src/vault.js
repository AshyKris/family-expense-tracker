const encoder = new TextEncoder();
const decoder = new TextDecoder();
const encode = bytes => btoa(Array.from(bytes, n => String.fromCharCode(n)).join(''));
const decode = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));
export const newKey = () => encode(crypto.getRandomValues(new Uint8Array(32)));

export async function unlock(text) {
  const bytes = decode(text.trim());
  if (bytes.length !== 32) throw Error('Нужен семейный ключ из 32 байт.');
  const key = await crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt','decrypt']);
  const derivationKey = await crypto.subtle.importKey('raw', bytes, 'HKDF', false, ['deriveKey']);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const fingerprint = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2,'0')).join('');
  return {key, derivationKey, fingerprint};
}

function budgetKey(derivationKey, family, purpose) {
  return crypto.subtle.deriveKey({
    name:'HKDF', hash:'SHA-256', salt:encoder.encode(family),
    info:encoder.encode('family-expense-tracker/budget/v1/'+purpose),
  }, derivationKey, {name:'AES-GCM', length:256}, false, ['encrypt','decrypt']);
}

function parameters(iv, context) {
  return {name:'AES-GCM', iv, additionalData:encoder.encode(JSON.stringify(context))};
}
export async function seal(key, value, context) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const bytes = await crypto.subtle.encrypt(parameters(iv, context), key, encoder.encode(JSON.stringify(value)));
  return {nonce:encode(iv), ciphertext:encode(new Uint8Array(bytes))};
}
export async function open(key, box, context) {
  const bytes = await crypto.subtle.decrypt(parameters(decode(box.nonce), context), key, decode(box.ciphertext));
  return JSON.parse(decoder.decode(bytes));
}
// Only local commits hold this lock. Slow HTTP must never block offline entry.
export async function makeVault(api, user, family, keys, kind = 'expense') {
  if (kind !== 'expense' && kind !== 'budget') throw Error('Unknown vault kind');
  // Keep expense keys and v1 ciphertext compatible. Budget rows and budget
  // caches are separate encryption domains shared deterministically by both phones.
  const key = kind === 'budget' ? await budgetKey(keys.derivationKey,family,'revision') : keys.key;
  const cacheKey = kind === 'budget' ? await budgetKey(keys.derivationKey,family,'cache') : keys.key;
  const idField = kind + '_id';
  const table = kind + '_revisions';
  const slot = (kind === 'expense' ? 'family-vault-v1:' : 'family-budget-v1:') + family + ':' + user;
  const localContext = ['cache', slot];
  const context = row => [kind,1,row.family_id,row[idField],row.revision,row.operation_id,row.actor];
  const cached = localStorage.getItem(slot);
  let state = cached ? await open(cacheKey,JSON.parse(cached),localContext) : {heads:{},queue:[]};
  let tail = Promise.resolve();
  function change(transform) {
    const result = tail.then(async () => {
      const next = await transform(state);
      if (!next) return;
      localStorage.setItem(slot,JSON.stringify(await seal(cacheKey,next,localContext)));
      state = next;
    });
    tail = result.catch(()=>{});
    return result;
  }
  function latest() {
    const rows = {...state.heads};
    for (const item of state.queue) rows[item.box[idField]] = item;
    return rows;
  }
  async function operation(value, expected) {
    const current = latest()[value.id];
    if ((current?.box.operation_id || null) !== expected) throw Error('Запись изменилась. Проверьте новую версию перед сохранением.');
    const box = {family_id:family,[idField]:value.id,revision:(current?.box.revision || 0)+1, actor:user,operation_id:crypto.randomUUID()};
    const clean = {...value};
    delete clean._operation;
    return {value:clean,box:{...box,...await seal(key,clean,context(box))}};
  }
  function enqueue(value, expected) {
    return change(async s => ({...s, queue:[...s.queue,await operation(value,expected)]}));
  }
  async function sync() {
    const pulled = {};
    for (let start=0;;start+=500) {
      const {data,error} = await api.from(table).select('*').eq('family_id',family).order(idField).order('revision').range(start,start+499);
      if (error) throw error;
      for (const box of data) {
        const id = box[idField];
        if (box.revision <= (state.heads[id]?.box.revision || 0)) continue;
        const value = await open(key,box,context(box));
        if (value.id !== id) throw Error('Не удалось проверить запись.');
        pulled[id] = {box,value};
      }
      if (data.length < 500) break;
    }
    if (Object.keys(pulled).length) await change(s => ({...s,heads:{...s.heads,...pulled}}));
    for (const op of [...state.queue]) {
      const body = op.box, id = body[idField];
      const {error} = await api.from(table).insert(body);
      if (error && error.code !== '23505') throw error;
      if (error) {
        const check = await api.from(table).select('*').eq('family_id',family).eq(idField,id).eq('revision',body.revision).maybeSingle();
        if (check.error) throw check.error;
        const remote = check.data;
        if (!remote) throw Error('Сервер не подтвердил запись. Операция сохранена в очереди.');
        if (remote.operation_id !== body.operation_id || remote.ciphertext !== body.ciphertext || remote.nonce !== body.nonce || remote.actor !== body.actor) {
          const winner = {box:remote,value:await open(key,remote,context(remote))};
          await change(async s => {
            const local = s.queue.filter(item=>item.box[idField]===id).at(-1).value;
            const queue = s.queue.filter(item=>item.box[idField]!==id);
            const heads = {...s.heads};
            if ((heads[id]?.box.revision || 0)<remote.revision) heads[id]=winner;
            if (kind === 'budget') return {...s,heads,queue,conflicts:{...s.conflicts,[id]:local}};
            const copy = {...local,id:crypto.randomUUID(),deleted_at:null,note:
              (local.deleted_at ? '[Конфликт удаления] ' : '[Конфликт правки] ') + (local.note||'')};
            return {...s,heads,queue:[...queue,await operation(copy,null)]};
          });
          throw Error(kind === 'budget' ? 'Конфликт лимита. Откройте месячный лимит и выберите вариант.' : 'Конфликт расхода. Обе версии сохранены в истории.');
        }
      }
      await change(s => {
        const heads = {...s.heads};
        if ((heads[id]?.box.revision || 0)<body.revision) heads[id]=op;
        return {...s,heads,queue:s.queue.filter(item=>item.box.operation_id!==body.operation_id)};
      });
    }
  }
  function resolve(value, expected) {
    return change(async s => {
      const conflicts = {...s.conflicts};
      delete conflicts[value.id];
      return {...s,conflicts,queue:[...s.queue,await operation(value,expected)]};
    });
  }
  return {enqueue,sync,resolve,conflicts:()=>({...state.conflicts}),pending:()=>state.queue.length,
    restoreConflict:value=>change(s=>s.conflicts?.[value.id]?null:{...s,conflicts:{...s.conflicts,[value.id]:value}}),
    rows:()=>Object.values(latest()).map(p=>({...p.value,_operation:p.box.operation_id})),
    archive:values=>seal(key,values,['archive',1,family]),
    readArchive:box=>open(key,box,['archive',1,family])};
}

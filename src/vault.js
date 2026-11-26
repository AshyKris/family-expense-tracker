const encoder = new TextEncoder();
const decoder = new TextDecoder();
const encode = bytes => btoa(Array.from(bytes, n => String.fromCharCode(n)).join(''));
const decode = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));
export const newKey = () => encode(crypto.getRandomValues(new Uint8Array(32)));

export async function unlock(text) {
  const bytes = decode(text.trim());
  if (bytes.length !== 32) throw Error('Нужен семейный ключ из 32 байт.');
  const key = await crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt','decrypt']);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const fingerprint = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2,'0')).join('');
  return {key, fingerprint};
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
const context = row => ['expense',1,row.family_id,row.expense_id,row.revision,row.operation_id,row.actor];

// One atomic localStorage value contains the encrypted cache and pending envelopes.
// Server and local writes are serialised by the caller. Each operation is persisted before transport.
export async function makeVault(api, user, family, key) {
  const slot = 'family-vault-v1:' + family + ':' + user;
  const localContext = ['cache',slot];
  const cached = localStorage.getItem(slot);
  let state = cached ? await open(key, JSON.parse(cached), localContext) : {heads:{}, queue:[]};
  async function commit(next) {
    localStorage.setItem(slot, JSON.stringify(await seal(key,next,localContext)));
    state = next;
  }
  function latest() {
    const rows = {...state.heads};
    for (const op of state.queue) rows[op.box.expense_id] = op;
    return rows;
  }
  async function operation(value, expected) {
    const current = latest()[value.id];
    if ((current?.box.operation_id || null) !== expected) throw Error('Расход изменился. Откройте его ещё раз; введённый вариант остался в форме.');
    const box = {family_id:family, expense_id:value.id, revision:(current?.box.revision || 0)+1,
      actor:user, operation_id:crypto.randomUUID()};
    const clean = {...value};
    delete clean._operation;
    Object.assign(box, await seal(key, clean, context(box)));
    return {box,value:clean};
  }
  async function enqueue(value, expected) {
    const op = await operation(value,expected);
    await commit({...state, queue:[...state.queue,op]});
  }
  async function sync() {
    // Pull pages in stable key order. Later polls also pick up concurrent inserts.
    const heads = {...state.heads};
    for (let start=0;;start+=500) {
      const {data,error} = await api.from('expense_revisions').select('*').eq('family_id',family)
        .order('expense_id').order('revision').range(start,start+499);
      if (error) throw error;
      for (const box of data) {
        if ((heads[box.expense_id]?.box.revision || 0) >= box.revision) continue;
        const value = await open(key,box,context(box));
        if (value.id !== box.expense_id) throw Error('Ошибка проверки идентификатора расхода.');
        heads[box.expense_id] = {box,value};
      }
      if (data.length < 500) break;
    }
    await commit({...state,heads});
    for (const op of [...state.queue]) {
      const body = op.box;
      const {error} = await api.from('expense_revisions').insert(body);
      if (error && error.code !== '23505') throw error;
      if (error) {
        const check = await api.from('expense_revisions').select('operation_id,ciphertext,nonce').eq('family_id',family)
          .eq('expense_id',body.expense_id).eq('revision',body.revision).maybeSingle();
        if (check.error) throw check.error;
        if (check.data?.operation_id !== body.operation_id || check.data.ciphertext !== body.ciphertext || check.data.nonce !== body.nonce) {
          // Keep the server history and preserve the entire local branch (even a deleted draft)
          // as a distinct visible record. Never treat a stale delete as permission to delete the new head.
          const branch = state.queue.filter(p => p.box.expense_id === body.expense_id);
          const last = branch.at(-1).value;
          const copy = {...last,id:crypto.randomUUID(),deleted_at:null,
            note:(last.deleted_at ? '[Конфликт удаления] ' : '[Конфликт правки] ') + (last.note || '')};
          const preserved = await operation(copy,null);
          await commit({...state,queue:[...state.queue.filter(p => p.box.expense_id !== body.expense_id),preserved]});
          throw Error('Конфликт: ваш вариант сохранён отдельной записью. Проверьте обе версии в истории.');
        }
      }
      const nextHeads = {...state.heads};
      if ((nextHeads[body.expense_id]?.box.revision || 0) < body.revision) nextHeads[body.expense_id] = op;
      await commit({heads:nextHeads,queue:state.queue.filter(p=>p.box.operation_id !== body.operation_id)});
    }
  }
  return {enqueue,sync, rows:()=>Object.values(latest()).map(p=>({...p.value,_operation:p.box.operation_id})),
    pending:()=>state.queue.length};
}

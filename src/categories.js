import {categories} from './editorial.js';

export const PALETTE = ['#91AF80','#D0A078','#819FBF','#A99BBE','#CB9298','#B69A76',
  '#83B6B3','#A4A5AC','#D8C17C','#B77D5D','#D9A0B7','#79BDB5'];
export const UNASSIGNED = 'uncategorized', UNKNOWN = 'awaiting-category';
export const validId = id => typeof id==='string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);
const normalize = text => text.normalize('NFKC').trim().replace(/\s+/gu,' ');
const canonical = text => normalize(text).toLocaleLowerCase('ru-RU');
export function categoryInfo(id, rows) {
  if (Object.hasOwn(categories,id)) return {id,name:id,color:PALETTE[Object.keys(categories).indexOf(id)],icon:categories[id]};
  const row=rows.find(item=>item.id===id);
  if (row && !row.deleted) return {...row,color:PALETTE.includes(row.color)?row.color:'#858585',icon:'tag'};
  return row?.deleted || id===UNASSIGNED
    ? {id:UNASSIGNED,name:'Без категории',color:'#858585',icon:'tag'}
    : {id:UNKNOWN,name:'Категория уточняется',color:'#858585',icon:'tag'};
}
export function categoryInput(id, name, color, rows) {
  if (!validId(id) || !PALETTE.includes(color)) throw Error('Выберите цвет категории.');
  const label=normalize(name);
  if (!label || label.length>100) throw Error('Введите название от 1 до 100 символов.');
  const names=[...Object.keys(categories),'Без категории','Категория уточняется',...rows.filter(r=>r.id!==id&&!r.deleted).map(r=>r.name)];
  if (names.some(other=>canonical(other)===canonical(label))) throw Error('Категория с таким названием уже есть.');
  return {id,name:label,color,deleted:false};
}
// Import merges by UUID. A tombstone is permanent, even in an older backup.
export function importedCategory(row, current) {
  if (!validId(row?.id) || current?.deleted) return null;
  if (row.deleted===true) return {id:row.id,deleted:true};
  if (current || row.deleted!==false || typeof row.name!=='string' || !normalize(row.name) || row.name.length>100 || !PALETTE.includes(row.color)) return null;
  return {id:row.id,name:normalize(row.name),color:row.color,deleted:false};
}
export function exportTSV(expenses, rows) {
  const fields=['id','amount_eur','category','recipient','date','note','record_type','name','color','deleted'];
  const lines=[fields];
  for (const c of rows) lines.push([c.id,'','','','','','category',c.deleted?'':c.name,c.deleted?'':c.color,String(c.deleted)]);
  for (const x of expenses.filter(x=>!x.deleted_at)) lines.push([x.id,(x.amount_cents/100).toFixed(2),x.category,x.recipient,x.spent_on,x.note,'expense']);
  return lines.map(line=>line.map(value=>String(value??'').replace(/[\t\r\n]+/g,' ')).join('\t')).join('\n');
}

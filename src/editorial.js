export const categories = {
  'Продукты':'basket','Кафе и рестораны':'utensils','Транспорт':'bus','Дом и быт':'house',
  'Здоровье':'heart','Кот':'paw','Развлечения':'game','Другое':'dots',
};
const paths = {
  face:'M8 3H5a2 2 0 0 0-2 2v3m13-5h3a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h3m8 0h3a2 2 0 0 0 2-2v-3M8 8v2m8-2v2m-4-1v5h-2m-2 2q4 4 8 0',
  tag:'M3 3h8l10 10-8 8L3 11z M7 7h.1',
  basket:'M3 10h18l-2 10H5z M7 10l4-7m6 7-4-7m-4 11v3m5-3v3',
  utensils:'M4 3v7q3 4 6 0V3M7 3v18m13-18q-6 4-6 11h5m1-11v18',
  bus:'M4 18V6q0-3 3-3h10q3 0 3 3v12z M4 12h16M7 16h1m8 0h1M6 18v3m12-3v3',
  house:'M2 11l10-9 10 9m-18-1v11h6v-7h4v7h6V10',
  heart:'M2 10C1 3 8 1 12 7c4-6 11-4 10 3-1 4-6 8-10 12-4-4-8-7-10-12z M4 12h4l2-4 3 8 2-4h5',
  paw:'M7 13q5-7 10 0t-5 6q-9 3-5-6z M3 8a2 3 0 1 0 4 0a2 3 0 1 0-4 0 M8 5a2 3 0 1 0 4 0a2 3 0 1 0-4 0 M14 5a2 3 0 1 0 4 0a2 3 0 1 0-4 0 M19 10a2 3 0 1 0 4 0a2 3 0 1 0-4 0',
  game:'M7 6h10q4 0 5 10t-7-1H9q-9 10-7 0t5-9z M6 9v5m-2-2h5m7-2h1m2 3h1',
  dots:'M3 12h2m6 0h2m6 0h2',person:'M8 7a4 4 0 1 0 8 0a4 4 0 1 0-8 0 M3 21v-2q0-9 9-9t9 9v2z',
  star:'m12 2 3 7 7 1-5 5 1 7-6-4-6 4 1-7-5-5 7-1z',
  edit:'m4 16 12-12 4 4L8 20l-5 1z M13 7l4 4',
  moon:'M20 15A9 9 0 0 1 9 3a9 9 0 1 0 11 12z',
  calendar:'M3 6h18v15H3z M7 3v6m10-6v6M3 11h18',
  cloud:'M7 18H6a4 4 0 0 1-1-8 7 7 0 0 1 13-1 5 5 0 0 1 1 9h-2m-5 3V10m-4 4 4-4 4 4',
  upload:'M3 16v5h18v-5m-9 0V3m-5 5 5-5 5 5', download:'M3 16v5h18v-5m-9-15v13m-5-5 5 5 5-5',
  key:'M14 4a5 5 0 1 1-1 8l-7 8H3v-3l8-8a5 5 0 0 1 3-5z M16 7h1',
  refresh:'M20 9a8 8 0 0 0-14-4L3 8m0-5v5h5m-4 7a8 8 0 0 0 14 4l3-3m0 5v-5h-5',
  info:'M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0m9-1v7m0-12v2',
  leave:'M10 3H3v18h7m-2-9h13m-5-5 5 5-5 5',
  trash:'M3 6h18M9 6V3h6v3M6 7l1 14h10l1-14m-8 3v8m4-8v8',
};
export function icon(name) {
  return '<svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="'+paths[name]+'"/></svg>';
}
export function cents(input) {
  const value=String(input).trim().replace(',','.');
  if (!/^\d+(?:\.\d{1,2})?$/.test(value)) throw Error('Введите положительную сумму с точностью до цента.');
  const [whole,part='']=value.split('.');
  const result=Number(whole)*100+Number(part.padEnd(2,'0'));
  if (!Number.isSafeInteger(result)||result<=0) throw Error('Некорректная сумма.');
  return result;
}
export function budgetProgress(amount,limit) {
  if (!limit) return null;
  const percent=amount/limit*100;
  return {percent,width:Math.min(100,percent),balance:limit-amount,
    band:percent>100?4:percent>=90?3:percent>=75?2:percent>=50?1:0};
}
export function localDay(date=new Date()) {
  return [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
}
export function previousMonth(month) {
  const [year,num]=month.split('-').map(Number);
  return localDay(new Date(year,num-2,1)).slice(0,7);
}
export async function budgetId(family,month) {
  const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('family-budget:'+family+':'+month)));
  hash[6]=(hash[6]&15)|128; hash[8]=(hash[8]&63)|128;
  const hex=Array.from(hash.slice(0,16),v=>v.toString(16).padStart(2,'0')).join('');
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
}

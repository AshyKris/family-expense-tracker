import {localDay} from './editorial.js';

const stops=[[0,'#A8C6A0'],[25,'#BBCB90'],[50,'#D8C17C'],[75,'#CC9A6B'],[100,'#B76B62'],[120,'#A04D49']];
export function progressColor(percent) {
  const p=Math.max(0,Math.min(120,percent));
  const end=stops.findIndex(([point])=>point>=p);
  if (p===stops[end][0]) return stops[end][1];
  const [lo,a]=stops[end-1],[hi,b]=stops[end];
  const blend=(i)=>{
    const x=parseInt(a.slice(i,i+2),16),y=parseInt(b.slice(i,i+2),16);
    return Math.round(x+(y-x)*(p-lo)/(hi-lo)).toString(16).padStart(2,'0');
  };
  return ('#'+[1,3,5].map(blend).join('')).toUpperCase();
}
export function dailyBudget(month,limit,spent,now=new Date()) {
  if (!limit || month!==localDay(now).slice(0,7)) return null;
  const days=new Date(now.getFullYear(),now.getMonth()+1,0).getDate()-now.getDate()+1;
  return {days,cents:Math.floor(Math.max(0,limit-spent)/days)};
}
export function monthTitle(month) {
  const [y,m]=month.split('-').map(Number);
  const label=new Date(y,m-1,1).toLocaleDateString('ru-RU',{month:'long'});
  return label[0].toUpperCase()+label.slice(1)+' '+y;
}
export function spendingTrend(expenses,length=6,now=new Date()) {
  const totals=new Map(), current=localDay(now).slice(0,7);
  let first=null;
  for (const row of expenses) {
    const month=row.spent_on.slice(0,7);
    if(month>current) continue;
    if(first===null||month<first) first=month;
    // A known month remains observable when its final expense is removed.
    if(row.deleted_at) continue;
    totals.set(month,(totals.get(month)||0)+row.amount_cents);
  }
  const points=Array.from({length},(_,i)=>{
    const date=new Date(now.getFullYear(),now.getMonth()-length+i+1,1);
    const month=localDay(date).slice(0,7);
    return {month,label:date.toLocaleDateString('ru-RU',{month:'short'}).replace('.',''),
      cents:first!==null && month>=first ? totals.get(month)||0 : null};
  });
  const finished=points.slice(0,-1).filter(p=>p.cents!==null);
  return {points,average:finished.length?Math.round(finished.reduce((s,p)=>s+p.cents,0)/finished.length):null,
    previous:points.at(-2).cents,current:points.at(-1).cents};
}

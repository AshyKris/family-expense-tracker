import test from 'node:test';
import assert from 'node:assert/strict';
import {progressColor,dailyBudget,spendingTrend} from '../src/metrics.js';
import {categoryInput,categoryInfo,importedCategory,exportTSV,UNASSIGNED,UNKNOWN,PALETTE} from '../src/categories.js';

test('budget color is continuous at every stop and daily cents follow local calendar dates',()=>{
  const stops=[[0,'#A8C6A0'],[25,'#BBCB90'],[50,'#D8C17C'],[75,'#CC9A6B'],[100,'#B76B62'],[120,'#A04D49']];
  for (const [p,color] of stops) for(const delta of [-.0001,0,.0001])assert.equal(progressColor(p+delta),color);
  assert.equal(progressColor(48),'#D6C27E');assert.equal(progressColor(800),stops.at(-1)[1]);
  const d=(m,day)=>new Date(2024,m-1,day,23,59);
  assert.deepEqual(dailyBudget('2024-11',50000,28400,d(11,27)),{days:4,cents:5400});
  assert.deepEqual(dailyBudget('2024-02',105,1,d(2,27)),{days:3,cents:34});
  assert.deepEqual(dailyBudget('2024-02',100,101,d(2,29)),{days:1,cents:0});
  assert.deepEqual(dailyBudget('2024-03',350,1,d(3,1)),{days:31,cents:11});
  for(const month of ['2024-02','2024-04'])assert.equal(dailyBudget(month,100,0,d(3,1)),null);
  assert.equal(dailyBudget('2024-03',null,10,d(3,1)),null);
});
test('trend excludes months before history and the current month from averages, and counts real zeroes',()=>{
  const now=new Date(2026,0,5),rows=[{spent_on:'2025-11-09',amount_cents:501},{spent_on:'2026-01-01',amount_cents:202}];
  for(const n of [6,12]){
    const t=spendingTrend(rows,n,now);assert.equal(t.points.length,n);assert.deepEqual(t.points.slice(-4).map(x=>x.cents),[null,501,0,202]);
    assert.equal(t.average,251);assert.equal(t.previous,0);assert.equal(t.current,202);
    assert.equal(spendingTrend([],n,now).average,null);
  }
  rows[0].amount_cents=100;assert.equal(spendingTrend(rows,6,now).average,50);
  rows[0].deleted_at='now';assert.equal(spendingTrend(rows,6,now).average,0);assert.equal(spendingTrend(rows,6,now).points.at(-3).cents,0);
  assert.equal(spendingTrend([{spent_on:'2027-01-01',amount_cents:1}],6,now).current,null);
});
test('custom UUIDs, names, neutral groups and durable tombstones survive TSV and backup merges',()=>{
  const id=crypto.randomUUID(),row=categoryInput(id,'  Моя   категория  ',PALETTE[2],[]);
  assert.equal(row.name,'Моя категория');assert.equal(categoryInfo(id,[row]).id,id);
  for(const name of ['моя категория','продукты','   '])assert.throws(()=>categoryInput(crypto.randomUUID(),name,PALETTE[1],[row]));
  assert.equal(categoryInfo(id,[]).id,UNKNOWN);
  const gone=importedCategory({id,deleted:true},row);
  assert.equal(categoryInfo(id,[gone]).id,UNASSIGNED);assert.equal(importedCategory(row,gone),null);
  assert.equal(importedCategory(gone,gone),null);
  const next=categoryInput(crypto.randomUUID(),row.name,PALETTE[0],[gone]);assert.notEqual(next.id,row.id);
  const text=exportTSV([{id:crypto.randomUUID(),spent_on:'2026-01-01',note:'test',recipient:'Together',category:id,amount_cents:12}],[gone,next]);
  assert.ok(text.includes('category\t\t\ttrue'));assert.ok(text.includes('0.12\t'+id));assert.ok(text.includes(next.id));
});

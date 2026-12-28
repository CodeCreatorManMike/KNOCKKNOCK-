import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {handleCrew} from './crew.mjs';
import {buildBooks,handleFinance,londonToday} from './finance.mjs';
import {addTimingSafeEqual,localD1} from './local-d1.mjs';

addTimingSafeEqual();
const origin='https://promoters.example', password=randomUUID();
const entry=(date,line,amount,more={})=>({id:randomUUID(),date,what:line,line,amount,paid_by:'Business account',paid_back:0,receipt:'saved',event:'',notes:'',created:'',...more});
const sub=(more={})=>({id:randomUUID(),service:'Tool',purpose:'',line:'subscriptions',price:1000,billing:'monthly',status:'active',
  starts:'2026-11-30',ends:'',paid_by:'Business account',paid_back_to:'',created:'',...more});
const books=(data,today='2029-08-31',filter)=>buildBooks({entries:[],subscriptions:[],manual:[],...data},today,filter);
const totals=(result,id)=>result.pnl.find(row=>row.id===id).cells.map(cell=>cell.total);
const dates=result=>result.log.rows.filter(row=>row.subscription).map(row=>row.date).reverse();

function setup(t) {
  const sqlite=new DatabaseSync(':memory:');
  t.after(()=>sqlite.close());
  for(const file of ['crew.sql','crew-rewards.sql','crew-fixr-reps.sql','crew-sales-sheet.sql','crew-ticket-perks.sql','finance.sql','finance-fixr.sql']) sqlite.exec(readFileSync(new URL(file,import.meta.url),'utf8'));
  const env={DB:localD1(sqlite),CREW_ACCESS_PASSWORD:password,CREW_ADMIN_TOKEN:randomUUID()};
  const call=(route,body={},{cookie,headers={}}={})=>handleCrew(new Request(origin+'/api/crew/'+route,{method:'POST',
    body:typeof body==='string'?body:JSON.stringify(body),headers:{origin,'content-type':'application/json',...(cookie && {cookie}),...headers}}),env);
  const signIn=async()=>(await call('access/login',{password})).headers.get('set-cookie').split(';')[0];
  return {sqlite,env,call,signIn};
}
const cost=(more={})=>({id:randomUUID(),date:'2026-12-01',what:'Posters',line:'print',amount:'12.50',paid_by:'Ivan',paid_back:false,receipt:'missing',event:'Night Shift',notes:'',...more});

test('P&L adds up at every subtotal, and refunds and discounts reduce net sales',()=>{
  const lines={tickets:100000,'venue-deals':20000,'merch-sales':5000,sponsorship:10000,refunds:3000,discounts:2000,
    'venue-hire':30000,performers:15000,production:4000,photo:3000,staff:8000,'merch-stock':2000,
    marketing:6000,print:1500,branding:2500,equipment:3500,travel:500,legal:1000,insurance:4000,
    subscriptions:1200,website:800,'bank-fees':700,other:300};
  const result=books({entries:Object.entries(lines).map(([line,amount])=>entry('2027-02-12',line,amount))});
  const expected={'net-sales':130000,'total-cost-of-sales':62000,'gross-profit':68000,'total-operating':19000,'before-other':49000,'total-other':3000,'net-profit':46000};
  for(const [id,amount] of Object.entries(expected)) assert.deepEqual(totals(result,id),[amount,0,0],id);
  assert.equal(result.pnl.filter(row=>row.type==='line').length,25);
  assert.equal(result.summary.netSales,130000);
  assert.equal(result.summary.costs,84000);
  assert.equal(result.summary.netProfit,46000);
  assert.equal(result.spend[0].name,'Venue hire');
  assert.deepEqual(result.months[0],{month:'2027-02',in:133000,out:87000});
});

test('years turn over on 1 September, and earlier costs count in Year 1',()=>{
  const result=books({entries:[['2026-06-10',1],['2026-08-31',2],['2026-09-01',4],['2027-08-31',8],['2027-09-01',16],['2028-08-31',32],['2028-09-01',64],['2029-08-31',128]]
    .map(([date,amount])=>entry(date,'travel',amount))});
  assert.deepEqual(totals(result,'travel'),[15,48,192]);
  assert.deepEqual(totals(result,'net-profit'),[-15,-48,-192]);
});

test('subscription charges land on the dates they are paid',()=>{
  const of=(more,today='2027-12-31')=>books({subscriptions:[sub(more)]},today);
  assert.deepEqual(dates(of({},'2027-04-01')),['2026-11-30','2026-12-30','2027-01-30','2027-02-28','2027-03-30']);
  assert.deepEqual(dates(of({billing:'quarterly'})),['2026-11-30','2027-02-28','2027-05-30','2027-08-30','2027-11-30']);
  assert.deepEqual(dates(of({billing:'yearly',starts:'2024-02-29'},'2028-03-01')),['2024-02-29','2025-02-28','2026-02-28','2027-02-28','2028-02-29']);
  assert.deepEqual(dates(of({status:'cancelled',ends:'2026-12-30'})),['2026-11-30','2026-12-30']);
  assert.deepEqual(dates(of({ends:'2027-01-29'})),['2026-11-30','2026-12-30']);
  assert.deepEqual(dates(of({status:'trial'})),[]);
  assert.deepEqual(dates(of({status:'check',price:null})),[]);
  assert.deepEqual(dates(of({starts:'2028-01-01'})),[]);
  const yearly=of({starts:'2026-12-10',billing:'yearly',price:12000,line:'website'},'2028-01-01');
  assert.deepEqual(totals(yearly,'website'),[12000,12000,0]);
  assert.deepEqual([yearly.subscriptions[0].perMonth,yearly.subscriptions[0].perYear,yearly.subscriptions[0].paid,yearly.subscriptions[0].next],[1000,12000,24000,'2028-12-10']);
  assert.equal(of({ends:'2027-01-29'}).subscriptions[0].next,null);
  assert.equal(of({ends:'2027-01-29'}).summary.perMonth,0);
  assert.equal(of({status:'trial',starts:'2028-01-15'}).subscriptions[0].next,'2028-01-15');
  assert.equal(books({subscriptions:[sub(),sub({billing:'quarterly'}),sub({status:'trial'})]}).summary.perMonth,1333);
});

test('forecasts reach the P&L only, and are flagged',()=>{
  const result=books({entries:[entry('2027-10-01','tickets',500)],manual:[{line:'tickets',year:2,amount:9000},{line:'venue-hire',year:3,amount:700}]});
  assert.deepEqual(totals(result,'net-profit'),[0,9500,-700]);
  assert.deepEqual(result.pnl.find(row=>row.id==='net-sales').cells.map(cell=>cell.forecast),[false,true,false]);
  assert.equal(result.summary.netProfit,500);
  assert.equal(result.summary.costs,0);
});

test('owed to founders covers logged costs, refunds and subscriptions until paid back',()=>{
  const mine={paid_by:'Ivan'};
  const result=books({entries:[entry('2026-12-01','print',1000,mine),entry('2026-12-01','print',2000,{...mine,paid_back:1}),
    entry('2026-12-01','refunds',300,mine),entry('2026-12-01','print',9000,{receipt:'missing'})],
    subscriptions:[sub({...mine,starts:'2026-10-05',paid_back_to:'2026-11-05'})]},'2026-12-14');
  assert.equal(result.summary.owed,2300);
  assert.deepEqual({...result.summary.owedBy},{Ivan:2300});
  assert.equal(result.summary.receiptsMissing,1);
});

test('log totals follow the filters',()=>{
  const data={entries:[entry('2027-02-12','tickets',900,{event:'Night Shift'}),entry('2027-02-12','venue-hire',400,{event:'Night Shift'}),entry('2027-10-01','venue-hire',50)]};
  const read=filter=>{ const {log}=books(data,'2029-08-31',filter); return [log.rows.length,log.totals.netSales,log.totals.costs,log.totals.netProfit]; };
  assert.deepEqual(read({event:'Night Shift'}),[2,900,400,500]);
  assert.deepEqual(read({year:2}),[1,0,50,-50]);
  assert.deepEqual(read({line:'venue-hire',year:1}),[1,0,400,-400]);
});

test('every finance endpoint refuses requests without a live admin session',async t=>{
  const {sqlite,env,call,signIn}=setup(t);
  for(const action of ['view','csv','entry','entry-delete','subscription','subscription-delete','manual','unknown']) {
    for(const options of [{},{cookie:'__Host-crew-access='+'a'.repeat(64)},{cookie:'__Host-crew='+'a'.repeat(64)},{headers:{authorization:'Bearer '+env.CREW_ADMIN_TOKEN}}])
      assert.equal((await call('finance/'+action,cost(),options)).status,401,action);
  }
  const cookie=await signIn();
  assert.equal((await call('finance/view',{},{cookie})).status,200);
  assert.equal((await call('finance/view',{},{cookie,headers:{origin:'https://elsewhere.example'}})).status,403);
  assert.equal((await call('finance/entry',cost({notes:'x'.repeat(9000)}),{cookie})).status,413);
  sqlite.exec('UPDATE crew_access_sessions SET expires=unixepoch()-1');
  assert.equal((await call('finance/view',{},{cookie})).status,401);
  assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM finance_entries').get().n,0);
});

test('entries can be added, edited, exported and deleted',async t=>{
  const {sqlite,call,signIn}=setup(t), cookie=await signIn();
  const send=async(action,body)=>{ const response=await call('finance/'+action,body,{cookie}); return {status:response.status,...await response.json()}; };
  const first=cost({date:londonToday(),amount:'£1,234.5',what:'=HYPERLINK("x")'});
  assert.equal((await send('entry',first)).status,200);
  assert.equal((await send('entry',first)).status,200,'a retry is safe');
  let view=await send('view',{});
  assert.equal(view.log.rows.length,1);
  assert.equal(view.log.rows[0].amount,123450);
  assert.equal(view.summary.owed,123450);
  const file=await call('finance/csv',{},{cookie});
  const text=await file.text();
  assert.match(text,/"'=HYPERLINK\(""x""\)"/);
  assert.match(text,/"1234\.50","-1234\.50","Ivan","Not yet","missing"/);
  await send('entry',{...first,paid_back:true,receipt:'saved'});
  view=await send('view',{});
  assert.equal(view.summary.owed,0);
  assert.equal(view.summary.receiptsMissing,0);
  await send('entry',{...first,line:'tickets',event:'Other night'});
  assert.equal(sqlite.prepare('SELECT paid_by FROM finance_entries').get().paid_by,'','money in has no payer');
  for(const bad of [{amount:'0'},{amount:'-5'},{amount:'12,50'},{amount:'1.234'},{amount:5},{date:'2027-02-30'},{date:'2999-01-01'},{line:'nope'},{line:'constructor'},{what:' '},{id:'x'},{receipt:'lost'}])
    assert.equal((await send('entry',cost(bad))).status,400,JSON.stringify(bad));
  const today={check:(ok,status,message)=>{ if(!ok) throw new Error(message); },reply:data=>data,today:'2026-12-01'};
  await assert.rejects(handleFinance('entry',cost({date:'2026-12-02'}),null,today),/future/);
  await send('entry-delete',{id:first.id});
  assert.equal((await send('view',{})).log.rows.length,0);
});

test('subscriptions and forecasts save, validate and clear; starter rows load once',async t=>{
  const {sqlite,call,signIn}=setup(t), cookie=await signIn();
  const send=async(action,body)=>{ const response=await call('finance/'+action,body,{cookie}); return {status:response.status,...await response.json()}; };
  sqlite.exec(readFileSync(new URL('finance.sql',import.meta.url),'utf8'));
  let view=await send('view',{});
  assert.deepEqual(view.subscriptions.map(row=>[row.service,row.status,row.price]),['ChatGPT','Cloudflare','Domain name','monday.com'].map(name=>[name,'check',null]));
  const row={...view.subscriptions[0],price:'18',status:'active',starts:'2026-10-01',paid_by:'Ivan'};
  assert.equal((await send('subscription',row)).status,200);
  for(const bad of [{price:''},{starts:''},{status:'cancelled',ends:''},{ends:'2026-09-01'},{line:'tickets'},{billing:'weekly'}])
    assert.equal((await send('subscription',{...row,...bad})).status,400,JSON.stringify(bad));
  view=await send('view',{});
  assert.equal(view.subscriptions[0].price,1800);
  assert.ok(view.summary.owed>=1800);
  await send('subscription-delete',{id:row.id});
  assert.equal((await send('view',{})).subscriptions.length,3);
  await send('manual',{line:'tickets',year:2,amount:'5000'});
  const cell=async()=>(await send('view',{})).pnl.find(line=>line.id==='tickets').cells[1];
  assert.deepEqual(await cell(),{actual:0,manual:500000,total:500000,forecast:true});
  assert.equal((await send('manual',{line:'tickets',year:4,amount:'5'})).status,400);
  await send('manual',{line:'tickets',year:2,amount:''});
  assert.equal((await cell()).total,0);
});

test('live plan includes three price bands and caps incremental bonus exposure', async t=>{
  const {eventPlan}=await import('./finance.mjs');
  const plan=eventPlan([{price:500,quantity:75},{price:750,quantity:200},{price:1000,quantity:75}],
    {codes:43},[{tickets:10,bonus:300},{tickets:25,bonus:700},{tickets:50,bonus:1000},{tickets:100,bonus:2000}],
    {log:{rows:[]}});
  assert.equal(plan.gross,262500);
  assert.equal(plan.maximumBonus,14000);
  assert.equal(plan.headroom,213500);
  assert.equal(plan.paid,240);
  assert.equal(plan.reducedHeadroom,165150);
});

test('FIXR snapshots contribute only daily changes and reconcile downwards',async t=>{
  const {sqlite,call,signIn}=setup(t);
  const cookie=await signIn();
  const save=sqlite.prepare('INSERT OR REPLACE INTO finance_fixr VALUES(?,?,?,?,?)');
  save.run('2026-12-01',1796100000,24,9000,900);
  save.run('2026-12-01',1796100000,24,9000,900);
  save.run('2026-12-02',1796200000,25,9500,1000);
  save.run('2026-12-03',1796300000,24,9000,900);
  const result=await (await call('finance/view',{},{cookie})).json();
  assert.equal(result.summary.netSales,9000);
  assert.equal(result.summary.netProfit,8100);
  assert.equal(result.log.rows.length,6);
  assert.equal(result.plan.eventReport.tickets,24);
  assert.equal((await call('finance/entry',cost({line:'tickets'}),{cookie})).status,400);
});

// Finances for the crew admin. Every figure on the page and in the CSV comes from buildBooks().
export const BUSINESS='Business account';
export const FIRST_YEAR_END='2027-08-31', LAST_DAY='2029-08-31';
const YEARS=['Year 1 (2026/27)','Year 2 (2027/28)','Year 3 (2028/29)'];
const LAUNCH={name:'Night Shift',date:'2027-02-12'};
const SECTIONS=[
  {id:'revenue',name:'Revenue',lines:[
    ['tickets','Ticket sales'],['venue-deals','Venue deals'],['merch-sales','Merch sales'],['sponsorship','Sponsorship'],
    ['refunds','Less: Refunds'],['discounts','Less: Discounts & free entry']]},
  {id:'cost-of-sales',name:'Cost of Sales',lines:[
    ['commission','FIXR commission'],['bonuses','Promoter bonuses'],['venue-hire','Venue hire'],['performers','DJs & performers'],['production','Event production'],
    ['photo','Photo & video'],['staff','Staff & security'],['merch-stock','Merch stock']]},
  {id:'operating',name:'Operating Expenses',lines:[
    ['marketing','Marketing & ads'],['print','Print & posters'],['branding','Branding & design'],
    ['equipment','Equipment'],['travel','Travel'],['legal','Legal & admin'],['insurance','Insurance']]},
  {id:'other',name:'Other Expenses',lines:[
    ['subscriptions','Subscriptions & software'],['website','Website & hosting'],
    ['bank-fees','Bank & payment fees'],['other','Other expenses']]},
];
const LINES=new Map(SECTIONS.flatMap(section=>section.lines.map(([id,name])=>{
  const cost=section.id!=='revenue', less=id==='refunds' || id==='discounts';
  // "spend" is real money leaving an account, so someone paid it and there should be a receipt.
  return [id,{id,name,section:section.id,cost,less,sign:cost||less?-1:1,spend:cost||id==='refunds'}];
})));
const STEP={monthly:1,quarterly:3,yearly:12};

export const londonToday=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/London'}).format(new Date());
// Costs from before 1 Sep 2026 count in Year 1.
export const yearOf=date=>date<=FIRST_YEAR_END?1:date<='2028-08-31'?2:3;
const sum=values=>values.reduce((total,value)=>total+value,0);

function addMonths(date,months) {
  const [y,m,d]=date.split('-').map(Number), index=y*12+m-1+months;
  const year=Math.floor(index/12), month=index%12;
  const last=new Date(Date.UTC(year,month+1,0)).getUTCDate();
  return new Date(Date.UTC(year,month,Math.min(d,last))).toISOString().slice(0,10);
}
function* paymentDates(sub) {
  if(!sub.starts || !sub.price) return;
  const last=sub.ends && sub.ends<LAST_DAY?sub.ends:LAST_DAY;
  for(let i=0;;i++) {
    const date=addMonths(sub.starts,i*STEP[sub.billing]);
    if(date>last) return;
    yield date;
  }
}
const charges=sub=>['active','cancelled'].includes(sub.status);

function subscriptionCharges(sub,today) {
  if(!charges(sub)) return [];
  const rows=[];
  for(const date of paymentDates(sub)) {
    if(date>today) break;
    rows.push({id:sub.id+':'+date,subscription:sub.id,date,what:sub.service,line:sub.line,amount:sub.price,paid_by:sub.paid_by,
      paid_back:Number(sub.paid_by!==BUSINESS && date<=sub.paid_back_to),receipt:'',event:'',notes:sub.purpose,created:''});
  }
  return rows;
}
function describeSubscription(sub,today) {
  let next=null;
  if(sub.status!=='check') for(const date of paymentDates(sub)) if(date>today) { next=date; break; }
  return {...sub,next,
    perMonth:sub.price && Math.round(sub.price/STEP[sub.billing]),
    perYear:sub.price && sub.price*12/STEP[sub.billing],
    paid:sum(subscriptionCharges(sub,today).map(row=>row.amount))};
}
function totals(rows) {
  const add=test=>sum(rows.filter(row=>test(LINES.get(row.line),row)).map(row=>row.amount*LINES.get(row.line).sign));
  const owedBy={};
  for(const row of rows) if(LINES.get(row.line).spend && row.paid_by!==BUSINESS && !row.paid_back)
    owedBy[row.paid_by]=(owedBy[row.paid_by] || 0)+row.amount;
  const netSales=add(line=>!line.cost), costs=0-add(line=>line.cost);
  return {netSales,costs,netProfit:netSales-costs,owed:sum(Object.values(owedBy)),owedBy,
    receiptsMissing:rows.filter(row=>row.receipt==='missing').length};
}
function profitAndLoss(ledger,manual) {
  const cells=new Map([...LINES.keys()].map(id=>[id,[0,1,2].map(()=>({actual:0,manual:0}))]));
  for(const row of ledger) cells.get(row.line)[yearOf(row.date)-1].actual+=row.amount;
  for(const row of manual) if(cells.has(row.line)) cells.get(row.line)[row.year-1].manual=row.amount;
  const total=(ids,signed)=>[0,1,2].map(year=>({
    total:sum(ids.map(id=>{ const cell=cells.get(id)[year]; return (cell.actual+cell.manual)*(signed?LINES.get(id).sign:1); })),
    forecast:ids.some(id=>cells.get(id)[year].manual>0)}));
  const ids=section=>SECTIONS.find(s=>s.id===section).lines.map(([id])=>id);
  const rows=[], upTo=[];
  const lines=section=>{
    for(const id of ids(section)) {
      const {name,less}=LINES.get(id);
      rows.push({type:'line',id,name,less,cells:cells.get(id).map(cell=>({...cell,total:cell.actual+cell.manual,forecast:cell.manual>0}))});
    }
    upTo.push(...ids(section));
  };
  const running=(type,id,name)=>rows.push({type,id,name,cells:total(upTo,true)});
  const costs=(section,name)=>{
    rows.push({type:'section',name});
    lines(section);
    rows.push({type:'total',id:'total-'+section,name:'Total '+name,cells:total(ids(section),false)});
  };
  lines('revenue');
  running('total','net-sales','Net Sales');
  costs('cost-of-sales','Cost of Sales');
  running('profit','gross-profit','Gross Profit');
  costs('operating','Operating Expenses');
  running('profit','before-other','Profit Before Other Expenses');
  costs('other','Other Expenses');
  running('net','net-profit','Net Profit / (Loss)');
  return rows;
}
function byMonth(ledger,today) {
  if(!ledger.length) return [];
  const months=[], end=today.slice(0,7);
  let month=ledger.reduce((first,row)=>row.date<first?row.date:first,today).slice(0,7);
  for(;month<=end;month=addMonths(month+'-01',1).slice(0,7)) months.push({month,in:0,out:0});
  const index=new Map(months.map(m=>[m.month,m]));
  for(const row of ledger) {
    const line=LINES.get(row.line), slot=index.get(row.date.slice(0,7));
    if(line.spend) slot.out+=row.amount; else slot.in+=row.amount*line.sign;
  }
  return months;
}
export function buildBooks({entries,subscriptions,manual},today,filter={}) {
  const ledger=[...entries,...subscriptions.flatMap(sub=>subscriptionCharges(sub,today))]
    .sort((a,b)=>b.date.localeCompare(a.date) || b.created.localeCompare(a.created) || a.id.localeCompare(b.id));
  const rows=ledger.filter(row=>(!filter.year || yearOf(row.date)===filter.year)
    && (!filter.line || row.line===filter.line) && (!filter.event || row.event===filter.event));
  const subs=subscriptions.map(sub=>describeSubscription(sub,today));
  const spend=[...LINES.values()].filter(line=>line.cost)
    .map(line=>({name:line.name,amount:sum(ledger.filter(row=>row.line===line.id).map(row=>row.amount))}))
    .filter(line=>line.amount).sort((a,b)=>b.amount-a.amount);
  return {
    today,years:YEARS,launch:LAUNCH,
    sections:SECTIONS.map(section=>({name:section.name,
      lines:section.lines.map(([id,name])=>({id,name,spend:LINES.get(id).spend}))})),
    payers:[...new Set([BUSINESS,'Ivan',...entries.map(row=>row.paid_by),...subscriptions.map(row=>row.paid_by)])].filter(Boolean),
    events:[...new Set([LAUNCH.name,...entries.map(row=>row.event)])].filter(Boolean),
    summary:{...totals(ledger),hasSales:ledger.some(row=>LINES.get(row.line).section==='revenue'),
      perMonth:Math.round(sum(subs.filter(sub=>sub.status==='active' && (!sub.ends || sub.ends>=today)).map(sub=>sub.perYear))/12)},
    spend,months:byMonth(ledger,today),pnl:profitAndLoss(ledger,manual),
    log:{rows,totals:totals(rows)},subscriptions:subs,
  };
}

const ukDate=date=>new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(date+'T00:00:00Z')).replace('Sept','Sep');
function csv(books) {
  const quote=value=>{
    let text=String(value);
    // Stop spreadsheets running typed text as a formula. Our own numbers may start with a minus.
    if(typeof value==='string' && /^[=+\-@\t\r]/.test(text)) text="'"+text;
    return '"'+text.replaceAll('"','""')+'"';
  };
  const pounds=pence=>({toString:()=>(pence<0?'-':'')+Math.floor(Math.abs(pence)/100)+'.'+String(Math.abs(pence)%100).padStart(2,'0')});
  const rows=[['Date','What','P&L line','Amount (£)','Effect on profit (£)','Paid by','Paid back','Receipt','Event','Notes','Source']];
  for(const row of books.log.rows) {
    const line=LINES.get(row.line), personal=line.spend && row.paid_by!==BUSINESS;
    rows.push([ukDate(row.date),row.what,line.name.replace('Less: ',''),pounds(row.amount),pounds(row.amount*line.sign),
      row.paid_by,personal?(row.paid_back?'Yes':'Not yet'):'',row.receipt,row.event,row.notes,row.automatic?'FIXR':row.subscription?'Subscription':'Log']);
  }
  return '﻿'+rows.map(row=>row.map(quote).join(',')).join('\r\n')+'\r\n';
}

// "check" throws the crew module's request error, so failures look the same as everywhere else.
function readers(data,check) {
  const text=(key,max,label,required=false)=>{
    const value=data[key]==null?'':data[key];
    check(typeof value==='string' && [...value.trim()].length<=max,400,label+' is too long.');
    check(!required || value.trim(),400,'Fill in: '+label.toLowerCase()+'.');
    return value.trim();
  };
  return {
    text,
    id() {
      check(typeof data.id==='string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(data.id),400,'Invalid request.');
      return data.id;
    },
    choice(key,allowed,message) { check(allowed.includes(data[key]),400,message); return data[key]; },
    line(costOnly=false) {
      const line=typeof data.line==='string' && LINES.get(data.line);
      check(line && (!costOnly || line.cost),400,'Choose a P&L line.');
      return line;
    },
    date(key,label,required=false) {
      const value=text(key,10,label,required);
      if(!value) return '';
      const parsed=new Date(value+'T00:00:00Z');
      check(/^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0,10)===value
        && value>='2020-01-01' && value<=LAST_DAY,400,label+' must be a real date between 1 Jan 2020 and 31 Aug 2029.');
      return value;
    },
    money(key,label,required=true) {
      const value=text(key,20,label).replace(/^£\s*/,'');
      if(!value && !required) return null;
      const match=/^(\d{1,7}|\d{1,3}(?:,\d{3}){1,2})(?:\.(\d{1,2}))?$/.exec(value);
      check(match,400,label+' should look like 12.50.');
      return Number(match[1].replaceAll(',',''))*100+Number((match[2] || '').padEnd(2,'0'));
    },
    year() { check([1,2,3].includes(data.year),400,'Choose a year.'); return data.year; },
    filter() {
      const year=data.year || 0, line=data.line || '', event=text('event',100,'Event');
      check([0,1,2,3].includes(year) && (!line || LINES.has(line)),400,'Check the filters.');
      return {year,line,event};
    },
  };
}

// Keep the planning figures separate from the cash ledger. The rep report
// only includes attributed sales and does not identify prices or refunds.
export function eventPlan(prices,stats,tiers,books) {
  const capacity=sum(prices.map(p=>p.quantity));
  const gross=sum(prices.map(p=>p.quantity*p.price));
  const rate=Math.max(...tiers.map((tier,index)=>sum(tiers.slice(0,index+1).map(t=>t.bonus))/tier.tickets));
  const maximumBonus=Math.floor(capacity*rate);
  const starter=stats.codes*2;
  const extra=Math.floor(Math.max(0,capacity-starter)/(tiers[0].tickets+1));
  const complimentary=starter+extra;
  let remaining=complimentary;
  const reducedGross=sum(prices.map(p=>{
    const used=Math.min(remaining,p.quantity);
    remaining-=used;
    return (p.quantity-used)*p.price;
  }));
  const paid=Math.max(0,capacity-complimentary);
  const costs=sum(books.log.rows.filter(row=>row.event===LAUNCH.name && LINES.get(row.line).cost && !['bonuses','commission'].includes(row.line)).map(r=>r.amount));
  return {prices,capacity,gross,maximumBonus,starter,extra,paid,reducedGross,costs,
    headroom:gross-capacity*100-maximumBonus-costs,
    reducedHeadroom:reducedGross-paid*100-Math.floor(paid*rate)-costs,
    ...stats};
}

// Each report is cumulative. Only the change since the previous report
// belongs in the ledger, including negative corrections and refunds.
export function fixrEntries(snapshots) {
  const entries=[];
  let previous={gross:0,commission:0};
  for(const report of snapshots) {
    for(const [key,line,label] of [['gross','tickets','FIXR ticket sales'],['commission','commission','FIXR rep commission']]) {
      const amount=report[key]-previous[key];
      if(!amount) continue;
      entries.push({id:'fixr-'+key+'-'+report.day,date:report.day,what:label,line,amount,
        paid_by:BUSINESS,paid_back:0,receipt:'',event:LAUNCH.name,notes:'Daily change in the all-time FIXR report',
        created:new Date(report.checked*1000).toISOString(),automatic:true});
    }
    previous=report;
  }
  return entries;
}

export async function handleFinance(action,data,db,{check,reply,today=londonToday()}) {
  const read=readers(data,check);
  if(action==='view' || action==='csv') {
    const filter=read.filter();
    const [entries,subscriptions,manual,prices,totals,tiers,snapshots]=(await db.batch([
      db.prepare(`SELECT id,date,what,line,amount,paid_by,paid_back,receipt,event,notes,created FROM finance_entries UNION ALL
        SELECT p.id,substr(t.paid_at,1,10),'Promoter bonus · '||p.id,'bonuses',p.amount,
          'Business account',0,'missing','','',t.paid_at
        FROM crew_payments t JOIN crew_payouts p ON p.id=t.id`),
      db.prepare('SELECT * FROM finance_subscriptions ORDER BY service COLLATE NOCASE'),
      db.prepare('SELECT * FROM finance_manual'),
      db.prepare("SELECT price,quantity FROM crew_prices WHERE event='NIGHT_SHIFT' ORDER BY price"),
      db.prepare(`SELECT
        (SELECT COUNT(*) FROM crew_users) users,
        (SELECT COUNT(*) FROM crew_ticket_perks) codes,
        (SELECT SUM(starter_active) FROM crew_ticket_perks) active,
        (SELECT COUNT(*) FROM crew_fixr_reps WHERE event='NIGHT_SHIFT') reps,
        (SELECT COUNT(*) FROM crew_fixr_reps r JOIN crew_users u ON u.email=r.email WHERE r.event='NIGHT_SHIFT') matched,
        (SELECT COALESCE(SUM(sold),0) FROM crew_fixr_reps WHERE event='NIGHT_SHIFT') sold,
        (SELECT MAX(reported_at) FROM crew_fixr_reps WHERE event='NIGHT_SHIFT') reported,
        (SELECT gross FROM crew_rep_finance WHERE event='NIGHT_SHIFT' AND reported_at=(SELECT MAX(reported_at) FROM crew_fixr_reps WHERE event='NIGHT_SHIFT')) repRevenue,
        (SELECT commission FROM crew_rep_finance WHERE event='NIGHT_SHIFT' AND reported_at=(SELECT MAX(reported_at) FROM crew_fixr_reps WHERE event='NIGHT_SHIFT')) commission,
        (SELECT COALESCE(SUM(earned),0) FROM crew_balance) earned,
        (SELECT COALESCE(SUM(confirmed),0) FROM crew_balance) confirmed,
        (SELECT COALESCE(SUM(amount),0) FROM crew_payouts WHERE status='pending' AND bank IS NOT NULL) pending,
        (SELECT COALESCE(SUM(amount),0) FROM crew_payouts WHERE status='paid') paidOut`),
      db.prepare('SELECT tickets,bonus FROM crew_milestones ORDER BY tickets'),
      db.prepare('SELECT * FROM finance_fixr ORDER BY day'),
    ])).map(result=>result.results);
    const overlap=entries.some(r=>r.event===LAUNCH.name && ['tickets','refunds','discounts','commission'].includes(r.line));
    if(!overlap) entries.push(...fixrEntries(snapshots));
    const books=buildBooks({entries,subscriptions,manual},today,filter);
    if(action==='view') {
      books.plan=eventPlan(prices,totals[0],tiers,filter.year||filter.line||filter.event?
        buildBooks({entries,subscriptions,manual},today):books);
      books.plan.eventReport=snapshots.at(-1)??null;
      books.plan.overlap=overlap;
      return reply(books);
    }
    return new Response(csv(books),{headers:{'Content-Type':'text/csv; charset=utf-8','Cache-Control':'private, no-store',
      'X-Content-Type-Options':'nosniff','Content-Disposition':'attachment; filename="knock-knock-finances.csv"'}});
  }
  if(action==='entry') {
    const line=read.line(), id=read.id(), date=read.date('date','Date',true);
    check(!['bonuses','commission'].includes(line.id),400,'This cost is recorded automatically.');
    check(String(data.event||'').trim().toLowerCase()!==LAUNCH.name.toLowerCase() || !['tickets','refunds','discounts'].includes(line.id),400,'Night Shift ticket revenue is imported from FIXR.');
    check(date<=today,400,'That date is in the future. Put forecasts straight into the P&L instead.');
    const amount=read.money('amount','Amount');
    check(amount>0,400,'Amount must be more than zero.');
    const paidBy=line.spend?read.text('paid_by',60,'Paid by',true):'';
    const row=[id,date,read.text('what',160,'What it was',true),line.id,amount,paidBy,
      Number(line.spend && paidBy!==BUSINESS && data.paid_back===true),
      line.spend?read.choice('receipt',['saved','missing'],'Is the receipt saved or missing?'):'',
      read.text('event',100,'Event'),read.text('notes',1000,'Notes'),new Date().toISOString()];
    // The page picks the id, so a retry after a lost connection can't log the same cost twice.
    await db.prepare(`INSERT INTO finance_entries(id,date,what,line,amount,paid_by,paid_back,receipt,event,notes,created)
      VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET date=excluded.date,what=excluded.what,line=excluded.line,
      amount=excluded.amount,paid_by=excluded.paid_by,paid_back=excluded.paid_back,receipt=excluded.receipt,
      event=excluded.event,notes=excluded.notes`).bind(...row).run();
    return reply({id});
  }
  if(action==='subscription') {
    const line=read.line(true), id=read.id(), service=read.text('service',100,'Service',true);
    check(!['bonuses','commission'].includes(line.id),400,'This cost is recorded automatically.');
    const billing=read.choice('billing',Object.keys(STEP),'Choose how often it bills.');
    const status=read.choice('status',['active','trial','check','cancelled'],'Choose a status.');
    const price=read.money('price','Price',false), start=read.date('starts','First payment date'), end=read.date('ends','End date');
    check(price===null || price>0,400,'Price must be more than zero. Leave it empty if you don’t know it yet.');
    check(!charges({status}) || (price && start),400,'Add a price and first payment date, or set the status to “To check”.');
    check(status!=='cancelled' || end,400,'Add the date it ended.');
    check(!end || !start || end>=start,400,'The end date is before the first payment.');
    const paidBy=read.text('paid_by',60,'Paid by',true);
    await db.prepare(`INSERT INTO finance_subscriptions(id,service,purpose,line,price,billing,status,starts,ends,paid_by,paid_back_to,created)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET service=excluded.service,purpose=excluded.purpose,line=excluded.line,
      price=excluded.price,billing=excluded.billing,status=excluded.status,starts=excluded.starts,ends=excluded.ends,
      paid_by=excluded.paid_by,paid_back_to=excluded.paid_back_to`)
      .bind(id,service,read.text('purpose',160,'What it’s for'),line.id,price,billing,status,start,end,paidBy,
        paidBy===BUSINESS?'':read.date('paid_back_to','Paid back up to'),new Date().toISOString()).run();
    return reply({id});
  }
  if(action==='entry-delete' || action==='subscription-delete') {
    const table=action==='entry-delete'?'finance_entries':'finance_subscriptions';
    await db.prepare('DELETE FROM '+table+' WHERE id=?').bind(read.id()).run();
    return reply({});
  }
  if(action==='manual') {
    const line=read.line(), year=read.year(), amount=read.money('amount','Forecast',false);
    if(amount) await db.prepare('INSERT INTO finance_manual VALUES(?,?,?) ON CONFLICT(line,year) DO UPDATE SET amount=excluded.amount')
      .bind(line.id,year,amount).run();
    else await db.prepare('DELETE FROM finance_manual WHERE line=? AND year=?').bind(line.id,year).run();
    return reply({});
  }
  check(false,404,'Unknown finance action.');
}

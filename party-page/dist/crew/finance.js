const el=id=>document.getElementById(id);
const BUSINESS='Business account', OTHER='__other';
let books, shown=50, filter={year:0,line:'',event:''}, signingIn, editor, viewNumber=0;

const node=(tag,props={},...children)=>{ const item=Object.assign(document.createElement(tag),props); item.append(...children.filter(child=>child!=null)); return item; };
const format=new Intl.NumberFormat('en-GB',{style:'currency',currency:'GBP'});
const plain=pence=>format.format(Math.abs(pence)/100);
const money=pence=>pence===0?'–':pence<0?'('+plain(pence)+')':plain(pence);
const ukDate=date=>new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(date+'T00:00:00Z')).replace('Sept','Sep');
const monthName=(month,long)=>new Intl.DateTimeFormat('en-GB',{month:'short',...(long && {year:'numeric'}),timeZone:'UTC'}).format(new Date(month+'-01T00:00:00Z')).replace('Sept','Sep');
const pounds=pence=>(pence/100).toFixed(2);
const fill=(select,options,value)=>{ select.replaceChildren(...options); select.value=value; };
const option=(value,text)=>node('option',{value,textContent:text});
const lineGroups=sections=>sections.map(section=>node('optgroup',{label:section.name},...section.lines.map(line=>option(line.id,line.name))));
const lineOf=id=>books.sections.flatMap(section=>section.lines).find(line=>line.id===id);

async function post(path,data={}) {
  let response;
  try { response=await fetch('/api/crew/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),cache:'no-store'}); }
  catch { throw new Error('No connection. Check your internet and try again.'); }
  if(response.ok && path==='finance/csv') return response.blob();
  const result=await response.json().catch(()=>({}));
  if(!response.ok) throw Object.assign(new Error(result.error || 'Please try again.'),{status:response.status});
  return result;
}
// If the hour runs out mid-form, sign in on top of it and carry on.
function signIn() {
  return signingIn??=new Promise(resolve=>{
    const dialog=el('login-dialog'), form=el('login'), note=form.querySelector('.message');
    el('login-note').textContent=el('login-note').dataset.preview || (books?'You’ve been signed out. Sign in again and we’ll carry on where you were.':'Use the same password as the invitations page.');
    dialog.oncancel=event=>event.preventDefault();
    // Some browsers close on a second Escape anyway.
    dialog.onclose=()=>{ if(signingIn) dialog.showModal(); };
    form.onsubmit=async event=>{
      event.preventDefault();
      const button=form.querySelector('button');
      button.disabled=true; note.textContent='';
      try {
        await post('access/login',{password:form.elements.password.value});
        form.reset(); signingIn=null; dialog.close(); resolve();
      } catch(error) { note.textContent=error.message; }
      finally { button.disabled=false; }
    };
    dialog.showModal();
  });
}
async function api(action,data) {
  for(;;) {
    try { return await post('finance/'+action,data); }
    catch(error) { if(error.status!==401) throw error; await signIn(); }
  }
}
async function refresh() {
  const number=++viewNumber, result=await api('view',filter);
  if(number!==viewNumber) return;
  books=result; render();
}
const say=text=>{ el('message').textContent=text; };
const attempt=async work=>{ say(''); try { await work(); } catch(error) { say(error.message); el('message').scrollIntoView({block:'center'}); } };

function renderPlan() {
  const p=books.plan;
  const stamp=p.reported?new Date(p.reported*1000).toLocaleString('en-GB'):'Awaiting FIXR';
  const row=(label,value)=>node('p',{},node('strong',{textContent:label+' · '}),value);
  const prices=p.prices.map(t=>t.quantity+' × '+plain(t.price)+' = '+plain(t.quantity*t.price)).join('   /   ');
  el('event-plan').replaceChildren(
    node('h2',{textContent:'Night Shift · pricing & rewards'}),
    row('Ticket plan',prices),
    row('Full paid capacity',p.capacity+' tickets · '+plain(p.gross)+' gross'),
    row('Maximum cash incentives',plain(p.capacity*100)+' FIXR commission + '+plain(p.maximumBonus)+' bonuses'),
    row('Remaining after logged event costs',money(p.headroom)+' · '+plain(p.costs)+' costs booked to Night Shift'),
    row('If free tickets use capacity',p.starter+' reserved starters + up to '+p.extra+' extra · '+p.paid+' paid · '+money(p.reducedHeadroom)+' remaining'),
    node('p',{className:'hint',textContent:'Scenario assumes free tickets replace the cheapest seats first and every paid ticket earns commission. Allow for unlogged fees, taxes and costs before relying on the balance.'}),
    node('h2',{textContent:'Night Shift sales'}),
    p.eventReport && Date.now()/1000-p.eventReport.checked>93600?node('p',{textContent:'FIXR revenue refresh overdue. Showing the last verified figures.'}):null,
    p.eventReport?row('FIXR · '+new Date(p.eventReport.checked*1000).toLocaleString('en-GB'),
      p.eventReport.tickets+' tickets including free entry · '+plain(p.eventReport.gross)+' revenue · '+plain(p.eventReport.commission)+' commission · '+money(p.eventReport.gross-p.eventReport.commission)+' before other costs'):row('Event revenue','Awaiting the first verified report'),
    node('p',{className:'hint',textContent:p.overlap?'Manual Night Shift entries found. Review them before importing sales.':'Daily FIXR totals feed the ledger and P&L. The first entry is the opening balance. These figures show sales before bank settlement.'}),
    node('h2',{textContent:'Live promoter position'}),
    row('FIXR · '+stamp,p.sold+' attributed sales · '+p.matched+' of '+p.reps+' reps matched · '+p.users+' registered'),
    p.repRevenue==null?row('Estimated FIXR commission',plain(p.sold*100)):
      row('FIXR rep revenue',plain(p.repRevenue)+' gross · '+plain(p.commission)+' commission · '+money(p.repRevenue-p.commission)+' before bonuses and costs'),
    row('Lifetime bonuses',plain(p.earned)+' earned · '+plain(p.confirmed)+' verified · '+plain(p.pending)+' requested · '+plain(p.paidOut)+' paid'),
    row('Starter codes',p.active+' marked active of '+p.codes+' reserved in Backstage'),
    node('p',{className:'hint',textContent:'Rep sales are included in event revenue. Paid bonuses flow into the ledger once. Record other expenses separately.'}),
    node('a',{href:'/crew/admin.html?page=payouts',textContent:'Review bonus requests ↗'}));
}
function renderSummary() {
  const s=books.summary, launch=el('launch'), before=!s.hasSales && books.today<=books.launch.date;
  launch.hidden=!before;
  if(before) launch.replaceChildren(node('strong',{textContent:'Pre-launch'}),node('p',{textContent:'First ticketed night is '+books.launch.name+', '+ukDate(books.launch.date)+'.'
    +(books.months.length?' Sales will show up here once they start.':' Nothing logged yet. Tap + Add to put in your first cost.')}));
  const tile=(label,value,small)=>node('div',{className:'tile'},node('span',{textContent:label}),node('strong',{textContent:value}),small?node('small',{textContent:small}):null);
  el('tiles').replaceChildren(
    tile('Spent so far',money(s.costs)),tile('Subscriptions per month',money(s.perMonth)),
    tile('Net sales so far',before?'Not yet':money(s.netSales)),tile('Net position',money(s.netProfit)),
    tile('Owed to founders',money(s.owed),Object.entries(s.owedBy).map(([name,amount])=>name+' '+plain(amount)).join(', ')));
  el('charts').hidden=!books.months.length;
}
function renderSpend() {
  const top=books.spend[0]?.amount;
  el('spend').replaceChildren(...(top?books.spend.map(line=>{
    const bar=node('i'); bar.style.width=line.amount/top*62+'%';
    return node('div',{className:'hbar'},node('span',{textContent:line.name}),node('div',{},bar,node('span',{textContent:plain(line.amount)})));
  }):[node('p',{className:'hint',textContent:'No costs logged yet.'})]));
}
function renderMonths() {
  const months=books.months.slice(-12), most=Math.max(100,...months.flatMap(m=>[m.in,m.out]));
  el('months-note').textContent=books.months.length>12?'By month, last 12 months':'By month';
  const power=10**Math.floor(Math.log10(most/2)), step=[1,2,5,10].map(n=>n*power).find(n=>n*2>=most)||power*10, top=step*2;
  const tick=pence=>'£'+(pence/100).toLocaleString('en-GB',{notation:pence>=1000000?'compact':'standard',maximumFractionDigits:pence<1000?2:1});
  const bar=(kind,value)=>{ const item=node('i',{className:kind}); item.style.height=Math.max(0,value)/top*100+'%'; return item; };
  const tip=el('tip');
  const columns=months.map(m=>{
    const text=monthName(m.month,true)+'\nMoney in: '+money(m.in)+'\nMoney out: '+money(m.out);
    const item=node('button',{type:'button',className:'month',ariaLabel:text.replaceAll('\n',', ')},bar('in',m.in),bar('out',m.out));
    const show=()=>{ const box=item.getBoundingClientRect(); tip.textContent=text; tip.hidden=false;
      tip.style.left=Math.max(8,Math.min(innerWidth-tip.offsetWidth-8,box.left+box.width/2-tip.offsetWidth/2))+'px'; tip.style.top=Math.max(8,box.top-tip.offsetHeight-6)+'px'; };
    item.onpointerenter=item.onfocus=item.onclick=show; item.onpointerleave=item.onblur=()=>{ tip.hidden=true; };
    return item;
  });
  const legend=node('div',{className:'legend'},...[['Money in','--in'],['Money out','--kk-red']].map(([text,color])=>{ const key=node('span',{textContent:text}); key.style.setProperty('--c','var('+color+')'); return key; }));
  const plot=node('div',{className:'plot'},...[top,step].map(value=>{ const line=node('div',{className:'grid'},node('span',{textContent:tick(value)})); line.style.bottom=value/top*100+'%'; return line; }),node('div',{className:'cols'},...columns));
  el('months').replaceChildren(legend,plot,node('div',{className:'ticks'},...months.map(m=>node('span',{textContent:monthName(m.month)}))));
}
function renderPnl() {
  const head=node('thead',{},node('tr',{},node('th',{scope:'col',textContent:'Revenue'}),...books.years.map(year=>node('th',{scope:'col',textContent:year}))));
  const body=node('tbody'), open=editor;
  open?.cancel();
  for(const row of books.pnl) {
    const line=node('tr',{className:row.type},node('th',{scope:'row',textContent:row.name}));
    if(row.type==='section') line.append(node('td',{colSpan:3}));
    else if(row.type==='line') row.cells.forEach((cell,index)=>line.append(pnlCell(row,cell,index+1)));
    else line.append(...row.cells.map(cell=>node('td',{},node('span',{textContent:money(cell.total)+(cell.forecast?' *':'')}))));
    body.append(line);
  }
  el('pnl').replaceChildren(head,body);
  // Saving one cell redraws the table. Keep the next cell open if it's already being typed in.
  if(open) body.querySelector('[data-cell="'+open.key+'"]').openEditor(open.input.value);
}
function pnlCell(row,cell,year) {
  const item=node('td',{className:'cell'+(cell.forecast?' has':'')}), label=row.name+', '+books.years[year-1], key=row.id+'-'+year;
  item.dataset.cell=key;
  const show=()=>{
    const value=cell.total && row.less?'('+plain(cell.total)+')':money(cell.total);
    const button=node('button',{type:'button',ariaLabel:label+': '+value+(cell.forecast?', includes '+plain(cell.manual)+' forecast':'')+'. Edit forecast.'},value,
      cell.forecast?node('small',{textContent:cell.actual?plain(cell.actual)+' logged + '+plain(cell.manual)+' forecast':'forecast'}):null);
    button.onclick=()=>edit(); item.replaceChildren(button); return button;
  };
  const edit=typed=>{
    const before=cell.manual?pounds(cell.manual):'';
    const input=node('input',{value:typed ?? before,inputMode:'decimal',placeholder:'Forecast £',ariaLabel:'Forecast for '+label,autocomplete:'off'});
    const form=node('form',{},input,cell.actual?node('small',{textContent:'on top of '+plain(cell.actual)+' logged'}):null);
    let done=false;
    const close=()=>{ done=true; if(editor===mine) editor=null; }, mine={key,input,cancel:close};
    const save=async()=>{
      if(done) return;
      close();
      if(input.value.trim()===before) { show(); return; }
      try { await api('manual',{line:row.id,year,amount:input.value}); say(''); await refresh(); }
      catch(error) { say(error.message); done=false; editor=mine; input.setCustomValidity(error.message); input.reportValidity(); }
    };
    input.oninput=()=>input.setCustomValidity('');
    form.onsubmit=event=>{ event.preventDefault(); save(); };
    input.onblur=save;
    input.onkeydown=event=>{ if(event.key==='Escape') { close(); show().focus(); } };
    item.replaceChildren(form); input.focus(); if(typed==null) input.select(); editor=mine;
  };
  item.openEditor=edit;
  show();
  return item;
}
// First tap asks, second tap deletes.
function deleteButton(action,id,name) {
  const button=node('button',{type:'button',className:'plain',textContent:'Delete',ariaLabel:'Delete '+name});
  button.onclick=()=>{
    if(!button.classList.contains('armed')) {
      button.classList.add('armed'); button.textContent='Sure?'; button.ariaLabel='Confirm: delete '+name;
      setTimeout(()=>{ button.classList.remove('armed'); button.textContent='Delete'; button.ariaLabel='Delete '+name; },4000);
      return;
    }
    button.disabled=true;
    attempt(async()=>{ try { await api(action,{id}); await refresh(); say('Deleted '+name+'.'); } finally { button.disabled=false; } });
  };
  return button;
}
const pill=(text,kind='')=>node('span',{className:'pill '+kind,textContent:text});
function renderLog() {
  const {rows,totals}=books.log, filtered=filter.year || filter.line || filter.event;
  fill(el('f-year'),[option(0,'All years'),...books.years.map((year,index)=>option(index+1,year))],filter.year);
  fill(el('f-line'),[option('','All lines'),...lineGroups(books.sections)],filter.line);
  fill(el('f-event'),[option('','All events'),...books.events.concat(books.events.includes(filter.event) || !filter.event?[]:filter.event).map(name=>option(name,name))],filter.event);
  el('log-totals').replaceChildren(...[['Net sales',money(totals.netSales)],['Costs',money(totals.costs)],['Net profit',money(totals.netProfit)],
    ['Owed to founders',money(totals.owed)],['Receipts missing',totals.receiptsMissing || '–']].map(([name,value])=>node('div',{},node('dt',{textContent:name}),node('dd',{textContent:value}))));
  el('log').replaceChildren(...(rows.length?rows.slice(0,shown).map(row=>{
    const line=lineOf(row.line), income=!line.spend && row.line!=='discounts', personal=line.spend && row.paid_by!==BUSINESS;
    const edit=node('button',{type:'button',className:'plain',textContent:'Edit',ariaLabel:'Edit '+row.what});
    edit.onclick=()=>row.subscription?openSub(books.subscriptions.find(sub=>sub.id===row.subscription)):openEntry(row);
    return node('li',{},node('time',{dateTime:row.date,textContent:ukDate(row.date)}),
      node('div',{},node('b',{textContent:row.what}),node('p',{textContent:[line.name.replace('Less: ',''),row.event,line.spend && 'Paid by '+row.paid_by,row.notes].filter(Boolean).join(' · ')}),
        row.subscription?pill('Subscription'):null,personal?pill(row.paid_back?'Paid back':'Not paid back',row.paid_back?'':'warn'):null,row.receipt==='missing'?pill('Receipt missing','warn'):null),
      node('span',{className:'amount',textContent:income?plain(row.amount):'('+plain(row.amount)+')'}),
      row.automatic?pill('FIXR · automatic'):row.line==='bonuses'?pill('Paid · automatic'):node('div',{className:'buttons'},edit,row.subscription?null:deleteButton('entry-delete',row.id,row.what)));
  }):[node('li',{className:'empty',textContent:filtered?'Nothing matches these filters.':'Nothing logged yet. Use + Add to put in your first cost.'})]));
  el('more').hidden=rows.length<=shown;
}
const statusNames={active:'Active',trial:'Free trial',check:'To check',cancelled:'Cancelled'};
function renderSubs() {
  el('subs').replaceChildren(...(books.subscriptions.length?books.subscriptions.map(sub=>{
    const edit=node('button',{type:'button',className:'plain',textContent:'Edit',ariaLabel:'Edit '+sub.service});
    edit.onclick=()=>openSub(sub);
    const figure=(name,value)=>node('div',{},node('span',{textContent:name}),value);
    return node('li',{},node('div',{},node('b',{textContent:sub.service}),node('p',{textContent:sub.purpose}),pill(statusNames[sub.status],sub.status==='check'?'warn':sub.status)),
      node('div',{className:'figures'},...(sub.price?[figure('Price',plain(sub.price)+' '+sub.billing),figure('Per month',plain(sub.perMonth)),figure('Per year',plain(sub.perYear)),
        figure('Next payment',sub.next?ukDate(sub.next):'–'),figure('Paid so far',money(sub.paid))]:[node('p',{textContent:'Add the price to start tracking it.'})])),
      node('div',{className:'buttons'},edit,deleteButton('subscription-delete',sub.id,sub.service)));
  }):[node('li',{className:'empty',textContent:'No subscriptions yet.'})]));
}
function render() { renderPlan(); renderSummary(); renderSpend(); renderMonths(); renderPnl(); renderLog(); renderSubs(); el('app').hidden=false; }

const setPayers=(form,value)=>fill(form.elements.paid_by,[...books.payers.map(name=>option(name,name)),option(OTHER,'Someone else…')],value);
const payer=form=>form.elements.paid_by.value===OTHER?form.elements.other.value:form.elements.paid_by.value;
function syncEntry() {
  const form=el('entry').elements, line=lineOf(form.line.value), spend=line?.spend ?? true;
  el('direction').textContent=!line?'':line.id==='discounts'?'Takes this off your sales':spend?'Money out':'Money in';
  el('spend-fields').hidden=!spend;
  el('entry-other').hidden=form.paid_by.value!==OTHER;
  el('paid-back-field').hidden=form.paid_by.value===BUSINESS;
}
function openEntry(row) {
  const form=el('entry'), fields=form.elements;
  form.reset(); form.querySelector('.message').textContent='';
  el('entry-title').textContent=row?'Edit':'Add money in or out';
  form.dataset.id=row?.id || crypto.randomUUID();
  fill(fields.line,[option('','Choose one'),...lineGroups(books.sections.map(s=>({...s,lines:s.lines.filter(l=>!['bonuses','commission'].includes(l.id))})))],row?.line || '');
  setPayers(form,row?.paid_by || BUSINESS);
  el('events').replaceChildren(...books.events.map(name=>option(name,name)));
  fields.date.max=books.today; fields.date.value=row?.date || books.today;
  if(row) { fields.amount.value=pounds(row.amount); fields.what.value=row.what; fields.event.value=row.event; fields.notes.value=row.notes;
    fields.paid_back.value=row.paid_back?'yes':''; fields.receipt.value=row.receipt || 'missing'; }
  syncEntry(); el('entry-dialog').showModal(); fields.amount.focus();
}
function syncSub() {
  const form=el('sub').elements;
  el('sub-other').hidden=form.paid_by.value!==OTHER;
  el('paid-back-to-field').hidden=form.paid_by.value===BUSINESS;
}
function openSub(sub) {
  const form=el('sub'), fields=form.elements;
  form.reset(); form.querySelector('.message').textContent='';
  el('sub-title').textContent=sub?'Edit subscription':'Add subscription';
  el('price-hint').hidden=!sub?.paid;
  form.dataset.id=sub?.id || crypto.randomUUID();
  fill(fields.line,lineGroups(books.sections.slice(1).map(s=>({...s,lines:s.lines.filter(l=>!['bonuses','commission'].includes(l.id))}))),sub?.line || 'subscriptions');
  setPayers(form,sub?.paid_by || BUSINESS);
  if(sub) { for(const key of ['service','purpose','billing','status','starts','ends','paid_back_to']) fields[key].value=sub[key]; fields.price.value=sub.price?pounds(sub.price):''; }
  syncSub(); el('sub-dialog').showModal(); fields[sub?'price':'service'].focus();
}
function saves(form,dialog,action,read) {
  form.onsubmit=async event=>{
    event.preventDefault();
    const note=form.querySelector('.message'), button=form.querySelector('.primary');
    note.textContent=''; button.disabled=true;
    try { await api(action,{id:form.dataset.id,...read(form.elements)}); dialog.close(); say('Saved.'); await attempt(async()=>{ await refresh(); say('Saved.'); }); }
    catch(error) { note.textContent=error.message; note.scrollIntoView({block:'nearest'}); }
    finally { button.disabled=false; }
  };
  form.querySelector('[data-close]').onclick=()=>dialog.close();
}
saves(el('entry'),el('entry-dialog'),'entry',f=>({amount:f.amount.value,what:f.what.value,line:f.line.value,date:f.date.value,paid_by:payer(el('entry')),
  paid_back:f.paid_back.value==='yes',receipt:f.receipt.value,event:f.event.value,notes:f.notes.value}));
saves(el('sub'),el('sub-dialog'),'subscription',f=>({service:f.service.value,purpose:f.purpose.value,price:f.price.value,billing:f.billing.value,status:f.status.value,
  starts:f.starts.value,ends:f.ends.value,line:f.line.value,paid_by:payer(el('sub')),paid_back_to:f.paid_back_to.value}));
el('entry').onchange=syncEntry;
el('sub').onchange=syncSub;
el('add').onclick=()=>openEntry();
el('add-sub').onclick=()=>openSub();
el('more').onclick=()=>{ shown+=50; renderLog(); };
for(const [id,key] of [['f-year','year'],['f-line','line'],['f-event','event']]) el(id).onchange=event=>{
  filter={...filter,[key]:key==='year'?Number(event.target.value):event.target.value}; shown=50; attempt(refresh);
};
el('csv').onclick=()=>attempt(async()=>{
  const link=node('a',{href:URL.createObjectURL(await api('csv',filter)),download:'knock-knock-finances-'+books.today+'.csv'});
  link.click(); setTimeout(()=>URL.revokeObjectURL(link.href),10000);
});
el('logout').onclick=()=>attempt(async()=>{
  try { await post('access/logout'); } catch(error) { if(error.status!==401) throw error; }
  location.reload();
});
addEventListener('scroll',()=>{ el('tip').hidden=true; },{passive:true});
attempt(refresh).then(()=>{ if(!books) el('app').hidden=false; });

setInterval(async()=>{
  if(!books || document.hidden || document.querySelector('dialog[open],.cell input') || signingIn) return;
  const version=viewNumber;
  try {
    const data=await post('finance/view',filter);
    if(version===viewNumber && !document.querySelector('dialog[open],.cell input')) {
      books=data;
      render();
      if(el('message').textContent==='Finance refresh delayed. Retrying shortly.') say('');
    }
  } catch { say('Finance refresh delayed. Retrying shortly.'); }
},60000);

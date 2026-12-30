import {readFixrReport,readCorrections} from './fixr-report.js?v=sales-1';
const $=id=>document.getElementById(id), view=$('view');
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const p=new URLSearchParams(location.search), page=p.get('page')||'promoters';
let roster=[],overview={},assets=[],slots=[],venues=[],djs=[];
async function api(action,data={}){const r=await fetch('/api/crew/access/'+action,{signal:AbortSignal.timeout(15000),method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),cache:'no-store'});const d=await r.json();if(r.status===401){$('workspace').hidden=true;$('login').hidden=false;$('logout').hidden=true;}if(!r.ok)throw Error(d.error||'Please try again.');return d;}
const op=(action,data)=>api('ops-'+action,data);
function form(id,fn){$(id).onsubmit=async e=>{e.preventDefault();const b=e.submitter;b.disabled=true;$('message').textContent='';try{await fn(Object.fromEntries(new FormData(e.currentTarget)),e);}catch(err){$('message').textContent=err.message;}finally{b.disabled=false;}};}
const head=(k,title,description)=>`<div class="heading"><div><span class="eyebrow">${k} / BACKSTAGE</span><h1>${title}</h1><p>${description}</p></div></div>`;
const input=(label,name,value='',type='text',extra='')=>`<label>${label}<input name="${name}" type="${type}" value="${esc(value)}" ${extra}></label>`;
const textArea=(label,name,value='')=>`<label>${label}<textarea name="${name}">${esc(value)}</textarea></label>`;
const tier=email=>{
  const member=overview.sales.find(x=>x.user===email);
  const sold=member?.sold||0;
  const tier=overview.tiers.filter(x=>sold>=x.tickets).at(-1);
  const profile=roster.find(x=>x.email===email);
  const label=profile?.matched||sold ? sold+' tickets · '+(tier?.name||'New recruit') : 'Awaiting FIXR match';
  return {sold,label,level:1+overview.tiers.filter(x=>sold>=x.tickets).length};
};
async function reviewSubmissions(email){
 const {pending}=await api('missions',{action:'pending',email});
 for(const item of pending){
   const section=document.createElement('section');
   section.className='panel engagement';
   section.innerHTML=`<h2>${esc(item.title)}</h2>
     <p>${esc(item.notes)}</p>
     ${item.url?`<a href="${esc(item.url)}" target="_blank" rel="noopener noreferrer">View evidence ↗</a>`:''}
     ${item.image?`<img src="${esc(item.image)}" alt="Submitted evidence">`:''}
     <form id="review-${item.id}">${input('Reason for decision','reason','','text','required maxlength="500"')}
       <button class="primary" value="approve">Approve</button> <button value="reject">Reject</button></form>`;
   view.querySelector('.grid').after(section);
   form('review-'+item.id,async ({reason},event)=>{
     await api('missions',{action:event.submitter.value,id:item.id,revision:item.revision,reason});
     await promoters();
     $('message').textContent='Review saved.';
   });
 }
}
async function promoters(){
 const [r,o]=await Promise.all([api('promoters'),op('overview')]);roster=r.promoters;overview=o;
 const email=p.get('email'),member=roster.find(x=>x.email===email);
 if(email&&member){const t=tier(email);const perks=await api('ticket-perks',{email});view.innerHTML=head('PROMOTERS',esc(email),'Promoter profile · '+(member.status==='Activated'?'Onboarded':'Not onboarded'))+`<a href="?page=promoters">← All promoters</a><div class="grid"><div class="stat"><span>Lifetime tickets</span><strong>${t.sold}</strong></div><div class="stat"><span>Current tier · automatic</span><strong>${esc(t.label)}</strong></div></div><section class="panel"><h2>Complimentary ticket codes</h2><p>Reserve a code, set it up in FIXR for two free tickets, then mark it ready to share.</p><form id="starter-code" class="inline-form">${!perks.starter_code?'<button class="primary" value="reserve">Reserve promo code</button>':input('Starter code','code',perks.starter_code,'text','readonly')}${perks.starter_code?`<button class="secondary" name="active" value="${perks.starter_active?'0':'1'}">${perks.starter_active?'Mark FIXR setup pending':'Mark ready to share'}</button>`:''}</form>${perks.unlocked?'<form id="bonus-code" class="inline-form">'+input('One-ticket FIXR code','code',perks.bonus_code,'text','required maxlength="32"')+'<button class="primary">Publish bonus code</button></form>':'<p>The extra ticket unlocks at 10 sales.</p>'}</section><section class="panel"><h2>Personal ticket link</h2><p>Assign a FIXR link to an onboarded promoter. Saving an existing event replaces its link while preserving sales.</p><form id="assign" class="inline-form">${input('Event ID','event','','text','required pattern="[a-zA-Z0-9_-]+"')}${input('Event name','name','','text','required maxlength="160"')}${input('Unique FIXR URL','url','','url','required')}<button class="primary">Assign link</button></form></section><section class="panel"><h2>Record FIXR sales</h2><p>Enter the current attributed totals from FIXR. Saving an increase queues a staff email.</p>${perks.links.map(l=>'<form class="inline-form sale-snapshot"><input type="hidden" name="event" value="'+esc(l.event)+'"><input type="hidden" name="revision" value="'+(l.revision+1)+'"><strong>'+esc(l.event)+'</strong>'+input('Tickets sold','sold',l.sold,'number','required min="0"')+input('Settled tickets','settled',l.settled,'number','required min="0"')+'<button class="primary">Save sales</button></form>').join('')||'<p>Assign a personal link to record sales.</p>'}</section>`;
 view.insertAdjacentHTML('beforeend',`<section class="panel">
   <h2>Remove promoter</h2>
   <p>Remove ${esc(email)} from the portal, sign them out and cancel their invitations and password resets.
   Sales, payouts and code assignments stay on record. To restore access, send a new invitation.
   Disable any active codes separately in FIXR.</p>
   <form id="remove-promoter" class="inline-form">
     ${input('Type the promoter’s email to confirm','confirmation','','email','required autocomplete="off"')}
     <button class="secondary" style="color:#a00">Remove promoter</button>
     <p role="alert"></p>
   </form>
 </section>`);
 form('remove-promoter',async ({confirmation})=>{
   const notice=$('remove-promoter').querySelector('[role=alert]');
   notice.textContent='';
   if(confirmation!==email){
     notice.textContent='Enter the exact email shown above.';
     return;
   }
   try {
     await api('remove-promoter',{email,confirmation});
     p.delete('email');
     history.replaceState(null,'','?page=promoters');
     await promoters();
     $('message').textContent=email+' removed.';
   } catch(error) {
     notice.textContent=error.message;
   }
 });
 for(const row of view.querySelectorAll('.sale-snapshot')) row.onsubmit=async e=>{
   e.preventDefault();
   const d=Object.fromEntries(new FormData(row));
   e.submitter.disabled=true;
   try{
     const result=await api('sale-snapshot',{email,event:d.event,sold:Number(d.sold),settled:Number(d.settled),revision:Number(d.revision)});
     $('message').textContent=result.updated?'Sales saved.':'A newer update was already recorded. Showing current totals.';
     await promoters();
   }catch(error){$('message').textContent=error.message;}
   finally{e.submitter.disabled=false;}
 };
 if(member.review_pending)await reviewSubmissions(email);
 form('starter-code',async(d,e)=>{await api('ticket-perk-save',{email,kind:'starter',active:e.submitter.value==='reserve'?undefined:e.submitter.value==='1'});await promoters();});
 if(perks.unlocked)form('bonus-code',async d=>{await api('ticket-perk-save',{email,kind:'bonus',code:d.code,active:true});await promoters();});
 form('assign',async d=>{const result=await api('assign',{...d,email});$('message').textContent=result.updated?'Link assigned to their dashboard.':'Link was not updated.';});return;}
 const filter=p.get('filter')||'all',activated=roster.filter(x=>x.status==='Activated').length, shown=roster.filter(x=>filter==='all'||(filter==='onboarded')===(x.status==='Activated'));
 view.innerHTML=head('PEOPLE','Promoters<span style="color:#e83c32">.</span>','Your crew, their progress and everything they need to sell.')+`<div class="grid"><a class="stat" href="?page=promoters"><span>All promoters</span><strong>${roster.length}</strong></a><a class="stat" href="?page=promoters&filter=onboarded"><span>Onboarded ↗</span><strong>${activated}</strong></a><a class="stat" href="?page=promoters&filter=pending"><span>Not onboarded ↗</span><strong>${roster.length-activated}</strong></a></div><section class="panel"><div class="toolbar"><h2>${filter==='all'?'All promoters':filter==='onboarded'?'Onboarded':'Not onboarded'}</h2><a href="?page=promoters">Show all</a></div><div class="list">${shown.map(m=>{const t=tier(m.email);return `<div class="row"><div><strong>${esc(m.email)}</strong><p class="muted">${esc(t.label)} · ${m.starter_active?'Code ready':'Code pending'}${m.review_pending?' · Evidence to review':''}</p></div><span class="pill ${m.status==='Activated'?'good':''}">${m.status==='Activated'?'Onboarded':m.expired?'Invite expired':'Not onboarded'}</span><a href="?page=promoters&email=${encodeURIComponent(m.email)}">View profile →</a></div>`}).join('')||'<p class="muted">No promoters in this list yet.</p>'}</div></section><section class="panel"><h2>Invite a promoter</h2><p>Invitations last seven days. A new invitation replaces the previous link.</p><form id="invite" class="inline-form">${input('Email address','email','','email','required')}<button class="primary" name="send" value="yes">Email invitation</button><button class="secondary" name="send" value="no">Create link only</button></form><div id="invite-result"></div></section><section class="panel"><h2>Automatic tier thresholds</h2><p>Tier 1 · New recruit · 0 tickets</p>${o.tiers.map((tier,i)=>'<p>Tier '+(i+2)+' · '+esc(tier.name)+' · '+tier.tickets+' sales · +£'+tier.bonus/100+'</p>').join('')}<p>Bonus payments require verified paid tickets.</p></section><section class="panel"><h2>Promoter applications</h2><button id="applications" class="secondary">Load applications</button><div id="app-list" class="list"></div></section>`;
 view.insertAdjacentHTML('afterbegin',`<section class="panel"><h2>Night Shift · FIXR sales</h2>
   <p>Daily refresh from 08:00 UTC. Last report ${o.health.reported?new Date(o.health.reported*1000).toLocaleString('en-GB'):'pending'} · ${o.health.unmatched} selling reps awaiting a match · ${o.health.queued} queued emails (${o.health.retrying} retrying).</p>
   <p>Use the complete all-time report for a manual recovery.</p>
   <form id="fixr-upload" class="inline-form"><label>FIXR CSV<input type="file" accept=".csv" required></label>
   <button class="primary" disabled>Apply report</button></form><p id="fixr-preview" role="status"></p></section>`);
 view.insertAdjacentHTML('afterbegin',`<section class="panel"><h2>Promoter sales sheet</h2>
   <p><a href="https://docs.google.com/spreadsheets/d/1IyuF4rvClIP3QNKiR9l6TC0NXbY6nnYQnOVwUyrN-zg/edit?usp=drivesdk" target="_blank" rel="noopener">Open Google Sheet ↗</a></p>
   <p>Enter the corrected event total and reason in H and I. Download the Sales tab as CSV and review changes here.</p>
   <form id="adjust" class="inline-form"><label>Sales CSV<input type="file" accept=".csv" required></label>
   <button class="primary" disabled>Apply corrections</button></form><p id="adjust-preview" role="status"></p>
   <details><summary>Connect daily Google Sheets updates</summary><p>Copy the setup into Extensions → Apps Script. Run installSalesSync and authorise Google. Generating a new setup replaces the previous read key.</p>
   <button class="secondary" id="sheet-setup">Copy daily setup</button><textarea id="setup-text" readonly hidden></textarea></details></section>`);
 const adjust=$('adjust'),source=adjust.querySelector('input'),submit=adjust.querySelector('button');
 let changes;
 source.onchange=async()=>{
   submit.disabled=true;
   changes=null;
   const selected=source.files[0];
   if(!selected) return;
   try {
     const parsed=readCorrections(await selected.text());
     if(source.files[0]!==selected) return;
     $('adjust-preview').textContent=parsed.map(r=>r.email+' · '+r.source+' FIXR → '+r.sold+' corrected · '+r.reason).join(' | ');
     changes=parsed;
     submit.disabled=false;
   } catch(error){$('adjust-preview').textContent=error.message;}
 };
 form('adjust',async()=>{
   if(!changes || !confirm('Apply '+changes.length+' sales corrections to promoter dashboards?')) return;
   const result=await api('sheet-corrections',{rows:changes});
   await promoters();
   $('message').textContent=result.count+' dashboard corrections applied.';
 });
 $('sheet-setup').onclick=async()=>{
   try {
     const script=await fetch('/crew/sales-sync.txt');
     if(!script.ok) throw Error('Setup unavailable.');
     const template=await script.text();
     if(!template.includes('SHEET_READ_KEY')) throw Error('Setup unavailable.');
     const {token}=await api('sheet-key');
     const code=template.replace('SHEET_READ_KEY',token);
     try{await navigator.clipboard.writeText(code);$('message').textContent='Setup copied. Paste into Apps Script.';}
     catch{$('setup-text').hidden=false;$('setup-text').value=code;$('setup-text').select();}
   }catch(error){$('message').textContent=error.message;}
 };
 const upload=$('fixr-upload'), file=upload.querySelector('input'), apply=upload.querySelector('button');
 let rows;
 file.onchange=async()=>{
   const selected=file.files[0];
   apply.disabled=true;
   rows=null;
   $('fixr-preview').textContent='';
   if (!selected) return;
   try {
     const parsed=readFixrReport(await selected.text());
     if (file.files[0]!==selected) return;
     const sold=parsed.reduce((total,row)=>total+row[1],0);
     const matched=parsed.filter(([email])=>roster.some(m=>m.email===email && m.status==='Activated')).length;
     $('fixr-preview').textContent=parsed.length+' reps · '+sold+' tickets · '+matched+' registered accounts. This replaces the previous report.';
     rows=parsed;
     apply.disabled=false;
   } catch(error){$('fixr-preview').textContent=error.message;}
 };
 form('fixr-upload',async()=>{
   if(!rows) return;
   const saved=await api('fixr-report',{rows});
   await promoters();
   $('message').textContent='Updated '+saved.count+' reps with '+saved.sold+' tickets.';
 });
 form('invite',async(d,e)=>{const r=await api('invite',{email:d.email,send:e.submitter.value==='yes'});$('invite-result').innerHTML=`<p>${esc(r.message)}</p>${input('Invitation link','link',r.link,'text','readonly')}`;});$('applications').onclick=async()=>{try{let cursor=null,items=[];do{const r=await api('applications',{cursor});items.push(...r.items);cursor=r.cursor;}while(cursor&&items.length<500);$('app-list').innerHTML=items.map(x=>`<div class="row"><a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.name)}</a><span>${esc(x.email)}</span></div>`).join('')||'<p>No applications found.</p>';}catch(e){$('message').textContent=e.message;}};
}
async function assetPage(){assets=(await op('assets')).assets;const selected=assets.find(x=>x.id===p.get('id'))||{};view.innerHTML=head('CAMPAIGNS','Event assets<span style="color:#e83c32">.</span>','Build the kit for each event and choose what promoters can see.')+`<section class="panel"><h2>${selected.id?'Edit asset':'Add an asset'}</h2><p>Use an HTTPS link to a hosted story or file, or paste a message. Visible assets appear on every promoter dashboard. Start the title with Announcement: to put the asset in the Announcements folder.</p><form id="asset" class="inline-form"><input type="hidden" name="id" value="${esc(selected.id||'')}">${input('Event ID','event',selected.event,'text','required pattern="[a-zA-Z0-9_-]+"')}${input('Event name','event_name',selected.event_name,'text','required')}${input('Asset title','title',selected.title,'text','required')}<label>Type<select name="kind">${['story','message','other'].map(x=>`<option ${selected.kind===x?'selected':''}>${x}</option>`).join('')}</select></label>${textArea('HTTPS file link or message','content',selected.content)}<label><span>Visibility</span><select name="visible"><option value="0">Hidden</option><option value="1" ${selected.visible?'selected':''}>Visible to promoters</option></select></label><button class="primary">Save asset</button></form></section><section class="panel"><h2>Campaign library</h2><div class="list">${assets.map(a=>`<div class="row"><div><strong>${esc(a.event_name)} · ${esc(a.title)}</strong><p class="muted">${esc(a.kind)} · ${a.visible?'Visible':'Hidden'}</p></div><div><a href="?page=assets&id=${encodeURIComponent(a.id)}">Edit</a> <button class="plain" data-delete-asset="${esc(a.id)}">Delete</button></div></div>`).join('')||'<p>No assets added yet.</p>'}</div></section>`;form('asset',async d=>{await op('asset-save',{...d,visible:d.visible==='1'});location.href='?page=assets';});view.querySelectorAll('[data-delete-asset]').forEach(b=>b.onclick=async()=>{if(confirm('Delete this asset?')){await op('asset-delete',{id:b.dataset.deleteAsset});await assetPage();}});}
async function djPage(){let cursor=null;djs=[];do{const r=await op('djs',{cursor});djs.push(...r.items);cursor=r.cursor;}while(cursor&&djs.length<1000);slots=(await op('slots')).slots;const selected=slots.find(s=>s.id===p.get('id'))||{};view.innerHTML=head('LINEUP','DJs<span style="color:#e83c32">.</span>','Contacts from staff boards, with editable event set times.')+`<section class="panel"><h2>${selected.id?'Edit set time':'Schedule a set'}</h2><form id="slot" class="inline-form"><input type="hidden" name="id" value="${esc(selected.id||'')}"><label>DJ<select name="dj_id" required><option value="">Choose a DJ</option>${djs.map(d=>`<option value="${esc(d.id)}" ${d.id===selected.dj_id?'selected':''}>${esc(d.name)}</option>`).join('')}</select></label>${input('Event','event',selected.event,'text','required')}${input('Start','start',selected.start,'datetime-local','required')}${input('End','end',selected.end,'datetime-local','required')}<button class="primary">Save set</button></form></section><section class="panel"><h2>Event schedule</h2><div class="list">${slots.map(s=>`<div class="row"><div><strong>${esc(s.event)} · ${esc(s.dj_name)}</strong><p>${esc(s.start.replace('T',' '))} → ${esc(s.end.replace('T',' '))}</p></div><div><a href="?page=djs&id=${encodeURIComponent(s.id)}">Edit</a> <button class="plain" data-delete-slot="${esc(s.id)}">Delete</button></div></div>`).join('')||'<p>No set times scheduled yet.</p>'}</div></section><section class="panel"><h2>DJ contacts · ${djs.length}</h2><div class="list">${djs.map(d=>`<div class="row"><div><strong>${esc(d.name)}</strong><p class="muted">${esc(Object.values(d.fields).filter(Boolean).join(' · '))}</p></div><a href="${esc(d.url)}" target="_blank" rel="noopener">Open staff board ↗</a></div>`).join('')||'<p>No DJ contacts found.</p>'}</div></section>`;form('slot',async d=>{const dj=djs.find(x=>x.id===d.dj_id);await op('slot-save',{...d,dj_name:dj?.name});location.href='?page=djs';});view.querySelectorAll('[data-delete-slot]').forEach(b=>b.onclick=async()=>{if(confirm('Delete this set time?')){await op('slot-delete',{id:b.dataset.deleteSlot});await djPage();}});}
async function fansPage(){const data=await op('fans');view.innerHTML=head('AUDIENCE','Fans<span style="color:#e83c32">.</span>','See the audience we can currently account for.')+`<div class="grid"><div class="stat"><span>Website email sign-ups</span><strong>${data.newsletter.length}</strong></div><div class="stat"><span>Tickets attributed to promoters</span><strong>${data.promoter_sales}</strong><small>Reported sales; not all event tickets</small></div><div class="stat"><span>FIXR audience</span><strong>—</strong><small>FIXR customer feed not connected</small></div></div><section class="panel"><h2>Website email sign-ups</h2><p>Emails collected through the website sign-up form. FIXR ticket buyers are not included.</p><div class="list">${data.newsletter.map(n=>`<div class="row"><strong>${esc(n.email)}</strong><span class="muted">${esc(n.received)}</span></div>`).join('')||'<p>No website sign-ups yet.</p>'}</div></section>`;}
async function venuePage(){venues=(await op('venues')).venues;const selected=venues.find(v=>v.id===p.get('id'));if(selected||p.get('id')==='new'){const v=selected||{};view.innerHTML=head('PLACES',selected?esc(v.name):'New venue','Keep venue details and contacts together.')+`<a href="?page=venues">← All venues</a><section class="panel"><form id="venue" class="inline-form"><input type="hidden" name="id" value="${esc(v.id||'')}">${input('Venue name','name',v.name,'text','required')}${input('Profile image URL (HTTPS)','image',v.image,'url')}${input('Location / address','location',v.location)}${input('Venue type','type',v.type)}${textArea('Contacts: names, roles, emails and phone numbers','contacts',v.contacts)}${textArea('Notes','notes',v.notes)}<button class="primary">Save venue</button></form></section>`;form('venue',async d=>{await op('venue-save',d);location.href='?page=venues';});return;}view.innerHTML=head('PLACES','Venues<span style="color:#e83c32">.</span>','The spaces and people that make a great night.')+`<p><a class="primary" href="?page=venues&id=new">+ Add venue</a></p><section class="panel"><h2>Venue directory</h2><div class="list">${venues.map(v=>`<div class="row">${v.image?`<img class="profile-img" src="${esc(v.image)}" alt="">`:''}<div><strong>${esc(v.name)}</strong><p class="muted">${esc([v.location,v.type].filter(Boolean).join(' · '))}</p></div><a href="?page=venues&id=${encodeURIComponent(v.id)}">View profile →</a></div>`).join('')||'<p>No venues added yet.</p>'}</div></section>`;}
async function payouts(){
  const {requests,health}=await api('payouts');
  const currency=amount=>'£'+(amount/100).toFixed(2);
  const pending=requests.filter(r=>r.status==='pending');
  view.innerHTML=head('FINANCE','Bonus requests',pending.length+' awaiting review · '+currency(pending.reduce((sum,r)=>sum+r.amount,0)))+
    '<section class="panel"><h2>Night Shift · daily checks</h2>'+
    (health.map(r=>'<p>'+esc(r.day)+' · '+esc(r.state)+' · '+r.attempts+' attempts · '+esc(r.detail)+'</p>').join('')||'Awaiting the first scheduled run.')+
    '</section><section class="panel"><h2>Payment history</h2><p>Verify settled paid tickets and refunds on the promoter profile. Check your bank for the reference before transferring. Mark paid only after bank confirmation.</p><div id="requests" class="list"></div></section>';
  if(health[0]?.state==='failed'){
    const retry=document.createElement('button');
    retry.className='secondary';
    retry.textContent='Retry FIXR report';
    retry.onclick=async()=>{
      retry.disabled=true;
      try{
        await api('retry-sync');
        $('message').textContent='Refresh requested. Check the status in a minute.';
      }catch(e){$('message').textContent=e.message;retry.disabled=false;}
    };
    view.querySelector('.panel').append(retry);
  }
  const list=$('requests');
  if(!requests.length) list.textContent='No requests yet.';
  for(const r of requests){
    const row=document.createElement('article');
    row.className='panel';
    row.innerHTML=`<h3>${currency(r.amount)} · ${esc(r.status)}</h3>
      <a href="?page=promoters&email=${encodeURIComponent(r.user)}">${esc(r.user)}</a>
      <p>${esc(r.id)} · ${new Date(r.created).toLocaleString('en-GB')}</p>
      <p>${r.sold} sold · ${r.settled} verified · Email ${r.notified?'accepted':r.attempts?'retrying':'queued'}</p>`;
    list.append(row);
    if(r.status!=='pending') continue;
    const note=document.createElement('p');
    note.textContent=r.cleared?'Settlement covers this request.':'Hold payment until settlement is verified. Cancel if a correction reduced the bonus.';
    row.append(note);
    const details=document.createElement('p');
    const button=(label,action)=>{
      const control=document.createElement('button');
      control.className='secondary';
      control.textContent=label;
      control.onclick=async()=>{
        control.disabled=true;
        try{
          if(action==='bank'){
            const bank=await api('bank',{id:r.id});
            details.textContent=bank.name+' · '+bank.sort+' · '+bank.account;
            setTimeout(()=>{details.textContent='';},60000);
          }else if(confirm(action==='paid'?'Confirm the bank transfer of '+currency(r.amount)+' has completed.':'Cancel only if no money was sent. This clears the bank details and releases the balance.')){
            await api(action,{id:r.id});
            await payouts();
          }
        }catch(err){$('message').textContent=err.message;}
        finally{control.disabled=false;}
      };
      row.append(control);
    };
    if(r.cleared){
      button('Show bank details','bank');
      button('Mark paid','paid');
    }
    button('Cancel request','cancel');
    row.append(details);
    if(p.get('id')===r.id) row.scrollIntoView();
  }
}
async function connections(){
  const data=await api('connections');
  $('message').textContent='';
  const {people,reports,queues:q,checks,now}=data;
  const time=value=>value?new Date(value*1000).toLocaleString('en-GB',{timeZone:'Europe/London'}):'No activity recorded';
  const check=service=>checks.find(x=>x.service===service);
  const activity=service=>check(service)?check(service).state+' · '+time(check(service).checked):'No activity recorded';
  const today=new Date(now*1000).toISOString().slice(0,10);
  const report=reports[0];
  const matched=people.filter(p=>p.registered && p.fixr!==null);
  const pending=people.filter(p=>p.registered && p.fixr===null);
  const errors=matched.filter(p=>p.dashboard!==p.fixr&&!p.corrected);
  const unassigned=people.filter(p=>!p.registered&&p.fixr>0);
  const fresh=report?.day===today && report.state==='done';
  const stale=(service,limit)=>!check(service)||now-check(service).checked>limit;
  const overdue=(new Date(now*1000).getUTCHours()>=8 && !fresh) ||
    !report || now-report.finished>93600 || report.state==='failed';
  const monitorDue=[8,10,14,18,22].map(hour=>Date.parse(today+'T00:30:00Z')/1000+hour*3600)
    .findLast(t=>t<=now-600) ?? Date.parse(today+'T00:30:00Z')/1000-7200;
  const monitorLate=(check('monitor')?.checked||0)<monitorDue;
  const outOfDate=matched.filter(p=>fresh && p.reported_at<Date.parse(today)/1000);
  const issues=errors.length+unassigned.length+outOfDate.length;
  const codeStatus=p=>p.redeemed?'Claimed':p.ready?'Ready in Backstage':p.queued?'Queued':'Pending';
  const financeLate=!q.finance || now-q.finance>93600 ||
    (new Date(now*1000).getUTCHours()>=8 && q.finance<Date.parse(today)/1000);
  const healthError=financeLate||overdue||!data.browser||issues||!data.boards||!data.resend||q.retries||q.inviteIssues||
    q.mail+q.sales+q.support+q.forms+q.payouts+q.supportBoard||stale('scheduler',900)||
    monitorLate||check('scheduler')?.state?.startsWith('Failed')||
    ['reset','changed'].some(s=>check(s)?.state==='failed');
  const headline=healthError?'Needs attention':pending.length||q.invitations||people.some(p=>p.registered&&!p.ready&&!p.redeemed)||!q.sheet||stale('sheet',7200)||q.starters||
    !check('reset')||!check('changed')?'Review pending checks':'Checks current';
  const summary=fresh?'Today’s report completed':report?.day===today?'Today’s report '+report.state:new Date(now*1000).getUTCHours()<8?'Next run at 08:00 UTC':'Today’s report overdue';
  const card=(name,value,warning=false)=>`<div class="stat"><span>${esc(name)}</span><p class="${warning?'health-error':''}">${esc(value)}</p></div>`;
  const status=p=>!p.registered?'No login':p.fixr===null?'Awaiting FIXR':p.corrected?'Manual correction':p.fixr!==p.dashboard?'Mismatch':outOfDate.includes(p)?'Stale':fresh?'Matched today':'Last report';
  view.innerHTML=head('BACKSTAGE','Connections',headline+' · '+summary+' · '+matched.length+' matched · '+pending.length+' awaiting FIXR · '+issues+' sales issues')+
    `<p>Checked ${esc(time(now))} UK time. Refreshes every minute. Email acceptance confirms the provider received the message. Code readiness comes from Backstage.</p>
    <p>${unassigned.length} selling reps without a login · ${outOfDate.length} stale records · ${pending.length} logins without a FIXR match</p>
    <div class="grid">
      ${card('FIXR · '+(data.browser?'Browserbase':'Check setup'),report?.detail||'Awaiting report',overdue||!!issues||!data.browser)}
      ${card('FIXR finance',time(q.finance)+(financeLate?' · Refresh overdue':' · Event revenue checked'),financeLate)}
      ${card('Resend',data.resend?'Configured · last team email '+time(q.accepted):'Missing key',!data.resend)}
      ${card('Password reset email',activity('reset'),check('reset')?.state==='failed')}
      ${card('Password change confirmation',activity('changed'),check('changed')?.state==='failed')}
      ${card('Promoter invitations',time(q.invited)+' · '+q.inviteIssues+' failed or unconfirmed · '+q.invitations+' queued',q.inviteIssues>0)}
      ${card('Email queue',q.mail+' team · '+q.sales+' sales · '+q.support+' support',q.mail+q.sales+q.support>0)}
      ${card('Staff boards',data.boards?'Read OK · '+q.forms+' forms · '+q.payouts+' payouts · '+q.supportBoard+' support waiting · '+q.retries+' retries':'Board read failed',!data.boards||q.retries+q.forms+q.payouts+q.supportBoard>0)}
      ${card('Google Sheets',q.sheet?'Last read · '+activity('sheet')+(stale('sheet',7200)?' · Overdue':''):'Setup required',!q.sheet||stale('sheet',7200))}
      ${card('Scheduled worker',activity('scheduler')+(stale('scheduler',900)?' · Overdue':''),stale('scheduler',900)||check('scheduler')?.state?.startsWith('Failed'))}
      ${card('Independent monitor',activity('monitor')+(monitorLate?' · Overdue':''),monitorLate)}
      ${card('Starter codes',q.starters+' queued · Last successful batch '+time(q.starterCheck),q.starters>0)}
    </div>
    <section class="panel"><h2>Night Shift promoter checks</h2>
    <p>Sales are all-time totals. A blank count means no record. Tier uses lifetime sales.</p>
    <div style="overflow:auto"><table class="health-table"><thead><tr><th>Login</th><th>FIXR</th><th>Dashboard</th><th>Tier</th><th>Code</th><th>Last import · UK</th><th>Check</th></tr></thead>
    <tbody>${people.map(p=>`<tr><td>${esc(p.email)}</td><td>${p.fixr??'—'}</td><td>${p.dashboard??'—'}</td><td>${esc(p.registered&&(p.dashboard!==null||p.lifetime)?p.tier||'New recruit':'—')}</td><td>${codeStatus(p)}</td><td>${p.reported_at?esc(time(p.reported_at)):'—'}</td><td class="${['Mismatch','Stale'].includes(status(p))||(!p.registered&&p.fixr>0)?'health-error':''}">${status(p)}</td></tr>`).join('')}</tbody></table></div></section>`;
}
if(page==='connections'){
  let updating=false;
  const refresh=async()=>{
    if(document.hidden || $('workspace').hidden || updating)return;
    updating=true;
    try{await connections();}
    catch{ $('message').textContent='Connection check failed. Results below are stale.'; }
    finally{updating=false;}
  };
  setInterval(refresh,60000);
  document.addEventListener('visibilitychange',refresh);
  window.addEventListener('online',refresh);
  window.addEventListener('offline',()=>{$('message').textContent='Offline. Results below are stale.';});
}
async function start(){try{await api('session');$('login').hidden=true;$('workspace').hidden=false;$('logout').hidden=false;document.querySelector(`[data-page="${['connections','promoters','payouts','assets','djs','fans','venues'].includes(page)?page:'promoters'}"]`).classList.add('active');await ({connections,promoters,payouts,assets:assetPage,djs:djPage,fans:fansPage,venues:venuePage}[page]||promoters)();}catch(err){if(!$('workspace').hidden){view.innerHTML='<section class="panel"><h2>Could not load this section</h2><p></p></section>';view.querySelector('p').textContent=err.message;}else $('message').textContent='';}}
form('login',async d=>{await api('login',d);$('login').reset();await start();});$('logout').onclick=async()=>{try{await api('logout');$('workspace').hidden=true;$('login').hidden=false;$('logout').hidden=true;view.replaceChildren();}catch(e){$('message').textContent=e.message;}};start();

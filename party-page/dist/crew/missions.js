export const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const date=t=>t?new Date(t*1000).toLocaleString('en-GB',{timeZone:'Europe/London',dateStyle:'medium',timeStyle:'short'}):'—';
export const options=(values,selected)=>values.map(([key,label])=>`<option value="${esc(key)}" ${key===selected?'selected':''}>${esc(label)}</option>`).join('');
const linkSetup='<p>Your personal link is missing. <a href="#fixr-setup">Get it in FIXR</a> and send it to the team to add to your profile.</p>';
const missing='<p>Check the event details with the team. For your ticket link, <a href="#fixr-setup">open FIXR setup</a>.</p>';
function share(value,label='Copy response'){
  if(!value)return missing;
  return `<p>${esc(value)}</p><button data-copy="${esc(value)}">${label}</button>
    <a href="https://wa.me/?text=${encodeURIComponent(value)}" target="_blank" rel="noopener noreferrer">Share on WhatsApp ↗</a>`;
}
function nightGuide(data){
  if(!data.sales)return '';
  const facts=new Map(data.sales.faq);
  const details=['Date','Venue','Music','Dress code','Age restrictions'];
  const more=data.sales.faq.filter(([key,value])=>value&&!details.includes(key)&&key!=='Organiser');
  return `<section class="night-guide">
    ${data.event==='NIGHT_SHIFT'?'<div class="night-art" role="img" aria-label="Night Shift · Bring Fridays to Oxford"></div>':''}
    <h3>Know the night</h3>
    <div class="night-facts">
    ${details.filter(k=>facts.get(k)).map(k=>`<div><small>${esc(k)}</small><strong>${esc(facts.get(k))}</strong></div>`).join('')}
    </div>
    <div class="night-tickets">
      ${data.link?`<a class="primary" href="${esc(data.link)}" target="_blank" rel="noopener noreferrer">Tickets & entry ↗</a>`:linkSetup}
    </div>
    <details><summary>Ticket info</summary>
      ${data.link?`<button data-copy="${esc(data.link)}">Copy my FIXR link</button>`:''}
      <p>Check FIXR for today’s prices and availability.</p>
      ${more.map(([key,value])=>`<p><b>${esc(key)}</b> · ${esc(value)}</p>`).join('')}
      ${facts.get('Entry times')?'':'<p>Ask the team about entry times and ID.</p>'}
    </details>
  </section>`;
}
function task(m,data){
  const done=m.status==='approved';
  const available=['open','reopened','rejected'].includes(m.status);
  const self=m.mode==='self';
  const toggle=self&&(done||available);
  const controls=toggle?`<input type="checkbox" aria-label="${esc(m.title)}" data-check ${done?'checked':''}>`:
    done?'✓':m.status==='pending'?'Pending review':m.status==='upcoming'?'Upcoming':m.status==='expired'?'Expired':m.status==='capped'?'Limit reached':'';
  const resource=m.resource?`<a href="${esc(m.resource)}" ${m.resource.startsWith('#')?'':'target="_blank" rel="noopener noreferrer"'}>Open resource ↗</a>
    ${m.resource.startsWith('/crew/')?`<a href="${esc(m.resource)}" download>Download</a>`:''}`:'';
  const action=available&&m.mode==='link'?(data.link?'<button data-link>Open my FIXR link</button>':linkSetup):
    available&&m.mode==='library'?'<button data-library>Explore campaign kits</button>':'';
  return `<article data-task="${esc(m.id)}" class="${done?'complete':''}">
    <${toggle?'label':'div'} class="task-heading">${controls}<strong>${esc(m.title)}</strong></${toggle?'label':'div'}>
    ${m.ends?`<small>Due ${date(m.ends)}</small>`:''}
    ${m.feedback?`<p>${esc(m.feedback)}</p>`:''}
    ${m.instructions||m.resource||m.message||action?`<details><summary>Task details</summary>
      <p>${esc(m.instructions)}</p>${resource}${action}${m.message?share(m.caption,'Copy caption'):''}</details>`:''}
    </article>`;
}
function render(data){
  const order=['link','story','friends','share','group','reel','library','info'];
  const active=data.tasks.filter(m=>!['training','profile','sales','evidence'].includes(m.mode)&&!['upcoming','expired','capped'].includes(m.status));
  const done=active.filter(m=>m.status==='approved');
  const next=active.filter(m=>m.status!=='approved').sort((a,b)=>{
    const priority=m=>m.ends?0:m.id==='link'&&!data.link||m.status==='pending'?99:order.indexOf(m.id)+2;
    return priority(a)-priority(b)||(a.ends||0)-(b.ends||0);
  });
  const list=items=>items.map(m=>task(m,data)).join('');
  return `<h2>Your to-do list</h2>
    ${data.events.length>1?`<label>Event <select data-event>${options(data.events.map(e=>[e.id,e.name]),data.event)}</select></label>`:''}
    <section class="mission-list">
      <p><strong>${next.length?'Up next':'All caught up!'}</strong> · ${done.length} of ${active.length} done</p>
      ${list(next.slice(0,3))}
      ${next.length>3?`<details data-panel="more"><summary>More to do (${next.length-3})</summary>${list(next.slice(3))}</details>`:''}
      ${done.length?`<details data-panel="done"><summary>Completed (${done.length})</summary>${list(done)}</details>`:''}
    </section>
    ${nightGuide(data)}`;
}
export async function mountMissions(root,api){
  const body=document.createElement('div'),notice=document.createElement('p');
  notice.setAttribute('role','status');
  root.replaceChildren(notice,body);
  let data,busy=false;
  let dismissal;
  function notify(message,temporary=false){
    clearTimeout(dismissal);
    notice.textContent=message;
    notice.classList.remove('pop');
    if(!message)return;
    void notice.offsetWidth;
    notice.classList.add('pop');
    if(temporary)dismissal=setTimeout(()=>{notice.textContent='';},2800);
  }
  async function update(action={},message=''){
    if(busy)return;
    busy=true;
    const open=[...body.querySelectorAll('details[open]')].map(el=>el.dataset.panel||el.closest('[data-task]')?.dataset.task);
    const scroll=window.scrollY;
    try{
      const result=await api('missions',{event:data?.event,...action});
      if(body.parentNode!==root)return;
      data=result;
      body.innerHTML=render(data);
      for(const el of body.querySelectorAll('details')){
        el.open=open.includes(el.dataset.panel||el.closest('[data-task]')?.dataset.task);
      }
      if(action.action==='complete'&&action.id==='library')document.getElementById('scheme-title').scrollIntoView();
      else if(open.length)window.scrollTo(0,scroll);
      notify(message,true);
      if(!open.length&&!action.action&&location.hash==='#missions')root.scrollIntoView();
    }catch(error){
      notify(error.message);
      for(const input of body.querySelectorAll('[data-check]'))input.checked=input.closest('article').classList.contains('complete');
    }finally{busy=false;}
  }
  const complete=(el,extra={})=>{
    const m=data.tasks.find(m=>m.id===el.closest('[data-task]').dataset.task);
    return update({action:'complete',id:m.id,scope:m.scope,period:m.period,revision:m.revision,done:true,...extra},
      extra.done===false?'Task reopened.':'Task complete.');
  };
  body.onchange=e=>{
    const el=e.target;
    if(el.matches('[data-event]'))update({event:el.value});
    if(el.matches('[data-check]')){
      if(busy)el.checked=el.closest('article').classList.contains('complete');
      else complete(el,{done:el.checked});
    }
  };
  body.onclick=async e=>{
    const button=e.target.closest('button');
    if(!button||busy)return;
    const a=button.dataset;
    if(a.copy){
      try{await navigator.clipboard.writeText(a.copy);button.textContent='Copied ✓';}catch{notify('Select the text and copy it manually.');}
    }else if(a.link){window.open(data.link,'_blank','noopener,noreferrer');complete(button);}
    else if(a.library)complete(button);
  };
  root.onmissionsrefresh=()=>{if(body.parentNode===root&&!body.querySelector('form:focus-within'))update();};
  await update();
}

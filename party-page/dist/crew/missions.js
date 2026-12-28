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
export function cheatSheet(sales){
  return `<h3>They say. You say.</h3><p>Real conversations. No awkward sales pitches.</p>
    <div class="mission-row"><input type="search" aria-label="Search questions" placeholder="Search questions or keywords" data-search>
    <select aria-label="Category" data-filter>${options(['All','The event','Social','Hesitation','Tickets'].map(v=>[v,v]))}</select></div>
    <p data-empty hidden>No matches. Try another word or category.</p>
    ${sales.cards.map(c=>`<details class="speech" data-category="${esc(c.category)}" data-keywords="${esc(c.keywords)}">
      <summary><small>${esc(c.category)} · They say</small> ${esc(c.question||'Check event details with the team')}</summary>
      <strong>You say</strong>${!c.response&&c.category==='Tickets'?linkSetup:share(c.response)}<p><b>Tip</b> ${esc(c.tip)}</p></details>`).join('')}
    <details><summary>Official event FAQ</summary><dl>${sales.faq.map(([key,value])=>`<dt>${esc(key)}</dt><dd>${esc(value||'Ask the team for confirmation.')}</dd>`).join('')}</dl></details>`;
}
export function filterCards(root){
  const search=root.querySelector('[data-search]').value.toLowerCase().trim();
  const category=root.querySelector('[data-filter]').value;
  let count=0;
  for(const card of root.querySelectorAll('.speech')){
    card.hidden=(category!=='All'&&category!==card.dataset.category)||!(card.textContent+' '+card.dataset.keywords).toLowerCase().includes(search);
    if(!card.hidden)count++;
  }
  root.querySelector('[data-empty]').hidden=count>0;
}
const principle=(title,copy)=>`<aside><b>${title}</b> ${copy}</aside>`;
const steps=['Know the night','Know what to say','Make the move'];
function academy(data,step){
  const {sales,training,link}=data;
  if(!training.enabled)return '';
  if(!sales)return '<p>Your training opens when the team assigns your event.</p>';
  const done=training.answers===7;
  const current=done?3:training.step-1;
  const pitch=share(sales.pitch,'Copy pitch');
  const personal=link?`<button data-copy="${esc(link)}">Copy my FIXR link</button>`:linkSetup;
  const introduction=`<h3>Know the night.</h3><p>You can’t sell a night you don’t understand.</p>
    <div class="night-card"><strong>${esc(data.events.find(e=>e.id===data.event).name)}</strong>
    <dl>${sales.faq.filter(([key])=>['Date','Venue','Music','Dress code','Age restrictions','Concept','Organiser'].includes(key)).map(([key,value])=>`<dt>${esc(key)}</dt><dd>${esc(value||'Ask the team')}</dd>`).join('')}</dl></div>
    <h4>Your 10-second pitch</h4>${pitch}<p>Don’t memorise a script. Understand the night and explain it in your own words.</p>
    ${principle('Invite, don’t advertise.','A personal invitation feels better than an advertisement.')}
    ${principle('Sell the night, not the ticket.','Talk about the music, the atmosphere and getting everyone together.')}`;
  const practice=`<h3>Make the move.</h3><p>Three quick scenarios. Show us you’ve got this.</p>
    ${training.questions.map((q,i)=>`<fieldset><legend>${esc(q.question)}</legend>
      ${training.answers&(1<<i)?'<strong>✓ Spot on!</strong>':q.options.map((answer,j)=>`<button data-question="${i}" data-answer="${j}">${esc(answer)}</button>`).join('')}</fieldset>`).join('')}
    ${principle('Your link. Your sale.','Always use your unique FIXR rep link.')}${personal}`;
  const panels=[introduction,cheatSheet(sales)+principle('Follow up, don’t chase.','One friendly reminder is better than constant messages.'),practice];
  return `<details class="academy" data-academy>
    <summary><img src="/assets/cup-640.webp" alt="" width="80" height="80" loading="lazy">
      <span><small>Sales Phase 01 · 2–3 min</small><strong>${done?'Talk the Talk':'Sales 01 — Talk the Talk.'}</strong>
      ${done?'Your pocket-sized sales playbook.':'Less selling. More inviting.'}<br>
      ${current} of 3 steps · ${done?'Completed · ':''}+${training.xp} XP</span>
      <b>${done?'Open cheat sheet':'Continue training'} <span aria-hidden="true">↓</span></b></summary>
    <div class="academy-body">
    ${done?step===3?`<h3>You’re ready to go.</h3><p>Now go make some moves. +${training.xp} Engagement XP</p>`:'':'<p>Know the night, know what to say and turn conversations into ticket sales.</p>'}
    <div class="mission-row training-steps">${steps.map((name,i)=>`<button data-step="${i+1}" aria-pressed="${step===i+1}" ${i>=training.step?'disabled':''}>${i+1} ${name}</button>`).join('')}</div>
    <progress value="${current}" max="3" aria-label="Training progress"></progress>
    <div data-panel>${panels[step-1]}</div>
    ${done&&step===2?personal:''}
    ${step<3?`<button class="primary" data-step="${step+1}">Next · ${steps[step]}</button>`:''}
    </div></details>`;
}
function task(m,data){
  const done=m.status==='approved';
  const available=['open','reopened','rejected'].includes(m.status);
  const self=m.mode==='self';
  const label={self:'Self-reported',evidence:'Evidence required',sales:'FIXR verified',training:'Training',profile:'Account setup',library:'Asset library',link:'Personal link'}[m.mode];
  const toggle=self&&(done||available);
  const controls=toggle?`<input type="checkbox" aria-label="${esc(m.title)}" data-check ${done?'checked':''}>`:
    done?'✓':m.status==='pending'?'Pending review':m.status==='upcoming'?'Upcoming':m.status==='expired'?'Expired':m.status==='capped'?'Limit reached':'';
  const proof=available&&m.mode==='evidence'?`<form data-proof>
    <label>Screenshot <input type="file" accept="image/png,image/jpeg" name="image"></label>
    <label>Evidence URL <input name="url" type="url" placeholder="https://"></label>
    <label>Notes <textarea name="notes" maxlength="1000"></textarea></label><button>Submit for review</button></form>`:'';
  const resource=m.resource?`<a href="${esc(m.resource)}" ${m.resource.startsWith('#')?'':'target="_blank" rel="noopener noreferrer"'}>Open resource ↗</a>
    ${m.resource.startsWith('/crew/')?`<a href="${esc(m.resource)}" download>Download</a>`:''}`:'';
  const action=available&&m.mode==='link'?(data.link?'<button data-link>Open my FIXR link</button>':linkSetup):
    available&&m.mode==='library'?'<button data-library>Explore campaign kits</button>':available&&m.mode==='training'?'<button data-training>Start training</button>':'';
  return `<article data-task="${esc(m.id)}" class="${done?'complete':''}">
    <${toggle?'label':'div'} class="task-heading">${controls}<strong>${esc(m.title)}</strong><b>+${m.xp} XP</b></${toggle?'label':'div'}>
    <small>${label} · ${esc(m.frequency)} ${done?' · '+date(m.updated):''} ${m.status==='upcoming'?' · Opens '+date(m.starts):''} ${m.ends?' · Due '+date(m.ends):''}</small>
    ${m.feedback?`<p>${esc(m.feedback)}</p>`:''}
    ${m.instructions||m.resource||m.message||proof||action?`<details><summary>${proof?'Submit evidence':'Mission details'}</summary>
      <p>${esc(m.instructions)}</p>${resource}${action}${proof}${m.message?share(m.caption,'Copy caption'):''}</details>`:''}
    </article>`;
}
function render(data,step){
  const {lifetime:l,specific:s}=data;
  const relevant=data.tasks.filter(m=>!['upcoming','expired','capped'].includes(m.status));
  const completed=relevant.filter(m=>m.status==='approved').length;
  const available=relevant.filter(m=>['open','reopened','rejected'].includes(m.status)).reduce((n,m)=>n+m.xp,0);
  const current=data.tasks.filter(m=>m.status!=='upcoming');
  const groups=[...new Set(current.map(m=>m.category))];
  return `<h2>Your missions</h2><p>Small moves. Big nights. Complete your missions, earn XP and climb the ranks.</p>
    <div class="xp-ticket">
      <div><small>Lifetime</small><strong>${l.score} <span>XP</span></strong></div>
      <div><small>${esc(data.events.find(e=>e.id===data.event)?.name||'Event')}</small><strong>${data.event?s.score:'—'} <span>XP</span></strong></div>
    </div>
    <div class="mission-row xp-tools"><button data-refresh>Refresh <span aria-hidden="true">↻</span></button>
      ${data.events.length>1?`<label>Event <select data-event>${options(data.events.map(e=>[e.id,e.name]),data.event)}</select></label>`:''}
      <small>${l.verified} verified · ${l.self} self-reported · ${l.admin} admin · ${l.pending} pending</small></div>
    <details class="mission-list"><summary><span>${completed} of ${relevant.length} complete</span><span>+${available} XP available</span>
      <small>${relevant.length-completed} outstanding</small>
      <progress value="${relevant.length?Math.round(completed*100/relevant.length):0}" max="100" aria-label="Mission progress"></progress></summary>
      ${data.tasks.some(m=>m.status==='upcoming')?'<h3>Upcoming missions</h3>'+data.tasks.filter(m=>m.status==='upcoming').map(m=>task(m,data)).join(''):''}
      ${groups.map(group=>`<details class="mission-group" open><summary>${esc(group)}</summary>${current.filter(m=>m.category===group).map(m=>task(m,data)).join('')}</details>`).join('')}
      <h3>Recently completed</h3>${data.recent.map(m=>`<p>${esc(m.title)} · ${date(m.updated)}</p>`).join('')||'<p>Your first completed mission will appear here.</p>'}
      <h3>Achievements</h3>${data.badges.map(b=>`<span class="badge-state">${b.earned?'✓ ':''}${esc(b.name)} · ${b.threshold?b.threshold+' XP':'First mission'}</span>`).join('')}
      <label>Mission email reminders <select data-reminders>${options([['off','Off'],['daily','Daily'],['weekly','Weekly']],data.reminders)}</select></label>
      ${data.board!=='off'?`<h3>Engagement leaderboard · ${data.board}</h3><ol>${data.leaderboard.map(p=>`<li>${esc(p.name)} · ${p.score} XP · ${p.completed} completed</li>`).join('')}</ol>`:''}
      ${data.link?`<details><summary>My FIXR QR code</summary><img width="180" alt="Your FIXR ticket link" src="${esc(data.qr)}"><button data-copy="${esc(data.link)}">Copy my link</button></details>`:''}
    </details>
    ${academy(data,step)}`;
}
async function screenshot(file){
  if(!file?.size)return '';
  if(!['image/png','image/jpeg'].includes(file.type)||file.size>10000000)throw Error('Choose a PNG or JPEG under 10 MB.');
  const bitmap=await createImageBitmap(file);
  const scale=Math.min(1,1400/Math.max(bitmap.width,bitmap.height));
  const canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
  canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);
  bitmap.close();
  return canvas.toDataURL('image/jpeg',.8);
}
export async function mountMissions(root,api){
  const body=document.createElement('div'),notice=document.createElement('p');
  notice.setAttribute('role','status');
  root.replaceChildren(notice,body);
  let data,step,busy=false;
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
    const open=[...body.querySelectorAll('details[open]')].map(el=>el.dataset.academy!==undefined?'academy':el.closest('[data-task]')?.dataset.task||'list');
    const closedGroups=[...body.querySelectorAll('.mission-group:not([open])')].map(el=>el.firstElementChild.textContent);
    const scroll=window.scrollY;
    try{
      const result=await api('missions',{event:data?.event,...action});
      if(body.parentNode!==root)return;
      data=result;
      step=action.step||step||(data.training.answers===7?2:data.training.step);
      body.innerHTML=render(data,step);
      for(const el of body.querySelectorAll('details')){
        if(open.includes(el.matches('.academy')?'academy':el.matches('.mission-list')?'list':el.closest('[data-task]')?.dataset.task))el.open=true;
      }
      for(const group of body.querySelectorAll('.mission-group'))group.open=!closedGroups.includes(group.firstElementChild.textContent);
      if(action.action==='answer'){
        const {correct,tip}=data.feedback;
        message=(correct?'Spot on! ':'Try again. ')+tip;
        if(data.training.answers===7)message+=' You’re ready to go. +'+data.training.xp+' XP';
        const feedback=document.createElement('p');feedback.setAttribute('role','status');feedback.textContent=message;
        body.querySelectorAll('fieldset')[action.question]?.append(feedback);
      }
      if(action.step)body.querySelector('.academy-body')?.scrollIntoView({block:'start'});
      else if(action.action==='complete'&&action.id==='library')document.getElementById('scheme-title').scrollIntoView();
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
      extra.done===false?'XP reversed.':m.mode==='evidence'?'Submitted for review.':'Nice one! +'+m.xp+' XP');
  };
  body.addEventListener('toggle',e=>{
    if(e.target.matches('.academy')&&e.target.open&&data?.training.answers===7&&step===2&&!busy){
      e.target.querySelector('.academy-body').scrollIntoView({block:'start'});
    }
  },true);
  body.oninput=e=>{if(e.target.matches('[data-search],[data-filter]'))filterCards(body);};
  body.onchange=e=>{
    const el=e.target;
    if(el.matches('[data-event]'))update({event:el.value});
    if(el.matches('[data-reminders]'))update({action:'reminders',value:el.value},'Reminder preferences saved.');
    if(el.matches('[data-check]')){
      if(busy)el.checked=el.closest('article').classList.contains('complete');
      else complete(el,{done:el.checked});
    }
  };
  body.onsubmit=async e=>{
    e.preventDefault();
    const fields=Object.fromEntries(new FormData(e.target));
    try{fields.image=await screenshot(fields.image);await complete(e.target,fields);}catch(err){notify(err.message);}
  };
  body.onclick=async e=>{
    const button=e.target.closest('button');
    if(!button||busy)return;
    const a=button.dataset;
    if(a.copy){
      try{await navigator.clipboard.writeText(a.copy);button.textContent='Copied ✓';}catch{notify('Select the text and copy it manually.');}
    }else if(a.refresh!==undefined)update();
    else if(a.step)update({action:'advance',step:Number(a.step)});
    else if(a.question!==undefined)update({action:'answer',question:Number(a.question),answer:Number(a.answer)});
    else if(a.link){window.open(data.link,'_blank','noopener,noreferrer');complete(button);}
    else if(a.library)complete(button);
    else if(a.training){body.querySelector('.academy').open=true;body.querySelector('.academy').scrollIntoView();}
  };
  root.onmissionsrefresh=()=>{if(body.parentNode===root&&!body.querySelector('form:focus-within'))update();};
  await update();
}

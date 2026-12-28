import {esc,date,options,cheatSheet,filterCards} from './missions.js?v=1';
const select=(name,label,choices,current,extra='')=>`<label>${label}<select name="${name}" ${extra}>${options(choices,current)}</select></label>`;
const field=(name,label,value='',type='text',extra='')=>`<label>${label}<input name="${name}" type="${type}" value="${esc(value)}" ${extra}></label>`;
const area=(name,label,value='')=>`<label>${label}<textarea name="${name}">${esc(value)}</textarea></label>`;
const reason=field('reason','Reason for change','','text','required maxlength="500"');
const save=(name='Save changes')=>reason+`<button class="primary">${name}</button>`;
const pairs=values=>values.map(v=>[v,v]);
const display=p=>p.displayName||p.email;
const eventOptions=data=>data.events.map(e=>[e.id,e.name]);
const eventName=(data,id)=>data.events.find(e=>e.id===id)?.name||id||'Account';
const row=(name,body)=>`<details class="panel"><summary>${name}</summary>${body}</details>`;
const check=(name,checked)=>`<input type="checkbox" name="${name}" ${checked?'checked':''}>`;
function missionEditor(data,m={}){
  const choices=[['','All assigned events'],...eventOptions(data)];
  const modes=[['self','Self-reported'],['evidence','Evidence required'],['sales','Verified FIXR sales']];
  const fixed=m.id?'disabled':'';
  if(m.id&&!modes.some(([k])=>k===m.mode))modes.push([m.mode,m.mode]);
  const resources=data.assets.filter(a=>a.kind!=='message'&&a.content.startsWith('https://')&&(!m.event||m.event===a.event)).map(a=>[a.content,a.title]);
  resources.push(...data.kit);
  return `<form data-action="save" data-id="${esc(m.id)}">
    ${field('title','Mission title',m.title,'text','required maxlength="180"')}
    <div class="mission-row">${select('category','Category',pairs(data.groups),m.category)}
    ${field('xp','XP',m.xp||50,'number','required min="1" max="10000"')}
    ${select('status','Publication',pairs(['draft','published','template','archived']),m.status)}
    ${select('mode','Verification',modes,m.mode,fixed)}
    ${select('frequency','Frequency',pairs(['event','once','daily','weekly']),m.frequency,fixed)}
    ${select('event','Event',choices,m.event||'',fixed)}
    ${field('minimum_sales','Minimum verified sales',m.minimum_sales||0,'number','min="0" '+fixed)}
    ${field('cap','Max completions',m.cap,'number','min="1"')}
    ${field('starts','Release · London',m.starts,'datetime-local')}
    ${field('ends','Deadline · London',m.ends,'datetime-local')}</div>
    ${field('campaign','Campaign',m.campaign)}${area('instructions','Instructions',m.instructions)}
    ${select('asset','Campaign asset',[['','Choose an asset'],...resources],null)}
    ${field('resource','Resource URL or dashboard anchor',m.resource)}
    ${select('message','Caption',[['','None'],...data.messages.map(t=>[t.id,t.title])],m.message||'')}
    <label>Promoters · leave empty for everyone eligible<select multiple name="assigned" size="5">
      ${data.people.map(p=>`<option value="${esc(p.email)}" ${m.assigned?.includes(p.email)?'selected':''}>${esc(p.email)}</option>`).join('')}</select></label>
    <button type="button" data-preview>Preview mission</button><div data-output></div>${save()}
  </form>`;
}
function library(data){
  return row('Create a mission',missionEditor(data))+
    row('Categories and reusable messages',`<form data-action="category">${field('name','New category')}${save('Add category')}</form>
    <p>Use {{event_name}}, {{event_date}}, {{venue_name}}, {{fixr_link}}, {{promoter_name}} or {{days_until_event}}.</p>
    ${[{},...data.messages].map(m=>`<form data-action="message" data-id="${esc(m.id)}">${field('title','Message title',m.title)}${area('body','Caption',m.body)}${save()}</form>`).join('')}`)+
    data.missions.map(m=>row(`${esc(m.title)} · ${m.xp} XP · ${m.expired?'Expired · ':''}${esc(m.status)} · ${esc(m.campaign||eventName(data,m.event))} · ${m.completed} completed`,
      `<button data-duplicate="${esc(m.id)}">Duplicate to another event</button><div data-clone></div>`+missionEditor(data,m))).join('');
}
function card(c={}){
  return `<fieldset data-card>${field('question','They say',c.question)}${area('response','You say',c.response)}${area('tip','Sales tip',c.tip)}
    ${field('keywords','Search keywords',c.keywords)}${select('category','Category',pairs(['The event','Social','Hesitation','Tickets']),c.category)}
    <label>${check('published',c.published!==false)} Published</label>
    <button type="button" data-move="-1">Move up</button><button type="button" data-move="1">Move down</button></fieldset>`;
}
function salesEditor(data,event='',copy){
  const content=copy||data.content[event]||{};
  const global=data.content[''];
  const faq={...global.faq,...content.faq};
  return `<form data-action="content">${select('event','Sales playbook',[['','Global defaults'],...eventOptions(data)],event)}
    ${select('copy','Copy content from',[['','Global defaults'],...eventOptions(data)],event)}
    ${area('pitch','Pitch',content.pitch||global.pitch)}
    <details><summary>Official FAQ</summary>${field('date','Date',content.date,'date')}
    ${data.facts.filter(k=>k!=='Date').map(k=>field(k,k,faq[k])).join('')}</details>
    <p>Use {{event_name}}, {{event_date}}, {{venue_name}}, {{music_genres}}, {{dress_code}} and {{fixr_link}}. Set training XP in the mission library.</p>
    <div data-cards>${(content.cards||global.cards).map(card).join('')}</div>
    <button type="button" data-add-card>Add objection</button><button type="button" data-preview>Preview</button>
    <div data-output></div>${save('Save playbook')}</form>`;
}
function contentOf(form,data){
  const fields=Object.fromEntries(new FormData(form));
  const cards=[...form.querySelectorAll('[data-card]')].map(el=>Object.fromEntries([...el.querySelectorAll('[name]')].map(input=>[input.name,input.type==='checkbox'?input.checked:input.value])));
  return {pitch:fields.pitch,date:fields.date,faq:Object.fromEntries(data.facts.map(k=>[k,fields[k]])),cards};
}
function analytics(data){
  const people=data.people,totals=key=>people.reduce((n,p)=>n+p[key],0);
  const completed=totals('completed'),total=completed+totals('outstanding');
  const ranked=[...people].sort((a,b)=>b.score-a.score);
  const missions=[...data.missions].sort((a,b)=>b.completed-a.completed);
  const list=items=>items.map(p=>esc(display(p))+' · '+p.score+' XP').join(', ')||'None';
  return `<section class="panel"><h2>Engagement</h2>
    <p>${people.length} registered · ${people.filter(p=>p.last).length} active · ${people.length?Math.round(totals('score')/people.length):0} average XP</p>
    <p>${completed} complete · ${total?Math.round(completed/total*100):0}% of current missions</p>
    <p>Most active · ${list(ranked.filter(p=>p.last).slice(0,5))}</p>
    <p>Starter missions outstanding · ${list(people.filter(p=>!p.starters))}</p>
    <p>Engaged without verified sales · ${list(ranked.filter(p=>p.score>0&&!p.verifiedSales))}</p>
    <p>Most completed · ${esc(missions[0]?.title)} (${missions[0]?.completed||0})</p>
    <p>Least completed · ${esc(missions.at(-1)?.title)} (${missions.at(-1)?.completed||0})</p>
    ${row('XP by day',Object.entries(data.activity).map(([day,xp])=>`<p>${day} · ${xp} XP</p>`).join('')||'No activity yet.')}
    ${row('XP by event',data.events.map(e=>{const assigned=people.flatMap(p=>p.events).filter(a=>a.event===e.id);
      return `<p>${esc(e.name)} · ${assigned.length?assigned.reduce((n,a)=>n+a.score,0)+' XP · '+assigned.reduce((n,a)=>n+(a.verified||0),0)+' verified sales':'No assigned promoters'}</p>`;}).join('')||'No events yet.')}
  </section>`;
}
function reviews(data,focus){
  return data.history.filter(h=>focus?h.email===focus:h.status==='pending').map(h=>{
    const evidence=h.mode==='evidence'&&['pending','approved','rejected'].includes(h.status);
    const actions=h.status==='pending'?['approve','reject']:['self','evidence'].includes(h.mode)&&h.status==='approved'?['reopen','reset']:[];
    return row(`${esc(h.email)} · ${esc(h.title)} · ${esc(h.status)} · ${h.xp} XP`,
      `<p>${esc(eventName(data,h.event))} · ${esc(h.period)} · ${date(h.updated)} · ${esc(h.feedback)}</p>
      ${evidence?`<button data-proof="${h.id}" data-revision="${h.status==='pending'?h.revision:h.revision-1}">View evidence</button><div data-evidence></div>`:''}
      ${actions.length?`<form data-id="${h.id}" data-revision="${h.revision}">${reason}${actions.map(a=>`<button value="${a}">${a}</button>`).join('')}</form>`:''}`);
  }).join('')||'<p>No records here yet.</p>';
}
function profile(data,email){
  const person=data.people.find(p=>p.email===email);
  if(!person)return '';
  return `<section class="panel"><h2>${esc(display(person))}</h2>
    <p>${person.score} XP · ${person.pending} pending · ${person.admin} admin · ${person.verified} verified · ${person.self} self-reported</p>
    <form data-action="award">${select('event','Award to',[['','Account'],...person.events.map(e=>[e.event,eventName(data,e.event)])])}
      ${field('xp','Bonus XP','','number','required min="1" max="10000"')}${save('Award XP')}</form>
    ${row('Mission history',reviews(data,email))}
    ${row('XP ledger',data.ledger.map(l=>`<p>${date(l.created)} · ${esc(eventName(data,l.event))} · ${esc(l.source)} · ${l.delta} XP · ${esc(l.reason)}</p>
     ${l.source==='admin'&&!l.progress&&l.delta>0&&!data.ledger.some(r=>r.reversal===l.id)?`<form data-action="reverse" data-id="${l.id}">${save('Reverse award')}</form>`:''}`).join('')||'No XP transactions.')}
    </section>`;
}
function settings(data){
  return `<form class="panel" data-action="settings">${select('board','Promoter leaderboard',pairs(['off','lifetime','event']),data.board)}
    ${data.badges.map(b=>`<fieldset data-badge><label>${check('enabled',b.enabled)} ${esc(b.name)}</label>
      ${field('threshold','XP threshold · 0 for first mission',b.threshold,'number','min="0" required')}</fieldset>`).join('')}${save()}</form>
    ${row('Audit history',data.audit.map(a=>`<p>${date(a.created)} · ${esc(a.actor)} · ${esc(a.action)} · ${esc(a.target)} · ${esc(a.reason)}</p>`).join('')||'No changes yet.')}`;
}
export async function missionControl(view,api){
  let data,focus='',page=0,tab='Promoters';
  const call=payload=>api('missions',payload);
  const tabs=['Promoters','Missions','Evidence','Sales academy','Settings'];
  view.innerHTML=`<section class="engagement"><h1>Mission Control</h1>
    <div class="mission-row">${tabs.map(t=>`<button data-tab="${t}">${t}</button>`).join('')}</div>
    <p role="status" data-notice></p><div data-section></div></section>`;
  const section=view.querySelector('[data-section]'),notice=view.querySelector('[data-notice]');
  const report=message=>{notice.textContent=message;notice.scrollIntoView({block:'nearest'});};
  function roster(){
    const search=section.querySelector('[name=search]').value.toLowerCase();
    const sort=section.querySelector('[name=sort]').value;
    const event=section.querySelector('[name=filter]').value;
    const rows=data.people.filter(p=>(display(p)+' '+p.email).toLowerCase().includes(search)&&(!event||p.events.some(e=>e.event===event)));
    rows.sort((a,b)=>b[sort]-a[sort]);
    const limit=Math.max(1,Math.ceil(rows.length/15));
    page=Math.min(page,limit-1);
    section.querySelector('[data-roster]').innerHTML=rows.slice(page*15,page*15+15).map(p=>`<article>
      <button data-person="${esc(p.email)}">${esc(display(p))}</button>
      <p>${p.score} XP · ${p.verified} verified · ${p.self} self-reported · ${p.completed} complete · ${p.outstanding} outstanding · ${p.percent}%</p>
      <p>${p.sold} ticket sales · ${p.verifiedSales} verified · Last activity ${date(p.last)}</p>
      ${p.events.map(e=>`<small>${esc(eventName(data,e.event))} · ${e.score} XP · ${e.sold} sales</small>`).join(' ')}</article>`).join('')+
      `<div class="mission-row"><button data-page-step="-1" ${page?'':'disabled'}>Previous</button>${page+1} / ${limit}<button data-page-step="1" ${page+1<limit?'':'disabled'}>Next</button></div>`;
  }
  function show(){
    for(const button of view.querySelectorAll('[data-tab]'))button.setAttribute('aria-pressed',button.dataset.tab===tab);
    if(tab==='Promoters'){
      section.innerHTML=profile(data,focus)+`<div class="mission-row">${field('search','Search promoters','','search')}
        ${select('filter','Event',[['','All'],...eventOptions(data)])}
        ${select('sort','Sort by',[['score','XP'],['sold','Sales'],['percent','Completion'],['last','Activity']])}</div>
        <div data-roster></div>`+analytics(data);
      roster();
    }else if(tab==='Missions')section.innerHTML=library(data);
    else if(tab==='Evidence')section.innerHTML=reviews(data);
    else if(tab==='Sales academy')section.innerHTML=salesEditor(data);
    else section.innerHTML=settings(data);
  }
  const kit=await fetch('/crew/index.html').then(r=>r.text()).then(html=>{
    const doc=new DOMParser().parseFromString(html,'text/html');
    return [...doc.querySelectorAll('.kit-folders a[download]')].map(a=>[a.getAttribute('href'),a.closest('figure').querySelector('img').alt]);
  });
  async function refresh(){
    data=await call({email:focus});
    data.kit=kit;
    show();
  }
  view.oninput=e=>{
    if(e.target.name==='search'){page=0;roster();}
    if(e.target.matches('[data-search],[data-filter]'))filterCards(section);
  };
  view.onchange=e=>{
    const el=e.target,form=el.form;
    if(['filter','sort'].includes(el.name)){page=0;roster();}
    if(el.name==='asset')form.elements.resource.value=el.value;
    if(el.name==='event'&&form?.dataset.action==='save'){
      const choices=data.assets.filter(a=>a.kind!=='message'&&a.content.startsWith('https://')&&(!el.value||el.value===a.event)).map(a=>[a.content,a.title]);
      form.elements.asset.innerHTML=options([['','Choose an asset'],...choices,...kit]);
    }
    if(form?.dataset.action==='content'&&['event','copy'].includes(el.name)){
      const source=el.name==='copy'?data.content[el.value]||data.content['']:null;
      section.innerHTML=salesEditor(data,form.elements.event.value,source);
    }
  };
  view.onclick=async e=>{
    const button=e.target.closest('button');
    if(!button)return;
    const a=button.dataset,form=button.form;
    try{
      if(a.tab){tab=a.tab;show();}
      if(a.person){focus=a.person;await refresh();section.scrollIntoView();}
      if(a.pageStep){page+=Number(a.pageStep);roster();}
      if(a.duplicate){
        const m=data.missions.find(m=>m.id===a.duplicate);
        button.nextElementSibling.innerHTML=missionEditor(data,{...m,id:'',status:'draft',assigned:[],mode:['self','evidence','sales'].includes(m.mode)?m.mode:'self'});
      }
      if(a.proof){
        const proof=await call({action:'evidence',id:Number(a.proof),revision:Number(a.revision)});
        button.nextElementSibling.innerHTML=`<p>${esc(proof.notes)}</p>${proof.url?`<a href="${esc(proof.url)}" rel="noopener noreferrer" target="_blank">View link ↗</a>`:''}
          ${proof.image?`<img alt="Private evidence" src="${esc(proof.image)}">`:''}`;
      }
      if(a.addCard!==undefined)form.querySelector('[data-cards]').insertAdjacentHTML('beforeend',card());
      if(a.move){
        const item=button.closest('fieldset');
        if(a.move==='-1')item.previousElementSibling?.before(item);
        else item.nextElementSibling?.after(item);
      }
      if(a.preview!==undefined){
        const output=form.querySelector('[data-output]');
        if(form.dataset.action==='content'){
          const c=await call({action:'preview',event:form.elements.event.value,content:contentOf(form,data)});
          output.innerHTML='<p>'+esc(c.pitch||'Missing event details or personal link.')+'</p>'+cheatSheet(c);
          output.querySelectorAll('[data-copy],a').forEach(el=>el.remove());
        }else output.innerHTML=`<article><b>${esc(form.elements.title.value)} · +${esc(form.elements.xp.value)} XP</b>
          <p>${esc(form.elements.instructions.value)}</p><p>${esc(form.elements.resource.value)}</p></article>`;
      }
    }catch(error){report(error.message);}
  };
  view.onsubmit=async e=>{
    e.preventDefault();
    const form=e.target,action=form.dataset.action||e.submitter.value;
    const fd=new FormData(form);
    const payload={...Object.fromEntries(fd),action,id:form.dataset.id};
    if(action==='save'){
      for(const key of ['mode','event','minimum_sales','frequency'])payload[key]=form.elements[key].value;
      payload.assigned=fd.getAll('assigned');
      payload.xp=Number(payload.xp);
    }
    if(action==='content')payload.content=contentOf(form,data);
    if(action==='settings')payload.badges=[...form.querySelectorAll('[data-badge]')].map((el,i)=>({
      name:data.badges[i].name,threshold:Number(el.querySelector('[name=threshold]').value),enabled:el.querySelector('[name=enabled]').checked
    }));
    if(action==='award'){
      payload.email=focus;
      payload.xp=Number(payload.xp);
      payload.id=form.dataset.request||=crypto.randomUUID();
    }
    if(form.dataset.revision){payload.id=Number(payload.id);payload.revision=Number(form.dataset.revision);}
    e.submitter.disabled=true;
    try{await call(payload);await refresh();report('Saved.');}
    catch(error){report(error.message);}
    finally{e.submitter.disabled=false;}
  };
  await refresh();
}

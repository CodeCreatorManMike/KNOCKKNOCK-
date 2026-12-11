const el=id=>document.getElementById(id);
function signedIn(active){
  cursor=null;
  el('applications').replaceChildren();
  el('board-status').textContent='';
  el('monday').hidden=!active;
  el('fetch-apps').textContent='Load applications';
  el('fetch-apps').hidden=false;
  el('roster').hidden=!active;
  el('members').replaceChildren();
  if(active) loadRoster().catch(error=>el('message').textContent=error.message);
  el('login').hidden=active;
  el('invite').hidden=!active;
  el('assign').hidden=!active;
  if (!active) el('assign').reset();
  el('logout').hidden=!active;
  el('result').hidden=true;
  el('link').value='';
}
async function api(action,data={}){
  const response=await fetch('/api/crew/access/'+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),cache:'no-store'});
  const result=await response.json();
  if(response.status===401) signedIn(false);
  if(!response.ok) throw new Error(result.error || 'Please try again.');
  return result;
}
function submit(form,work){
  form.onsubmit=async event=>{
    event.preventDefault();
    const buttons=form.querySelectorAll('button');
    buttons.forEach(button=>button.disabled=true);
    el('message').textContent='';
    try{await work(event);}catch(error){el('message').textContent=error.message;}
    finally{buttons.forEach(button=>button.disabled=false);}
  };
}
const date=value=>value ? new Date(value*1000).toLocaleString('en-GB') : 'Not recorded';
async function loadRoster(){
  const {promoters}=await api('promoters');
  if(el('roster').hidden) return;
  el('members').replaceChildren(...promoters.map(member=>{
    const row=document.createElement('article');
    const title=document.createElement('strong');
    title.textContent=member.email;
    const badge=document.createElement('b');
    badge.className=member.status==='Pending'?'pending':'activated';
    badge.textContent=member.status==='Activated' ? 'Activated' : member.expired ? 'Link expired' : member.has_link ? 'Awaiting activation' : 'No confirmed invitation';
    const details=document.createElement('dl');
    for(const [label,value] of [['Last delivery attempt',date(member.attempted)],['Email status',({queued:'Queued for retry',sending:'Sending',sent:'Accepted by Gmail',link:'Link only',failed:'Send failed',unconfirmed:'Send unconfirmed'})[member.delivery] || 'Not recorded'],['Last invite',date(member.invited)],['Recorded invitations',member.invitations ?? 0],['Activated',date(member.activated)],['Last sign-in',date(member.last_login)]]){
      const dt=document.createElement('dt'),dd=document.createElement('dd');
      dt.textContent=label;dd.textContent=value;details.append(dt,dd);
    }
    row.append(badge,title,details);
    if(member.status==='Pending'){
      const button=document.createElement('button');
      button.className='secondary';button.textContent='Prepare replacement invite';
      button.onclick=()=>{el('invite').elements.email.value=member.email;el('invite').querySelector('button').focus();};
      row.append(button);
    }
    return row;
  }));
  if(!promoters.length) el('members').textContent='No promoters yet.';
}
submit(el('login'),async ()=>{
  await api('login',{password:el('login').elements.password.value});
  el('login').reset();signedIn(true);el('invite').elements.email.focus();
});
submit(el('invite'),async event=>{
  el('result').hidden=true;
  try {
    const data=await api('invite',{email:el('invite').elements.email.value,send:event.submitter?.value!=='link'});
    el('message').textContent=data.message;el('link').value=data.link;el('result').hidden=false;
  } finally { await loadRoster(); }
});
submit(el('assign'),async ()=>{
  const form=el('assign');
  const result=await api('assign',Object.fromEntries(new FormData(form)));
  el('message').textContent=result.updated?'Ticket link assigned. The promoter can now copy it from their dashboard.':'This promoter already has a link for this event.';
  if(result.updated) form.reset();
});
el('copy').onclick=async ()=>{
  try{await navigator.clipboard.writeText(el('link').value);el('message').textContent='Invitation copied.';}
  catch{el('link').select();el('message').textContent='Copy the selected link.';}
};
el('logout').onclick=async ()=>{
  try{await api('logout');signedIn(false);el('message').textContent='Signed out.';}
  catch(error){el('message').textContent=error.message;}
};
let cursor=null;
el('fetch-apps').onclick=async event=>{
  const button=event.currentTarget;
  button.disabled=true;
  try{
    const page=await api('applications',{cursor});
    if(el('monday').hidden) return;
    for(const item of page.items){
      const row=document.createElement('li'),link=document.createElement('a');
      link.href=item.url;link.textContent=item.name;row.append(link);
      if(item.email){
        const prepare=document.createElement('button');
        prepare.className='secondary';prepare.textContent='Prepare invite';
        prepare.onclick=()=>{el('invite').elements.email.value=item.email;el('invite').elements.email.focus();};
        row.append(prepare);
      }
      el('applications').append(row);
    }
    cursor=page.cursor;button.hidden=!cursor;button.textContent='Load more';
    el('board-status').textContent=el('applications').children.length+' applications loaded.';
  }catch(error){el('board-status').textContent=error.message;}
  finally{button.disabled=false;}
};
function refreshVisibleRoster(){
  if(!document.hidden && !el('roster').hidden) loadRoster().catch(error=>el('message').textContent=error.message);
}
document.addEventListener('visibilitychange',refreshVisibleRoster);
setInterval(refreshVisibleRoster,60000);
api('session').then(()=>signedIn(true)).catch(()=>signedIn(false));

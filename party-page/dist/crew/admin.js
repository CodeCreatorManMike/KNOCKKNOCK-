const el=id=>document.getElementById(id);
function signedIn(active){
  el('login').hidden=active;
  el('invite').hidden=!active;
  el('logout').hidden=!active;
  el('finance').hidden=!active;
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
submit(el('login'),async ()=>{
  await api('login',{password:el('login').elements.password.value});
  el('login').reset();signedIn(true);el('invite').elements.email.focus();
});
submit(el('invite'),async event=>{
  el('result').hidden=true;
  const data=await api('invite',{email:el('invite').elements.email.value,send:event.submitter?.value==='email'});
  el('message').textContent=data.message;el('link').value=data.link;el('result').hidden=false;
});
el('copy').onclick=async ()=>{
  try{await navigator.clipboard.writeText(el('link').value);el('message').textContent='Invitation copied.';}
  catch{el('link').select();el('message').textContent='Copy the selected link.';}
};
el('logout').onclick=async ()=>{
  try{await api('logout');signedIn(false);el('message').textContent='Signed out.';}
  catch(error){el('message').textContent=error.message;}
};
api('session').then(()=>signedIn(true)).catch(()=>signedIn(false));

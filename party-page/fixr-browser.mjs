const overview = 'https://organiser.fixr.co/accounts/777354212/events/803611345/reps/overview';
const manage = overview.replace('/overview','/manage');

export async function browserbase(config, path, body) {
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),12000);
  let res;
  try {
    res=await fetch('https://api.browserbase.com/v1/' + path, {
      method: body ? 'POST' : 'GET', redirect:'manual', signal:controller.signal,
      headers:{'X-BB-API-Key':config.apiKey,'Content-Type':'application/json'},
      body:body && JSON.stringify(body)
    });
  } catch {
    throw Error(controller.signal.aborted?'Browserbase API timed out.':'Browserbase API unreachable.');
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) throw Error('Browserbase request failed ('+res.status+').');
  return res.json();
}
export function startSession(config, login=false) {
  return browserbase(config,'sessions',{
    projectId:config.projectId,timeout:login ? 300 : 60,
    browserSettings:{context:{id:config.contextId,persist:login},recordSession:false,logSession:false}
  });
}
export const releaseSession = (config,id) => browserbase(config,'sessions/'+id,{
  projectId:config.projectId,status:'REQUEST_RELEASE'
});

export async function connect(session,login=false) {
  const url = new URL(session.connectUrl);
  if (url.protocol!=='wss:' || !url.hostname.endsWith('.browserbase.com')) throw Error('Invalid browser connection.');
  const socket = new WebSocket(url);
  let seq=0, target;
  const waiting=new Map();
  const close=()=>{
    for (const {reject} of waiting.values()) reject(Error('Browser connection ended.'));
    waiting.clear();
    clearTimeout(timeout);
    if(socket.readyState<2) socket.close();
  };
  socket.onmessage=({data})=>{
    const message=JSON.parse(data);
    const pending=waiting.get(message.id);
    if (!pending) return;
    waiting.delete(message.id);
    if (message.error) pending.reject(Error('Browser command failed.'));
    else pending.resolve(message.result);
  };
  socket.onclose=close;
  const timeout=setTimeout(close,55000);
  const send=(method,params={})=>new Promise((resolve,reject)=>{
    const id=++seq;
    waiting.set(id,{resolve,reject});
    socket.send(JSON.stringify({id,method,params,sessionId:target}));
  });
  try {
    await new Promise((resolve,reject)=>{
      socket.onopen=resolve;
      socket.onerror=()=>reject(Error('Browser connection failed.'));
    });
    const pages=await send('Target.getTargets');
    const page=pages.targetInfos.find(t=>t.type==='page');
    if(!page) throw Error('No browser page available.');
    target=(await send('Target.attachToTarget',{targetId:page.targetId,flatten:true})).sessionId;
    await send('Page.navigate',{url:overview});
    if (login) clearTimeout(timeout);
    return {send,close};
  } catch(error) { close(); throw error; }
}

async function waitForPage(browser,expression) {
  const start=Date.now();
  while(Date.now()-start<30000) {
    const {result}=await browser.send('Runtime.evaluate',{returnByValue:true,expression});
    if(result.value?.login) throw Error('FIXR sign-in is required.');
    if(result.value) return result.value;
    await new Promise(resolve=>setTimeout(resolve,500));
  }
  throw Error('The FIXR report did not finish loading.');
}

export async function readReport(browser,known) {
  const summary=await waitForPage(browser,`(() => {
    if(location.hostname==='id.fixr.co') return {login:true};
    if(location.href.split('?')[0]!==${JSON.stringify(overview)}) return null;
    const text=document.body?.innerText || '';
    const match=text.match(/Ticket sales\\s+(\\d+)\\s+By reps/i);
    const link=Array.from(document.links).find(a=>a.innerText.trim()==='Go to reps');
    if(!link || !match || !text.includes('NIGHT SHIFT (KNOCK KNOCK)') || !text.includes('All time')) return null;
    const money=text.match(/Revenue\\s+£([\\d,]+)\\.(\\d{2})\\s+By reps\\s+Commission earned\\s+£([\\d,]+)\\.(\\d{2})\\s+By reps/i);
    const pence=i=>Number(money[i].replaceAll(',',''))*100+Number(money[i+1]);
    return {count:Number(match[1]),url:link.href,finance:money && {gross:pence(1),commission:pence(3)}};
  })()`);
  if(summary.url!==manage) throw Error('Unexpected FIXR event link.');
  await browser.send('Page.navigate',{url:manage});
  const records=await waitForPage(browser,`(() => {
    if(location.href.split('?')[0]!==${JSON.stringify(manage)}) return null;
    const select=document.querySelector('select');
    if(!select || !document.body.innerText.includes('NIGHT SHIFT (KNOCK KNOCK)')) return null;
    if(select.value!=='200') {
      select.value='200';
      select.dispatchEvent(new Event('change',{bubbles:true}));
      return null;
    }
    const links=Array.from(document.links).filter(a=>/\\/reps\\/\\d+$/.test(a.pathname));
    if(!links.length || links.length%5 || links.length/5<${known.length}) return null;
    if(Array.from(document.querySelectorAll('button')).some(b=>b.innerText.trim()==='2')) return null;
    const rows=[];
    for(let i=0;i<links.length;i+=5) {
      const group=links.slice(i,i+5);
      if(!group.every(a=>a.href===group[0].href) || !/^\\d+$/.test(group[1].innerText.trim())) return null;
      rows.push([group[0].pathname.split('/').pop(),Number(group[1].innerText)]);
    }
    return rows;
  })()`);
  const ids=new Set(records.map(row=>row[0]));
  if(ids.size!==records.length || known.some(row=>!ids.has(row.rep_id)) ||
     records.reduce((sum,row)=>sum+row[1],0)!==summary.count)
    throw Error('FIXR totals or rep coverage disagree.');
  const emails=new Map(known.map(row=>[row.rep_id,row.email]));
  const rows=[];
  for(const [id,sold] of records) {
    let email=emails.get(id);
    if(!email) {
      const profile='https://organiser.fixr.co/accounts/777354212/reps/'+id;
      await browser.send('Page.navigate',{url:profile});
      email=await waitForPage(browser,`(() => {
        if(location.href.split('?')[0]!==${JSON.stringify(profile)}) return null;
        const text=document.body?.innerText || '';
        if(!text.includes('NIGHT SHIFT (KNOCK KNOCK)')) return null;
        return text.match(/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/m)?.[0] || null;
      })()`);
    }
    rows.push([email.toLowerCase(),sold]);
  }
  if(new Set(rows.map(row=>row[0])).size!==rows.length) throw Error('Duplicate FIXR account.');
  return {rows,repIds:records.map(row=>row[0]),count:summary.count,finance:summary.finance};
}

export async function eventRevenue(browser) {
  const url=overview.replace('/reps/overview','');
  await browser.send('Page.navigate',{url});
  return waitForPage(browser,`(() => {
    if(location.href.split('?')[0]!==${JSON.stringify(url)}) return null;
    const text=document.body?.innerText||'';
    if(!text.includes('NIGHT SHIFT (KNOCK KNOCK)') || !text.includes('Sales (all time)'))return null;
    const total=text.match(/Tickets sold\\s+(\\d+)\\s+of (\\d+)\\s+(\\d+) remaining/);
    const revenue=text.match(/Revenue\\s+£([\\d,]+)\\.(\\d{2})\\s+All time/);
    if(!total||!revenue||Number(total[1])+Number(total[3])!==Number(total[2]))return null;
    const tickets=Number(total[1]);
    const gross=Number(revenue[1].replaceAll(',',''))*100+Number(revenue[2]);
    const bands=[...text.matchAll(/(\\d+) \\/ (\\d+)\\s+£([\\d,]+)\\.(\\d{2})/g)];
    if(!bands.length || bands.reduce((n,b)=>n+Number(b[1]),0)!==tickets ||
      bands.reduce((n,b)=>n+Number(b[3].replaceAll(',',''))*100+Number(b[4]),0)!==gross)return null;
    return {tickets,gross};
  })()`);
}

export async function browserReport(config,known,withFinance=false) {
  const session=await startSession(config);
  let browser;
  try {
    browser=await connect(session).catch(()=>{throw Error("Browser connection failed.");});
    const report=await readReport(browser,known);
    if(withFinance) report.event=await eventRevenue(browser).catch(()=>null);
    return report;
  } finally {
    browser?.close();
    await releaseSession(config,session.id).catch(()=>{});
  }
}

// Only provision new, registered accounts. Recheck the entire list before
// submitting so an interrupted save can be reconciled without a second grant.
export async function provisionStarters(config,accounts) {
  const session=await startSession(config);
  let browser;
  try {
    browser=await connect(session);
    const page=async expression=>(await browser.send('Runtime.evaluate',{expression,returnByValue:true})).result.value;
    const wait=expression=>waitForPage(browser,expression);
    await wait("document.body?.innerText.includes('Promo codes')");
    const url=await page("[...document.links].find(a=>a.innerText==='Promo codes')?.href");
    if(url!==overview.replace('/reps/overview','/promo-codes')) throw Error('Wrong event');
    await browser.send('Page.navigate',{url});
    const read=async()=>{
      await wait("document.body.innerText.includes('New promo code') && document.body.innerText.includes('Uncategorised')");
      await page("(()=>{const s=document.querySelector('select');if(s&&s.value!=='100'){s.value='100';s.dispatchEvent(new Event('change',{bubbles:true}))}})()");
      await wait("document.body.innerText.includes('KK-9582D30C4F')");
      return page(`document.body.innerText.split('Uncategorised').slice(1).map(r=>r.trim().split(/\\s+/).slice(0,6))`);
    };
    let rows=await read();
    const verified=[];
    for(const {starter_code:code} of accounts) {
      if(!/^KK-[A-F0-9]{10}$/.test(code) || rows.length>=100) throw Error('Review code inventory');
      if(!rows.some(r=>r[0]===code)) {
        await page("[...document.querySelectorAll('button,a')].find(a=>a.innerText==='New promo code').click()");
        await wait("document.body.innerText.includes('Create promo code')");
        const input=await page(`(()=>{
          const fields=[...document.querySelectorAll('input')].filter(e=>e.type==='tel'||e.type==='text');
          const select=document.querySelector('select');
          if(fields.length!==8||!document.body.innerText.includes('NIGHT SHIFT (KNOCK KNOCK)'))return false;
          const set=(el,value)=>{
            el.focus();
            Object.getOwnPropertyDescriptor(el.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype,'value').set.call(el,value);
            el.dispatchEvent(new Event('input',{bubbles:true}));
            el.dispatchEvent(new Event('change',{bubbles:true}));
            el.blur();
          };
          const opt=[...select.options].find(o=>o.text==="THE PRE's (Early Bird)");
          if(!opt)return false;
          set(select,opt.value);
          const values=['2','2','${code}','0',new Date().toISOString().slice(0,10),'00:00','2027-02-12','23:59'];
          fields.forEach((el,i)=>set(el,values[i]));
          return fields.every((el,i)=>el.value===values[i]);
        })()`);
        if(!input) throw Error('Invalid starter form');
        await wait("document.body.innerText.includes('£0.00')");
        await page("[...document.querySelectorAll('button')].find(a=>a.innerText==='Create promo code').click()");
        rows=await read();
      }
      if(rows.some(r=>r[0]===code && r.slice(1).join('|')==='£0.00|£0.00|2|0|active')) verified.push(code);
    }
    return verified;
  } finally {
    browser?.close();
    await releaseSession(config,session.id).catch(()=>{});
  }
}

import {readFixrReport} from './dist/crew/fixr-report.js';
const overview = 'https://organiser.fixr.co/accounts/777354212/events/803611345/reps/overview';
const download = 'https://organiser-api.fixr.co/api/v2/reps/organiser/accounts/777354212/repped-events/performance-summary';

export async function browserbase(config, path, body) {
  const res = await fetch('https://api.browserbase.com/v1/' + path, {
    method: body ? 'POST' : 'GET', redirect:'error', signal:AbortSignal.timeout(12000),
    headers:{'X-BB-API-Key':config.apiKey,'Content-Type':'application/json'},
    body:body && JSON.stringify(body)
  });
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
  let seq=0, target, paused;
  const waiting=new Map();
  const close=()=>{
    for (const {reject} of waiting.values()) reject(Error('Browser connection ended.'));
    waiting.clear();
    clearTimeout(timeout);
    if(socket.readyState<2) socket.close();
  };
  socket.onmessage=({data})=>{
    const message=JSON.parse(data);
    if (message.method==='Fetch.requestPaused' && message.sessionId===target) {
      paused?.(message.params);
      return;
    }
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
    return {send,close,async downloadCSV(url) {
      await send('Fetch.enable',{patterns:[{urlPattern:download+'*',requestStage:'Response'}]});
      let deadline;
      const response = new Promise((resolve,reject)=>{
        deadline=setTimeout(()=>reject(Error('FIXR download timed out.')),12000);
        paused=resolve;
      });
      // Follow the organiser's own download link as a navigation, including its normal authentication.
      const navigation=send('Page.navigate',{url}).catch(()=>{});
      const part=await response.finally(()=>clearTimeout(deadline));
      if (part.responseStatusCode!==200 || !part.responseHeaders?.some(h=>h.name.toLowerCase()==='content-type' && h.value.includes('csv')))
        throw Error('FIXR did not return a CSV.');
      const body=await send('Fetch.getResponseBody',{requestId:part.requestId});
      await send('Fetch.failRequest',{requestId:part.requestId,errorReason:'Aborted'});
      await navigation;
      return body.base64Encoded ? new TextDecoder().decode(Uint8Array.from(atob(body.body),c=>c.charCodeAt(0))) : body.body;
    }};
  } catch(error) { close(); throw error; }
}

export async function readReport(browser) {
  const start=Date.now();
  let report;
  while(Date.now()-start<30000) {
    const {result}=await browser.send('Runtime.evaluate',{returnByValue:true,expression:`(() => {
      if(location.hostname==='id.fixr.co') return {login:true};
      if(location.href.split('?')[0]!==${JSON.stringify(overview)}) return null;
      const text=document.body?.innerText || '';
      const link=Array.from(document.links).find(a=>a.innerText.trim()==='Rep performance summary');
      const match=text.match(/Ticket sales\\s+(\\d+)\\s+By reps/i);
      if(!link || !match || !text.includes('NIGHT SHIFT (KNOCK KNOCK)') || !text.includes('All time')) return null;
      return {count:Number(match[1]),url:link.href};
    })()`});
    if(result.value?.login) throw Error('FIXR sign-in is required.');
    if(result.value?.url) {report=result.value;break;}
    await new Promise(resolve=>setTimeout(resolve,500));
  }
  if(!report) throw Error('The all-time Night Shift report was unavailable.');
  const url=new URL(report.url);
  if(url.origin+url.pathname!==download || url.searchParams.get('event')!=='803611345' || url.searchParams.get('format')!=='csv')
    throw Error('Unexpected FIXR report link.');
  return {text:await browser.downloadCSV(url.href),count:report.count};
}

export function verifiedRows({text,count}) {
  const rows=readFixrReport(text);
  if(rows.reduce((sum,row)=>sum+row[1],0)!==count) throw Error('FIXR totals disagree.');
  return rows;
}

export async function browserReport(config) {
  const session=await startSession(config);
  let browser;
  try {
    browser=await connect(session);
    return await readReport(browser);
  } finally {
    browser?.close();
    await releaseSession(config,session.id).catch(()=>{});
  }
}

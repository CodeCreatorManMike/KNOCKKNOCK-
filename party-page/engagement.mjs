import qr from 'qrcode-generator';
import {categories,questions,facts,defaults,nightShift,eventContent} from './sales-content.mjs';
import {sendPromoterEmail} from './notifications.mjs';

const clock=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/London',dateStyle:'short',timeStyle:'medium'});
const local=seconds=>clock.format(seconds*1000).replace(' ','T');
export function londonTime(value){
  if(!value)return null;
  check(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value),'Enter a London date and time.');
  const utc=Date.parse(value+'Z')/1000;
  const time=[utc-3600,utc].find(t=>Number.isFinite(t)&&local(t).slice(0,16)===value);
  check(time!==undefined,'Choose a valid London time outside the clock change.');
  return time;
}
export function period(frequency,now){
  const date=local(now).slice(0,10);
  if(frequency==='daily')return date;
  if(frequency!=='weekly')return '';
  const monday=new Date(date+'T00:00Z');
  monday.setUTCDate(monday.getUTCDate()-(monday.getUTCDay()+6)%7);
  return monday.toISOString().slice(0,10);
}
function check(condition,message,status=400){
  if(!condition)throw Object.assign(new Error(message),{engagementStatus:status});
}
const text=(value,max=180)=>typeof value==='string'&&value.trim().length<=max?value.trim():'';
const integer=(value,min=1,max=10000)=>Number.isSafeInteger(value)&&value>=min&&value<=max;
const all=async(db,sql,...args)=>(await db.prepare(sql).bind(...args).all()).results;
const one=(db,sql,...args)=>db.prepare(sql).bind(...args).first();
const run=(db,sql,...args)=>db.prepare(sql).bind(...args).run();
const nowSeconds=()=>Math.floor(Date.now()/1000);
function url(value){
  if(!value)return '';
  try{
    const u=new URL(value);
    if(u.protocol==='https:'&&!u.username&&!u.password)return u.href;
  }catch{}
  check(false,'Use a valid HTTPS link.');
}
function personal(value){
  if(!value)return '';
  let u;
  try{u=new URL(value);}catch{return '';}
  return u.protocol==='https:'&&/(^|\.)fixr\.co$/.test(u.hostname)&&u.hostname!=='organiser.fixr.co'?u.href:'';
}
function qrImage(link){
  if(!link)return '';
  try{const code=qr(0,'M');code.addData(link);code.make();return code.createDataURL(4,16);}
  catch{return '';}
}
async function config(db){
  const rows=await all(db,'SELECT event,content FROM sales_content');
  return Object.fromEntries(rows.map(r=>[r.event,JSON.parse(r.content)]));
}
const names=`SELECT u.email,(SELECT json_extract(details,'$.name') FROM entries WHERE kind='promoters'
 AND lower(json_extract(details,'$.email'))=u.email ORDER BY id DESC LIMIT 1) displayName FROM crew_users u`;
async function eventsFor(db,email){
  return all(db,`SELECT e.id,e.name,l.url,r.sold verified FROM crew_links l JOIN crew_events e ON e.id=l.event
    LEFT JOIN crew_fixr_reps r ON r.event=l.event AND r.email=l.user WHERE l.user=? ORDER BY e.rowid DESC`,email);
}
async function reconcile(db,email){
  await run(db,`INSERT OR IGNORE INTO mission_progress(email,mission,event,period,title,mode,xp,status)
    SELECT email,id,scope,'',title,mode,xp,'approved' FROM mission_automatic WHERE email=?`,email);
}
function opportunities(missions,history,now){
  return missions.filter(m=>m.mode!=='sales'||m.verified>=m.minimum_sales).map(m=>{
    const key=period(m.frequency,now);
    const records=history.filter(h=>h.mission===m.id&&h.event===m.scope);
    const record=records.find(h=>h.period===key);
    const capped=m.cap&&records.filter(h=>h.status==='approved'||h.status==='pending').length>=m.cap;
    const expired=m.ends&&m.ends<=now;
    const status=record?.status==='approved'||record?.status==='pending'?record.status:
      m.starts>now?'upcoming':expired?'expired':record?.status||(capped?'capped':'open');
    return {...m,period:key,status,revision:record?.revision||0,updated:record?.updated,feedback:record?.feedback,xp:record?.xp||m.xp};
  });
}
function summary(ledger,tasks,history,event){
  const rows=ledger.filter(l=>event===undefined||l.event===event);
  const active=tasks.filter(m=>(event===undefined||m.scope===event)&&!['expired','upcoming','capped'].includes(m.status));
  const completed=active.filter(m=>m.status==='approved').length;
  const sum=source=>rows.reduce((s,r)=>s+(!source||r.source===source?r.delta:0),0);
  return {score:sum(),verified:sum('verified'),self:sum('self'),admin:sum('admin'),completed,
    outstanding:active.length-completed,available:active.filter(m=>['open','reopened','rejected'].includes(m.status)).reduce((n,m)=>n+m.xp,0),
    pending:history.filter(h=>h.status==='pending'&&(event===undefined||h.event===event)).reduce((n,h)=>n+h.xp,0),
    percent:active.length?Math.round(100*completed/active.length):0,last:rows[0]?.created||0};
}
const historyFields='id,mission,event,period,title,mode,xp,status,updated,feedback,revision';
async function state(db,email,selected){
  await reconcile(db,email);
  const [events,missions,history,ledger,settings,badges,training,profile,content,preferences]=await Promise.all([
    eventsFor(db,email),all(db,`SELECT m.*,msg.body FROM mission_eligible m LEFT JOIN mission_messages msg ON msg.id=m.message WHERE email=? ORDER BY category,title`,email),
    all(db,'SELECT '+historyFields+' FROM mission_progress WHERE email=? ORDER BY updated DESC,id DESC',email),
    all(db,'SELECT * FROM engagement_ledger WHERE email=? ORDER BY id DESC',email),
    one(db,"SELECT value FROM engagement_settings WHERE key='leaderboard'"),all(db,'SELECT * FROM engagement_badges WHERE enabled=1 ORDER BY threshold'),
    one(db,'SELECT step,answers FROM sales_training WHERE email=?',email),one(db,names+' WHERE u.email=?',email),config(db),
    one(db,'SELECT reminders FROM engagement_preferences WHERE email=?',email)
  ]);
  const event=events.find(e=>e.id===selected)||events[0];
  check(!selected||event?.id===selected,'This event is not assigned to you.',403);
  const current=event?.id||'';
  const tasks=opportunities(missions,history,nowSeconds());
  const lifetime=summary(ledger,tasks,history),specific=summary(ledger,tasks,history,current);
  const displayName=profile?.displayName?.includes('@')?'':profile?.displayName||'';
  const link=personal(event?.url);
  const sales=event?eventContent({...event,displayName,link},content):null;
  const visible=tasks.filter(m=>!m.scope||m.scope===current).map(m=>({...m,email:undefined,
    caption:m.body&&sales?sales.render(m.body):'',body:undefined}));
  const board=settings.value;
  const trainingMission=tasks.find(m=>m.id==='talk-v1');
  const trainingAward=history.find(h=>h.mission==='talk-v1'&&h.status==='approved');
  const leaderboard=board==='off'||(board==='event'&&!event)?[]:await all(db,`SELECT CASE WHEN n.displayName IS NULL OR trim(n.displayName)='' OR instr(n.displayName,'@')>0 THEN 'Promoter '||u.rowid ELSE n.displayName END name,
    coalesce((SELECT sum(delta) FROM engagement_ledger WHERE email=u.email AND (?='' OR event=?)),0) score,
    (SELECT count(*) FROM mission_progress WHERE email=u.email AND status='approved' AND (?='' OR event=?)) completed
    FROM crew_users u JOIN (${names}) n ON n.email=u.email WHERE ?='' OR EXISTS(SELECT 1 FROM crew_links WHERE user=u.email AND event=?)
    ORDER BY score DESC,completed DESC,u.rowid LIMIT 50`,...Array(6).fill(board==='event'?current:''));
  return {event:current,events:events.map(({id,name})=>({id,name})),link,qr:qrImage(link),tasks:visible,lifetime,specific,
    recent:history.filter(h=>h.status==='approved').slice(0,5),badges:badges.map(b=>({...b,earned:b.threshold?lifetime.score>=b.threshold:history.some(h=>h.status==='approved')})),
    board,leaderboard,reminders:preferences?.reminders||'off',sales,training:{...training,step:training?.step||1,answers:training?.answers||0,
      xp:trainingAward?.xp||trainingMission?.xp||0,enabled:Boolean(trainingAward||trainingMission&&trainingMission.status!=='upcoming'&&trainingMission.status!=='expired'),questions:questions.map(([question,options])=>({question,options}))}};
}
async function trainingAction(db,email,d){
  check(await one(db,'SELECT 1 FROM crew_links WHERE user=? AND event=?',email,d.event),'Select an assigned event.',403);
  check(await one(db,`SELECT 1 FROM mission_eligible WHERE email=? AND id='talk-v1' AND starts<=unixepoch() AND (ends IS NULL OR ends>unixepoch())
    UNION SELECT 1 FROM mission_progress WHERE email=? AND mission='talk-v1' AND status='approved'`,email,email),'Training is unavailable.',403);
  await run(db,'INSERT OR IGNORE INTO sales_training(email,step) VALUES(?,1)',email);
  if(d.action==='advance'){
    check([2,3].includes(d.step),'Invalid step.');
    await run(db,'UPDATE sales_training SET step=max(step,?) WHERE email=? AND step>=?',d.step,email,d.step-1);
  }else{
    check(integer(d.question,0,2)&&integer(d.answer,0,2),'Choose an answer.');
    const [, ,correct,tip]=questions[d.question];
    const progress=await one(db,'SELECT step FROM sales_training WHERE email=?',email);
    check(progress.step===3,'Complete the first two steps first.');
    if(d.answer===correct)await run(db,'UPDATE sales_training SET answers=answers|? WHERE email=?',1<<d.question,email);
    return {correct:d.answer===correct,tip};
  }
}
function evidence(data){
  const image=text(data.image,700000),notes=text(data.notes,1000),link=url(text(data.url,1500));
  check(image||link,'Attach a screenshot or a relevant URL.');
  if(image){
    const match=image.match(/^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/);
    check(match,'Use a PNG or JPEG under 500 KB.');
    let bytes;
    try{bytes=atob(match[2]);}catch{}
    check(bytes&&bytes.length<=500000&&bytes.length>32,'Invalid screenshot or file too large.');
    const png=bytes.startsWith('\x89PNG\r\n\x1a\n\0\0\0\rIHDR')&&bytes.endsWith('IEND\xaeB\x60\x82');
    const jpeg=bytes.startsWith('\xff\xd8\xff')&&bytes.endsWith('\xff\xd9')&&bytes.includes('\xff\xda');
    if(png){
      const size=new DataView(Uint8Array.from(bytes.slice(16,24),c=>c.charCodeAt(0)).buffer);
      check(integer(size.getUint32(0),1,4096)&&integer(size.getUint32(4),1,4096),'Screenshot dimensions exceed 4096 pixels.');
    }
    check(match[1]==='png'?png:jpeg,'Invalid screenshot format.');
  }
  return {image,notes,link};
}
async function complete(db,email,d){
  check(typeof d.id==='string'&&typeof d.scope==='string','Select a mission.');
  const rows=await all(db,'SELECT * FROM mission_eligible WHERE email=? AND id=? AND scope=?',email,d.id,d.scope);
  const m=rows[0];
  check(m&&['self','evidence','library','link'].includes(m.mode),'This mission is unavailable.',403);
  const key=period(m.frequency,nowSeconds());
  check(key===d.period&&integer(d.revision,0,1000000),'Refresh to get the current mission.');
  const submit=m.mode==='evidence';
  const proof=submit?evidence(d):null;
  check(d.done===true||(d.done===false&&m.mode==='self'),'This mission cannot be unchecked.');
  if(m.mode==='link')check(personal((await eventsFor(db,email)).find(e=>e.id===d.event)?.url),'Ask the team to set up your personal FIXR link first.');
  check(!(!d.done&&!d.revision),'Complete the mission first.');
  const status=submit?'pending':d.done?'approved':'reopened';
  const write=db.prepare(`INSERT INTO mission_progress(email,mission,event,period,title,mode,xp,status)
    SELECT email,id,scope,?,title,mode,xp,? FROM mission_eligible m
    WHERE email=? AND id=? AND scope=? AND mode=? AND starts<=unixepoch() AND (ends IS NULL OR ends>unixepoch())
    AND (?=0 OR EXISTS(SELECT 1 FROM mission_progress WHERE email=m.email AND mission=m.id AND event=m.scope AND period=? AND revision=?))
    AND (?='reopened' OR cap IS NULL OR cap>(SELECT count(*) FROM mission_progress WHERE email=m.email AND mission=m.id AND event=m.scope AND status IN ('pending','approved')))
    ON CONFLICT(email,mission,event,period) DO UPDATE SET status=excluded.status,revision=revision+1,updated=unixepoch(),feedback=''
    WHERE revision=? AND ((excluded.status='reopened' AND status='approved') OR (excluded.status<>'reopened' AND status IN ('reopened','rejected')))`)
    .bind(key,status,email,m.id,m.scope,m.mode,d.revision,key,d.revision,status,d.revision);
  const batch=[write];
  if(proof)batch.push(db.prepare(`INSERT INTO mission_evidence(progress,revision,url,notes,image)
    SELECT id,revision,?,?,? FROM mission_progress WHERE email=? AND mission=? AND event=? AND period=? AND changes()=1`)
    .bind(proof.link,proof.notes,proof.image,email,m.id,m.scope,key));
  const result=await db.batch(batch);
  check(result[0].meta.changes,'Mission already changed or unavailable. Refresh and try again.',409);
}
export async function promoterMissions(db,email,d){
  if(d.event)check(await one(db,'SELECT 1 FROM crew_links WHERE user=? AND event=?',email,d.event),'This event is not assigned to you.',403);
  if(d.action==='reminders'){
    check(['off','weekly','daily'].includes(d.value),'Choose a reminder frequency.');
    await run(db,'INSERT OR REPLACE INTO engagement_preferences VALUES(?,?)',email,d.value);
  }else if(d.action==='complete')await complete(db,email,d);
  else if(['advance','answer'].includes(d.action)){
    const feedback=await trainingAction(db,email,d);
    return {...await state(db,email,d.event),feedback};
  }else check(!d.action||d.action==='read','Unknown action.');
  return state(db,email,d.event);
}
async function management(db,d){
  const [events,people,missions,assignments,groups,messages,badges,board,content,eligible,history,ledger,sales]=await Promise.all([
    all(db,'SELECT * FROM crew_events ORDER BY name'),all(db,names+' ORDER BY u.email'),
    all(db,'SELECT * FROM missions ORDER BY status,category,title'),all(db,'SELECT * FROM mission_assignments'),
    all(db,'SELECT name FROM mission_categories ORDER BY name'),all(db,'SELECT * FROM mission_messages ORDER BY title'),
    all(db,'SELECT * FROM engagement_badges ORDER BY threshold'),one(db,"SELECT value FROM engagement_settings WHERE key='leaderboard'"),
    config(db),all(db,'SELECT * FROM mission_eligible'),all(db,'SELECT email,'+historyFields+' FROM mission_progress ORDER BY updated DESC,id DESC'),
    all(db,'SELECT * FROM engagement_ledger ORDER BY id DESC'),all(db,`SELECT user email,l.event,l.sold,l.url,r.sold verified FROM crew_links l
    LEFT JOIN crew_fixr_reps r ON r.email=l.user AND r.event=l.event`)
  ]);
  const now=nowSeconds();
  const tasks=opportunities(eligible,history,now);
  const list=people.map(person=>{
    const mine=rows=>rows.filter(row=>row.email===person.email);
    const records=mine(history),entries=mine(ledger),assigned=mine(sales),work=mine(tasks);
    const score=summary(entries,work,records);
    score.last=Math.max(score.last,...records.map(r=>r.updated));
    return {...person,...score,sold:assigned.reduce((s,r)=>s+r.sold,0),verifiedSales:assigned.reduce((s,r)=>s+(r.verified||0),0),
      starters:!work.some(m=>m.category==='Getting Started'&&m.status!=='approved'),
      events:assigned.map(({url,...r})=>({...r,hasLink:Boolean(personal(url)),...summary(entries,work,records,r.event)}))};
  });
  const focus=people.find(p=>p.email===d.email)?.email;
  const reviewed=history.filter(h=>h.status==='pending'||h.email===focus);
  const activity={};
  for(const row of ledger){
    const date=local(row.created).slice(0,10);
    activity[date]=(activity[date]||0)+row.delta;
  }
  return {people:list,events,missions:missions.map(m=>({...m,expired:Boolean(m.ends&&m.ends<=now),starts:m.starts?local(m.starts).slice(0,16):'',ends:m.ends?local(m.ends).slice(0,16):'',
    assigned:assignments.filter(a=>a.mission===m.id).map(a=>a.email),completed:history.filter(h=>h.mission===m.id&&h.status==='approved').length})),
    groups:groups.map(g=>g.name),messages,badges,board:board.value,content:{'':defaults,NIGHT_SHIFT:nightShift,...content},facts,categories,
    history:reviewed,ledger:focus?ledger.filter(l=>l.email===focus):[],activity,
    audit:await all(db,'SELECT * FROM mission_audit ORDER BY id DESC LIMIT 40'),
    assets:await all(db,'SELECT id,title,event,kind,content FROM ops_assets WHERE visible=1')};
}
async function saveMission(db,d){
  const old=d.id&&await one(db,'SELECT * FROM missions WHERE id=?',d.id);
  check(!d.id||old,'Mission not found.');
  const id=old?.id||crypto.randomUUID();
  const title=text(d.title),category=text(d.category,60),event=d.event||null;
  const starts=londonTime(d.starts)||0,ends=londonTime(d.ends);
  const assigned=Array.isArray(d.assigned)?[...new Set(d.assigned)]:[];
  const mode=d.mode,frequency=d.frequency,minimum=Number(d.minimum_sales||0),cap=d.cap?Number(d.cap):null;
  check(title&&category&&integer(d.xp)&&integer(minimum,0,1000000)&&(!cap||integer(cap))&&(!ends||ends>starts),'Check the title, XP, dates and limits.');
  check(['published','draft','template','archived'].includes(d.status)&&['once','event','daily','weekly'].includes(frequency),'Choose a status and frequency.');
  check(['self','evidence','sales'].includes(mode)||old?.mode===mode,'Choose a valid verification method.');
  check(!old||old.mode===mode&&old.frequency===frequency&&old.event===event&&old.minimum_sales===minimum,'Duplicate this mission to change its scope or verification rule.');
  check(!event||frequency!=='once'&&await one(db,'SELECT 1 FROM crew_events WHERE id=?',event),'Choose an existing event.');
  check(mode!=='sales'||frequency==='event'&&minimum>0,'Sales milestones require an event and a positive target.');
  check(!minimum||frequency!=='once','Sales requirements need an event.');
  check(!['training','profile','library','link'].includes(mode)||!assigned.length,'Account milestones apply to everyone.');
  check(assigned.length<=250&&(!d.targeted||assigned.length),'Select at least one promoter.');
  const members=await all(db,'SELECT email FROM crew_users');
  check(assigned.every(email=>members.some(u=>u.email===email)),'Select registered promoters.');
  const resource=text(d.resource,1500);
  if(resource&&!/^\/crew\/(?:countdown|instagram-stories|brand-assets|announcements)\/[a-z0-9.-]+$/i.test(resource)&&!/^#(?:scheme-title|ticket-giveaway|payment-panel|missions|help-form)$/.test(resource))url(resource);
  const fields=[title,category,d.xp,mode,frequency,event,starts,ends,cap,minimum,d.status,text(d.instructions,2000),resource,d.message||null,assigned.length?1:0,text(d.campaign)];
  const statements=[db.prepare(`INSERT INTO missions(id,title,category,xp,mode,frequency,event,starts,ends,cap,minimum_sales,status,instructions,resource,message,targeted,campaign)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,category=excluded.category,xp=excluded.xp,
    starts=excluded.starts,ends=excluded.ends,cap=excluded.cap,status=excluded.status,instructions=excluded.instructions,resource=excluded.resource,
    message=excluded.message,targeted=excluded.targeted,campaign=excluded.campaign`).bind(id,...fields),
    db.prepare('DELETE FROM mission_assignments WHERE mission=?').bind(id)];
  if(assigned.length)statements.push(db.prepare('INSERT INTO mission_assignments SELECT ?,value FROM json_each(?)').bind(id,JSON.stringify(assigned)));
  statements.push(db.prepare(`INSERT OR IGNORE INTO mission_progress(email,mission,event,period,title,mode,xp,status)
    SELECT email,id,scope,'',title,mode,xp,'approved' FROM mission_automatic WHERE id=?`).bind(id));
  return {statements,target:id};
}
function saveContent(d){
  const c=d.content;
  check(c&&typeof c==='object'&&text(c.pitch,1500)&&Array.isArray(c.cards)&&c.cards.length<=40,'Enter a pitch and up to 40 questions.');
  check(!c.date||/^\d{4}-\d\d-\d\d$/.test(c.date)&&Number.isFinite(Date.parse(c.date))&&new Date(c.date).toISOString().slice(0,10)===c.date,'Enter a valid date.');
  const cards=c.cards.map(card=>{
    check(text(card.question,300)&&text(card.response,1500)&&text(card.tip,600)&&categories.includes(card.category),'Complete each question, answer, tip and category.');
    return {question:card.question,response:card.response,tip:card.tip,category:card.category,published:card.published===true,keywords:text(card.keywords,300)};
  });
  const faq=Object.fromEntries(facts.filter(k=>text(c.faq?.[k],1000)).map(k=>[k,c.faq[k]]));
  return JSON.stringify({pitch:c.pitch,date:c.date||'',cards,faq});
}
export async function adminMissions(db,actor,d){
  if(!d.action||d.action==='read')return management(db,d);
  if(d.action==='pending'){
    const pending=await all(db,`SELECT p.id,p.revision,p.xp,p.title,e.notes,e.url,e.image
      FROM mission_progress p JOIN mission_evidence e ON e.progress=p.id AND e.revision=p.revision
      WHERE p.email=? AND p.status='pending' ORDER BY p.updated`,d.email);
    return {pending};
  }
  if(d.action==='preview'){
    const event=d.event?await one(db,'SELECT * FROM crew_events WHERE id=?',d.event):{id:'',name:'Event'};
    check(event,'Select an existing event.');
    return eventContent(event,{[event.id]:JSON.parse(saveContent(d))});
  }
  if(d.action==='evidence'){
    check(integer(d.id,1,Number.MAX_SAFE_INTEGER)&&integer(d.revision),'Select a submission.');
    const proof=await one(db,'SELECT url,notes,image FROM mission_evidence WHERE progress=? AND revision=?',d.id,d.revision);
    check(proof,'Evidence unavailable.',404);
    return proof;
  }
  const reason=text(d.reason,500);
  check(reason,'Enter a reason for this change.');
  let target=d.id||d.email||d.event||'global',statements=[];
  if(d.action==='save'){
    ({target,statements}=await saveMission(db,d));
  }else if(d.action==='category'){
    target=text(d.name,60);
    check(target,'Enter a category name.');
    statements.push(db.prepare('INSERT OR IGNORE INTO mission_categories VALUES(?)').bind(target));
  }else if(d.action==='message'){
    target=d.id||crypto.randomUUID();
    check(text(d.title)&&text(d.body,1500),'Enter a message title and text.');
    statements.push(db.prepare('INSERT INTO mission_messages VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,body=excluded.body').bind(target,d.title,d.body));
  }else if(d.action==='content'){
    check(!d.event||await one(db,'SELECT 1 FROM crew_events WHERE id=?',d.event),'Unknown event.');
    statements.push(db.prepare('INSERT OR REPLACE INTO sales_content VALUES(?,?)').bind(d.event||'',saveContent(d)));
  }else if(d.action==='settings'){
    check(['off','event','lifetime'].includes(d.board),'Choose a leaderboard.');
    statements.push(db.prepare("UPDATE engagement_settings SET value=? WHERE key='leaderboard'").bind(d.board));
    for(const badge of d.badges){
      check(text(badge.name,60)&&integer(badge.threshold,0,1000000),'Check badge settings.');
      statements.push(db.prepare('INSERT OR REPLACE INTO engagement_badges VALUES(?,?,?)').bind(badge.name,badge.threshold,badge.enabled?1:0));
    }
  }else if(d.action==='award'){
    check(integer(d.xp)&&await one(db,'SELECT 1 FROM crew_users WHERE email=?',d.email),'Choose an active promoter and XP.');
    check(!d.event||await one(db,'SELECT 1 FROM crew_links WHERE user=? AND event=?',d.email,d.event),'Promoter is not assigned to that event.');
    check(text(d.id,64),'Missing request ID.');
    statements.push(db.prepare("INSERT OR IGNORE INTO engagement_ledger(email,event,source,delta,reason,request) VALUES(?,?,'admin',?,?,?)").bind(d.email,d.event||'',d.xp,reason,d.id));
  }else if(d.action==='reverse'){
    statements.push(db.prepare(`INSERT OR IGNORE INTO engagement_ledger(email,event,source,delta,reason,reversal)
      SELECT email,event,'admin',-delta,?,id FROM engagement_ledger WHERE id=? AND source='admin' AND progress IS NULL AND delta>0`).bind(reason,d.id));
  }else if(['approve','reject','reopen','reset'].includes(d.action)){
    const review=['approve','reject'].includes(d.action);
    const status={approve:'approved',reject:'rejected',reopen:'reopened',reset:'reopened'}[d.action];
    const condition=review?"mode='evidence' AND status='pending'":"mode IN ('self','evidence') AND status IN ('approved','rejected','pending')";
    statements.push(db.prepare(`UPDATE mission_progress SET status=?,updated=unixepoch(),revision=revision+1,feedback=?
      WHERE id=? AND revision=? AND ${condition}`).bind(status,reason,d.id,d.revision));
  }else check(false,'Unknown management action.');
  const log=db.prepare('INSERT INTO mission_audit(actor,action,target,reason) SELECT ?,?,?,? WHERE changes()>0').bind(actor,d.action,String(target),reason);
  const result=await db.batch([statements[0],log,...statements.slice(1)]);
  check(result[0].meta.changes,'Already changed. Refresh to see the current record.',409);

  return {saved:true};
}

// Opt-in digests use the existing promoter mailer. The unique claim prevents parallel sends.
export async function sendMissionReminders(env,scheduledTime){
  const now=Math.floor(scheduledTime/1000);
  const db=env.DB;
  if(local(now).slice(14,16)==='00'){
    await run(db,`INSERT OR IGNORE INTO mission_progress(email,mission,event,period,title,mode,xp,status)
      SELECT email,id,scope,'',title,mode,xp,'approved' FROM mission_automatic`);
  }
  if(local(now).slice(11,16)!=='10:00')return;
  const users=await all(db,`SELECT p.* FROM engagement_preferences p JOIN crew_users u USING(email) WHERE reminders!='off'`);
  const history=await all(db,'SELECT email,'+historyFields+' FROM mission_progress');
  const tasks=opportunities(await all(db,'SELECT * FROM mission_eligible'),history,now);
  const badges=await all(db,'SELECT * FROM engagement_badges WHERE enabled=1');
  const scores=await all(db,'SELECT email,sum(delta) score FROM engagement_ledger GROUP BY email');
  for(const user of users){
    const {email,reminders}=user;
    const key=period(reminders,now);
    if(reminders==='weekly'&&key!==period('daily',now))continue;
    const cutoff=now-(reminders==='weekly'?604800:86400);
    const active=tasks.filter(m=>m.email===email&&['open','reopened','rejected'].includes(m.status));
    const updates=history.filter(h=>h.email===email&&h.mode==='evidence'&&h.updated>=cutoff&&['approved','rejected'].includes(h.status));
    const score=scores.find(s=>s.email===email)?.score||0;
    const earned=badges.filter(b=>b.threshold?score>=b.threshold:history.some(h=>h.email===email&&h.status==='approved'));
    const lines=[...updates.map(h=>h.title+' · '+h.status),...active.slice(0,10).map(m=>[m.campaign,m.title,
      m.ends?'Due '+local(m.ends).slice(0,16).replace('T',' ')+' UK':''].filter(Boolean).join(' · '))];
    if(!lines.length&&!earned.length)continue;
    const claimed=await run(db,'INSERT OR IGNORE INTO engagement_delivery(email,notice) VALUES(?,?)',email,key);
    if(!claimed.meta.changes)continue;
    try{
      await sendPromoterEmail(env,email,'Your Knock Knock missions',[
        ...lines,...earned.map(b=>'Achievement · '+b.name),'Your engagement score · '+score+' XP',
        'https://knockknockox.com/crew/#missions'
      ].join('\n'));
    }catch(error){
      if(error.rejected)await run(db,'DELETE FROM engagement_delivery WHERE email=? AND notice=?',email,key);
      throw error;
    }
  }
}

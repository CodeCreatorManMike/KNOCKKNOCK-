import {promoterApplications} from './site-export.mjs';
import {operations} from './crew-operations.mjs';

import {handleFinance} from './finance.mjs';
import {sendCrewInvite, sendCrewPasswordEmail, promoterEmailEnabled} from './notifications.mjs';
const encoder = new TextEncoder();
const hex = bytes => Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
const random = () => hex(crypto.getRandomValues(new Uint8Array(32)));
const digest = async value => hex(await crypto.subtle.digest('SHA-256',encoder.encode(value)));
const emailOK = value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254;
const normalEmail = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
const cookieName = '__Host-crew';
const accessCookie = '__Host-crew-access';
const cookie = (token, age) => cookieName+'='+token+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age='+age;

class RequestError extends Error {
  constructor(status,message) { super(message); this.status=status; }
}
function requireValue(condition,status,message) {
  if (!condition) throw new RequestError(status,message);
}
function reply(data,status=200,headers={}) {
  return Response.json(data,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',...headers}});
}
async function passwordHash(password,salt) {
  const key=await crypto.subtle.importKey('raw',encoder.encode(password),'PBKDF2',false,['deriveBits']);
  return hex(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:encoder.encode(salt),iterations:100000},key,256));
}
export async function saveFixrReport(db,rows,repIds) {
  requireValue(Array.isArray(rows) && rows.length>0 && rows.length<=200,400,'Upload a full Night Shift report.');
  const emails=new Set();
  for (const row of rows) {
    requireValue(Array.isArray(row) && row.length===2 && emailOK(normalEmail(row[0]))
      && Number.isSafeInteger(row[1]) && row[1]>=0 && row[1]<=1000000,400,'Invalid rep email or ticket count.');
    row[0]=normalEmail(row[0]);
    requireValue(!emails.has(row[0]),400,'Duplicate rep email in report.');
    emails.add(row[0]);
  }
  const saved=await db.prepare(`WITH incoming AS (
    SELECT json_extract(value,'$[0]') AS email,json_extract(value,'$[1]') AS sold,json_extract(value,'$[2]') AS rep_id FROM json_each(?)
  )
  INSERT INTO crew_fixr_reps(event,rep_id,email,sold,reported_at)
  SELECT 'NIGHT_SHIFT',coalesce(rep_id,'csv-'||lower(hex(randomblob(16)))),email,sold,unixepoch() FROM incoming
  WHERE NOT EXISTS (
    SELECT 1 FROM crew_fixr_reps r WHERE r.event='NIGHT_SHIFT'
    AND NOT EXISTS (SELECT 1 FROM incoming i WHERE i.email=r.email)
  ) AND NOT EXISTS (
    SELECT 1 FROM crew_links l JOIN incoming i ON i.email=l.user WHERE l.event='NIGHT_SHIFT' AND l.settled>i.sold
  )
  AND NOT EXISTS (
    SELECT 1 FROM crew_links l JOIN incoming i ON i.email=l.user
    WHERE l.event='NIGHT_SHIFT' AND l.revision>0 AND l.sold<>i.sold
    AND NOT EXISTS (SELECT 1 FROM crew_fixr_reps r WHERE r.email=l.user AND r.event=l.event)
  )
  ON CONFLICT(event,email) DO UPDATE SET sold=excluded.sold,reported_at=excluded.reported_at,
    rep_id=CASE WHEN crew_fixr_reps.rep_id LIKE 'csv-%' THEN excluded.rep_id ELSE crew_fixr_reps.rep_id END`)
    .bind(JSON.stringify(repIds ? rows.map((row,i)=>[...row,repIds[i]]) : rows)).run();
  requireValue(saved.meta.changes,409,'Check the full export for missing reps, conflicting sales or counts below settled sales.');
  return {count:rows.length,sold:rows.reduce((sum,row)=>sum+row[1],0)};
}
async function requireAccess(request,db) {
  const session=request.headers.get('Cookie')?.split(/;\s*/).find(v=>v.startsWith(accessCookie+'='))?.slice(accessCookie.length+1);
  requireValue(session && /^[0-9a-f]{64}$/.test(session),401,'Sign in as an admin.');
  const key=await digest(session);
  requireValue(await db.prepare('SELECT 1 FROM crew_access_sessions WHERE token=? AND expires>unixepoch()').bind(key).first(),401,'Admin session expired.');
  return key;
}
async function limitAttempts(db,bucket) {
  const key=await digest(bucket);
  const hit=await db.prepare(`INSERT INTO crew_attempts VALUES(?,1,unixepoch()+900)
    ON CONFLICT(bucket) DO UPDATE SET count=CASE WHEN expires<=unixepoch() THEN 1 ELSE count+1 END,
    expires=CASE WHEN expires<=unixepoch() THEN unixepoch()+900 ELSE expires END RETURNING count`).bind(key).first();
  requireValue(hit.count<=20,429,'Too many attempts. Try again in 15 minutes.');
}
async function checkPassword(db,email,password) {
  const row=await db.prepare('SELECT salt,hash FROM crew_users WHERE email=?').bind(email).first();
  const result=await passwordHash(password,row?.salt || 'unknown account');
  requireValue(row && result===row.hash,401,'Check your email and password.');
  return row.hash;
}
async function bankCipher(env,mode,value,id) {
  const key=await crypto.subtle.importKey('raw',Uint8Array.from(atob(env.CREW_BANK_KEY),c=>c.charCodeAt(0)),{name:'AES-GCM'},false,[mode]);
  if (mode==='encrypt') {
    const iv=crypto.getRandomValues(new Uint8Array(12));
    const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encoder.encode(id)},key,encoder.encode(JSON.stringify(value)));
    return btoa(String.fromCharCode(...iv,...new Uint8Array(encrypted)));
  }
  const packed=Uint8Array.from(atob(value),c=>c.charCodeAt(0));
  const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:packed.slice(0,12),additionalData:encoder.encode(id)},key,packed.slice(12));
  return JSON.parse(new TextDecoder().decode(plain));
}
async function admin(action,data,db,env) {
  if(action==='help') return reply({requests:(await db.prepare('SELECT id,email,topic,message,created,resolved FROM crew_help ORDER BY resolved,created DESC LIMIT 100').all()).results});
  if (action==='invite') {
    const email=normalEmail(data.email);
    requireValue(emailOK(email),400,'Enter a valid promoter email.');
    const invite=random();
    await db.prepare('INSERT OR REPLACE INTO crew_invites VALUES(?,?)').bind(email,await digest(invite)).run();
    return reply({email,invite});
  }
  if (action==='sales') {
    const {event,name,url,sold,settled,revision}=data, email=normalEmail(data.email);
    requireValue(emailOK(email) && typeof event==='string' && /^[\w-]{1,100}$/.test(event)
      && typeof name==='string' && name.trim() && name.length<=160,400,'Check the event and promoter.');
    let link;
    try { link=new URL(url); } catch { throw new RequestError(400,'Enter the assigned FIXR link.'); }
    requireValue(link.protocol==='https:' && /(^|\.)fixr\.co$/.test(link.hostname) && !link.username && !link.password,400,'Enter the assigned HTTPS FIXR link.');
    requireValue([sold,settled,revision].every(x=>Number.isSafeInteger(x)&&x>=0) && settled<=sold && sold<=1000000,400,'Check the counts and revision.');
    const result=await db.batch([
      db.prepare('INSERT INTO crew_events VALUES(?,?) ON CONFLICT(id) DO NOTHING').bind(event,name.trim()),
      db.prepare(`INSERT INTO crew_links(user,event,url,sold,settled,revision) VALUES(?,?,?,?,?,?)
      ON CONFLICT(user,event) DO UPDATE SET url=excluded.url,sold=excluded.sold,settled=excluded.settled,revision=excluded.revision
      WHERE excluded.revision>crew_links.revision`).bind(email,event,link.href,sold,settled,revision)
    ]);
    return reply({updated:!!result[1].meta.changes});
  }
  requireValue(['bank','paid'].includes(action) && typeof data.id==='string',404,'Unknown payout operation.');
  const row=await db.prepare(`SELECT p.id,p.bank,p.status,b.confirmed>=b.reserved AS cleared
    FROM crew_payouts p JOIN crew_balance b ON b.email=p.user WHERE p.id=?`).bind(data.id).first();
  requireValue(row,404,'Payout request not found.');
  if(action==='paid') {
    const updated=await db.prepare(`UPDATE crew_payouts SET status='paid',bank=NULL
      WHERE id=? AND status='pending' AND bank IS NOT NULL
        AND (SELECT confirmed>=reserved FROM crew_balance WHERE email=user)`).bind(row.id).run();
    requireValue(updated.meta.changes || row.status==='paid',409,'Check the settled balance and request status before paying.');
    return reply({status:'paid'});
  }
  requireValue(row.status==='pending' && row.bank,409,'Bank details have been cleared for this transfer.');
  requireValue(row.cleared,409,'Verify the settled sales before viewing bank details.');
  return reply(await bankCipher(env,'decrypt',row.bank,row.id));
}
async function finishInvite(env,email,invite,token,origin,send) {
  const db=env.DB;
  const link=origin+'/crew/#invite='+invite;
  let gmailId=null;
  if(send) {
    try { gmailId=await sendCrewInvite(env,email,link); }
    catch(error) {
      const rejected=error.rejected || /^(Reconnect the team Gmail|Google API request failed: 4)/.test(error.message);
      await db.prepare('UPDATE crew_invite_delivery SET state=? WHERE email=? AND token=?')
        .bind(rejected?'failed':'unconfirmed',email,token).run();
      const message=error.message.startsWith('Reconnect') ? error.message :
        rejected ? 'The email service rejected the invitation. Check delivery settings and retry.' :
        'The email service did not confirm the send. Check delivery before retrying.';
      return reply({error:message},502);
    }
  }
  const issued=await db.batch([
    db.prepare(`INSERT OR REPLACE INTO crew_invites SELECT email,token FROM crew_invite_delivery
      WHERE email=? AND token=? AND NOT EXISTS (SELECT 1 FROM crew_users WHERE email=?)`).bind(email,token,email),
    db.prepare('UPDATE crew_invite_delivery SET state=?,gmail_id=?,issued_token=token,expires=attempted+604800 WHERE email=? AND token=?')
      .bind(gmailId?'sent':'link',gmailId,email,token)
  ]);
  requireValue(issued[0].meta.changes,409,'The promoter account or invitation changed. Refresh the roster.');
  return reply({link,message:gmailId?'The email service accepted the invitation for '+email+'.':'Invitation ready for '+email+'.'});
}

// Only explicitly queued, previously rejected sends are eligible for recovery.
export async function sendQueuedInvites(env) {
  if (!env.CREW_PUBLIC_ORIGIN || !promoterEmailEnabled(env)) return;
  const {results}=await env.DB.prepare(`SELECT email,token FROM crew_invite_delivery
    WHERE state='queued' AND NOT EXISTS (SELECT 1 FROM crew_users WHERE email=crew_invite_delivery.email)
    ORDER BY attempted LIMIT 5`).all();
  for (const previous of results) {
    const invite=Date.now()+'-'+random(), token=await digest(invite);
    const claimed=await env.DB.prepare(`UPDATE crew_invite_delivery SET token=?,state='sending',attempted=unixepoch()
      WHERE email=? AND token=? AND state='queued'
      AND NOT EXISTS (SELECT 1 FROM crew_users WHERE email=?)`)
      .bind(token,previous.email,previous.token,previous.email).run();
    if (claimed.meta.changes) await finishInvite(env,previous.email,invite,token,env.CREW_PUBLIC_ORIGIN,true);
  }
}
async function startPasswordReset(env,email) {
  const db=env.DB;
  const resetKey=random(), token=await digest(resetKey);
  const issued=await db.prepare(`INSERT INTO crew_password_resets(token,email,issued,expires)
    SELECT ?,email,unixepoch(),unixepoch()+1800 FROM crew_users WHERE email=?
    AND NOT EXISTS(SELECT 1 FROM crew_password_resets WHERE email=? AND issued>unixepoch()-300)`)
    .bind(token,email,email).run();
  if (!issued.meta.changes) return;
  const link=new URL('/crew/',env.CREW_PUBLIC_ORIGIN);
  link.hash='reset='+resetKey;
  return sendCrewPasswordEmail(env,email,link.href);
}
function passwordMailTask(ctx,task,db,service) {
  const track=state=>db.prepare(`INSERT INTO crew_health VALUES(?,unixepoch(),?)
    ON CONFLICT(service) DO UPDATE SET checked=excluded.checked,state=excluded.state`).bind(service,state).run();
  const delivery=task.then(receipt=>{
    if (receipt) return track('accepted');
  }).catch(error=>{
    const code=/^(?:Google (?:authorisation failed|API request failed):|Promoter email provider returned) (invalid_grant|invalid_client|unauthorized_client|[0-9]{3})$/.exec(error.message)?.[1];
    console.error(JSON.stringify({event:'crew_password_email_failed',code:code || 'unconfirmed'}));
    return track('failed');
  });
  return ctx ? ctx.waitUntil(delivery) : delivery;
}

import {adminMissions,promoterMissions} from './engagement.mjs';
export async function handleCrew(request,env,ctx) {
  try {
    const url=new URL(request.url), path=url.pathname.slice('/api/crew/'.length), db=env.DB;
    requireValue(request.method===(path==='me'?'GET':'POST'),405,'Method unavailable.');
    if(path==='sheet-read') {
      const token=request.headers.get('Authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
      requireValue(token && await db.prepare('SELECT 1 FROM crew_sheet_access WHERE token=?').bind(await digest(token)).first(),403,'Sheet key required.');
      const {results}=await db.prepare(`WITH roster AS (
        SELECT email FROM crew_users UNION SELECT email FROM crew_invites UNION SELECT email FROM crew_fixr_reps WHERE event='NIGHT_SHIFT'
      )
      SELECT a.email,r.rep_id id,r.sold fixr,l.sold live,l.settled,
        coalesce(b.sold,0)-coalesce(l.sold,0) other,b.email is not null registered,
        l.revision rev,datetime(r.reported_at,'unixepoch') stamp
      FROM roster a LEFT JOIN crew_fixr_reps r ON r.email=a.email AND r.event='NIGHT_SHIFT'
      LEFT JOIN crew_links l ON l.user=a.email AND l.event='NIGHT_SHIFT'
      LEFT JOIN crew_balance b ON b.email=a.email ORDER BY r.sold DESC,a.email`).all();
      const tiers=await db.prepare('SELECT tickets,name,bonus FROM crew_milestones ORDER BY tickets').all();
      await db.prepare("INSERT OR REPLACE INTO crew_health VALUES('sheet',unixepoch(),'read')").run();
      return reply({rows:results,tiers:tiers.results});
    }
    const isAdmin=path.startsWith('admin/');
    if(isAdmin) requireValue(env.CREW_ADMIN_TOKEN && request.headers.get('Authorization')==='Bearer '+env.CREW_ADMIN_TOKEN,403,'Organiser access required.');
    let data={};
    if(request.method==='POST') {
      requireValue(!request.headers.get('Origin') || request.headers.get('Origin')===url.origin,403,'Use the promoter portal.');
      requireValue(request.headers.get('Content-Type')?.split(';')[0]==='application/json',415,'JSON required.');
      const limit=path==='missions'?715000:path==='access/missions'?120000:8192;
      let body='';
      for await (const chunk of request.body || []) {
        requireValue(body.length+chunk.length<=limit,413,'Request too large.');
        // Preserve multi-byte text across stream chunks.
        body+=String.fromCharCode(...chunk);
      }
      try { data=JSON.parse(new TextDecoder().decode(Uint8Array.from(body,c=>c.charCodeAt(0)))); } catch { throw new RequestError(400,'Invalid request.'); }
      requireValue(data && typeof data==='object' && !Array.isArray(data),400,'Invalid request.');
    }
    if (path.startsWith('finance/')) {
      await requireAccess(request,db);
      return await handleFinance(path.slice(8),data,db,{check:requireValue,reply});
    }
    if (path.startsWith('access/')) {
      const action=path.slice(7);
      const sessionCookie=(token,age)=>accessCookie+'='+token+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age='+age;
      if (action==='login') {
        await limitAttempts(db,'organiser:'+ (request.headers.get('CF-Connecting-IP') || 'local'));
        requireValue(env.CREW_ACCESS_PASSWORD && typeof data.password==='string' && data.password.length<=256
          && crypto.subtle.timingSafeEqual(await crypto.subtle.digest('SHA-256',encoder.encode(data.password)),
            await crypto.subtle.digest('SHA-256',encoder.encode(env.CREW_ACCESS_PASSWORD))),401,'Incorrect admin password.');
        const token=random();
        await db.prepare('INSERT INTO crew_access_sessions VALUES(?,unixepoch()+3600)').bind(await digest(token)).run();
        return reply({},200,{'Set-Cookie':sessionCookie(token,3600)});
      }
      const key=await requireAccess(request,db);
      if (action.startsWith('ops-')) {
        const result=await operations(action.slice(4),data,db,env);
        return result || reply({error:'Unknown action.'},404);
      }
      if(action==='sheet-key') {
        const token=random();
        await db.batch([db.prepare("DELETE FROM crew_health WHERE service='sheet'"),db.prepare('DELETE FROM crew_sheet_access'),
          db.prepare('INSERT INTO crew_sheet_access VALUES(?,unixepoch())').bind(await digest(token))]);
        return reply({token});
      }
      if(action==='sheet-corrections') {
        requireValue(Array.isArray(data.rows) && data.rows.length>0 && data.rows.length<=40,400,'Choose up to 40 corrections.');
        const seen=new Set();
        const statements=[];
        for(const row of data.rows) {
          const {email,id,source,sold,revision,reason}=row;
          requireValue(emailOK(email) && !seen.has(email) && /^\d+$/.test(id) &&
            [source,sold,revision].every(n=>Number.isSafeInteger(n)&&n>=0) && sold<=350 &&
            typeof reason==='string' && reason.trim() && reason.length<=160,400,'Check the corrected totals and reasons.');
          seen.add(email);
          statements.push(db.prepare('UPDATE crew_corrections SET expired=unixepoch() WHERE email=? AND expired IS NULL').bind(email),
            db.prepare(`INSERT INTO crew_corrections VALUES(?,?,?,?,?,?,?,unixepoch(),NULL)`)
              .bind(crypto.randomUUID(),email,id,source,sold,revision,reason.trim()));
        }
        try { await db.batch(statements); }
        catch { throw new RequestError(409,'Refresh the sheet. A count, account, revision or settled total changed.'); }
        return reply({count:seen.size});
      }
      if (action==='retry-sync') {
        await limitAttempts(db,'manual-report:'+key);
        const run=await db.prepare("SELECT state,attempts,started FROM crew_sync WHERE day=date('now')").first();
        requireValue(run?.state==='failed' && run.attempts<6 && Date.now()/1000-run.started>=120,409,'No failed report is ready to retry. Check the daily status.');
        return reply({queued:true},202);
      }
      if(action==='connections') {
        let timeout;
        const boardCheck=await Promise.race([
          promoterApplications(env).then(()=>true,()=>false),
          new Promise(resolve=>{timeout=setTimeout(()=>resolve(false),8000);})
        ]).finally(()=>clearTimeout(timeout));
        const [reports,people,checks,queues]=await db.batch([
          db.prepare('SELECT day,state,detail,finished FROM crew_sync ORDER BY day DESC LIMIT 2'),
          db.prepare(`WITH roster AS (SELECT email FROM crew_users UNION SELECT email FROM crew_invites
            UNION SELECT email FROM crew_fixr_reps WHERE event='NIGHT_SHIFT')
            SELECT a.email,b.email IS NOT NULL registered,r.sold fixr,l.sold dashboard,r.reported_at,
              b.sold lifetime,p.starter_active ready,
              EXISTS(SELECT 1 FROM crew_redeemed_starters WHERE code=p.starter_code) redeemed,
              EXISTS(SELECT 1 FROM crew_starter_queue WHERE email=a.email) queued,c.id IS NOT NULL corrected,
              (SELECT name FROM crew_milestones WHERE tickets<=b.sold ORDER BY tickets DESC LIMIT 1) tier
            FROM roster a LEFT JOIN crew_balance b ON b.email=a.email
            LEFT JOIN crew_fixr_reps r ON r.email=a.email AND r.event='NIGHT_SHIFT'
            LEFT JOIN crew_links l ON l.user=a.email AND l.event='NIGHT_SHIFT'
            LEFT JOIN crew_ticket_perks p ON p.email=a.email
            LEFT JOIN crew_corrections c ON c.email=a.email AND c.expired IS NULL AND c.source=r.sold AND c.sold=l.sold
            ORDER BY r.sold DESC,a.email`),
          db.prepare('SELECT service,checked,state FROM crew_health'),
          db.prepare(`SELECT (SELECT count(*) FROM crew_sheet_access) sheet,
            (SELECT max(checked) FROM finance_fixr) finance,
            (SELECT max(sent_at) FROM crew_mail) accepted,
            (SELECT max(attempted) FROM crew_invite_delivery WHERE state='sent') invited,
            (SELECT count(*) FROM crew_invite_delivery WHERE state IN ('failed','unconfirmed')) inviteIssues,
            (SELECT count(*) FROM crew_mail WHERE receipt IS NULL) mail,
            (SELECT count(*) FROM crew_sale_alerts WHERE message_id IS NULL) sales,
            (SELECT count(*) FROM crew_help h LEFT JOIN crew_help_delivery d ON d.id=h.id WHERE d.gmail_id IS NULL) support,
            (SELECT count(*) FROM board_exports WHERE retry_after>0) retries,
            (SELECT count(*) FROM crew_invite_delivery WHERE state='queued') invitations,
            (SELECT count(*) FROM crew_starter_queue) starters,
            (SELECT count(*) FROM crew_help h WHERE NOT EXISTS(SELECT 1 FROM board_exports x WHERE x.kind='support' AND x.source=h.id AND x.state=CAST(h.resolved AS TEXT))) supportBoard,
            (SELECT max(started) FROM delivery WHERE key LIKE 'starters-%' AND state='done') starterCheck,
            (SELECT count(*) FROM entries e WHERE NOT EXISTS(SELECT 1 FROM board_exports x WHERE x.kind='submission' AND x.source=CAST(e.id AS TEXT) AND x.state='saved')) forms,
            (SELECT count(*) FROM crew_payouts p WHERE NOT EXISTS(SELECT 1 FROM board_exports x WHERE x.kind='payout' AND x.source=p.id AND x.state=CASE WHEN p.status='pending' AND p.bank IS NULL THEN 'cancelled' ELSE p.status END)) payouts`)
        ]);
        return reply({reports:reports.results,people:people.results,checks:checks.results,queues:queues.results[0],
          resend:Boolean(env.RESEND_API_KEY),browser:Boolean(env.FIXR_BROWSERBASE),boards:boardCheck,
          now:Math.floor(Date.now()/1000)});
      }
      if (action==='payouts') {
        const [requests,health]=await db.batch([
          db.prepare(`SELECT p.id,p.user,p.amount,p.created,CASE WHEN c.id IS NOT NULL THEN 'cancelled' ELSE p.status END status,
            b.sold,b.settled,b.confirmed>=b.reserved AS cleared,m.receipt IS NOT NULL AS notified,m.attempts
            FROM crew_payouts p JOIN crew_balance b ON b.email=p.user
            LEFT JOIN crew_cancelled c ON c.id=p.id LEFT JOIN crew_mail m ON m.id='request-'||p.id
            ORDER BY p.status='pending' AND c.id IS NULL DESC,p.created DESC`),
          db.prepare('SELECT day,state,attempts,detail,finished FROM crew_sync ORDER BY day DESC LIMIT 7')
        ]);
        return reply({requests:requests.results,health:health.results});
      }
      if (['bank','paid','cancel'].includes(action)) {
        if(action==='cancel') {
          const result=await db.prepare(`INSERT OR IGNORE INTO crew_cancelled
            SELECT id,unixepoch() FROM crew_payouts WHERE id=? AND status='pending' AND bank IS NOT NULL`).bind(data.id).run();
          requireValue(result.meta.changes,409,'This request is no longer pending.');
          return reply({status:'cancelled'});
        }
        return await admin(action,data,db,env);
      }
      if (action==='fixr-report') {
        return reply(await saveFixrReport(db,data.rows));
      }
      if (action==='applications') {
        requireValue(!data.cursor || typeof data.cursor==='string',400,'Invalid page.');
        try { return reply(await promoterApplications(env,data.cursor)); }
        catch { return reply({error:'Could not load promoter applications. Try again.'},502); }
      }
      if(action==='missions')return reply(await adminMissions(db,'admin:'+key.slice(0,12),data));
      if (action==='remove-promoter') {
        requireValue(request.method==='POST',405,'Use POST.');
        const email=normalEmail(data.email);
        requireValue(emailOK(email) && data.confirmation===email,400,'Type the exact promoter email to confirm removal.');
        // Revoke all ways into the account in one transaction. Keep sales, payouts and code ownership.
        const removed=await db.batch([
          db.prepare('DELETE FROM crew_users WHERE email=?').bind(email),
          db.prepare('DELETE FROM crew_invites WHERE email=?').bind(email),
          db.prepare('DELETE FROM crew_invite_delivery WHERE email=?').bind(email),
          db.prepare('DELETE FROM crew_sessions WHERE user=?').bind(email),
          db.prepare('DELETE FROM crew_password_resets WHERE email=?').bind(email),
          db.prepare('DELETE FROM crew_starter_queue WHERE email=?').bind(email)
        ]);
        requireValue(removed.slice(0,3).some(result=>result.meta.changes),404,'Promoter already removed. Refresh the list.');
        return reply({removed:true});
      }
      if (action==='promoters') {
        const {results}=await db.prepare(`SELECT roster.email,
          CASE WHEN u.email IS NULL THEN 'Pending' ELSE 'Activated' END AS status,
          h.invited,h.invitations,h.activated,d.attempted,i.email IS NOT NULL AS has_link,
          CASE WHEN d.state='sending' AND d.attempted<unixepoch()-300 THEN 'unconfirmed' ELSE d.state END AS delivery,
          CASE WHEN i.token=d.issued_token AND d.expires<=unixepoch() THEN 1 ELSE 0 END AS expired,
          COALESCE(h.last_login,(SELECT MAX(expires)-604800 FROM crew_sessions WHERE user=roster.email)) AS last_login,
          p.starter_active, r.rep_id IS NOT NULL AS matched,
          EXISTS(SELECT 1 FROM mission_progress WHERE email=roster.email AND status='pending') AS review_pending
          FROM (SELECT email FROM crew_invites UNION SELECT email FROM crew_users UNION SELECT email FROM crew_invite_delivery) roster
          LEFT JOIN crew_ticket_perks p ON p.email=roster.email
          LEFT JOIN crew_fixr_reps r ON r.email=roster.email AND r.event='NIGHT_SHIFT'
          LEFT JOIN crew_invite_delivery d ON d.email=roster.email
          LEFT JOIN crew_invites i ON i.email=roster.email
          LEFT JOIN crew_users u ON u.email=roster.email
          LEFT JOIN crew_access_history h ON h.email=roster.email ORDER BY status DESC,roster.email`).all();
        return reply({promoters:results});
      }
      if (action==='session') return reply({});
      if (action==='logout') {
        await db.prepare('DELETE FROM crew_access_sessions WHERE token=?').bind(key).run();
        return reply({},200,{'Set-Cookie':sessionCookie('',0)});
      }
      if (action==='ticket-perks' || action==='ticket-perk-save') {
        const email=normalEmail(data.email);
        requireValue(emailOK(email) && await db.prepare(`SELECT email FROM crew_users WHERE email=?
          UNION SELECT email FROM crew_invites WHERE email=?
          UNION SELECT email FROM crew_invite_delivery WHERE email=?`).bind(email,email,email).first(),404,'Promoter record not found.');
        const perk=()=>db.prepare('SELECT starter_code,starter_active,bonus_code,bonus_active,unlocked FROM crew_ticket_perks WHERE email=?').bind(email).first();
        if (action==='ticket-perks') {
          const {results:links}=await db.prepare('SELECT event,url,sold,settled,revision FROM crew_links WHERE user=? ORDER BY event').bind(email).all();
          return reply({...await perk(),links});
        }
        if (data.kind==='starter') {
          if(data.active===undefined){
            await db.prepare("INSERT OR IGNORE INTO crew_ticket_perks(email,starter_code) VALUES(?,'KK-'||upper(hex(randomblob(5))))").bind(email).run();
            return reply(await perk());
          }
          requireValue(await perk(),409,'Reserve a code first.');
          await db.prepare('UPDATE crew_ticket_perks SET starter_active=? WHERE email=?').bind(data.active === true ? 1 : 0,email).run();
        } else {
          const code=typeof data.code==='string' ? data.code.trim().toUpperCase() : '';
          requireValue(data.kind==='bonus' && /^[A-Z0-9-]{3,32}$/.test(code),400,'Enter the FIXR code for the extra ticket.');
          requireValue((await perk())?.unlocked,409,'The promoter must reach 10 sales first.');
          const conflict=await db.prepare('SELECT 1 FROM crew_ticket_perks WHERE starter_code=? OR (bonus_code=? AND email<>?)').bind(code,code,email).first();
          requireValue(!conflict,409,'This code is already assigned.');
          await db.prepare('UPDATE crew_ticket_perks SET bonus_code=?,bonus_active=? WHERE email=?').bind(code,data.active === true ? 1 : 0,email).run();
        }
        return reply(await perk());
      }
      if (action==='sale-snapshot') {
        const email=normalEmail(data.email);
        const link=await db.prepare(`SELECT l.url,e.name FROM crew_links l JOIN crew_events e ON e.id=l.event
          WHERE l.user=? AND l.event=?`).bind(email,data.event).first();
        requireValue(link,404,'Assign the event tracking link first.');
        return await admin('sales',{email,event:data.event,name:link.name,url:link.url,sold:data.sold,settled:data.settled,revision:data.revision},db,env);
      }
      if (action==='assign') {
        const email=normalEmail(data.email);
        requireValue(await db.prepare('SELECT 1 FROM crew_users WHERE email=?').bind(email).first(),404,'This email has no registered promoter account.');
        const existing=await db.prepare('SELECT 1 FROM crew_links WHERE user=? AND event=?').bind(email,data.event).first();
        if(existing) {
          let link; try { link=new URL(data.url); } catch { throw new RequestError(400,'Enter the assigned FIXR link.'); }
          requireValue(link.protocol==='https:' && /(^|\.)fixr\.co$/.test(link.hostname) && !link.username && !link.password,400,'Enter the assigned HTTPS FIXR link.');
          await db.prepare('UPDATE crew_links SET url=? WHERE user=? AND event=?').bind(link.href,email,data.event).run();
          return reply({updated:true});
        }
        return await admin('sales',{email,event:data.event,name:data.name,url:data.url,sold:0,settled:0,revision:0},db,env);
      }
      requireValue(action==='invite',404,'Unknown action.');
      const email=normalEmail(data.email);
      requireValue(emailOK(email) && /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email),400,'Enter one valid email address.');
      requireValue(!await db.prepare('SELECT 1 FROM crew_users WHERE email=?').bind(email).first(),409,'This promoter already has an account.');
      requireValue(data.send!==true || promoterEmailEnabled(env),503,'Invitation email is temporarily unavailable. Use Create link only to share it directly.');
      const invite=Date.now()+'-'+random();
      const token=await digest(invite);
      const reserved=await db.prepare(`INSERT INTO crew_invite_delivery(email,token,state,attempted)
        VALUES(?,?,'sending',unixepoch()) ON CONFLICT(email) DO UPDATE SET
        token=excluded.token,state='sending',attempted=excluded.attempted,gmail_id=NULL
        WHERE state!='sending' OR attempted<unixepoch()-300`).bind(email,token).run();
      requireValue(reserved.meta.changes,409,'An invitation is already being prepared for this address.');
      return await finishInvite(env,email,invite,token,env.CREW_PUBLIC_ORIGIN || url.origin,data.send===true);
    }
    if(path==='help') {
      await limitAttempts(db,'help:'+(request.headers.get('CF-Connecting-IP') || 'local'));
      const email=normalEmail(data.email);
      const message=typeof data.message==='string' ? data.message.trim() : '';
      requireValue(emailOK(email) && ['Account access','Ticket sales','Payout','Badge reward','Other'].includes(data.topic)
        && message.length>=5 && message.length<=1500,400,'Enter your email, topic and a message of 5–1500 characters.');
      const id=crypto.randomUUID();
      await db.prepare('INSERT INTO crew_help(id,email,topic,message,created) VALUES(?,?,?,?,?)')
        .bind(id,email,data.topic,message,new Date().toISOString()).run();
      return reply({reference:id},201);
    }
    if(isAdmin) return await admin(path.slice(6),data,db,env);
    if(path==='password-reset/request') {
      requireValue(promoterEmailEnabled(env),503,'Reset email is temporarily unavailable. Contact promoter support for help.');
      const email=normalEmail(data.email);
      requireValue(emailOK(email),400,'Enter a valid email address.');
      await limitAttempts(db,'password-reset-request:'+(request.headers.get('CF-Connecting-IP') || 'local'));
      await passwordMailTask(ctx,startPasswordReset(env,email),db,'reset');
      return reply({message:'If an account exists for that email, you’ll receive a reset link. Check your inbox and spam folder.'},202);
    }
    if(path==='password-reset/complete') {
      await limitAttempts(db,'password-reset-complete:'+(request.headers.get('CF-Connecting-IP') || 'local'));
      requireValue(typeof data.token==='string' && /^[a-f0-9]{64}$/.test(data.token),400,'This reset link is invalid or expired.');
      requireValue(typeof data.password==='string' && data.password.length>=12 && data.password.length<=128,400,'Choose a password between 12 and 128 characters.');
      const key=await digest(data.token);
      const reset=await db.prepare('SELECT email FROM crew_password_resets WHERE token=? AND expires>unixepoch()').bind(key).first();
      requireValue(reset,400,'This reset link is invalid or expired.');
      const salt=random(), hash=await passwordHash(data.password,salt);
      const updated=await db.prepare(`UPDATE crew_users SET salt=?,hash=? WHERE email=?
        AND EXISTS(SELECT 1 FROM crew_password_resets WHERE token=? AND email=crew_users.email AND expires>unixepoch())`)
        .bind(salt,hash,reset.email,key).run();
      requireValue(updated.meta.changes,400,'This reset link is invalid or expired.');
      if (promoterEmailEnabled(env)) await passwordMailTask(ctx,sendCrewPasswordEmail(env,reset.email),db,'changed');
      return reply({},200,{'Set-Cookie':cookie('',0)});
    }
    if(['register','login','payout'].includes(path)) {
      await limitAttempts(db,path+':'+(request.headers.get('CF-Connecting-IP') || 'local'));
      requireValue(typeof data.password==='string' && data.password.length>=1 && data.password.length<=256,400,'Enter your password.');
    }
    if(path==='register' || path==='login') {
      const email=normalEmail(data.email);
      requireValue(emailOK(email),400,'Enter a valid email.');
      let accountHash;
      if(path==='register') {
        requireValue(data.password.length>=12 && typeof data.invite==='string' && data.invite.length>=16,400,'Use your invite and a password of at least 12 characters.');
        if (/^\d{13}-/.test(data.invite)) requireValue(Date.now()-Number(data.invite.slice(0,13))<=604800000,403,'Invitation expired. Ask the team for a new link.');
        const invite=await digest(data.invite),salt=random();
        // Gmail may accept a send before its response reaches the Worker.
        const grants=`SELECT email FROM crew_invites WHERE email=? AND token=?
          UNION SELECT email FROM crew_invite_delivery WHERE email=? AND token=?
          AND state IN ('sending','unconfirmed') AND attempted>unixepoch()-604800`;
        const grant=await db.prepare(grants).bind(email,invite,email,invite).first();
        requireValue(grant,403,'Check your invitation and email.');
        const hash=await passwordHash(data.password,salt);
        const inserted=await db.batch([
          db.prepare(`INSERT OR IGNORE INTO crew_users SELECT email,?,? FROM (${grants})`).bind(salt,hash,email,invite,email,invite),
          db.prepare('DELETE FROM crew_invites WHERE email=? AND EXISTS (SELECT 1 FROM crew_users WHERE email=?)').bind(email,email)
        ]);
        requireValue(inserted[0].meta.changes,409,'Account already registered or invite used.');
        accountHash=hash;
      } else accountHash=await checkPassword(db,email,data.password);
      const token=random();
      const issued=await db.prepare(`INSERT INTO crew_sessions(token,user,expires)
        SELECT ?,email,unixepoch()+604800 FROM crew_users WHERE email=? AND hash=?`).bind(await digest(token),email,accountHash).run();
      requireValue(issued.meta.changes,401,'Check your email and password.');
      return reply({email},200,{'Set-Cookie':cookie(token,604800)});
    }
    const token=request.headers.get('Cookie')?.split(/;\s*/).find(c=>c.startsWith(cookieName+'='))?.slice(cookieName.length+1);
    requireValue(token && /^[a-f0-9]{64}$/.test(token),401,'Sign in to your promoter account.');
    const sessionKey=await digest(token);
    const session=await db.prepare('SELECT user FROM crew_sessions WHERE token=? AND expires>unixepoch()').bind(sessionKey).first();
    requireValue(session,401,'Sign in again.');
    const email=session.user;
    if(path==='missions')return reply(await promoterMissions(db,email,data));
    if(path==='logout') {
      await db.prepare('DELETE FROM crew_sessions WHERE token=?').bind(sessionKey).run();
      return reply({},200,{'Set-Cookie':cookie('',0)});
    }
    if(path==='me') {
      const [events,balance,payouts,tiers]=await db.batch([
        db.prepare(`SELECT e.id,e.name,CASE WHEN l.url NOT LIKE 'https://organiser.fixr.co/%' THEN l.url END AS url,
          l.sold,l.settled,l.revision,rep.reported_at,rep.rep_rank,rep.rep_count,
          rep.sold AS fixr_sold,rep.sold<>l.sold AS corrected
          FROM crew_events e JOIN crew_links l ON e.id=l.event
          LEFT JOIN (
            SELECT event,email,sold,reported_at,RANK() OVER (PARTITION BY event ORDER BY sold DESC) AS rep_rank,
              COUNT(*) OVER (PARTITION BY event) AS rep_count
            FROM crew_fixr_reps
          ) rep ON rep.event=l.event AND rep.email=l.user AND e.id='NIGHT_SHIFT'
          WHERE l.user=? ORDER BY e.rowid DESC`).bind(email),
        db.prepare('SELECT available,confirmed,earned FROM crew_balance WHERE email=?').bind(email),
        db.prepare(`SELECT amount,CASE WHEN c.id IS NOT NULL THEN 'cancelled' ELSE status END status,created
          FROM crew_payouts p LEFT JOIN crew_cancelled c ON c.id=p.id WHERE user=? ORDER BY created DESC`).bind(email),
        db.prepare('SELECT tickets AS count, name,bonus AS cash FROM crew_milestones ORDER BY tickets')
      ]);
      const assets=await db.prepare('SELECT event,event_name,title,kind,content FROM ops_assets WHERE visible=1 ORDER BY event_name,title').all();
      const perk=await db.prepare(`SELECT CASE WHEN starter_active=1 THEN starter_code END AS starter_code, starter_active,
        EXISTS(SELECT 1 FROM crew_redeemed_starters WHERE code=starter_code) AS redeemed,
        CASE WHEN bonus_active=1 AND unlocked=1 THEN bonus_code END AS bonus_code, unlocked
        FROM crew_ticket_perks WHERE email=?`).bind(email).first();
      const salesReported = events.results.length > 0 && events.results.some(event => event.revision > 0 || event.sold > 0);
      const {available,confirmed,earned}=balance.results[0];
      return reply({email,salesReported,events:events.results,assets:assets.results,perk,tiers:tiers.results,
        available:Math.max(0,available),confirmed,earned,payouts:payouts.results});
    }
    if(path==='payout') {
      await checkPassword(db,email,data.password);
      const name=typeof data.name==='string'?data.name.trim():'';
      const sort=String(data.sort || '').replace(/[ -]/g,''), account=String(data.account || '').replace(/ /g,'');
      requireValue(!/[\x00-\x1f\x7f]/.test(name) && name.length>=2 && name.length<=100 && /^\d{6}$/.test(sort) && /^\d{8}$/.test(account),400,'Check the UK account name, sort code and account number.');
      requireValue(data.amount===undefined || (Number.isSafeInteger(data.amount) && data.amount>0),400,'Check the displayed bonus amount.');
      const id=crypto.randomUUID(), bank=await bankCipher(env,'encrypt',{name,sort,account},id);
      const row=await db.prepare(`INSERT INTO crew_payouts(id,user,amount,status,created,bank)
        SELECT ?,email,available,'pending',?,? FROM crew_balance WHERE email=? AND available>0
          AND available=COALESCE(?,available)
          AND NOT EXISTS (SELECT 1 FROM crew_payouts WHERE user=email AND status='pending' AND bank IS NOT NULL)
          AND NOT EXISTS (SELECT 1 FROM crew_links l WHERE l.user=email AND l.event='NIGHT_SHIFT'
            AND NOT EXISTS (SELECT 1 FROM crew_fixr_reps r WHERE r.event=l.event AND r.email=l.user
              AND (r.sold=l.sold OR EXISTS (SELECT 1 FROM crew_corrections c WHERE c.email=l.user AND c.sold=l.sold AND c.source=r.sold AND c.expired IS NULL)) AND r.reported_at>=unixepoch()-93600))
          RETURNING amount`)
        .bind(id,new Date().toISOString(),bank,email,data.amount??null).first();
      requireValue(row,409,'Check your latest balance and pending requests. A current FIXR report is required.');
      return reply({id,amount:row.amount},201);
    }
    return reply({error:'Unknown request.'},404);
  } catch(error) {
    if(error.engagementStatus)return reply({error:error.message},error.engagementStatus);
    if(error instanceof RequestError) return reply({error:error.message},error.status);
    if(request.url.includes('/api/crew/finance/')) return reply({error:'Finances are unavailable right now. Please try again.'},503);
    return reply({error:'Promoter service unavailable. Please contact the event team.'},503);
  }
}

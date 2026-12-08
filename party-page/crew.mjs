import {promoterApplications} from './monday.mjs';
import {sendCrewInvite} from './notifications.mjs';
const encoder = new TextEncoder();
const hex = bytes => Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
const random = () => hex(crypto.getRandomValues(new Uint8Array(32)));
const digest = async value => hex(await crypto.subtle.digest('SHA-256',encoder.encode(value)));
const emailOK = value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254;
const normalEmail = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
const cookieName = '__Host-crew';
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
  const row=await db.prepare('SELECT id,bank,status FROM crew_payouts WHERE id=?').bind(data.id).first();
  requireValue(row,404,'Payout request not found.');
  if(action==='paid') {
    await db.prepare("UPDATE crew_payouts SET status='paid',bank=NULL WHERE id=? AND status='pending'").bind(row.id).run();
    return reply({status:'paid'});
  }
  requireValue(row.status==='pending' && row.bank,409,'Bank details have been cleared for this transfer.');
  return reply(await bankCipher(env,'decrypt',row.bank,row.id));
}
export async function handleCrew(request,env) {
  try {
    const url=new URL(request.url), path=url.pathname.slice('/api/crew/'.length), db=env.DB;
    requireValue(request.method===(path==='me'?'GET':'POST'),405,'Method unavailable.');
    const isAdmin=path.startsWith('admin/');
    if(isAdmin) requireValue(env.CREW_ADMIN_TOKEN && request.headers.get('Authorization')==='Bearer '+env.CREW_ADMIN_TOKEN,403,'Organiser access required.');
    let data={};
    if(request.method==='POST') {
      requireValue(!request.headers.get('Origin') || request.headers.get('Origin')===url.origin,403,'Use the promoter portal.');
      requireValue(request.headers.get('Content-Type')?.split(';')[0]==='application/json',415,'JSON required.');
      let body='';
      for await (const chunk of request.body || []) {
        requireValue(body.length+chunk.length<=8192,413,'Request too large.');
        // Preserve multi-byte text across stream chunks.
        body+=String.fromCharCode(...chunk);
      }
      try { data=JSON.parse(new TextDecoder().decode(Uint8Array.from(body,c=>c.charCodeAt(0)))); } catch { throw new RequestError(400,'Invalid request.'); }
      requireValue(data && typeof data==='object' && !Array.isArray(data),400,'Invalid request.');
    }
    if (path.startsWith('access/')) {
      const action=path.slice(7), name='__Host-crew-access';
      const sessionCookie=(token,age)=>name+'='+token+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age='+age;
      if (action==='login') {
        await limitAttempts(db,'organiser:'+ (request.headers.get('CF-Connecting-IP') || 'local'));
        requireValue(env.CREW_ACCESS_PASSWORD && typeof data.password==='string' && data.password.length<=256
          && crypto.subtle.timingSafeEqual(await crypto.subtle.digest('SHA-256',encoder.encode(data.password)),
            await crypto.subtle.digest('SHA-256',encoder.encode(env.CREW_ACCESS_PASSWORD))),401,'Incorrect admin password.');
        const token=random();
        await db.prepare('INSERT INTO crew_access_sessions VALUES(?,unixepoch()+3600)').bind(await digest(token)).run();
        return reply({},200,{'Set-Cookie':sessionCookie(token,3600)});
      }
      const session=request.headers.get('Cookie')?.split(/;\s*/).find(v=>v.startsWith(name+'='))?.slice(name.length+1);
      requireValue(session && /^[0-9a-f]{64}$/.test(session),401,'Sign in as an admin.');
      const key=await digest(session);
      requireValue(await db.prepare('SELECT 1 FROM crew_access_sessions WHERE token=? AND expires>unixepoch()').bind(key).first(),401,'Admin session expired.');
      if (action==='applications') {
        requireValue(env.MONDAY_API_TOKEN,503,'The monday.com connection is unavailable.');
        requireValue(!data.cursor || typeof data.cursor==='string',400,'Invalid page.');
        try { return reply(await promoterApplications(env.MONDAY_API_TOKEN,data.cursor)); }
        catch { return reply({error:'Could not load monday.com applications. Try again.'},502); }
      }
      if (action==='promoters') {
        const {results}=await db.prepare(`SELECT roster.email,
          CASE WHEN u.email IS NULL THEN 'Pending' ELSE 'Activated' END AS status,
          h.invited,h.invitations,h.activated,
          COALESCE(h.last_login,(SELECT MAX(expires)-604800 FROM crew_sessions WHERE user=roster.email)) AS last_login
          FROM (SELECT email FROM crew_invites UNION SELECT email FROM crew_users) roster
          LEFT JOIN crew_users u ON u.email=roster.email
          LEFT JOIN crew_access_history h ON h.email=roster.email ORDER BY status DESC,roster.email`).all();
        return reply({promoters:results});
      }
      if (action==='session') return reply({});
      if (action==='logout') {
        await db.prepare('DELETE FROM crew_access_sessions WHERE token=?').bind(key).run();
        return reply({},200,{'Set-Cookie':sessionCookie('',0)});
      }
      if (action==='assign') {
        const email=normalEmail(data.email);
        requireValue(await db.prepare('SELECT 1 FROM crew_users WHERE email=?').bind(email).first(),404,'This email has no registered promoter account.');
        return await admin('sales',{email,event:data.event,name:data.name,url:data.url,sold:0,settled:0,revision:0},db,env);
      }
      requireValue(action==='invite',404,'Unknown action.');
      const email=normalEmail(data.email);
      requireValue(emailOK(email) && /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email),400,'Enter one valid email address.');
      requireValue(!await db.prepare('SELECT 1 FROM crew_users WHERE email=?').bind(email).first(),409,'This promoter already has an account.');
      const invite=Date.now()+'-'+random();
      await db.prepare('INSERT OR REPLACE INTO crew_invites VALUES(?,?)').bind(email,await digest(invite)).run();
      const link=(env.CREW_PUBLIC_ORIGIN || url.origin)+'/crew/#invite='+invite;
      if(data.send===true) {
        try { await sendCrewInvite(env,email,link); }
        catch { return reply({link,message:'Email delivery could not be confirmed. Copy the invitation below to share it directly.'}); }
      }
      return reply({link,message:data.send===true?'Invitation emailed to '+email+'.':'Invitation ready for '+email+'.'});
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
    if(['register','login','payout'].includes(path)) {
      await limitAttempts(db,path+':'+(request.headers.get('CF-Connecting-IP') || 'local'));
      requireValue(typeof data.password==='string' && data.password.length>=1 && data.password.length<=256,400,'Enter your password.');
    }
    if(path==='register' || path==='login') {
      const email=normalEmail(data.email);
      requireValue(emailOK(email),400,'Enter a valid email.');
      if(path==='register') {
        requireValue(data.password.length>=12 && typeof data.invite==='string' && data.invite.length>=16,400,'Use your invite and a password of at least 12 characters.');
        if (/^\d{13}-/.test(data.invite)) requireValue(Date.now()-Number(data.invite.slice(0,13))<=604800000,403,'Invitation expired. Ask the team for a new link.');
        const invite=await digest(data.invite),salt=random();
        const grant=await db.prepare('SELECT 1 FROM crew_invites WHERE email=? AND token=?').bind(email,invite).first();
        requireValue(grant,403,'Check your invitation and email.');
        const hash=await passwordHash(data.password,salt);
        const inserted=await db.batch([
          db.prepare('INSERT OR IGNORE INTO crew_users SELECT email,?,? FROM crew_invites WHERE email=? AND token=?').bind(salt,hash,email,invite),
          db.prepare('DELETE FROM crew_invites WHERE email=? AND token=?').bind(email,invite)
        ]);
        requireValue(inserted[0].meta.changes,409,'Account already registered or invite used.');
      } else await checkPassword(db,email,data.password);
      const token=random();
      await db.prepare('INSERT INTO crew_sessions VALUES(?,?,unixepoch()+604800)').bind(await digest(token),email).run();
      return reply({email},200,{'Set-Cookie':cookie(token,604800)});
    }
    const token=request.headers.get('Cookie')?.split(/;\s*/).find(c=>c.startsWith(cookieName+'='))?.slice(cookieName.length+1);
    requireValue(token && /^[a-f0-9]{64}$/.test(token),401,'Sign in to your promoter account.');
    const sessionKey=await digest(token);
    const session=await db.prepare('SELECT user FROM crew_sessions WHERE token=? AND expires>unixepoch()').bind(sessionKey).first();
    requireValue(session,401,'Sign in again.');
    const email=session.user;
    if(path==='logout') {
      await db.prepare('DELETE FROM crew_sessions WHERE token=?').bind(sessionKey).run();
      return reply({},200,{'Set-Cookie':cookie('',0)});
    }
    if(path==='me') {
      const [events,balance,payouts]=await db.batch([
        db.prepare('SELECT e.id,e.name,l.url,l.sold,l.settled FROM crew_events e JOIN crew_links l ON e.id=l.event WHERE l.user=? ORDER BY e.rowid DESC').bind(email),
        db.prepare('SELECT available FROM crew_balance WHERE email=?').bind(email),
        db.prepare('SELECT amount,status,created FROM crew_payouts WHERE user=? ORDER BY created DESC').bind(email)
      ]);
      return reply({email,events:events.results,available:Math.max(0,balance.results[0].available),payouts:payouts.results});
    }
    if(path==='payout') {
      await checkPassword(db,email,data.password);
      const name=typeof data.name==='string'?data.name.trim():'';
      const sort=String(data.sort || '').replace(/[ -]/g,''), account=String(data.account || '').replace(/ /g,'');
      requireValue(name.length>=2 && name.length<=100 && /^\d{6}$/.test(sort) && /^\d{8}$/.test(account),400,'Check the UK account name, sort code and account number.');
      const id=crypto.randomUUID(), bank=await bankCipher(env,'encrypt',{name,sort,account},id);
      const row=await db.prepare(`INSERT INTO crew_payouts(id,user,amount,status,created,bank)
        SELECT ?,email,available,'pending',?,? FROM crew_balance WHERE email=? AND available>0 RETURNING amount`)
        .bind(id,new Date().toISOString(),bank,email).first();
      requireValue(row,409,'No settled balance is available to cash out.');
      return reply({id,amount:row.amount},201);
    }
    return reply({error:'Unknown request.'},404);
  } catch(error) {
    if(error instanceof RequestError) return reply({error:error.message},error.status);
    return reply({error:'Promoter service unavailable. Please contact the event team.'},503);
  }
}

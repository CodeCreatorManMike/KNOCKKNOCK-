import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {localD1} from './local-d1.mjs';
import worker from './worker.mjs';
import {londonMeetingStart,runScheduled} from './notifications.mjs';

const event={cron:'*/5 * * * *',scheduledTime:Date.UTC(2026,11,21,9,5)};
function fixture(t) {
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  for (const file of ['crew.sql','crew-operations.sql','crew-access-history.sql','crew-invite-delivery.sql','site-export.sql'])
    db.exec(readFileSync(new URL(file,import.meta.url),'utf8'));
  const env={DB:{...localD1(db),exec:async statement=>db.exec(statement)},GOOGLE_CLIENT_ID:'test',GOOGLE_CLIENT_SECRET:'test',GOOGLE_REFRESH_TOKEN:'test'};
  const add=(kind,data)=>db.prepare("INSERT INTO entries(kind,received,details) VALUES(?,'2026-12-18',?)").run(kind,JSON.stringify(data));
  return {db,env,add};
}

function readMime(options) {
  const mime=Buffer.from(JSON.parse(options.body).raw,'base64url').toString();
  const text=Buffer.from(mime.split('Content-Type: text/plain; charset=utf-8')[1].split('\r\n\r\n')[1].split('\r\n--')[0],'base64').toString();
  return {mime,text};
}

test('OAuth failures and malformed responses retain every pending record',async t=>{
  const {db,env,add}=fixture(t);
  add('newsletter',{email:'example@example.invalid'});
  let result=Response.json({error:'invalid_grant',error_description:'secret detail'},{status:400});
  const calls=t.mock.method(globalThis,'fetch',async()=>result.clone());
  await runScheduled(event,env);
  result=Response.json({token_type:'Bearer'});
  await runScheduled(event,env);
  assert.equal(calls.mock.callCount(),2);
  assert.equal(db.prepare("SELECT count(*) n FROM delivery WHERE key LIKE 'entry-%'").get().n,0);
  assert.equal(db.prepare('SELECT count(*) n FROM entries').get().n,1);
});

test('Calendar failures are reported by email and a failed send cannot block other rows',async t=>{
  const {db,env,add}=fixture(t);
  add('venues',{date:'2099-06-15',time:'20:30',venue:'Venue',name:'Example'});
  add('survey',{improvement:'Better music'});
  db.prepare("INSERT INTO crew_help(id,email,topic,message,created) VALUES('abc','crew@example.invalid','Payout','Sort 12-34-56 and account 12345678','2026-12-18')").run();
  const out=[];
  let fail=true;
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    if(url.includes('oauth2')) return Response.json({access_token:'mock'});
    if(url.includes('/calendar/')) return new Response(null,{status:503});
    assert.match(url,/users\/knockknockox%40gmail.com\/messages\/send/);
    const msg=readMime(options);
    out.push(msg);
    if(fail && msg.mime.includes('<entry-1@')) return new Response(null,{status:429});
    return Response.json({id:'accepted'});
  });
  await runScheduled(event,env);
  assert.equal(out.length,3);
  assert.match(out[0].text,/A Calendar hold could not be verified/);
  assert.ok(out[2].text.includes('reference: abc'));
  assert.doesNotMatch(out[2].text,/12345678|12-34-56/);
  assert.equal(db.prepare("SELECT state FROM delivery WHERE key='entry-1'").get().state,'retry');
  await runScheduled(event,env);
  assert.equal(out.length,3);
  fail=false;
  db.exec("UPDATE delivery SET started=unixepoch()-301 WHERE key='entry-1'");
  await runScheduled(event,env);
  assert.equal(out.length,4);
  assert.equal(db.prepare("SELECT state FROM delivery WHERE key='entry-1'").get().state,'done');
});

test('weekly exports retry after Gmail failure using the same message ID',async t=>{
  const {db,env,add}=fixture(t);
  add('survey',{improvement:'More DJs'});
  db.exec("CREATE TABLE delivery(key TEXT PRIMARY KEY,state TEXT,started INTEGER); INSERT INTO delivery VALUES('entry-1','done',0)");
  const out=[];
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    if(url.includes('oauth2')) return Response.json({access_token:'mock'});
    out.push(readMime(options).mime);
    return out.length===1 ? new Response(null,{status:503}) : Response.json({id:'accepted'});
  });
  await runScheduled({...event,cron:'0 9 * * MON'},env);
  db.exec("UPDATE delivery SET started=unixepoch()-301 WHERE key='export-2026-12-21'");
  await runScheduled(event,env);
  assert.equal(out.length,2);
  assert.ok(out.every(m=>m.includes('Message-ID: <export-2026-12-21@knockknockox.com>')));
  assert.match(out[1],/multipart\/mixed/);
  assert.equal(db.prepare("SELECT state FROM delivery WHERE key='export-2026-12-21'").get().state,'done');
});

test('UK time conversion rejects the missing and ambiguous DST hours',()=>{
  assert.equal(londonMeetingStart('2027-07-01','20:00').toISOString(),'2027-07-01T19:00:00.000Z');
  assert.equal(londonMeetingStart('2027-01-01','20:00').toISOString(),'2027-01-01T20:00:00.000Z');
  assert.equal(londonMeetingStart('2027-03-28','01:30'),null);
  assert.equal(londonMeetingStart('2027-10-31','01:30'),null);
});

test('a form is saved before export and a Monday outage cannot block Google delivery',async t=>{
  const {db,env}=fixture(t);
  const background=[];
  const response=await worker.fetch(new Request('https://knockknockox.com/api/newsletter',{method:'POST',
    body:new URLSearchParams({email:'sample@example.invalid',consent:'Email me about Knock Knock events and offers.'})}),env,
    {waitUntil(p){background.push(p.catch(()=>{}));}});
  assert.equal(response.status,201);
  await Promise.all(background);
  assert.equal(db.prepare('SELECT kind FROM entries').get().kind,'newsletter');
  env.MONDAY_API_TOKEN='mock';
  const hits=[];
  t.mock.method(globalThis,'fetch',async url=>{
    hits.push(url);
    if(url.includes('api.monday.com')) return new Response(null,{status:503});
    if(url.includes('oauth2')) return Response.json({access_token:'mock'});
    return Response.json({id:'accepted'});
  });
  await worker.scheduled(event,env);
  assert.ok(hits.some(url=>url.includes('api.monday.com')));
  assert.equal(db.prepare("SELECT state FROM delivery WHERE key='entry-1'").get().state,'done');
});

test('a free venue slot creates one private tentative hold without attendees',async t=>{
  const {db,env,add}=fixture(t);
  add('venues',{date:'2099-06-15',time:'20:30',venue:'Test venue',name:'Example'});
  let held=null,available=0,gmail=0;
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    if(url.includes('oauth2')) return Response.json({access_token:'mock'});
    if(url.includes('/freeBusy')) {
      available++;
      const body=JSON.parse(options.body);
      assert.equal(body.timeMin,'2099-06-15T19:30:00.000Z');
      return Response.json({calendars:{'knockknockox@gmail.com':{busy:[]}}});
    }
    if(url.includes('/events?sendUpdates=none')) {
      assert.equal(held,null);
      held=JSON.parse(options.body);
      return Response.json({id:held.id});
    }
    if(url.includes('/events/')) return held ? Response.json(held) : new Response(null,{status:404});
    gmail++;
    assert.match(readMime(options).text,/private 30-minute hold/);
    return Response.json({id:'accepted'});
  });
  await runScheduled(event,env);
  await runScheduled(event,env);
  assert.equal(available,1);
  assert.equal(gmail,1);
  assert.equal(held.status,'tentative');
  assert.equal(held.visibility,'private');
  assert.equal(held.start.timeZone,'Europe/London');
  assert.equal(held.attendees,undefined);
  assert.equal(db.prepare("SELECT state FROM delivery WHERE key='entry-1'").get().state,'done');
});

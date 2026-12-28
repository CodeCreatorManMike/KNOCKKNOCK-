import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

import { handleCrew } from './crew.mjs';

const schema = readFileSync(new URL('./crew.sql', import.meta.url), 'utf8');
const origin = 'https://promoters.example';
const alice = 'alice@example.org';
const bob = 'bob@example.org';
const password = 'minted-cup-knock-1937';
const bank = { name: 'Alice Example', sort: '123456', account: '12345678' };

function localD1(sqlite) {
  function prepare(sql, args = []) {
    const statement = sqlite.prepare(sql);
    return {
      bind: (...values) => prepare(sql, values),
      first: async (column) => {
        const row = statement.get(...args);
        return column ? row?.[column] ?? null : row ?? null;
      },
      all: async () => ({ results: statement.all(...args), success: true }),
      run: () => {
        if (statement.columns().length) return { results: statement.all(...args), success: true };
        const result = statement.run(...args);
        return { success: true, meta: { changes: result.changes, last_row_id: result.lastInsertRowid } };
      },
    };
  }
  return {
    prepare,
    batch: async (statements) => {
      sqlite.exec('BEGIN');
      try {
        const result = [];
        for (const statement of statements) result.push(statement.run());
        sqlite.exec('COMMIT');
        return result;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
}

function setup(t,withMissions=true) {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  sqlite.exec(schema);
  for (const file of ['finance-fixr.sql','crew-health.sql','crew-starters.sql','crew-rewards.sql','crew-access-history.sql','crew-invite-delivery.sql','crew-operations.sql','crew-ticket-perks.sql','crew-password-reset.sql','crew-fixr-reps.sql','crew-sales-sheet.sql']) {
    sqlite.exec(readFileSync(new URL(file, import.meta.url), 'utf8'));
  }
  if(withMissions)sqlite.exec(readFileSync(new URL('./crew-engagement.sql',import.meta.url),'utf8'));
  const env = {
    DB: localD1(sqlite),
    CREW_PUBLIC_ORIGIN: origin,
    CREW_BANK_KEY: randomBytes(32).toString('base64'),
    CREW_ADMIN_TOKEN: randomBytes(32).toString('hex'),
  };
  async function call(route, body, { cookie, admin = false } = {}) {
    const headers = new Headers({ origin });
    if (cookie) headers.set('cookie', cookie);
    if (admin) headers.set('authorization', 'Bearer ' + env.CREW_ADMIN_TOKEN);
    if (body) headers.set('content-type', 'application/json');
    return handleCrew(new Request(origin + '/api/crew/' + route, {
      method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers,
    }), env);
  }
  async function join(email) {
    const invite = randomBytes(24).toString('hex');
    sqlite.prepare('INSERT INTO crew_invites (email,token) VALUES (?,?)')
      .run(email, createHash('sha256').update(invite).digest('hex'));
    const response = await call('register', { email, password, invite });
    assert.ok(response.ok, 'registration: ' + await response.clone().text());
    const login = await call('login', { email, password });
    assert.ok(login.ok, 'login: ' + await login.clone().text());
    const session = login.headers.get('set-cookie') || '';
    assert.match(session, /HttpOnly/i);
    assert.match(session, /Secure/i);
    return session.split(';')[0];
  }
  function event(user, id, sold, settled) {
    sqlite.prepare('INSERT INTO crew_events (id,name) VALUES (?,?)').run(id, id);
    sqlite.prepare('INSERT INTO crew_links (user,event,url,sold,settled,revision) VALUES (?,?,?,?,?,?)')
      .run(user, id, 'https://fixr.co/' + id, sold, settled, 1);
  }
  return { sqlite, call, join, event, env };
}

test('only an organiser can remove a confirmed promoter and revoke every login route', async t=>{
  const {call,join,sqlite,event}=setup(t);
  const cookie=await join(alice);
  const other=await join(bob);
  event(alice,'night',3,2);
  sqlite.prepare('INSERT INTO crew_password_resets VALUES(?,?,unixepoch(),unixepoch()+1800)').run('reset',alice);
  const session=randomBytes(32).toString('hex');
  sqlite.prepare('INSERT INTO crew_access_sessions VALUES(?,unixepoch()+3600)').run(createHash('sha256').update(session).digest('hex'));
  const admin={cookie:'__Host-crew-access='+session};
  const body={email:alice,confirmation:alice};
  const remove=(data,auth)=>call('access/remove-promoter',data,auth);
  assert.equal((await remove(body,{cookie})).status,401);
  assert.equal((await remove({...body,confirmation:bob},admin)).status,400);
  assert.ok((await call('me',undefined,{cookie})).ok);
  assert.ok((await remove(body,admin)).ok);
  assert.ok(!(await call('me',undefined,{cookie})).ok);
  assert.ok(!(await call('login',{email:alice,password})).ok);
  assert.ok((await call('me',undefined,{cookie:other})).ok);
  assert.equal(sqlite.prepare('SELECT sold FROM crew_links WHERE user=?').get(alice).sold,3);
  assert.equal(sqlite.prepare('SELECT count(*) n FROM crew_password_resets').get().n,0);
  assert.equal(sqlite.prepare('SELECT count(*) n FROM crew_starter_queue WHERE email=?').get(alice).n,0);
  const pending='pending@example.org';
  const invite=await (await call('access/invite',{email:pending},admin)).json();
  assert.ok(invite.link);
  assert.ok((await remove({email:pending,confirmation:pending},admin)).ok);
  assert.ok(!(await call('register',{email:pending,password,invite:invite.link.split('=')[1]})).ok);
  const roster=await (await call('access/promoters',{},admin)).json();
  assert.deepEqual(roster.promoters.map(row=>row.email),[bob]);
});

test('account access requires an invitation and a valid session', async (t) => {
  const { call, join } = setup(t);
  assert.ok(!(await call('me')).ok);
  assert.ok(!(await call('register', { email: alice, password, invite: 'unissued' })).ok);
  const cookie = await join(alice);
  assert.ok(!(await call('login', { email: alice, password: 'another-password' })).ok);
  const profile = await (await call('me', undefined, { cookie })).json();
  assert.equal(profile.email, alice);
  assert.equal(profile.available, 0);
  assert.ok((await call('logout', {}, { cookie })).ok);
  assert.ok(!(await call('me', undefined, { cookie })).ok);
});

test('dashboard ownership, milestones, and reconciled earnings', async (t) => {
  const { sqlite, call, join, event } = setup(t);
  const cookie = await join(alice);
  await join(bob);
  event(alice, 'first', 110, 0);
  event(bob, 'second', 75, 75);
  const read = async () => (await call('me', undefined, { cookie })).json();
  let profile = await read();
  assert.deepEqual(profile.events.map((entry) => entry.id), ['first']);
  assert.equal(profile.events[0].sold, 110);
  assert.equal(profile.available, 4000);
  assert.equal(profile.confirmed, 0);
  for (const [count, pence] of [[1,0],[9,0],[10,300],[24,300],[25,1000],[49,1000],
    [50,2000],[99,2000],[100,4000],[110,4000]]) {
    sqlite.prepare('UPDATE crew_links SET settled=?,sold=? WHERE user=?').run(count, count, alice);
    profile = await read();
    assert.equal(profile.available, pence, count + ' confirmed tickets');
  }
  event(alice, 'third', 10, 10);
  assert.equal((await read()).available, 4000, 'bonuses are earned once across events');
});

test('cash-out reserves earnings once, protects bank details, and supports manual payment', async (t) => {
  const { sqlite, call, join, event } = setup(t);
  const cookie = await join(alice);
  event(alice, 'show', 50, 50);
  const pay = { ...bank, password };
  assert.ok(!(await call('payout', { ...pay, password: 'incorrect-password' }, { cookie })).ok);
  const responses = await Promise.all([
    call('payout', pay, { cookie }),
    call('payout', pay, { cookie }),
  ]);
  assert.ok(responses.some((response) => response.ok), 'at least one payout succeeds');
  const rows = sqlite.prepare('SELECT * FROM crew_payouts').all();
  assert.equal(rows.length, 1);
  const [row] = rows;
  assert.equal(row.amount, 2000);
  assert.equal(row.status, 'pending');
  assert.ok(row.bank);
  assert.ok(!String(row.bank).includes(bank.account));
  const profile = await (await call('me', undefined, { cookie })).json();
  assert.equal(profile.available, 0);
  assert.equal(profile.payouts.length, 1);
  assert.ok(!JSON.stringify(profile).includes(bank.account));
  assert.ok(!(await call('admin/bank', { id: row.id }, { cookie })).ok);
  assert.ok(!(await call('admin/paid', { id: row.id }, { cookie })).ok);
  const details = await call('admin/bank', { id: row.id }, { admin: true });
  assert.ok(details.ok);
  assert.ok((await details.text()).includes(bank.account));
  assert.ok((await call('admin/paid', { id: row.id }, { admin: true })).ok);
  assert.equal(sqlite.prepare('SELECT status FROM crew_payouts').get().status, 'paid');
  assert.equal((await (await call('me', undefined, { cookie })).json()).available, 0);
  sqlite.prepare('UPDATE crew_links SET sold=100,settled=100 WHERE user=?').run(alice);
  assert.equal((await (await call('me', undefined, { cookie })).json()).available, 2000);
});

test('organiser sales snapshots reconcile refunds and ignore retries and older revisions', async (t) => {
  const { call, join } = setup(t);
  const cookie = await join(alice);
  const sales = {
    email: alice, event: 'night-shift', name: 'Night Shift', url: 'https://fixr.co/event/night-shift?r=alice',
    sold: 26, settled: 25, revision: 2,
  };
  const update = changes => call('admin/sales', { ...sales, ...changes }, { admin: true });
  const profile = async () => (await call('me', undefined, { cookie })).json();

  assert.equal((await profile()).salesReported,false);
  assert.ok(!(await call('admin/sales', sales, { cookie })).ok);
  assert.ok((await update({revision:0,sold:0,settled:0})).ok);
  assert.equal((await profile()).salesReported,false);
  assert.ok((await update({revision:1,sold:0,settled:0})).ok);
  assert.equal((await profile()).salesReported,true);
  assert.deepEqual(await (await update({})).json(), { updated: true });
  assert.equal((await profile()).available, 1000);
  for (const revision of [1, 2]) {
    assert.deepEqual(await (await update({ revision, sold: 0, settled: 0 })).json(), { updated: false });
    assert.equal((await profile()).available, 1000);
  }
  assert.deepEqual(await (await update({ revision: 3, sold: 24, settled: 24 })).json(), { updated: true });
  assert.equal((await profile()).available, 300);
  assert.ok(!(await update({ revision: 4, settled: 27 })).ok);
  assert.ok(!(await update({ revision: 4, url: 'https://example.org' })).ok);
  assert.equal((await profile()).events[0].url, sales.url);
});

test('admin email invite preserves previous access on Gmail rejection and records accepted branded mail', async t => {
  const {call,sqlite}=setup(t);
  const session=randomBytes(32).toString('hex');
  sqlite.prepare('INSERT INTO crew_access_sessions VALUES(?,unixepoch()+3600)').run(createHash('sha256').update(session).digest('hex'));
  const options={cookie:'__Host-crew-access='+session};
  const issue=send=>call('access/invite',{email:alice,send},options);
  const roster=async()=>(await (await call('access/promoters',{},options)).json()).promoters[0];
  const manual=await (await issue(false)).json();
  assert.equal((await roster()).delivery,'link');
  const previous=sqlite.prepare('SELECT token FROM crew_invites').get().token;
  let connected=false;
  t.mock.method(globalThis,'fetch',async (url,request)=>{
    if(url.includes('oauth2.googleapis.com')) return connected ? Response.json({access_token:'test'}) :
      Response.json({error:'invalid_grant'},{status:400});
    assert.equal(url,'https://www.googleapis.com/gmail/v1/users/me/messages/send');
    const mime=Buffer.from(JSON.parse(request.body).raw,'base64url').toString();
    assert.match(mime,/From: knockknockox@gmail.com/);
    assert.ok(mime.includes('To: '+alice));
    assert.match(mime,/multipart\/alternative/);
    const html=Buffer.from(mime.split('Content-Type: text/html')[1].split('\r\n\r\n')[1].split('--knockknock-')[0],'base64').toString();
    assert.match(html,/Activate my dashboard/);
    assert.match(html,/crew\/#invite=/);
    return Response.json({id:'test-message-id'});
  });
  const failure=await issue(true);
  assert.equal(failure.status,502);
  assert.match((await failure.json()).error,/Reconnect/);
  assert.equal((await roster()).delivery,'failed');
  assert.equal(sqlite.prepare('SELECT token FROM crew_invites').get().token,previous);
  connected=true;
  const sent=await (await issue(true)).json();
  assert.notEqual(manual.link,sent.link);
  assert.equal((await roster()).delivery,'sent');
  assert.equal(sqlite.prepare('SELECT gmail_id FROM crew_invite_delivery').get().gmail_id,'test-message-id');
  assert.ok((await call('register',{email:alice,password,invite:sent.link.split('=')[1]})).ok);
  assert.equal((await roster()).status,'Activated');
});

test('campaign assets are private until visible and only admin sessions can change them', async t => {
  const {sqlite,call,join}=setup(t);
  const cookie=await join(alice);
  sqlite.prepare("INSERT INTO ops_assets VALUES ('a','event-1','Night Shift','Story','story','https://example.org/story',0)").run();
  let profile=await (await call('me',undefined,{cookie})).json();
  assert.deepEqual(profile.assets,[]);
  assert.equal((await call('access/ops-asset-save',{event:'event-1',event_name:'Night Shift',title:'Story',kind:'story',content:'https://example.org/story',visible:true})).status,401);
  sqlite.prepare("UPDATE ops_assets SET visible=1 WHERE id='a'").run();
  profile=await (await call('me',undefined,{cookie})).json();
  assert.equal(profile.assets.length,1);
  assert.equal(profile.assets[0].title,'Story');
});

test('complimentary tickets stay private, unlock once at 10 sales and queue one alert per increase',async t=>{
  const {call,join,sqlite}=setup(t);
  const cookie=await join(alice);
  const other=await join(bob);
  const words=randomBytes(32).toString('hex');
  sqlite.prepare('INSERT INTO crew_access_sessions VALUES(?,unixepoch()+3600)').run(createHash('sha256').update(words).digest('hex'));
  const adminCookie={cookie:'__Host-crew-access='+words};
  const access=(route,data)=>call('access/'+route,{email:alice,...data},adminCookie);
  const sales={email:alice,event:'night-shift',name:'Night Shift',url:'https://fixr.co/event/night-shift',settled:0};
  const profile=async current=>(await call('me',undefined,{cookie:current})).json();
  const pending=(await profile(cookie)).perk;
  assert.match(pending.starter_code,/^KK-[A-F0-9]{10}$/);
  assert.equal(pending.starter_active,0);
  assert.equal(pending.bonus_code,null);
  assert.equal((await call('me')).status,401);
  assert.equal((await (await access('ticket-perks',{})).json()).starter_code,pending.starter_code);
  assert.ok((await access('ticket-perk-save',{kind:'starter',active:true})).ok);
  const active=(await profile(cookie)).perk;
  assert.equal(active.starter_code,pending.starter_code);
  assert.equal(active.starter_active,1);
  assert.notEqual((await profile(other)).perk.starter_code,pending.starter_code);
  assert.equal((await access('ticket-perk-save',{kind:'bonus',code:'ONE-TICKET',active:true})).status,409);
  assert.ok((await call('admin/sales',{...sales,sold:9,revision:1},{admin:true})).ok);
  assert.equal((await profile(cookie)).perk.unlocked,0);
  assert.ok((await call('admin/sales',{...sales,sold:10,revision:2},{admin:true})).ok);
  assert.equal((await profile(cookie)).perk.unlocked,1);
  assert.ok((await access('ticket-perk-save',{kind:'bonus',code:'ONE-TICKET',active:true})).ok);
  assert.equal((await profile(cookie)).perk.bonus_code,'ONE-TICKET');
  assert.ok((await call('admin/sales',{...sales,sold:10,revision:2},{admin:true})).ok);
  assert.deepEqual(sqlite.prepare('SELECT tickets,milestone FROM crew_sale_alerts ORDER BY id').all().map(r=>[r.tickets,r.milestone]),[[9,0],[1,1]]);
});

test('email recovery keeps accounts private and consumes valid links only once', async t => {
  const {call,join,sqlite,event}=setup(t);
  const originalSession=await join(alice);
  const otherSession=await join(bob);
  event(alice,'night-shift',8,7);
  const messages=[];
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    if (url==='https://oauth2.googleapis.com/token') return Response.json({access_token:'mock'});
    assert.equal(url,'https://www.googleapis.com/gmail/v1/users/me/messages/send');
    const mime=Buffer.from(JSON.parse(options.body).raw,'base64url').toString();
    const body=Buffer.from(mime.split('\r\n\r\n').at(-1).split('\r\n--')[0],'base64').toString();
    messages.push({mime,body});
    return Response.json({id:'gmail-mock'});
  });
  const requestReset=email=>call('password-reset/request',{email});
  const response=await requestReset(alice.toUpperCase());
  assert.equal(response.status,202);
  assert.deepEqual(await response.json(),await (await requestReset('missing@example.org')).json());
  assert.equal((await requestReset(alice)).status,202);
  assert.equal(messages.length,1);
  assert.match(messages[0].mime,/To: alice@example.org/);
  assert.equal(sqlite.prepare("SELECT state FROM crew_health WHERE service='reset'").get().state,'accepted');
  assert.match(messages[0].body,/https:\/\/promoters\.example\/crew\/#reset=/);
  const resetKey=()=>messages.at(-1).body.match(/#reset=([0-9a-f]{64})/)[1];
  const expired=resetKey();
  const stored=sqlite.prepare('SELECT token FROM crew_password_resets').get();
  assert.equal(stored.token,createHash('sha256').update(expired).digest('hex'));
  sqlite.exec("UPDATE crew_password_resets SET expires=unixepoch()-1, issued=unixepoch()-1801");
  const changedPassword='a-new-night-shift-password';
  const complete=(token,pw=changedPassword)=>call('password-reset/complete',{token,password:pw});
  assert.equal((await complete(expired)).status,400);
  assert.equal((await requestReset(alice)).status,202);
  const token=resetKey();
  assert.equal((await complete(token,'short')).status,400);
  const results=await Promise.all([complete(token),complete(token)]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,400]);
  assert.equal((await call('me',undefined,{cookie:originalSession})).status,401);
  assert.equal((await call('me',undefined,{cookie:otherSession})).status,200);
  assert.equal((await call('login',{email:alice,password})).status,401);
  const login=await call('login',{email:alice,password:changedPassword});
  assert.ok(login.ok);
  const recovered=await (await call('me',undefined,{cookie:login.headers.get('set-cookie').split(';')[0]})).json();
  assert.equal(recovered.events[0].sold,8);
  assert.equal(sqlite.prepare('SELECT count(*) AS count FROM crew_password_resets').get().count,0);
  assert.match(messages.at(-1).mime,/Subject: Your Knock Knock promoter password changed/);
});

test('FIXR reports rank tied reps, preserve personal links and apply pending sales on registration', async t => {
  const {call,join,sqlite}=setup(t);
  const cookie=await join(alice);
  sqlite.exec("INSERT INTO crew_events VALUES ('NIGHT_SHIFT','Night Shift')");
  const personal='https://fixr.co/event/night-shift?r=alice';
  sqlite.prepare("INSERT INTO crew_links VALUES(?,?,?,?,?,?)").run(alice,'NIGHT_SHIFT',personal,0,0,0);
  const record=sqlite.prepare("INSERT INTO crew_fixr_reps VALUES('NIGHT_SHIFT',?,?,?,unixepoch())");
  record.run('1',alice,4);
  record.run('2',bob,4);
  record.run('3','other@example.org',0);
  const profile=async cookie=>(await (await call('me',undefined,{cookie})).json()).events[0];
  const first=await profile(cookie);
  assert.equal(first.url,personal);
  assert.equal(first.rep_rank,1);
  assert.equal(first.rep_count,3);
  assert.equal(first.sold,4);
  assert.equal(first.settled,0);
  const second=await profile(await join(bob));
  assert.equal(second.rep_rank,1);
  assert.equal(second.sold,4);
  assert.equal(second.url,null);
  const admin=randomBytes(32).toString('hex');
  sqlite.prepare('INSERT INTO crew_access_sessions VALUES(?,unixepoch()+3600)').run(createHash('sha256').update(admin).digest('hex'));
  const report=rows=>call('access/fixr-report',{rows},{cookie:'__Host-crew-access='+admin});
  assert.equal((await report([[alice,10]])).status,409);
  assert.equal((await report([[alice,10],[bob,1],['other@example.org',0]])).status,200);
  assert.equal((await profile(cookie)).sold,10);
  assert.equal((await profile(await join('other@example.org'))).rep_rank,3);
  assert.equal((await report([[alice,9],[bob,1],['other@example.org',0]])).status,200);
  assert.equal((await profile(cookie)).sold,9);
});

test('cloud report retries a failed download and imports a full report once per day', async t => {
  const {syncFixrDaily}=await import('./fixr-daily.mjs');
  const {sqlite,join}=setup(t);
  await join(alice);
  sqlite.exec("CREATE TABLE delivery(key TEXT PRIMARY KEY,state TEXT,started INTEGER); INSERT INTO crew_events VALUES('NIGHT_SHIFT','Night Shift')");
  const env={DB:localD1(sqlite),FIXR_REP_REPORT_URL:'https://reports.fixr.co/test',FIXR_REP_REPORT_TOKEN:'test'};
  const time=Date.parse('2026-12-25T08:00:00Z');
  let calls=0;
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    calls++;
    assert.equal(options.headers.Authorization,'Bearer test');
    assert.equal(options.redirect,'manual');
    if(calls===1) return new Response('Sign in',{status:403});
    return new Response('Event name,Rep email,Number of tickets sold\nNIGHT SHIFT (KNOCK KNOCK),'+alice+',4',
      {headers:{'Content-Type':'text/csv'}});
  });
  await syncFixrDaily({DB:env.DB},time-300000);
  await syncFixrDaily(env,time-300000);
  assert.equal(calls,0);
  await syncFixrDaily(env,time);
  assert.equal(sqlite.prepare('SELECT count(*) AS n FROM crew_fixr_reps').get().n,0);
  assert.deepEqual(await syncFixrDaily(env,time+300000),{count:1,sold:4});
  await syncFixrDaily(env,time+600000);
  assert.equal(calls,2);
  assert.equal(sqlite.prepare('SELECT count(*) n FROM crew_mail').get().n,2);
  assert.equal(sqlite.prepare('SELECT state FROM crew_sync').get().state,'done');
  assert.equal(sqlite.prepare('SELECT sold FROM crew_links').get().sold,4);
});

test('hosted FIXR browser verifies all rep IDs and the total', async t => {
  const {browserReport}=await import('./fixr-browser.mjs');
  const config={apiKey:'mock',projectId:'project',contextId:'context'};
  const url='https://organiser.fixr.co/accounts/777354212/events/803611345/reps/manage';
  let total=4;
  const calls=[];
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    assert.equal(options.redirect,'manual');
    calls.push(JSON.parse(options.body));
    return Response.json({id:'session',connectUrl:'wss://connect.browserbase.com/session'});
  });
  class BrowserSocket {
    readyState=1;
    page='';
    constructor(){queueMicrotask(()=>this.onopen());}
    close(){this.readyState=3;}
    send(raw){
      const {method,id,sessionId}=JSON.parse(raw);
      if(method==='Page.navigate') this.page=JSON.parse(raw).params.url;
      const result={
        'Target.getTargets':{targetInfos:[{type:'page',targetId:'page'}]},
        'Target.attachToTarget':{sessionId:'tab'},
        'Runtime.evaluate':{result:{value:this.page===url ? [['123',4]] : {count:total,url}}}
      }[method] || {};
      queueMicrotask(()=>this.onmessage({data:JSON.stringify({id,result})}));
    }
  }
  t.mock.property(globalThis,'WebSocket',BrowserSocket);
  const known=[{rep_id:'123',email:alice}];
  const report=await browserReport(config,known);
  assert.deepEqual(report.rows,[[alice,4]]);
  assert.deepEqual(report.repIds,['123']);
  total=3;
  await assert.rejects(browserReport(config,known),/disagree/);
  assert.equal(calls[0].browserSettings.context.id,'context');
  assert.equal(calls[0].browserSettings.recordSession,false);
  assert.equal(calls[1].status,'REQUEST_RELEASE');
});

test('payouts reserve only bonuses, hold unverified transfers and retry encrypted mail',async t=>{
  const {sendCrewMail}=await import('./notifications.mjs');
  const {sqlite,call,join,event,env}=setup(t);
  const cookie=await join(alice);
  event(alice,'show',25,0);
  assert.equal((await call('payout',{...bank,password,amount:300},{cookie})).status,409);
  const request=await (await call('payout',{...bank,password,amount:1000},{cookie})).json();
  const id=request.id;
  assert.ok(id);
  assert.equal((await call('admin/paid',{id},{admin:true})).status,409);
  assert.equal((await call('admin/bank',{id},{admin:true})).status,409);
  const sent=[];
  env.TEAM_EMAIL={send:async mail=>{
    sent.push(mail);
    if(sent.length===1) throw Error('offline');
    return {messageId:'ok'};
  }};
  await sendCrewMail(env);
  sqlite.exec('UPDATE crew_mail SET retry_at=0');
  await Promise.all([sendCrewMail(env),sendCrewMail(env)]);
  assert.equal(sent.length,2);
  assert.match(sent[1].text,/£10.00/);
  const attachment=Buffer.from(sent[1].attachments[0].content,'base64').toString();
  assert.ok(!attachment.includes(bank.account));
  assert.equal(JSON.parse(attachment).encryptedBankDetails,sqlite.prepare('SELECT bank FROM crew_payouts').get().bank);
  sqlite.exec('UPDATE crew_links SET settled=25');
  assert.deepEqual(await (await call('admin/bank',{id},{admin:true})).json(),bank);
  assert.ok((await call('admin/paid',{id},{admin:true})).ok);
  assert.ok((await call('admin/paid',{id},{admin:true})).ok);
  assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM crew_payments').get().n,1);
  assert.equal(sqlite.prepare('SELECT bank FROM crew_payouts').get().bank,null);
});

test('missed daily run and failed mail trigger a single watchdog notice',async t=>{
  const {default:monitor}=await import('./fixr-watchdog.mjs');
  const {sqlite,env}=setup(t);
  sqlite.exec(`CREATE TABLE delivery(key TEXT PRIMARY KEY,state TEXT,started INTEGER);
    CREATE TABLE board_exports(kind TEXT,retry_after INTEGER)`);
  const event={scheduledTime:Date.parse('2026-12-25T08:30:00Z')};
  const mails=[];
  env.TEAM_EMAIL={send:async msg=>{mails.push(msg);return {messageId:'ok'};}};
  await monitor.scheduled(event,env);
  await monitor.scheduled(event,env);
  assert.equal(mails.length,1);
  assert.match(mails[0].text,/missing/);
  sqlite.exec(`INSERT INTO crew_sync(day,attempts,started,state) VALUES('2026-12-25',1,0,'done')`);
  await monitor.scheduled(event,env);
  assert.equal(mails.length,1);
  sqlite.exec(`INSERT INTO crew_mail(id,subject,body,attempts) VALUES('test','test','test',1)`);
  await monitor.scheduled(event,env);
  assert.equal(mails.length,2);
  assert.match(mails[1].text,/unconfirmed emails/);
});

test('an unpaid request can be cancelled on refund and the corrected balance can be requested once',async t=>{
  const {sqlite,call,join,event}=setup(t);
  const cookie=await join(alice);
  event(alice,'show',25,0);
  const {id}=await (await call('payout',{...bank,password,amount:1000},{cookie})).json();
  sqlite.exec('UPDATE crew_links SET sold=24,settled=24');
  assert.equal((await call('admin/paid',{id},{admin:true})).status,409);
  const admin='__Host-crew-access='+randomBytes(32).toString('hex');
  sqlite.prepare('INSERT INTO crew_access_sessions VALUES(?,unixepoch()+3600)').run(createHash('sha256').update(admin.split('=')[1]).digest('hex'));
  assert.ok((await call('access/cancel',{id},{cookie:admin})).ok);
  assert.equal((await call('access/cancel',{id},{cookie:admin})).status,409);
  const data=await (await call('me',undefined,{cookie})).json();
  assert.equal(data.available,300);
  assert.equal(data.payouts[0].status,'cancelled');
  assert.equal(sqlite.prepare('SELECT bank FROM crew_payouts').get().bank,null);
  assert.equal((await call('payout',{...bank,password,amount:300},{cookie})).status,201);
});

test('sheet corrections follow a matched rep, reject stale edits and survive unchanged reports',async t=>{
  const {sqlite,call,join}=setup(t);
  const cookie=await join(alice);
  const admin=randomBytes(32).toString('hex');
  sqlite.prepare('INSERT INTO crew_access_sessions VALUES(?,unixepoch()+3600)').run(createHash('sha256').update(admin).digest('hex'));
  const access={cookie:'__Host-crew-access='+admin};
  sqlite.exec("INSERT INTO crew_events VALUES ('NIGHT_SHIFT','Night Shift')");
  sqlite.prepare("INSERT INTO crew_fixr_reps VALUES('NIGHT_SHIFT','1',?,4,unixepoch())").run(alice);
  const row={email:alice,id:'1',source:4,revision:1,sold:10,reason:'Verified tickets'};
  const apply=()=>call('access/sheet-corrections',{rows:[row]},access);
  assert.equal((await call('access/sheet-corrections',{rows:[row]},{cookie})).status,401);
  assert.equal((await apply()).status,200);
  assert.equal((await apply()).status,409);
  const profile=async()=>(await (await call('me',undefined,{cookie})).json());
  assert.equal((await profile()).available,300);
  assert.equal((await profile()).events[0].corrected,1);
  await call('access/fixr-report',{rows:[[alice,4]]},access);
  assert.equal((await profile()).events[0].sold,10);
  await call('access/fixr-report',{rows:[[alice,5]]},access);
  assert.equal((await profile()).events[0].sold,5);
  assert.equal((await profile()).available,0);
  assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM crew_mail WHERE id LIKE ?').get('expire-%').n,1);
});

test('connections require admin access and distinguish matched sales from missing records',async t=>{
  const {sqlite,call,join}=setup(t);
  const cookie=await join(alice);
  await join(bob);
  sqlite.exec(`CREATE TABLE IF NOT EXISTS delivery(key TEXT,state TEXT,started INTEGER);
    CREATE TABLE IF NOT EXISTS entries(id INTEGER);
    CREATE TABLE IF NOT EXISTS board_exports(kind TEXT,source TEXT,state TEXT,retry_after INTEGER);
    CREATE TABLE IF NOT EXISTS crew_help_delivery(id TEXT,gmail_id TEXT);
    INSERT INTO crew_events VALUES('NIGHT_SHIFT','Night Shift')`);
  sqlite.prepare("INSERT INTO crew_fixr_reps VALUES('NIGHT_SHIFT','1',?,10,unixepoch())").run(alice);
  assert.equal((await call('access/connections',{},{cookie})).status,401);
  const admin=randomBytes(32).toString('hex');
  sqlite.prepare('INSERT INTO crew_access_sessions VALUES(?,unixepoch()+3600)').run(createHash('sha256').update(admin).digest('hex'));
  const data=await (await call('access/connections',{},{cookie:'__Host-crew-access='+admin})).json();
  assert.equal(data.people[0].tier,'First round');
  assert.equal(data.people[0].dashboard,10);
  assert.equal(data.people[1].fixr,null);
  assert.equal(data.boards,false);
});

test('a new promoter receives one starter reservation and one provisioning job',async t=>{
  const {sqlite,join}=setup(t);
  await join(alice);
  assert.equal(sqlite.prepare('SELECT count(*) n FROM crew_starter_queue WHERE email=?').get(alice).n,1);
  assert.equal(sqlite.prepare('SELECT count(*) n FROM crew_ticket_perks WHERE email=?').get(alice).n,1);
});

import {londonTime,period,sendMissionReminders} from './engagement.mjs';

async function missionSetup(t){
  const app=setup(t,false);
  const {sqlite,join,event,call}=app;
  const migrate=()=>sqlite.exec(readFileSync(new URL('./crew-engagement.sql',import.meta.url),'utf8'));
  const a=await join(alice);
  event(alice,'NIGHT_SHIFT',0,0);
  migrate();
  migrate();
  const b=await join(bob);
  event(bob,'other',0,0);
  const session=randomBytes(32).toString('hex');
  sqlite.prepare('INSERT INTO crew_access_sessions VALUES(?,unixepoch()+3600)').run(createHash('sha256').update(session).digest('hex'));
  const admin={cookie:'__Host-crew-access='+session};
  const request=(body={},cookie=a)=>call('missions',body,{cookie});
  const manage=body=>call('access/missions',body,admin);
  const read=async(body,cookie)=>{
    const res=await request(body,cookie);
    assert.ok(res.ok,await res.clone().text());
    return res.json();
  };
  const task=(state,id)=>{const {scope,period,revision}=state.tasks.find(m=>m.id===id);
    return {action:'complete',id,scope,period,revision,done:true};};
  const score=(email=alice,event=null)=>sqlite.prepare('SELECT coalesce(sum(delta),0) n FROM engagement_ledger WHERE email=? AND (? IS NULL OR event=?)').get(email,event,event).n;
  return {...app,a,b,admin,request,read,manage,task,score};
}
test('engagement is private, reversible and independent of sales and commissions',async t=>{
  const {a,b,read,request,task,call,sqlite,score}=await missionSetup(t);
  const start=await read();
  assert.equal(score(),25);
  assert.ok(!Object.hasOwn(start,'lifetime')&&!Object.hasOwn(start,'leaderboard')&&!Object.hasOwn(start,'badges'));
  assert.ok(!Object.hasOwn(start.training,'xp')&&start.tasks.every(m=>!Object.hasOwn(m,'xp')));
  assert.equal(start.tasks.length,11);
  assert.equal(start.sales.faq[0][1],'Friday, 12 February 2027');
  assert.ok(start.sales.cards[6].response.includes('https://fixr.co/NIGHT_SHIFT'));
  assert.equal((await request({event:'other'})).status,403);
  assert.equal((await call('access/missions',{}, {cookie:a})).status,401);
  const before=sqlite.prepare('SELECT * FROM crew_balance').all();
  const action=task(start,'story');
  const attempts=await Promise.all([request(action),request(action)]);
  assert.deepEqual(attempts.map(r=>r.status).sort(),[200,409]);
  assert.equal(score(alice,'NIGHT_SHIFT'),50);
  assert.equal(score(bob),25);
  assert.equal((await request(task(start,'profile'))).status,403);
  const undo=task(await read(),'story');
  await read({...undo,done:false});
  assert.equal(score(),25);
  assert.equal((await request(action)).status,409);
  await read(task(await read(),'story'));
  assert.equal(score(),75);
  const login=await call('login',{email:alice,password});
  assert.equal((await read({},login.headers.get('set-cookie').split(';')[0])).tasks.find(m=>m.id==='story').status,'approved');
  assert.deepEqual(sqlite.prepare('SELECT * FROM crew_balance').all(),before);
  sqlite.prepare("UPDATE crew_links SET url='https://organiser.fixr.co/reps/1' WHERE user=?").run(alice);
  const missing=await read();
  assert.equal(missing.link,'');
  assert.equal(missing.sales.cards[6].response,'');
});
test('quiz validates each answer, awards once and uses the assigned event playbook',async t=>{
  const {read,request,manage,b,score}=await missionSetup(t);
  const base={event:'NIGHT_SHIFT'};
  const quiz={...base,action:'answer',question:0,answer:1};
  assert.equal((await request(quiz)).status,400);
  for(const step of [2,3])await read({...base,action:'advance',step});
  assert.equal((await read({...quiz,answer:0})).feedback.correct,false);
  for(const [question,answer] of [1,2,0].entries())await read({...quiz,question,answer});
  await read(quiz);
  assert.equal(score(),75);
  assert.equal((await read({},b)).training.answers,0);
  const result=await manage({action:'content',event:'NIGHT_SHIFT',reason:'Update venue',content:{
    date:'2027-02-12',pitch:'Come to {{venue_name}}',faq:{Venue:'The Baron'},cards:[]}});
  assert.ok(result.ok);
  assert.equal((await read()).sales.pitch,'Come to The Baron');
  assert.notEqual((await read({},b)).sales.pitch,'Come to The Baron');
});
test('evidence is private and reviewed once, with audited reversals',async t=>{
  const {read,request,manage,task,sqlite,score}=await missionSetup(t);
  const proof={...task(await read(),'activate'),url:'https://example.org/proof',notes:'My rep account'};
  assert.equal((await request({...proof,image:'data:image/png;base64,AA=='})).status,400);
  assert.equal((await read(proof)).tasks.find(m=>m.id==='activate').status,'pending');
  const pending=(await (await manage({})).json()).history[0];
  assert.equal((await (await manage({action:'pending',email:alice})).json()).pending.length,1);
  assert.equal((await (await manage({action:'pending',email:bob})).json()).pending.length,0);
  const review={id:pending.id,revision:pending.revision};
  assert.equal((await request({action:'evidence',...review})).status,400);
  assert.equal((await (await manage({action:'evidence',...review})).json()).notes,proof.notes);
  assert.equal((await manage({action:'approve',...review})).status,400);
  const approval={action:'approve',...review,reason:'Confirmed'};
  assert.ok((await manage(approval)).ok);
  assert.equal((await manage(approval)).status,409);
  assert.equal(score(),75);
  assert.ok((await manage({...approval,action:'reopen',revision:2})).ok);
  assert.equal(score(),25);
  assert.ok(sqlite.prepare('SELECT count(*) n FROM mission_audit').get().n>=2);
});
test('assigned missions, archived history, London recurrence and FIXR revisions',async t=>{
  const {read,manage,task,sqlite,request,b,call,admin,score}=await missionSetup(t);
  const mission={title:'Story challenge',category:'Social Media',xp:17,frequency:'daily',mode:'self',event:'NIGHT_SHIFT',
    assigned:[alice],status:'published',reason:'Campaign'};
  assert.ok((await manage({action:'save',...mission})).ok);
  const id=(await read()).tasks.find(m=>m.title===mission.title).id;
  assert.ok(!(await read({},b)).tasks.some(m=>m.id===id));
  const action=task(await read(),id);
  assert.ok((await request(action)).ok);
  assert.ok((await manage({action:'save',...mission,id,status:'archived',xp:55})).ok);
  assert.equal(score(alice,'NIGHT_SHIFT'),17);
  assert.equal((await request(action)).status,403);
  assert.equal(period('daily',Date.parse('2027-06-01T23:00Z')/1000),'2027-06-02');
  assert.equal(period('weekly',Date.parse('2027-10-31T23:30Z')/1000),'2027-10-25');
  assert.throws(()=>londonTime('2027-03-28T01:30'));
  assert.equal(londonTime('2027-06-01T10:00'),Date.parse('2027-06-01T09:00Z')/1000);
  sqlite.prepare("UPDATE crew_links SET revision=0 WHERE user=?").run(alice);
  for(const sold of [1,1,0,2]){
    const result=await call('access/fixr-report',{rows:[[alice,sold]]},admin);
    assert.ok(result.ok,await result.clone().text());
    assert.equal(score(alice,'NIGHT_SHIFT'),17+(sold?100:0));
  }
  assert.equal(sqlite.prepare("SELECT count(*) n FROM engagement_ledger WHERE reason LIKE 'Generate%'").get().n,3);
});

test('admin awards are idempotent, event scoped and reversible, with private rankings',async t=>{
  const {manage,read,sqlite,request,score}=await missionSetup(t);
  const award={action:'award',id:'award-1',email:alice,event:'NIGHT_SHIFT',xp:30,reason:'Helped with setup'};
  assert.ok((await manage(award)).ok);
  assert.equal((await manage(award)).status,409);
  const ledger=(await (await manage({email:alice})).json()).ledger;
  const reverse={action:'reverse',id:ledger[0].id,reason:'Correction'};
  assert.equal(score(alice,'NIGHT_SHIFT'),30);
  assert.ok((await manage(reverse)).ok);
  assert.equal((await manage(reverse)).status,409);
  assert.equal(score(alice,'NIGHT_SHIFT'),0);
  assert.equal((await manage({...award,id:'award-2',event:'other'})).status,400);
  assert.equal((await read()).leaderboard,undefined);
  assert.ok((await manage({action:'settings',reason:'Enable event rankings',board:'event',badges:[]})).ok);
  assert.equal((await read()).leaderboard,undefined);
  assert.equal(sqlite.prepare("SELECT count(*) n FROM mission_audit WHERE action='award'").get().n,1);
  assert.equal((await request({action:'award',xp:99})).status,400);
});
test('scheduled releases, recurring caps and digest deduplication use London time',async t=>{
  const {read,request,manage,task,env,score}=await missionSetup(t);
  const base={title:'Daily share',category:'Social Media',xp:9,frequency:'daily',mode:'self',event:'NIGHT_SHIFT',
    assigned:[alice],status:'published',reason:'Campaign',cap:1};
  assert.ok((await manage({...base,action:'save',starts:'2099-01-01T12:00'})).ok);
  const future=(await read()).tasks.find(m=>m.title===base.title);
  assert.equal(future.status,'upcoming');
  assert.equal((await request(task(await read(),future.id))).status,409);
  assert.ok((await manage({...base,action:'save',id:future.id})).ok);
  assert.ok((await request(task(await read(),future.id))).ok);
  assert.equal(score(alice,'NIGHT_SHIFT'),9);
  await read({action:'reminders',value:'daily'});
  env.RESEND_API_KEY='local-test';
  const sent=[];
  t.mock.method(globalThis,'fetch',async (url,opts)=>{
    sent.push(JSON.parse(opts.body));
    return Response.json({id:'test'});
  });
  const time=Date.parse('2027-06-01T09:00Z');
  await sendMissionReminders(env,time);
  await sendMissionReminders(env,time);
  assert.equal(sent.length,1);
  assert.deepEqual(sent[0].to,[alice]);
  assert.doesNotMatch(sent[0].text,/\bXP\b|achievement|score/i);
  await read({action:'reminders',value:'off'});
  await sendMissionReminders(env,time+86400000);
  assert.equal(sent.length,1);
});

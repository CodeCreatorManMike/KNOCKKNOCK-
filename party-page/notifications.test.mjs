import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {localD1} from './local-d1.mjs';
import {sendSupportNotifications, sendCrewInvite, sendCrewPasswordEmail, promoterEmailEnabled} from './notifications.mjs';

test('support email retries failed sends and records a single receipt', async t => {
  const sqlite = new DatabaseSync(':memory:');
  for (const file of ['crew.sql','crew-help-delivery.sql'])
    sqlite.exec(readFileSync(new URL(file,import.meta.url),'utf8'));
  sqlite.prepare('INSERT INTO crew_help(id,email,topic,message,created) VALUES (?,?,?,?,?)')
    .run('support-id','rep@example.invalid','Ticket sales','Private support message','2026-12-19');
  const receipt = () => sqlite.prepare('SELECT gmail_id FROM crew_help_delivery').get()?.gmail_id;
  let sends = 0;
  t.mock.method(globalThis,'fetch',async () => assert.fail('Team email must never request a Gmail token'));
  const env = {DB:localD1(sqlite),TEAM_EMAIL:{async send(message) {
    sends++;
    assert.equal(message.to,'knockknockox@gmail.com');
    assert.equal(message.from.email,'notifications@notify.knockknockox.com');
    assert.match(message.text,/board=promoter-support/);
    assert.doesNotMatch(message.text,/Private support message/);
    if (sends===1) throw new Error('Temporary mail error');
    return {messageId:'cloudflare-receipt'};
  }}};
  await Promise.all([sendSupportNotifications(env),sendSupportNotifications(env)]);
  assert.equal(receipt(),null);
  assert.equal(sends,1);
  await sendSupportNotifications(env);
  assert.equal(sends,1);
  sqlite.exec('UPDATE crew_help_delivery SET retry_at=0');
  await sendSupportNotifications(env);
  await sendSupportNotifications(env);
  assert.equal(receipt(),'cloudflare-receipt');
  assert.equal(sends,2);
});


test('promoter mail uses the authenticated Resend sender without Gmail', async t => {
  const env = {TEAM_EMAIL:{},RESEND_API_KEY:'provider-test-key'};
  const sent = [];
  assert.equal(promoterEmailEnabled({TEAM_EMAIL:{}}),false);
  assert.equal(promoterEmailEnabled(env),true);
  t.mock.method(globalThis,'fetch',async (url,options) => {
    assert.equal(url,'https://api.resend.com/emails');
    assert.equal(options.headers.Authorization,'Bearer provider-test-key');
    sent.push(JSON.parse(options.body));
    return Response.json({id:'resend-receipt'});
  });
  const email='rep@example.invalid';
  const reset='https://knockknockox.com/crew/#reset=test';
  assert.equal(await sendCrewPasswordEmail(env,email,reset),'resend-receipt');
  await sendCrewPasswordEmail(env,email);
  await sendCrewInvite(env,email,'https://knockknockox.com/crew/#invite=test');
  assert.deepEqual(sent.map(message=>message.to),[[email],[email],[email]]);
  assert.ok(sent.every(message=>message.from.endsWith('@accounts.knockknockox.com>')));
  assert.ok(sent[0].text.includes(reset));
  assert.match(sent[1].subject,/password changed/);
  assert.match(sent[2].html,/Activate my dashboard/);
});

test('Resend takes priority for team alerts and encrypted attachments',async t=>{
  const {teamMailer}=await import('./notifications.mjs');
  const env={RESEND_API_KEY:'test',TEAM_EMAIL:{send:()=>assert.fail('Unexpected fallback')}};
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    assert.equal(url,'https://api.resend.com/emails');
    assert.equal(options.headers['Idempotency-Key'],'request-test');
    const payload=JSON.parse(options.body);
    assert.deepEqual(payload.to,['knockknockox@gmail.com']);
    assert.equal(Buffer.from(payload.attachments[0].content,'base64').toString(),'encrypted');
    return Response.json({id:'accepted'});
  });
  const send=await teamMailer(env);
  assert.equal((await send('Test','Test','encrypted','request-test')).id,'accepted');
});

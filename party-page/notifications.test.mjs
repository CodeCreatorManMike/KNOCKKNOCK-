import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {localD1} from './local-d1.mjs';
import {sendSupportNotifications} from './notifications.mjs';

test('support email retries failed sends and records a single receipt', async t => {
  const sqlite = new DatabaseSync(':memory:');
  for (const file of ['crew.sql','crew-help-delivery.sql'])
    sqlite.exec(readFileSync(new URL(file,import.meta.url),'utf8'));
  sqlite.prepare('INSERT INTO crew_help(id,email,topic,message,created) VALUES (?,?,?,?,?)')
    .run('support-id','rep@example.invalid','Ticket sales','Private support message','2026-12-19');
  const env = {DB:localD1(sqlite)};
  const receipt = () => sqlite.prepare('SELECT gmail_id FROM crew_help_delivery').get()?.gmail_id;
  let sends = 0;
  t.mock.method(globalThis,'fetch',async (url, options) => {
    if (url === 'https://oauth2.googleapis.com/token') return Response.json({access_token:'test-token'});
    assert.equal(url,'https://www.googleapis.com/gmail/v1/users/me/messages/send');
    sends++;
    const mime = Buffer.from(JSON.parse(options.body).raw,'base64url').toString();
    assert.match(mime,/To: knockknockox@gmail.com/);
    const encoded = mime.split('\r\n\r\n').at(-1).split('\r\n--')[0];
    const body = Buffer.from(encoded,'base64').toString();
    assert.match(body,/board=promoter-support/);
    assert.doesNotMatch(body,/Private support message/);
    return sends === 1 ? new Response(null,{status:503}) : Response.json({id:'gmail-receipt'});
  });
  await Promise.all([sendSupportNotifications(env),sendSupportNotifications(env)]);
  assert.equal(receipt(),null);
  assert.equal(sends,1);
  await sendSupportNotifications(env);
  assert.equal(sends,1);
  sqlite.exec('UPDATE crew_help_delivery SET retry_at=0');
  await sendSupportNotifications(env);
  await sendSupportNotifications(env);
  assert.equal(receipt(),'gmail-receipt');
  assert.equal(sends,2);
});

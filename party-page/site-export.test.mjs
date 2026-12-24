import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {localD1} from './local-d1.mjs';
import {syncBoards} from './site-export.mjs';

test('exports every form, reconciles imports and retries without sending bank details',async()=>{
  const sqlite = new DatabaseSync(':memory:');
  for (const file of ['crew.sql','crew-rewards.sql','crew-operations.sql','site-export.sql'])
    sqlite.exec(readFileSync(new URL(file,import.meta.url),'utf8'));
  for (const kind of ['djs','newsletter','survey','promoters','venues'])
    sqlite.prepare('INSERT INTO entries(kind,received,details) VALUES(?,?,?)').run(kind,'2026-12-18',JSON.stringify({email:'test@example.invalid',name:'Example'}));
  sqlite.exec("INSERT INTO monday_sync(entry_id,item) VALUES(1,'imported-dj')");
  sqlite.exec("INSERT INTO crew_payouts(id,user,amount,status,created,bank) VALUES('p1','p@example.invalid',150,'pending','2026-12-18','sensitive')");
  const env = {DB:localD1(sqlite)};
  const seen = [];
  const send = async (kind,data)=>{
    seen.push({kind,data});
    assert.ok(!JSON.stringify(data).includes('sensitive'));
    if(data.id === '2' && seen.length===2) throw Error('temporary failure');
    return data.legacy || data.id;
  };
  assert.equal(await syncBoards(env,null,{send}),5);
  assert.equal(seen[0].data.legacy,'imported-dj');
  assert.equal(new Set(seen.map(v=>v.data.board + ":" + v.data.group)).size,6);
  assert.equal(await syncBoards(env,null,{send}),0);
  sqlite.exec("UPDATE board_exports SET retry_after=0; UPDATE crew_payouts SET status='paid'");
  assert.equal(await syncBoards(env,null,{send}),2);
  assert.equal(seen.at(-1).data.values.amount,1.5);
  assert.equal(seen.at(-1).data.group,'paid');
  assert.equal(await syncBoards(env,null,{send}),0);
});

test('exports promoter support messages and updates their resolved status', async () => {
  const sqlite = new DatabaseSync(':memory:');
  for (const file of ['crew.sql','crew-rewards.sql','crew-operations.sql','site-export.sql'])
    sqlite.exec(readFileSync(new URL(file,import.meta.url),'utf8'));
  const id = '148437f1-4eee-4887-8e3b-901c94dc56be';
  sqlite.prepare('INSERT INTO crew_help(id,email,topic,message,created) VALUES (?,?,?,?,?)')
    .run(id,'support@example.invalid','Ticket sales','Example request','2026-12-18');
  const env = {DB:localD1(sqlite)};
  const exported = [];
  const send = async (kind,payload) => { exported.push({kind,payload}); return payload.id; };
  assert.equal(await syncBoards(env,null,{send}),1);
  assert.equal(exported[0].payload.board,'promoter-support');
  assert.deepEqual(exported[0].payload.values,{
    email:'support@example.invalid',message:'Example request',received:'2026-12-18',reference:id
  });
  assert.equal(await syncBoards(env,null,{send}),0);
  sqlite.exec('UPDATE crew_help SET resolved=1');
  assert.equal(await syncBoards(env,null,{send}),1);
  assert.equal(exported[1].payload.group,'resolved');
});

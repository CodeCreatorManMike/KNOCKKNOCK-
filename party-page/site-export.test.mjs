import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {localD1} from './local-d1.mjs';
import {syncBoards} from './site-export.mjs';

test('exports every form, reconciles imports and retries without sending bank details',async()=>{
  const sqlite = new DatabaseSync(':memory:');
  for (const file of ['crew.sql','crew-operations.sql','site-export.sql'])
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

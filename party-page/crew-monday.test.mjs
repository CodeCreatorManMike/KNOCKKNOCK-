import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { syncCrewPayouts } from './crew-monday.mjs';

test('provisions a private queue, recovers a lost create response and mirrors manual settlement', async t => {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  const db = {
    prepare(query) {
      const statement = sql.prepare(query);
      let args = [];
      return {
        bind(...values) { args = values; return this; },
        first() { return statement.get(...args); },
        all() { return {results:statement.all(...args)}; },
        run() { return {meta:statement.run(...args)}; }
      };
    }
  };
  sql.exec(`CREATE TABLE crew_payouts(id TEXT PRIMARY KEY,user TEXT,amount INTEGER,status TEXT,
      created TEXT,bank TEXT,monday_id TEXT);
    INSERT INTO crew_payouts VALUES('ref-id','a@example.test',1375,'pending','2026-12-04T00:00:00Z','bank-secret',NULL)`);
  const run = () => syncCrewPayouts({DB:db,MONDAY_API_TOKEN:'test'});
  let created = 0, groups = 0, columns = 0, moves = 0, boards = 0;
  t.mock.method(console, 'error', () => {});
  t.mock.method(globalThis, 'fetch', async (_url, request) => {
    assert.ok(!request.body.includes('bank-secret'));
    const {query, variables} = JSON.parse(request.body);
    let data;
    if (query.includes('boards(board_kind')) data = {boards:[]};
    else if (query.includes('create_board(')) {
      assert.match(query, /board_kind:private/);
      boards++;
      data = {create_board:{id:'board-id'}};
    } else if (query.includes('boards(ids:')) data = {boards:[{board_kind:'private', groups:[],columns:[]}]};
    else if (query.includes('create_group(')) {
      groups++;
      data = {create_group:{id:variables.title}};
    } else if (query.includes('create_column(')) {
      columns++;
      data = {create_column:{id:variables.title}};
    } else if (query.includes('items_page_by_column_values')) {
      data = {items_page_by_column_values:{items:created ? [{id:'item-id'}] : []}};
    } else if (query.includes('create_item(')) {
      created++;
      assert.equal(variables.group, 'Awaiting payment');
      assert.equal(JSON.parse(variables.values)['Amount (GBP)'], '13.75');
      throw new Error('Connection lost after item creation');
    } else if (query.includes('move_item_to_group')) {
      moves++;
      assert.deepEqual(variables, {item:'item-id', group:'Paid'});
      data = {move_item_to_group:{id:'item-id'}};
    } else assert.fail('Unexpected operation');
    return Response.json({data});
  });
  await run();
  sql.exec('UPDATE crew_monday_queue SET retry_after=0');
  await run();
  assert.equal(sql.prepare('SELECT monday_id FROM crew_payouts').get().monday_id, 'item-id');
  sql.exec("UPDATE crew_payouts SET status='paid'");
  await run();
  await run();
  assert.equal(sql.prepare('SELECT synced FROM crew_monday_queue').get().synced, 'paid');
  assert.deepEqual([boards,groups,columns,created,moves], [1,2,3,1,1]);
});

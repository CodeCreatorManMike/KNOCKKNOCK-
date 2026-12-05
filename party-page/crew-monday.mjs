// The payout ledger is authoritative. Finance records a completed transfer there;
// monday mirrors the queue and never receives bank details.
const boardName = 'KNOCK KNOCK · Promoter payouts';
const groupNames = { pending: 'Awaiting payment', paid: 'Paid' };
const columnNames = { reference: 'Payout reference', amount: 'Amount (GBP)', requested: 'Requested' };

async function monday(token, query, variables, key) {
  const headers = { Authorization: token, 'Content-Type': 'application/json' };
  if (key) headers['Idempotency-Key'] = key;
  const response = await fetch('https://api.monday.com/v2', {
    method: 'POST', headers, body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error('monday HTTP ' + response.status);
  const result = await response.json();
  if (!result.data || result.errors?.length) {
    throw new Error('monday API ' + (result.errors?.[0]?.extensions?.code || 'error'));
  }
  return result.data;
}

async function findOrCreateBoard(token, installation) {
  // A marker in the board description survives a successful mutation whose
  // response was lost, even after monday's idempotency cache has expired.
  const description = 'Manual promoter transfers. Ledger reference ' + installation;
  for (let page = 1; ; page++) {
    const { boards } = await monday(token, `query($page:Int!) {
      boards(board_kind:private,limit:100,page:$page) { id description }
    }`, { page });
    const existing = boards.find(board => board.description === description);
    if (existing) return existing.id;
    if (boards.length < 100) break;
  }
  const data = await monday(token, `mutation($name:String!,$description:String!) {
    create_board(board_name:$name,board_kind:private,description:$description,empty:true) { id }
  }`, { name: boardName, description }, installation);
  return data.create_board.id;
}

async function ensureBoard(db, token) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS crew_monday_board (
    singleton INTEGER PRIMARY KEY CHECK(singleton=1), installation TEXT NOT NULL,
    board TEXT, config TEXT, leased_until INTEGER NOT NULL DEFAULT 0)`).run();
  await db.prepare('INSERT OR IGNORE INTO crew_monday_board(singleton,installation) VALUES(1,?)')
    .bind(crypto.randomUUID()).run();
  const state = await db.prepare('SELECT * FROM crew_monday_board WHERE singleton=1').first();
  if (state.config) return JSON.parse(state.config);
  const lease = await db.prepare(`UPDATE crew_monday_board SET leased_until=unixepoch()+300
    WHERE singleton=1 AND config IS NULL AND leased_until<=unixepoch()`).run();
  if (!lease.meta.changes) return null;
  const board = state.board || await findOrCreateBoard(token, state.installation);
  await db.prepare('UPDATE crew_monday_board SET board=? WHERE singleton=1').bind(board).run();
  const result = await monday(token, `query($board:ID!) {
    boards(ids:[$board]) { board_kind groups { id title } columns { id title type } }
  }`, { board });
  const info = result.boards[0];
  if (info?.board_kind !== 'private') throw new Error('Private payout board unavailable');
  const config = { board, groups: {}, columns: {} };
  for (const [status, title] of Object.entries(groupNames)) {
    const existing = info.groups.find(group => group.title === title);
    config.groups[status] = existing?.id || (await monday(token, `mutation($board:ID!,$title:String!) {
      create_group(board_id:$board,group_name:$title) { id }
    }`, { board, title }, state.installation + '-group-' + status)).create_group.id;
  }
  for (const [field, title] of Object.entries(columnNames)) {
    const type = {reference:'text', amount:'numbers', requested:'date'}[field];
    const existing = info.columns.find(column => column.title === title && column.type === type);
    config.columns[field] = existing?.id || (await monday(token, `mutation($board:ID!,$title:String!,$type:ColumnType!) {
      create_column(board_id:$board,title:$title,column_type:$type) { id }
    }`, { board, title, type }, state.installation + '-column-' + field)).create_column.id;
  }
  await db.prepare('UPDATE crew_monday_board SET config=?,leased_until=0 WHERE singleton=1')
    .bind(JSON.stringify(config)).run();
  return config;
}

async function syncRow(db, token, config, payout) {
  const { board, groups, columns } = config;
  let item = payout.monday_id;
  if (!item) {
    const data = await monday(token, `query($board:ID!,$columns:[ItemsPageByColumnValuesQuery!]!) {
      items_page_by_column_values(board_id:$board,columns:$columns,limit:1) { items { id } }
    }`, { board, columns:[{column_id:columns.reference, column_values:[payout.id]}] });
    item = data.items_page_by_column_values.items[0]?.id;
    if (!item) {
      const values = {
        [columns.reference]: payout.id,
        [columns.amount]: (payout.amount / 100).toFixed(2),
        [columns.requested]: {date:payout.created.slice(0,10)}
      };
      const created = await monday(token, `mutation($board:ID!,$group:String!,$name:String!,$values:JSON!) {
        create_item(board_id:$board,group_id:$group,item_name:$name,column_values:$values) { id }
      }`, { board, group:groups[payout.status], name:payout.user, values:JSON.stringify(values) },
      'crew-' + board + '-' + payout.id);
      item = created.create_item.id;
    }
    await db.prepare('UPDATE crew_payouts SET monday_id=? WHERE id=?').bind(item, payout.id).run();
  }
  if (payout.status === 'paid') {
    await monday(token, `mutation($item:ID!,$group:String!) {
      move_item_to_group(item_id:$item,group_id:$group) { id }
    }`, { item, group:groups.paid }, 'crew-' + board + '-' + payout.id + '-paid');
  }
  await db.prepare('UPDATE crew_monday_queue SET synced=?,retry_after=0 WHERE payout=?')
    .bind(payout.status, payout.id).run();
}

export async function syncCrewPayouts(env) {
  const db = env.DB;
  const token = env.MONDAY_API_TOKEN;
  if (!token || !db) return;
  // The portal creates its ledger lazily.
  if (!await db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='crew_payouts'").first()) return;
  await db.prepare(`CREATE TABLE IF NOT EXISTS crew_monday_queue (
    payout TEXT PRIMARY KEY, synced TEXT, retry_after INTEGER NOT NULL DEFAULT 0)`).run();
  const { results } = await db.prepare(`SELECT p.id,p.user,p.amount,p.status,p.created,p.monday_id
    FROM crew_payouts p LEFT JOIN crew_monday_queue q ON q.payout=p.id
    WHERE p.status IN ('pending','paid') AND (q.synced IS NULL OR q.synced <> p.status)
    AND coalesce(q.retry_after,0)<=unixepoch() ORDER BY p.created,p.id LIMIT 3`).all();
  if (!results.length) return;
  const config = await ensureBoard(db, token);
  if (!config) return;
  for (const payout of results) {
    const lease = await db.prepare(`INSERT INTO crew_monday_queue(payout,retry_after) VALUES(?,unixepoch()+180)
      ON CONFLICT(payout) DO UPDATE SET retry_after=unixepoch()+180
      WHERE retry_after<=unixepoch() AND (synced IS NULL OR synced<>?)`)
      .bind(payout.id, payout.status).run();
    if (!lease.meta.changes) continue;
    try {
      await syncRow(db, token, config, payout);
    } catch (error) {
      console.error('Payout queue sync failed', payout.id, error.message);
      await db.prepare('UPDATE crew_monday_queue SET retry_after=unixepoch()+300 WHERE payout=?')
        .bind(payout.id).run();
    }
  }
}

import board from './monday-board.json' with {type:'json'};

async function monday(token, query, variables, key) {
  const headers = {Authorization:token, 'Content-Type':'application/json'};
  if (key) headers['Idempotency-Key'] = key;
  const response = await fetch('https://api.monday.com/v2', {
    method:'POST', headers, body:JSON.stringify({query, variables}), signal:AbortSignal.timeout(20000)
  });
  if (!response.ok) throw new Error('monday HTTP ' + response.status);
  const result = await response.json();
  if (result.errors?.length) throw new Error('monday API ' + (result.errors[0].extensions?.code || 'error'));
  return result.data;
}

function itemDetails(row) {
  const data = JSON.parse(row.details);
  const c = board.columns;
  const values = {
    [c.source]: String(row.id), [c.received]:{date:row.received.slice(0,10)},
    [c.details]:{text:Object.entries(data).map(([key,value]) => key + ': ' + (Array.isArray(value) ? value.join(', ') : value)).join('\n')}
  };
  for (const [key,value] of Object.entries(data)) {
    if (value && c[key] && !['email','mobile','date'].includes(key))
      values[c[key]] = Array.isArray(value) ? value.join(', ') : value;
  }
  if (data.name) values[c.contact] = data.name;
  if (data.email) values[c.email] = {email:data.email,text:data.email};
  if (data.mobile) values[c.mobile] = {phone:data.mobile.replace(/\s/g,''),countryShortName:'GB'};
  if (data.date) values[c.date] = {date:data.date};
  const name = row.kind === 'survey' ? 'Survey #' + row.id : data.venue || data.name || data.email;
  return {name, values};
}

async function syncRow(db, token, row) {
  const prefix = 'knockknock-' + board.board + '-' + row.id;
  let id = row.item;
  if (!id) {
    // Reconcile by D1 ID even after monday’s idempotency cache expires.
    const lookup = await monday(token,`query($board:ID!, $keys:[ItemsPageByColumnValuesQuery!]!) {
      items_page_by_column_values(board_id:$board,columns:$keys,limit:1){items{id}}
    }`,{board:board.board,keys:[{column_id:board.columns.source,column_values:[String(row.id)]}]});
    id = lookup.items_page_by_column_values.items[0]?.id;
    if (!id) {
      const {name,values} = itemDetails(row);
      const result = await monday(token,`mutation($board:ID!,$group:String!,$name:String!,$values:JSON!) {
        create_item(board_id:$board,group_id:$group,item_name:$name,column_values:$values){id}
      }`,{board:board.board,group:board.groups[row.kind],name,values:JSON.stringify(values)},prefix+'-item-v2');
      id = result.create_item.id;
    }
    await db.prepare('UPDATE monday_sync SET item=? WHERE entry_id=?').bind(id,row.id).run();
  }
  await monday(token,`mutation($user:ID!,$item:ID!,$text:String!){
    create_notification(user_id:$user,target_id:$item,target_type:Project,text:$text){id}
  }`,{user:board.notify,item:id,text:'Website submission received: '+row.kind+' #'+row.id},prefix+'-alert');
  await db.prepare('UPDATE monday_sync SET done=1 WHERE entry_id=?').bind(row.id).run();
}

export async function syncMonday(env) {
  if (!env.MONDAY_API_TOKEN) return;
  const db = env.DB;
  await db.exec('CREATE TABLE IF NOT EXISTS entries (id INTEGER PRIMARY KEY, kind TEXT, received TEXT, details TEXT)');
  await db.exec('CREATE TABLE IF NOT EXISTS monday_sync (entry_id INTEGER PRIMARY KEY,item TEXT,done INTEGER DEFAULT 0,retry_after INTEGER DEFAULT 0)');
  const {results} = await db.prepare(`SELECT e.*,m.item FROM entries e LEFT JOIN monday_sync m ON m.entry_id=e.id
    WHERE e.kind IN ('venues','promoters','survey','newsletter') AND coalesce(m.done,0)=0
    AND coalesce(m.retry_after,0)<=unixepoch() ORDER BY e.id LIMIT 8`).all();
  for (const row of results) {
    const lease = await db.prepare(`INSERT INTO monday_sync(entry_id,retry_after) VALUES(?,unixepoch()+300)
      ON CONFLICT(entry_id) DO UPDATE SET retry_after=unixepoch()+300 WHERE done=0 AND retry_after<=unixepoch()`).bind(row.id).run();
    if (!lease.meta.changes) continue;
    try { await syncRow(db, env.MONDAY_API_TOKEN, row); }
    catch (error) {
      console.error('CRM sync failed for entry', row.id, error.message);
      await db.prepare('UPDATE monday_sync SET retry_after=unixepoch()+900 WHERE entry_id=?').bind(row.id).run();
    }
  }
}

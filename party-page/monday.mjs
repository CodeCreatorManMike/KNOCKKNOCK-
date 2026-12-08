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

export async function promoterApplications(token,cursor) {
  const fields='cursor items { name url column_values(ids:[$email]) { ... on EmailValue { email } } }';
  let page;
  if (cursor) {
    const data=await monday(token,`query($cursor:String!,$email:String!){next_items_page(cursor:$cursor,limit:25){${fields}}}`,{cursor,email:board.columns.email});
    page=data.next_items_page;
  } else {
    const data=await monday(token,`query($board:ID!,$group:String!,$email:String!){boards(ids:[$board]){groups(ids:[$group]){items_page(limit:25){${fields}}}}}`,{board:board.board,group:board.groups.promoters,email:board.columns.email});
    page=data.boards[0]?.groups[0]?.items_page;
  }
  if(!page) throw new Error('Promoter group unavailable');
  return {cursor:page.cursor,items:page.items.map(item=>({name:item.name,email:item.column_values[0]?.email || '',url:item.url}))};
}

async function djDestination(token) {
  const data = await monday(token, `query($board:ID!) {
    boards(ids:[$board]) { groups { id title } columns { id title type } }
  }`, {board:board.board});
  const schema = data.boards[0];
  const title = 'DJ applications';
  const group = schema.groups.find(group => group.title === title)?.id ||
    (await monday(token, `mutation($board:ID!,$title:String!) {
      create_group(board_id:$board,group_name:$title){id}
    }`, {board:board.board,title}, 'kk-djs-group-' + board.board)).create_group.id;
  const columns = {...board.columns};
  const fields = [
    ['tiktok','TikTok','text'],
    ['instagram_followers','Instagram followers','numbers'],
    ['tiktok_followers','TikTok followers','numbers'],
    ['snapchat_followers','Snapchat followers','numbers']
  ];
  for (const [field,title,type] of fields) {
    columns[field] = schema.columns.find(col => col.title === title && col.type === type)?.id ||
      (await monday(token, `mutation($board:ID!,$title:String!,$type:ColumnType!) {
        create_column(board_id:$board,title:$title,column_type:$type){id}
      }`, {board:board.board,title,type}, 'kk-djs-' + board.board + '-' + field)).create_column.id;
  }
  return {group,columns};
}

function itemDetails(row, c) {
  const data = JSON.parse(row.details);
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
      const destination = row.kind === 'djs' ? await djDestination(token) :
        {group:board.groups[row.kind],columns:board.columns};
      const {name,values} = itemDetails(row, destination.columns);
      const result = await monday(token,`mutation($board:ID!,$group:String!,$name:String!,$values:JSON!) {
        create_item(board_id:$board,group_id:$group,item_name:$name,column_values:$values){id}
      }`,{board:board.board,group:destination.group,name,values:JSON.stringify(values)},prefix+'-item-v2');
      id = result.create_item.id;
    }
    await db.prepare('UPDATE monday_sync SET item=? WHERE entry_id=?').bind(id,row.id).run();
  }
  await monday(token,`mutation($user:ID!,$item:ID!,$text:String!){
    create_notification(user_id:$user,target_id:$item,target_type:Project,text:$text){id}
  }`,{user:board.notify,item:id,text:'Website submission received: '+row.kind+' #'+row.id},prefix+'-alert');
  await db.prepare('UPDATE monday_sync SET done=1 WHERE entry_id=?').bind(row.id).run();
}

export async function syncMonday(env, entryId = null) {
  if (!env.MONDAY_API_TOKEN) return;
  const db = env.DB;
  await db.exec('CREATE TABLE IF NOT EXISTS entries (id INTEGER PRIMARY KEY, kind TEXT, received TEXT, details TEXT)');
  await db.exec('CREATE TABLE IF NOT EXISTS monday_sync (entry_id INTEGER PRIMARY KEY,item TEXT,done INTEGER DEFAULT 0,retry_after INTEGER DEFAULT 0)');
  if (entryId === null) {
    await db.exec('CREATE TABLE IF NOT EXISTS monday_dj_setup (board TEXT PRIMARY KEY)');
    const ready = await db.prepare('SELECT board FROM monday_dj_setup WHERE board=?').bind(board.board).first();
    if (!ready) {
      try {
        await djDestination(env.MONDAY_API_TOKEN);
        await db.prepare('INSERT OR IGNORE INTO monday_dj_setup(board) VALUES(?)').bind(board.board).run();
      } catch (error) {
        console.error('DJ group setup failed', error.message);
      }
    }
  }
  const {results} = await db.prepare(`SELECT e.*,m.item FROM entries e LEFT JOIN monday_sync m ON m.entry_id=e.id
    WHERE e.kind IN ('venues','promoters','survey','newsletter','djs') AND coalesce(m.done,0)=0
    AND (? IS NULL OR e.id=?) AND coalesce(m.retry_after,0)<=unixepoch() ORDER BY e.id LIMIT 8`).bind(entryId,entryId).all();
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

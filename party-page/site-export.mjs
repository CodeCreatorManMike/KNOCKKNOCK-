import postgres from 'postgres';
import mapping from './monday-board.json' with {type:'json'};

async function usingExport(env, fn) {
  const sql = postgres(env.BOARD_DATABASE.connectionString, {
    max: 1, prepare: false, connect_timeout: 8
  });
  try {
    return await fn(async (action, payload) => {
      const [row] = await sql`select knock_internal.site_export(${action}, ${sql.json(payload)}::jsonb) as result`;
      return row.result;
    });
  } finally {
    await sql.end({timeout: 2});
  }
}

export function submission(row) {
  const data = JSON.parse(row.details);
  const dest = row.kind === 'djs' ? mapping.dj :
    {board: mapping.board, columns: mapping.columns, group: mapping.groups[row.kind]};
  if (!dest.group) throw new Error('Unknown form');
  const c = dest.columns;
  const values = {};
  for (const [field, value] of Object.entries(data)) {
    if (!c[field] || value == null || value === '') continue;
    values[c[field]] = field.endsWith('_followers') ? Number(value) : value;
  }
  if (c.contact && data.name) values[c.contact] = data.name;
  values[c.source] = String(row.id);
  values[c.received] = row.received;
  values[c.details] = JSON.stringify(data);
  return {board:dest.board, group:dest.group, id:String(row.id), legacy:row.legacy || null,
    title:row.kind === 'survey' ? 'Survey #' + row.id : data.venue || data.name || data.email, values};
}

function payout(row) {
  return {board:'crew-payouts', group:row.status==='cancelled'?'paid':row.status, id:row.id, title:row.user, values:{
    reference:row.id, amount:row.amount / 100, requested:row.created, status:row.status
  }};
}

export async function syncBoards(env, entryId = null, options = {}) {
  const db = env.DB;
  const entries = await db.prepare(`SELECT e.*, m.item AS legacy FROM entries e
    LEFT JOIN monday_sync m ON m.entry_id=e.id
    LEFT JOIN board_exports x ON x.kind='submission' AND x.source=CAST(e.id AS TEXT)
    WHERE (? IS NULL OR e.id=?) AND coalesce(x.state,'')='' AND coalesce(x.retry_after,0)<=unixepoch()
    ORDER BY e.id LIMIT 20`).bind(entryId,entryId).all();
  const payouts = entryId === null ? await db.prepare(`SELECT p.id,p.user,p.amount,CASE WHEN c.id IS NULL THEN p.status ELSE 'cancelled' END status,p.created
    FROM crew_payouts p LEFT JOIN crew_cancelled c ON c.id=p.id LEFT JOIN board_exports x ON x.kind='payout' AND x.source=p.id
    WHERE coalesce(x.state,'')<>CASE WHEN c.id IS NULL THEN p.status ELSE 'cancelled' END AND coalesce(x.retry_after,0)<=unixepoch() ORDER BY p.created LIMIT 20`).all() : {results:[]};
  const support = entryId === null ? await db.prepare(`SELECT h.id,h.email,h.topic,h.message,h.created,h.resolved
    FROM crew_help h LEFT JOIN board_exports x ON x.kind='support' AND x.source=h.id
    WHERE coalesce(x.state,'')<>CAST(h.resolved AS TEXT) AND coalesce(x.retry_after,0)<=unixepoch() ORDER BY h.created LIMIT 20`).all() : {results:[]};
  const jobs = [...entries.results.map(row=>({kind:'submission',row,state:'saved'})),
    ...payouts.results.map(row=>({kind:'payout',row,state:row.status})),
    ...support.results.map(row=>({kind:'support',row,state:String(row.resolved)}))];
  if (!jobs.length) return 0;
  const run = async send => {
    let count = 0;
    for (const {row, kind, state} of jobs) {
      const source = String(row.id);
      try {
        const payload = kind === 'submission' ? submission(row) : kind === 'payout' ? payout(row) : {
          board:'promoter-support', id:source, title:row.topic, group:row.resolved ? 'resolved' : 'open',
          values:{email:row.email, message:row.message, received:row.created, reference:source}
        };
        const item = await send(kind, payload);
        if (typeof item !== 'string' || !item) throw new Error('Missing receipt');
        await db.prepare(`INSERT INTO board_exports(kind,source,state,item) VALUES(?,?,?,?)
          ON CONFLICT(kind,source) DO UPDATE SET state=excluded.state,item=excluded.item,retry_after=0
          WHERE board_exports.state NOT IN ('paid','1')`).bind(kind,source,state,item).run();
        count++;
      } catch {
        console.error('Staff board export pending',kind,source);
        await db.prepare(`INSERT INTO board_exports(kind,source,retry_after) VALUES(?,?,unixepoch()+300)
          ON CONFLICT(kind,source) DO UPDATE SET retry_after=unixepoch()+300`).bind(kind,source).run();
      }
    }
    return count;
  };
  return options.send ? run(options.send) : usingExport(env,run);
}

function display(v) {
  if (!v || typeof v !== 'object') return String(v ?? '');
  return String(v.text ?? v.email ?? v.phone ?? v.date ?? '');
}

async function contacts(env,board,group,after) {
  const rows = await usingExport(env, send=>send('contacts',{board,group,after}));
  const items = rows.slice(0,50).map(r=>({id:r.id,name:r.title,
    url:'/crew/boards/?board='+encodeURIComponent(board),
    fields:Object.fromEntries(Object.entries(r.values).map(([k,v])=>[k,display(v)])),
    email:display(r.values[mapping.columns.email])}));
  return {items,cursor:rows.length>50 ? items.at(-1).id : null};
}
export const promoterApplications = (env,cursor)=>contacts(env,mapping.board,mapping.groups.promoters,cursor);
export const djContacts = (env,cursor)=>contacts(env,mapping.dj.board,null,cursor);

// A small stand-in for Cloudflare D1, for tests and the local preview only.
export function localD1(sqlite) {
  function prepare(sql,args=[]) {
    const statement=sqlite.prepare(sql);
    const run=()=>{
      if(statement.columns().length) return {results:statement.all(...args),success:true};
      const result=statement.run(...args);
      return {results:[],success:true,meta:{changes:result.changes,last_row_id:result.lastInsertRowid}};
    };
    return {bind:(...values)=>prepare(sql,values),first:async()=>statement.get(...args) ?? null,all:async()=>run(),run:async()=>run(),now:run};
  }
  return {prepare,batch:async statements=>{
    sqlite.exec('BEGIN');
    try { const results=statements.map(statement=>statement.now()); sqlite.exec('COMMIT'); return results; }
    catch(error) { sqlite.exec('ROLLBACK'); throw error; }
  }};
}
// Workers have this built in. Node doesn't.
export function addTimingSafeEqual() {
  crypto.subtle.timingSafeEqual??=(a,b)=>Buffer.from(a).equals(Buffer.from(b));
}

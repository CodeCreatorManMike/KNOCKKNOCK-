import {djContacts} from './site-export.mjs';
const response = (data,status=200) => Response.json(data,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
const str=(v,max=200)=>typeof v==='string'?v.trim().slice(0,max):'';
const id=v=>str(v,100);
const safeUrl=v=>{try {const u=new URL(v);return u.protocol==='https:'&&!u.username&&!u.password?u.href:'';}catch{return '';}};
export async function operations(action,data,db,env) {
  if(action==='overview') {
    const [sales,tiers,health]=await db.batch([
      db.prepare('SELECT email AS user,sold,settled,earned,available FROM crew_balance'),
      db.prepare('SELECT tickets,name,bonus FROM crew_milestones ORDER BY tickets'),
      db.prepare(`SELECT (SELECT MAX(reported_at) FROM crew_fixr_reps) reported,
        (SELECT COUNT(*) FROM crew_mail WHERE receipt IS NULL) queued,
        (SELECT COUNT(*) FROM crew_mail WHERE receipt IS NULL AND attempts>0) retrying,
        (SELECT COUNT(*) FROM crew_fixr_reps r WHERE sold>0 AND NOT EXISTS
          (SELECT 1 FROM crew_users WHERE email=r.email)) unmatched`)
    ]);
    return response({sales:sales.results,tiers:tiers.results,health:health.results[0]});
  }
  if(action==='assets') return response({assets:(await db.prepare('SELECT * FROM ops_assets ORDER BY event_name,title').all()).results});
  if(action==='asset-save') {
    const assetId=id(data.id)||crypto.randomUUID(), event=id(data.event),name=str(data.event_name,160),title=str(data.title,160),kind=data.kind, content=str(data.content,4000);
    if(!/^[\w-]{1,100}$/.test(event)||!name||!title||!['story','message','other'].includes(kind)||!content||(kind!=='message'&&!safeUrl(content))) return response({error:'Check the event, title and asset. Story and other assets need an HTTPS link.'},400);
    await db.prepare('INSERT INTO ops_assets VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET event=excluded.event,event_name=excluded.event_name,title=excluded.title,kind=excluded.kind,content=excluded.content,visible=excluded.visible').bind(assetId,event,name,title,kind,content,data.visible===true?1:0).run();return response({});
  }
  if(action==='asset-delete') {await db.prepare('DELETE FROM ops_assets WHERE id=?').bind(id(data.id)).run();return response({});}
  if(action==='djs') {
    if(!(env.MONDAY_DJ_API_TOKEN||env.MONDAY_API_TOKEN)) return response({error:'The monday.com DJ connection is unavailable.'},503);
    try{return response(await djContacts(env,data.cursor));}catch{return response({error:'Could not load the staff DJ board.'},502);}
  }
  if(action==='slots') return response({slots:(await db.prepare('SELECT * FROM ops_slots ORDER BY event,start').all()).results});
  if(action==='slot-save') {
    const slot=id(data.id)||crypto.randomUUID(), dj=id(data.dj_id),name=str(data.dj_name,160),event=str(data.event,160),start=str(data.start,30),end=str(data.end,30);
    if(!dj||!name||!event||!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(start)||!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(end)||end<=start) return response({error:'Enter a DJ, event and valid start and end times.'},400);
    await db.prepare('INSERT INTO ops_slots VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET dj_id=excluded.dj_id,dj_name=excluded.dj_name,event=excluded.event,start=excluded.start,end=excluded.end').bind(slot,dj,name,event,start,end).run();return response({});
  }
  if(action==='slot-delete') {await db.prepare('DELETE FROM ops_slots WHERE id=?').bind(id(data.id)).run();return response({});}
  if(action==='venues') return response({venues:(await db.prepare('SELECT * FROM ops_venues ORDER BY name').all()).results});
  if(action==='venue-save') {
    const venue=id(data.id)||crypto.randomUUID(),name=str(data.name,160),image=str(data.image,1000);
    if(!name||(image&&!safeUrl(image))) return response({error:'Enter a venue name and an HTTPS image URL.'},400);
    await db.prepare('INSERT INTO ops_venues VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,image=excluded.image,location=excluded.location,type=excluded.type,contacts=excluded.contacts,notes=excluded.notes').bind(venue,name,image,str(data.location,300),str(data.type,160),str(data.contacts,4000),str(data.notes,4000)).run();return response({});
  }
  if(action==='fans') {
    const [sales,news]=await db.batch([db.prepare('SELECT COALESCE(SUM(sold),0) total FROM crew_links'),db.prepare("SELECT received, json_extract(details,'$.email') email FROM entries WHERE kind='newsletter' ORDER BY received DESC")]);
    return response({promoter_sales:sales.results[0].total,newsletter:news.results});
  }
  return null;
}

import {djContacts} from './monday.mjs';
const response = (data,status=200) => Response.json(data,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
const str=(v,max=200)=>typeof v==='string'?v.trim().slice(0,max):'';
const id=v=>str(v,100);
const safeUrl=v=>{try {const u=new URL(v);return u.protocol==='https:'&&!u.username&&!u.password?u.href:'';}catch{return '';}};
export async function operations(action,data,db,env) {
  if(action==='overview') {
    const [sales,settings,overrides]=await db.batch([db.prepare('SELECT user, SUM(sold) sold FROM crew_links GROUP BY user'),db.prepare("SELECT value FROM ops_settings WHERE key='tiers'"),db.prepare('SELECT email,tier_override FROM ops_promoters')]);
    return response({sales:sales.results,thresholds:settings.results[0]?JSON.parse(settings.results[0].value):[10,25,50],overrides:overrides.results});
  }
  if(action==='tiers') {
    const t=data.thresholds;
    if(!Array.isArray(t)||t.length!==3||!t.every(Number.isSafeInteger)||t[0]<1||t[0]>=t[1]||t[1]>=t[2]||t[2]>1000000) return response({error:'Enter three increasing positive ticket thresholds.'},400);
    await db.prepare("INSERT INTO ops_settings VALUES('tiers',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(JSON.stringify(t)).run();return response({});
  }
  if(action==='tier') {
    const email=str(data.email,254).toLowerCase(), tier=data.tier;
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||!(tier===null||Number.isInteger(tier)&&tier>=1&&tier<=4)) return response({error:'Check the promoter and tier.'},400);
    await db.prepare('INSERT INTO ops_promoters VALUES(?,?) ON CONFLICT(email) DO UPDATE SET tier_override=excluded.tier_override').bind(email,tier).run();return response({});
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
    try{return response(await djContacts(env.MONDAY_DJ_API_TOKEN||env.MONDAY_API_TOKEN,data.cursor));}catch{return response({error:'Could not load the monday.com DJ board.'},502);}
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

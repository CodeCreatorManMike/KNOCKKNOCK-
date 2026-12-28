// Local preview of the whole site, including /crew, using the real Worker code and a throwaway database.
// Run with Node 24: node party-page/preview.mjs    Never connects to Cloudflare.
import {createServer} from 'node:http';
import {mkdirSync,readFileSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {extname,join,normalize} from 'node:path';
import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import worker from './worker.mjs';
import {addTimingSafeEqual,localD1} from './local-d1.mjs';

const root=fileURLToPath(new URL('.',import.meta.url)), port=Number(process.env.PORT || 8787), origin='http://localhost:'+port;
const password=process.env.PREVIEW_PASSWORD || 'preview-only';
const types={'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.json':'application/json','.png':'image/png',
  '.jpg':'image/jpeg','.webp':'image/webp','.ttf':'font/ttf','.xml':'application/xml','.txt':'text/plain'};
addTimingSafeEqual();
mkdirSync(join(root,'.local'),{recursive:true});
const sqlite=new DatabaseSync(process.env.PREVIEW_DB || join(root,'.local','preview.sqlite3'));
for(const file of ['crew.sql','crew-health.sql','crew-starters.sql','crew-rewards.sql','crew-ticket-perks.sql','crew-fixr-reps.sql','crew-sales-sheet.sql','crew-access-history.sql','crew-invite-delivery.sql','crew-operations.sql','crew-password-reset.sql','crew-engagement.sql','finance.sql','finance-fixr.sql']) sqlite.exec(readFileSync(join(root,file),'utf8'));
for(const file of ['site-export.sql','crew-help-delivery.sql']) sqlite.exec(readFileSync(join(root,file),'utf8'));
sqlite.exec('CREATE TABLE IF NOT EXISTS delivery(key TEXT PRIMARY KEY,state TEXT,started INTEGER)');
const env={
  DB:localD1(sqlite),CREW_ACCESS_PASSWORD:password,
  ASSETS:{fetch:async request=>{
    const path=normalize(decodeURIComponent(new URL(request.url).pathname));
    try {
      let body=await readFile(join(root,'dist',path));
      // Say on the sign-in box that this is the preview, since the real admin password won't work here.
      if(path==='/crew/finance.html') body=String(body).replace('<p id="login-note">',
        '<p id="login-note" data-preview="Local preview: your real admin password won’t work here. Use: '+password.replace(/[<&"]/g,'')+'">');
      return new Response(body,{headers:{'Content-Type':types[extname(path)] || 'application/octet-stream'}}); }
    catch { return new Response('Not found',{status:404}); }
  }},
};
createServer(async (req,res)=>{
  try {
    const chunks=[];
    for await (const chunk of req) chunks.push(chunk);
    const response=await worker.fetch(new Request(origin+req.url,{method:req.method,headers:req.headers,
      body:chunks.length?Buffer.concat(chunks):undefined}),env);
    res.writeHead(response.status,Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch(error) { console.error(error); res.writeHead(500).end('Preview error'); }
}).listen(port,'127.0.0.1',()=>console.log('Preview: '+origin+'/crew/finance\nAdmin password for this preview: '+password));

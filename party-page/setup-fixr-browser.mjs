import {createInterface} from 'node:readline/promises';
import {execFileSync} from 'node:child_process';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {browserbase,startSession,connect,releaseSession,browserReport,verifiedRows} from './fixr-browser.mjs';

const terminal=createInterface({input:process.stdin,output:process.stdout});
async function setup() {
  const projectId=(await terminal.question('Browserbase project ID: ')).trim();
  if(!projectId) throw Error('A project ID is required.');
  let apiKey;
  execFileSync('stty',['-echo'],{stdio:'inherit'});
  try { apiKey=(await terminal.question('Browserbase API key (hidden): ')).trim(); }
  finally { execFileSync('stty',['echo'],{stdio:'inherit'}); console.log(); }
  if(!apiKey) throw Error('An API key is required.');
  const config={apiKey,projectId};
  const context=await browserbase(config,'contexts',{projectId,name:'Knock Knock FIXR reports'});
  config.contextId=context.id;
  const session=await startSession(config,true);
  let browser;
  try {
    browser=await connect(session,true);
    const live=await browserbase(config,'sessions/'+session.id+'/debug');
    if(!live.debuggerFullscreenUrl) throw Error('Browserbase Live View is unavailable.');
    console.log('Open this private link in your browser. Do not share it.\n'+live.debuggerFullscreenUrl);
    const answer=await terminal.question('When the Night Shift Reps overview is visible, type READY and press Enter: ');
    if(answer.trim()!=='READY') throw Error('Setup cancelled.');
  } finally {
    browser?.close();
    await releaseSession(config,session.id).catch(()=>{});
  }
  await new Promise(resolve=>setTimeout(resolve,5000));
  const report=await browserReport(config);
  const rows=verifiedRows(report);
  console.log('Verified',rows.length,'reps and',report.count,'tickets in a fresh session.');
  const answer=await terminal.question('Enable the daily production sync? Type ENABLE and press Enter: ');
  if(answer.trim()!=='ENABLE') return;
  const wrangler=join(homedir(),'.npm/_npx/32026684e21afda6/node_modules/.bin/wrangler');
  execFileSync(wrangler,['secret','put','FIXR_BROWSERBASE','--name','knockknock'],{
    input:JSON.stringify(config),stdio:['pipe','pipe','pipe'],timeout:60000
  });
  console.log('FIXR cloud sync enabled. Tell Codex the setup is complete.');
}
try { await setup(); }
catch(error) {
  console.error('Setup stopped. '+(error.code?'Check the local terminal and Cloudflare login.':error.message));
  process.exitCode=1;
} finally { terminal.close(); }

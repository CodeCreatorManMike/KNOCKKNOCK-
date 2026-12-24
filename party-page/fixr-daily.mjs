import {browserReport} from './fixr-browser.mjs';
import {saveFixrReport} from './crew.mjs';
import {readFixrReport} from './dist/crew/fixr-report.js';

// A FIXR-authorised, all-time rep report is required. Never use browser cookies.
export async function syncFixrDaily(env, scheduledTime) {
  if (!env.FIXR_REP_REPORT_URL && !env.FIXR_BROWSERBASE) return;
  const now = new Date(scheduledTime);
  if (now.getUTCHours() !== 8 || now.getUTCMinutes() > 10) return;
  const key = 'fixr-night-shift-' + now.toISOString().slice(0,10);
  const db = env.DB;
  const lease = await db.prepare(`INSERT INTO delivery(key,state,started) VALUES(?,'running',unixepoch())
    ON CONFLICT(key) DO UPDATE SET state='running',started=unixepoch()
    WHERE state='idle' OR (state='running' AND started<unixepoch()-240)`).bind(key).run();
  if (!lease.meta.changes) return;
  try {
    let rows,repIds;
    if (env.FIXR_BROWSERBASE) {
      const {results:known}=await db.prepare("SELECT rep_id,email FROM crew_fixr_reps WHERE event='NIGHT_SHIFT' AND rep_id NOT LIKE 'csv-%'").all();
      const report=await browserReport(JSON.parse(env.FIXR_BROWSERBASE),known);
      rows=report.rows;
      repIds=report.repIds;
    } else {
      const url = new URL(env.FIXR_REP_REPORT_URL);
      if (url.protocol !== 'https:' || !url.hostname.endsWith('.fixr.co') || url.username || url.password)
        throw Error('Invalid FIXR report host');
      const headers = {Accept:'text/csv'};
      if (env.FIXR_REP_REPORT_TOKEN) headers.Authorization = 'Bearer ' + env.FIXR_REP_REPORT_TOKEN;
      const response = await fetch(url,{headers,redirect:'error',signal:AbortSignal.timeout(20000)});
      if (!response.ok || !response.headers.get('content-type')?.includes('csv'))
        throw Error('FIXR did not return a CSV');
      rows = readFixrReport(await response.text());
    }
    const report=await saveFixrReport(db,rows,repIds);
    await db.prepare("UPDATE delivery SET state='done' WHERE key=?").bind(key).run();
    console.info(JSON.stringify({event:'fixr_daily_completed',...report}));
    return report;
  } catch {
    await db.prepare("UPDATE delivery SET state='idle' WHERE key=?").bind(key).run();
    console.error(JSON.stringify({event:'fixr_daily_failed'}));
    if (now.getUTCMinutes() === 10) {
      await env.TEAM_EMAIL.send({from:'notifications@notify.knockknockox.com',to:'knockknockox@gmail.com',
        subject:'Night Shift sales refresh failed',
        text:'The daily FIXR report could not be applied. Check the report connection and the last import in Backstage Admin.'});
    }
  }
}

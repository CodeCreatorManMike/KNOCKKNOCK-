import {browserReport,provisionStarters} from './fixr-browser.mjs';
import {saveFixrReport} from './crew.mjs';
import {readFixrReport} from './dist/crew/fixr-report.js';

// The five-minute trigger catches missed slots. Limit the hosted browser to
// three attempts per day, with a longer pause before the last attempt.
export async function syncFixrDaily(env, scheduledTime, manual=false) {
  const now = new Date(scheduledTime);
  if (now.getUTCHours()<8 && !manual) return;
  const day=now.toISOString().slice(0,10);
  const db=env.DB;
  const seconds=Math.floor(scheduledTime/1000);
  const lease=await db.prepare(`INSERT INTO crew_sync(day,attempts,started,state)
    VALUES(?,1,?,'running')
    ON CONFLICT(day) DO UPDATE SET attempts=attempts+1,started=excluded.started,state='running'
    WHERE (state!='done' AND attempts<3 AND excluded.started>=started+CASE WHEN attempts=1 THEN 300 ELSE 3600 END)
       OR (?=1 AND state='failed' AND attempts<6 AND excluded.started>=started+120)
    RETURNING attempts`).bind(day,seconds,Number(manual)).first();
  if (!lease) {
    if(manual || now.getUTCMinutes() % 15!==0) return;
    // Detect a terminated Worker even when the final attempt never caught an exception.
    await db.batch([
      db.prepare(`UPDATE crew_sync SET state='failed',detail='Worker timed out',finished=unixepoch()
        WHERE day=? AND state='running' AND started<=?-300`).bind(day,seconds),
      db.prepare(`INSERT OR IGNORE INTO crew_mail(id,subject,body)
        SELECT 'timeout-'||day,'FIXR refresh timed out','Check Backstage for the latest report and retry status.'
        FROM crew_sync WHERE day=? AND detail='Worker timed out' AND state='failed'`).bind(day)
    ]);
    return;
  }
  let stage='Check FIXR authentication and report totals';
  try {
    if (!env.FIXR_REP_REPORT_URL && !env.FIXR_BROWSERBASE) throw Error('Missing connection');
    let rows,repIds,finance,event;
    if (env.FIXR_BROWSERBASE) {
      const {results:known}=await db.prepare("SELECT rep_id,email FROM crew_fixr_reps WHERE event='NIGHT_SHIFT' AND rep_id NOT LIKE 'csv-%'").all();
      stage='Browserbase configuration unavailable';
      const config=JSON.parse(env.FIXR_BROWSERBASE);
      if(!config.apiKey || !config.projectId || !config.contextId) throw Error('Configuration incomplete');
      stage='Browserbase connection failed';
      const report=await browserReport(config,known,true);
      event=report.event;
      rows=report.rows;
      repIds=report.repIds;
      finance=report.finance;
    } else {
      const url = new URL(env.FIXR_REP_REPORT_URL);
      if (url.protocol !== 'https:' || !url.hostname.endsWith('.fixr.co') || url.username || url.password)
        throw Error('Invalid FIXR report host');
      const headers = {Accept:'text/csv'};
      if (env.FIXR_REP_REPORT_TOKEN) headers.Authorization = 'Bearer ' + env.FIXR_REP_REPORT_TOKEN;
      const response = await fetch(url,{headers,redirect:'manual',signal:AbortSignal.timeout(20000)});
      if (!response.ok || !response.headers.get('content-type')?.includes('csv'))
        throw Error('FIXR did not return a CSV');
      rows = readFixrReport(await response.text());
    }
    stage='Check sales reconciliation and the database';
    const report=await saveFixrReport(db,rows,repIds);
    const summary=await db.prepare(`SELECT COUNT(*) reps,SUM(r.sold) sold,
      SUM(u.email IS NULL) unmatched, SUM(CASE WHEN u.email IS NULL THEN r.sold ELSE 0 END) unassigned,
      SUM(u.email IS NOT NULL AND (l.sold IS NULL OR (l.sold<>r.sold AND NOT EXISTS
        (SELECT 1 FROM crew_corrections c WHERE c.email=r.email AND c.expired IS NULL AND c.source=r.sold AND c.sold=l.sold)))) errors
      FROM crew_fixr_reps r LEFT JOIN crew_users u ON u.email=r.email
      LEFT JOIN crew_links l ON l.user=r.email AND l.event=r.event WHERE r.event='NIGHT_SHIFT'`).first();
    if(summary.errors || summary.reps!==report.count || summary.sold!==report.sold) throw Error('Reconciliation failed');
    const balances=await db.prepare(`SELECT COUNT(*) pending,COALESCE(SUM(amount),0) total,
        SUM(b.confirmed<b.reserved) on_hold FROM crew_payouts p JOIN crew_balance b ON b.email=p.user
        WHERE p.status='pending' AND p.bank IS NOT NULL`).first();
    const detail=report.count+' reps · '+report.sold+' sales · '+summary.unmatched+' unmatched profiles · '+summary.unassigned+' unassigned sales';
    const validEvent=event && finance && event.gross>=finance.gross && event.tickets>=report.sold;
    const issue=env.FIXR_BROWSERBASE && (!validEvent || finance.commission!==report.sold*100);
    const subject=summary.unassigned || issue ? 'FIXR refreshed — review sales or commission' : 'FIXR dashboards refreshed';
    const money=finance?' · £'+(finance.gross/100).toFixed(2)+' rep revenue · £'+(finance.commission/100).toFixed(2)+' commission':' · No verified revenue breakdown';
    const warning=validEvent?' · £'+(event.gross/100).toFixed(2)+' event revenue'+(issue?' · Check commission rate':''):
      ' · Finance refresh incomplete. Check FIXR event totals.';

    await db.batch([
      ...(validEvent?[db.prepare(`INSERT INTO finance_fixr(day,checked,tickets,gross,commission)
        VALUES(?,unixepoch(),?,?,?) ON CONFLICT(day) DO UPDATE SET
        checked=excluded.checked,tickets=excluded.tickets,gross=excluded.gross,commission=excluded.commission`)
        .bind(day,event.tickets,event.gross,finance.commission)]:[]),
      ...(finance?[db.prepare(`INSERT OR REPLACE INTO crew_rep_finance
        SELECT 'NIGHT_SHIFT',MAX(reported_at),SUM(sold),?,? FROM crew_fixr_reps
        WHERE event='NIGHT_SHIFT' HAVING COUNT(*)=? AND SUM(sold)=?`)
        .bind(finance.gross,finance.commission,report.count,report.sold)]:[]),
      db.prepare("UPDATE crew_sync SET state='done' ,finished=unixepoch(),detail=? WHERE day=?").bind(detail+money+warning,day),
      db.prepare(`INSERT OR IGNORE INTO crew_mail(id,subject,body) VALUES(?,?,?)`).bind('success-'+day,subject,
        day+' · Night Shift · '+detail+money+warning+'\n'+balances.pending+' open requests, £'+(balances.total/100).toFixed(2)+' outstanding, '+(balances.on_hold||0)+' awaiting settlement.\nCash rewards use lifetime sales. Verify settlement before transferring funds.\nhttps://knockknockox.com/crew/admin.html?page=payouts')
    ]);
    return report;
  } catch(error) {
    const reason=error?.message;
    if(error?.name==='TimeoutError') stage='Browserbase API timed out';
    if(/^(FIXR sign-in is required|The FIXR report did not finish loading|Browser connection ended|Browser connection failed|FIXR totals or rep coverage disagree|Browserbase API timed out|Browserbase API unreachable|Browserbase request failed \(\d+\))\.$/.test(reason)) stage=reason;
    const detail=stage.replace(/\.$/,'')+'. '+(lease.attempts<3?'Automatic retry scheduled.':'Daily attempts exhausted. Upload a verified report in Backstage.');
    await db.batch([
      db.prepare("UPDATE crew_sync SET state='failed',detail=?,finished=unixepoch() WHERE day=?").bind(detail,day),
      db.prepare(`INSERT OR IGNORE INTO crew_mail(id,subject,body) VALUES(?,?,?)`).bind('failure-'+day+'-'+lease.attempts,
        'Night Shift sales refresh failed',day+' · Attempt '+lease.attempts+' · '+detail+'\nhttps://knockknockox.com/crew/admin.html?page=promoters')
    ]);
  }
}

export async function syncStarters(env,scheduledTime) {
  const now=new Date(scheduledTime);
  if(now.getUTCHours()<8 || now.getUTCMinutes()%15 || now.getTime()>=Date.parse('2027-02-13T00:00:00Z')) return;
  const db=env.DB;
  const {results}=await db.prepare(`SELECT p.email,p.starter_code FROM crew_starter_queue q
    JOIN crew_ticket_perks p USING(email) JOIN crew_users u USING(email)
    WHERE p.starter_active=0 AND NOT EXISTS (SELECT 1 FROM crew_redeemed_starters WHERE code=p.starter_code) ORDER BY q.created LIMIT 2`).all();
  if(!results.length) return;
  const day=now.toISOString().slice(0,10);
  const claim=await db.prepare("INSERT OR IGNORE INTO delivery VALUES(?,'running',unixepoch())").bind('starters-'+day).run();
  if(!claim.meta.changes) return;
  try {
    const verified=await provisionStarters(JSON.parse(env.FIXR_BROWSERBASE),results);
    for(const row of results) {
      if(!verified.includes(row.starter_code)) continue;
      await db.batch([
        db.prepare('UPDATE crew_ticket_perks SET starter_active=1 WHERE email=? AND starter_code=?').bind(row.email,row.starter_code),
        db.prepare('DELETE FROM crew_starter_queue WHERE email=?').bind(row.email)
      ]);
    }
    if(verified.length!==results.length) throw Error('Review starter codes');
    await db.prepare("UPDATE delivery SET state='done' WHERE key=?").bind('starters-'+day).run();
  } catch {
    await db.prepare("INSERT OR IGNORE INTO crew_mail(id,subject,body) VALUES(?,?,?)")
      .bind('starter-error-'+day,'FIXR starter codes need review','Check pending promoter codes in Backstage. The next daily run will recheck them.').run();
  }
}

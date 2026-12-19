import {promoterInvitation} from './crew-email.mjs';
// Form notifications go to the team. Promoter invitations use a validated recipient.
const TEAM = "knockknockox@gmail.com";
const GOOGLE = "https://www.googleapis.com";
const WEEKLY = "0 9 * * MON";
const timeout = () => AbortSignal.timeout(12000);
const log = (event, fields = {}) => console.error(JSON.stringify({event,...fields}));

class GoogleError extends Error {
  constructor(message, code, status) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

async function accessToken(env) {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.GOOGLE_REFRESH_TOKEN)
    throw new GoogleError('Google authorisation failed: missing_configuration','missing_configuration');
  const response = await fetch("https://oauth2.googleapis.com/token", {
    signal: timeout(),
    method: "POST",
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET,
      refresh_token: env.GOOGLE_REFRESH_TOKEN, grant_type: "refresh_token",
    }),
  });
  if (!response.ok) {
    const details = await response.json().catch(() => ({}));
    const reason = ['invalid_grant','invalid_client','unauthorized_client'].includes(details.error) ? details.error : response.status;
    throw new GoogleError('Google authorisation failed: ' + reason, reason, response.status);
  }
  const result = await response.json().catch(() => null);
  if (typeof result?.access_token !== 'string' || !/^[\x21-\x7e]+$/.test(result.access_token) ||
      /^bearer$/i.test(result.token_type ?? 'Bearer') === false)
    throw new GoogleError('Google authorisation failed: invalid_token_response','invalid_token_response');
  return result.access_token;
}

async function google(token, path, options = {}) {
  const response = await fetch(GOOGLE + path, {
    ...options, signal:timeout(), headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
  });
  if (!response.ok) throw new GoogleError("Google API request failed: " + response.status,"http_error",response.status);
  return response.json();
}

function base64(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192)
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}

const folded = text => (base64(text).match(/.{1,76}/g) ?? []).join("\r\n");
function messagePart(type, text) {
  return ["Content-Type: " + type + "; charset=utf-8", "Content-Transfer-Encoding: base64", "", folded(text)];
}
function teamHtml(subject, text) {
  const escape = value => value.replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  return '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="margin:0;background:#fffbee;color:#22141b;font-family:Arial,sans-serif"><main style="max-width:600px;margin:auto;padding:24px"><header style="background:#81263b;color:#fff;padding:20px;font-weight:bold">KNOCK KNOCK ✦</header><h1 style="font-size:24px">'+escape(subject)+'</h1><p style="white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.55">'+escape(text)+'</p></main></body></html>';
}
async function mail(token, subject, text, attachment, recipient = TEAM, html = teamHtml(subject,text), key) {
  const alternative = "kk-alt-" + crypto.randomUUID();
  const mixed = "kk-mixed-" + crypto.randomUUID();
  const headers = ["From: " + TEAM, "To: " + recipient, "Subject: =?UTF-8?B?" + base64(subject) + "?=", "MIME-Version: 1.0"];
  if (key) headers.push("Message-ID: <" + key + "@knockknockox.com>");
  const parts = ['Content-Type: multipart/alternative; boundary="' + alternative + '"', "",
    "--" + alternative, ...messagePart("text/plain",text),
    "--" + alternative, ...messagePart("text/html",html), "--" + alternative + "--"];
  const lines = attachment ? [...headers, 'Content-Type: multipart/mixed; boundary="' + mixed + '"', "",
    "--" + mixed, ...parts, "--" + mixed, "Content-Type: application/json; charset=utf-8",
    'Content-Disposition: attachment; filename="knock-knock-entries.json"',
    "Content-Transfer-Encoding: base64", "", folded(attachment), "--" + mixed + "--"] : [...headers,...parts];
  const raw = base64(lines.join("\r\n")).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  const result = await google(token, "/gmail/v1/users/" + encodeURIComponent(TEAM) + "/messages/send", {method:"POST", body:JSON.stringify({raw})});
  if (typeof result?.id !== 'string' || !result.id) throw new GoogleError('Gmail did not confirm the send.','missing_message_id');
  return result;
}

export async function sendCrewInvite(env,email,link) {
  const {text,html}=promoterInvitation(email,link);
  let token;
  try { token = await accessToken(env); }
  catch (error) {
    log('google_oauth_failed',{operation:'invitation',code:error.code ?? 'unavailable'});
    throw new Error(/invalid_grant|invalid_client|unauthorized_client/.test(error.message)
      ? 'Reconnect the team Gmail account. Google rejected its saved authorisation.'
      : 'Could not connect to Gmail. Please retry.');
  }
  const result = await mail(token, 'You made the Knock Knock promoter crew',text,null,email,html);
  return result.id;
}

async function meeting(token, row, data) {
  // Stable Calendar ID makes retrying a partially delivered submission safe.
  const id = "cc" + row.id.toString(16).padStart(12,"0");
  const path = "/calendar/v3/calendars/" + encodeURIComponent(TEAM) + "/events";
  const found = await fetch(GOOGLE + path + "/" + id, {headers:{Authorization:"Bearer " + token},signal:timeout()});
  if (found.ok) return "A calendar hold already exists.";
  if (found.status !== 404) throw new Error("Calendar lookup failed: " + found.status);
  const start = londonMeetingStart(data.date,data.time);
  if (!start || start <= new Date()) return "Please arrange a new meeting time.";
  const end = new Date(start.getTime()+1800000);
  const times = {timeMin:start.toISOString(),timeMax:end.toISOString()};
  const availability = await google(token,"/calendar/v3/freeBusy",{method:"POST",body:JSON.stringify({...times,items:[{id:TEAM}]})});
  const calendar = availability.calendars[TEAM];
  if (!calendar || calendar.errors?.length) throw new Error("Calendar availability unavailable");
  if (calendar.busy.length) return "The requested time is busy. Please arrange another time.";
  try { await google(token,path+"?sendUpdates=none",{method:"POST",body:JSON.stringify({id,summary:"Venue chat request — "+data.venue,
    description:"Pending team confirmation.\n"+data.name+"\n"+data.email+"\n"+data.mobile+"\n"+data.notes,
    status:"tentative",visibility:"private",start:{dateTime:times.timeMin,timeZone:'Europe/London'},end:{dateTime:times.timeMax,timeZone:'Europe/London'}})}); }
  catch (error) {
    if (error.status !== 409) throw error;
    return "A calendar hold already exists.";
  }
  return "A private 30-minute hold is on the calendar. Please confirm with the venue.";
}

const londonClock = new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/London",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
export function londonMeetingStart(date,time) {
  if (!/^\d{4}-\d\d-\d\d$/.test(date ?? '') || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time ?? '')) return null;
  const guess = Date.parse(date + "T" + time + ":00Z");
  if (!Number.isFinite(guess)) return null;
  const matches = [0,3600000].map(offset=> new Date(guess-offset))
    .filter(start=>londonClock.format(start) === date + " " + time);
  return matches.length === 1 ? matches[0] : null;
}

async function work(db, token, job) {
  const {key,kind,id} = job;
  try {
    let status = '';
    if (kind === 'venues') {
      try { status = await meeting(token,job,job.data); }
      catch (error) {
        log('google_calendar_failed',{id,status:error.status ?? null});
        status = 'A Calendar hold could not be verified. Please check availability and arrange the meeting manually.';
      }
    }
    const body = Object.entries(job.data).map(([field,value])=>field + ': ' + (Array.isArray(value) ? value.join(', ') : value)).join("\n");
    await mail(token,job.subject,body + (status ? "\n\n" + status : ''),null,TEAM,undefined,key);
    await db.prepare("INSERT OR REPLACE INTO delivery VALUES (?, 'done', unixepoch())").bind(key).run();
  } catch (error) {
    log('gmail_notification_failed',{kind,id,status:error.status ?? null,code:error.code ?? 'unavailable'});
    await db.prepare("INSERT OR REPLACE INTO delivery VALUES (?, 'retry', unixepoch())").bind(key).run();
  }
}

function supportMessage(message) {
  return message.replace(/^.*\b(?:account holder|bank account name)\s*[:=].*$/gim,'[bank details removed]').replace(/\b(?:\d[ -]?){6,}\d?\b|\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]){11,30}\b/gi,'[number removed]');
}

async function ensureDelivery(db) {
  await db.prepare("CREATE TABLE IF NOT EXISTS delivery (key TEXT PRIMARY KEY, state TEXT, started INTEGER)").run();
}

export async function notificationStatus(db) {
  await ensureDelivery(db);
  const {results} = await db.prepare(`
    SELECT 'website' AS queue, COALESCE(d.state,'pending') AS state, COUNT(*) AS count
    FROM entries e LEFT JOIN delivery d ON d.key='entry-'||e.id GROUP BY COALESCE(d.state,'pending')
    UNION ALL
    SELECT 'support', COALESCE(d.state,'pending'), COUNT(*)
    FROM crew_help h LEFT JOIN delivery d ON d.key='support-'||h.id GROUP BY COALESCE(d.state,'pending')
    UNION ALL
    SELECT 'weekly', state, COUNT(*) FROM delivery WHERE key LIKE 'export-%' GROUP BY state
  `).all();
  return results;
}

export async function runScheduled(event, env) {
  const db = env.DB;
  await ensureDelivery(db);
  await db.prepare("CREATE TABLE IF NOT EXISTS entries (id INTEGER PRIMARY KEY, kind TEXT, received TEXT, details TEXT)").run();
  const weekly = event.cron === WEEKLY;
  const day = new Date(event.scheduledTime).toISOString().slice(0,10);
  if (weekly) return processWeekly(db,env,'export-'+day);
  await processNotifications(db,env);
  const due = await db.prepare("SELECT key FROM delivery WHERE key LIKE 'export-%' AND (state='idle' OR (state='running' AND started<unixepoch()-900)) AND started<=unixepoch()-300 ORDER BY key LIMIT 1").first();
  if (due) await processWeekly(db,env,due.key);
}

async function processWeekly(db,env,key) {
  await processQueue(db,env,key,true);
}

async function processNotifications(db,env) {
  await processQueue(db,env,'notifications',false);
}

async function processQueue(db,env,key,weekly) {
  const lock = await db.prepare("INSERT INTO delivery VALUES (?, 'running', unixepoch()) ON CONFLICT(key) DO UPDATE SET state='running',started=unixepoch() WHERE state='idle' OR (state='running' AND started<unixepoch()-900)").bind(key).run();
  if (!lock.meta.changes) return;
  try {
    const registered = weekly ? [] : (await db.batch([
      db.prepare("SELECT e.* FROM entries e LEFT JOIN delivery d ON d.key='entry-'||e.id WHERE d.key IS NULL OR (d.state='retry' AND d.started<=unixepoch()-300) ORDER BY e.id LIMIT 5"),
      db.prepare("SELECT h.* FROM crew_help h LEFT JOIN delivery d ON d.key='support-'||h.id WHERE d.key IS NULL OR (d.state='retry' AND d.started<=unixepoch()-300) ORDER BY h.created LIMIT 5")
    ])).map(x=>x.results);
    if (!weekly && !registered.some(rows=>rows.length)) return;
    let token;
    try { token = await accessToken(env); }
    catch (error) { log('google_oauth_failed',{operation:weekly?'weekly_export':'notification_queue',code:error.code ?? 'unavailable'}); return; }

    if (weekly) {
      const {results} = await db.prepare("SELECT * FROM entries ORDER BY id").all();
      const attachment = JSON.stringify(results.map(row=>({...row,details:JSON.parse(row.details)})));
      await mail(token,"Knock Knock weekly database export "+key.slice(7),results.length+" saved submissions attached.",attachment,TEAM,undefined,key);
      await db.prepare("UPDATE delivery SET state='done' WHERE key=?").bind(key).run();
    } else {
      for (const row of registered[0]) {
        await work(db,token,{...row,key:'entry-'+row.id,subject:'Knock Knock '+row.kind+' submission #'+row.id,
          data:{...JSON.parse(row.details),received:row.received}});
      }
      for (const row of registered[1]) {
        await work(db,token,{...row,key:'support-'+row.id,kind:'support',subject:'Knock Knock promoter support',
          data:{email:row.email,category:row.topic,message:supportMessage(row.message),reference:row.id,received:row.created}});
      }
    }
  } catch (error) {
    log(weekly?'gmail_weekly_export_failed':'google_notification_queue_failed',{status:error.status ?? null});
  } finally {
    await db.prepare("UPDATE delivery SET state='idle',started=unixepoch() WHERE key=? AND state='running'").bind(key).run();
  }
}

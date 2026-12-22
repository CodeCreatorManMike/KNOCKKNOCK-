import {promoterInvitation} from './crew-email.mjs';
// Form notifications go to the team. Promoter invitations use a validated recipient.
const TEAM = "knockknockox@gmail.com";
const GOOGLE = "https://www.googleapis.com";
const WEEKLY = "0 9 * * MON";

async function accessToken(env) {
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET,
      refresh_token: env.GOOGLE_REFRESH_TOKEN, grant_type: "refresh_token",
    }),
  });
  if (!response.ok) {
    const details = await response.json().catch(() => ({}));
    const reason = ['invalid_grant','invalid_client','unauthorized_client'].includes(details.error) ? details.error : response.status;
    throw new Error('Google authorisation failed: ' + reason);
  }
  return (await response.json()).access_token;
}

async function google(token, path, options = {}) {
  const response = await fetch(GOOGLE + path, {
    ...options, headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
  });
  if (!response.ok) throw new Error("Google API request failed: " + response.status);
  return response.json();
}

function base64(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192)
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}

async function mail(token, subject, text, attachment, recipient = TEAM, html) {
  const boundary = "knockknock-" + crypto.randomUUID();
  const lines = ["From: " + TEAM, "To: " + recipient, "Subject: " + subject, "MIME-Version: 1.0",
    'Content-Type: multipart/'+(html ? 'alternative' : 'mixed')+'; boundary="' + boundary + '"', "", "--" + boundary,
    "Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: base64", "", base64(text).match(/.{1,76}/g).join("\r\n")];
  if (html) lines.push("--"+boundary,"Content-Type: text/html; charset=utf-8","Content-Transfer-Encoding: base64","",base64(html).match(/.{1,76}/g).join("\r\n"));
  if (attachment) lines.push("--" + boundary, "Content-Type: application/json",
    'Content-Disposition: attachment; filename="knock-knock-entries.json"',
    "Content-Transfer-Encoding: base64", "", base64(attachment).match(/.{1,76}/g).join("\r\n"));
  lines.push("--" + boundary + "--");
  const raw = base64(lines.join("\r\n")).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  return google(token, "/gmail/v1/users/me/messages/send", {method:"POST", body:JSON.stringify({raw})});
}

export async function sendCrewInvite(env,email,link) {
  const {text,html}=promoterInvitation(email,link);
  let token;
  try { token = await accessToken(env); }
  catch (error) {
    console.error(error.message.startsWith('Google authorisation failed:') ? error.message : 'Google token request unavailable');
    throw new Error(/invalid_grant|invalid_client|unauthorized_client/.test(error.message)
      ? 'Reconnect the team Gmail account. Google rejected its saved authorisation.'
      : 'Could not connect to Gmail. Please retry.');
  }
  const result = await mail(token, 'You made the Knock Knock promoter crew',text,null,email,html);
  if (!result?.id) throw new Error('Gmail did not confirm the send.');
  return result.id;
}

export async function sendCrewPasswordEmail(env,email,link) {
  const token=await accessToken(env);
  if (!token) throw new Error('Missing Google access token.');
  const subject=link ? 'Reset your Knock Knock promoter password' : 'Your Knock Knock promoter password changed';
  const text=link
    ? ['Reset your Knock Knock promoter password', '', 'Open this link to choose a new password:', link, '',
      'This link expires in 30 minutes and can only be used once. If you did not request this, you can ignore this email.'].join('\n')
    : 'Your promoter password has changed, and your old sessions have been signed out. If this wasn’t you, contact knockknockox@gmail.com.';
  const receipt=await mail(token,subject,text,null,email);
  if (!receipt?.id) throw new Error('Gmail did not confirm the send.');
  return receipt.id;
}

async function meeting(token, row, data) {
  // Stable Calendar ID makes retrying a partially delivered submission safe.
  const id = "cc" + row.id.toString(16).padStart(12,"0");
  const path = "/calendar/v3/calendars/" + encodeURIComponent(TEAM) + "/events";
  const found = await fetch(GOOGLE + path + "/" + id, {headers:{Authorization:"Bearer " + token}});
  if (found.ok) return "A calendar hold already exists.";
  if (found.status !== 404) throw new Error("Calendar lookup failed: " + found.status);
  const wall = data.date + "T" + data.time + ":00";
  const guess = new Date(wall + "Z");
  const uk = new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/London",timeZoneName:"shortOffset"}).formatToParts(guess);
  const summer = uk.some(p => p.type === "timeZoneName" && p.value === "GMT+1");
  const start = new Date(guess.getTime() - (summer ? 3600000 : 0));
  const roundTrip = new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/London",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(start);
  if (roundTrip !== wall.slice(0,16).replace("T"," ") || start <= new Date())
    return "Please arrange a new meeting time.";
  const end = new Date(start.getTime()+1800000);
  const times = {timeMin:start.toISOString(),timeMax:end.toISOString()};
  const availability = await google(token,"/calendar/v3/freeBusy",{method:"POST",body:JSON.stringify({...times,items:[{id:TEAM}]})});
  const calendar = availability.calendars[TEAM];
  if (!calendar || calendar.errors?.length) throw new Error("Calendar availability unavailable");
  if (calendar.busy.length) return "The requested time is busy. Please arrange another time.";
  await google(token,path,{method:"POST",body:JSON.stringify({id,summary:"Venue chat request — "+data.venue,
    description:"Pending team confirmation.\n"+data.name+"\n"+data.email+"\n"+data.mobile+"\n"+data.notes,
    status:"tentative",visibility:"private",start:{dateTime:times.timeMin},end:{dateTime:times.timeMax}})});
  return "A private 30-minute hold is on the calendar. Please confirm with the venue.";
}

export async function runScheduled(event, env) {
  if (!env.GOOGLE_REFRESH_TOKEN || !env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return;
  const db = env.DB;
  await db.exec("CREATE TABLE IF NOT EXISTS delivery (key TEXT PRIMARY KEY, state TEXT, started INTEGER)");
  await db.exec("CREATE TABLE IF NOT EXISTS entries (id INTEGER PRIMARY KEY, kind TEXT, received TEXT, details TEXT)");
  const weekly = event.cron === WEEKLY;
  const day = new Date(event.scheduledTime).toISOString().slice(0,10);
  const key = weekly ? "export-" + day : "notifications";
  // One processor at a time; a crashed job releases its lease after 15 minutes.
  const lock = await db.prepare("INSERT INTO delivery VALUES (?, 'running', unixepoch()) ON CONFLICT(key) DO UPDATE SET state='running',started=unixepoch() WHERE state='idle' OR (state='running' AND started<unixepoch()-900)").bind(key).run();
  if (!lock.meta.changes) return;
  try {
    if (weekly) {
      const {results} = await db.prepare("SELECT * FROM entries ORDER BY id").all();
      const attachment = JSON.stringify(results.map(row=>({...row,details:JSON.parse(row.details)})));
      await mail(await accessToken(env),"Knock Knock weekly database export "+day,results.length+" saved submissions attached.",attachment);
      await db.prepare("UPDATE delivery SET state='done' WHERE key=?").bind(key).run();
    } else {
      const {results} = await db.prepare("SELECT * FROM entries WHERE NOT EXISTS (SELECT 1 FROM delivery WHERE key='entry-' || entries.id AND state='done') ORDER BY id LIMIT 10").all();
      if (!results.length) return;
      const token = await accessToken(env);
      for (const row of results) {
        const data = JSON.parse(row.details);
        const status = row.kind === "venues" ? await meeting(token,row,data) : "";
        const body = Object.entries(data).map(([k,v])=>k+": "+v).join("\n");
        await mail(token,"Knock Knock "+row.kind+" submission #"+row.id,body+"\n\n"+status);
        await db.prepare("INSERT OR REPLACE INTO delivery VALUES (?, 'done', unixepoch())").bind("entry-"+row.id).run();
      }
    }
  } finally {
    await db.prepare("UPDATE delivery SET state='idle' WHERE key=? AND state='running'").bind(key).run();
  }
}

export async function sendPromoterSaleAlerts(env) {
  const now = Math.floor(Date.now()/1000);
  const db = env.DB;
  const {results} = await db.prepare('SELECT * FROM crew_sale_alerts WHERE message_id IS NULL AND retry_at<=? ORDER BY id LIMIT 10').bind(now).all();
  if (!results.length) return;
  let token;
  try { token = await accessToken(env); }
  catch { console.error(JSON.stringify({event:'promoter_sale_alert_oauth_failed'})); return; }
  for (const sale of results) {
    const lease = now+600;
    const claim = await db.prepare('UPDATE crew_sale_alerts SET retry_at=? WHERE id=? AND message_id IS NULL AND retry_at<=?').bind(lease,sale.id,now).run();
    if (!claim.meta.changes) continue;
    try {
      const subject=sale.milestone ? 'Knock Knock: promoter unlocked an extra ticket' : 'Knock Knock: promoter ticket sales';
      const body=[sale.email, 'New ticket sales: '+sale.tickets,'Lifetime tickets sold: '+sale.lifetime,
        ...(sale.event ? ['Event ID: '+sale.event] : []),
        ...(sale.milestone ? ['Create a separate one-ticket complimentary code in FIXR, then activate it on the promoter’s admin profile.'] : []),
        'https://knockknockox.com/crew/admin.html?page=promoters&email='+encodeURIComponent(sale.email)].join('\n');
      const receipt=await mail(token,subject,body,null);
      if (!receipt?.id) throw new Error('Missing Gmail receipt');
      await db.prepare('UPDATE crew_sale_alerts SET message_id=?,retry_at=0 WHERE id=? AND retry_at=?').bind(receipt.id,sale.id,lease).run();
    } catch { console.error(JSON.stringify({event:'promoter_sale_alert_retry',alert:sale.id})); }
  }
}

export async function sendSupportNotifications(env) {
  const db = env.DB;
  const now = Math.floor(Date.now()/1000);
  const {results} = await db.prepare(`SELECT h.id,h.email,h.topic,h.created FROM crew_help h
    LEFT JOIN crew_help_delivery d ON d.id=h.id
    WHERE d.gmail_id IS NULL AND COALESCE(d.retry_at,0)<=? ORDER BY h.created LIMIT 10`).bind(now).all();
  if (!results.length) return;
  let token;
  try {
    token = await accessToken(env);
    if (!token) throw new Error('Missing token');
  } catch {
    console.error(JSON.stringify({event:'support_email_oauth_failed'}));
    return;
  }
  for (const item of results) {
    const lease=now+300;
    const claim=await db.prepare(`INSERT INTO crew_help_delivery(id,retry_at) VALUES(?,?)
      ON CONFLICT(id) DO UPDATE SET retry_at=excluded.retry_at WHERE gmail_id IS NULL AND retry_at<=?`).bind(item.id,lease,now).run();
    if (!claim.meta.changes) continue;
    try {
      const text=['Promoter: '+item.email,'Category: '+item.topic,'Submitted: '+item.created,'Reference: '+item.id,
        '', 'Read and manage the message on the staff support board.',
        'https://knockknockox.com/crew/boards/?board=promoter-support'].join('\n');
      const receipt=await mail(token,'Knock Knock promoter support',text,null);
      if (!receipt?.id) throw new Error('Missing Gmail receipt');
      await db.prepare('UPDATE crew_help_delivery SET gmail_id=?,retry_at=0 WHERE id=? AND retry_at=?').bind(receipt.id,item.id,lease).run();
    } catch { console.error(JSON.stringify({event:'support_email_pending_retry',reference:item.id})); }
  }
}

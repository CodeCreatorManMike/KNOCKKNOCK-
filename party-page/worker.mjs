import { syncAutomaticMissions } from './engagement.mjs';
import { handleCrew, sendQueuedInvites } from './crew.mjs';
import { sendCrewMail } from './notifications.mjs';
import { syncFixrDaily, syncStarters } from './fixr-daily.mjs';
import { syncBoards } from './site-export.mjs';
import { runScheduled, sendPromoterSaleAlerts, sendSupportNotifications } from "./notifications.mjs";
import survey from "./dist/survey.json" with { type: "json" };
const djPlatforms = ['instagram', 'tiktok', 'snapchat'];
const djSocialFields = Object.fromEntries(djPlatforms.flatMap(key => [[key, 120], [key + '_followers', 10]]));
const formFields = new Map([
  ["/api/newsletter", { email: 254, consent: 100 }],
  ["/api/promoters", { name: 100, email: 254, instagram: 120, snapchat: 120, pitch: 2000 }],
  ["/api/djs", { name: 100, email: 254, mobile: 24, ...djSocialFields }],
  ["/api/venues", { name: 100, email: 254, mobile: 24, notes: 2000, venue: 160, date: 10, time: 5 }],
]);

const optionalFields = new Set(['notes']);
const surveyFields = {};
for (const q of survey) {
  surveyFields[q.id] = q.type === 'text' ? 300 : q.multiple ? 2000 : 120;
  if (q.type === 'text') optionalFields.add(q.id);
  if (q.other) surveyFields[q.id + "_note"] = 300;
}
formFields.set("/api/survey", surveyFields);

function reply(status, message) {
  return Response.json({ message }, { status, headers: { "Cache-Control": "no-store" } });
}

async function readForm(request) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let body = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 32768) {
      await reader.cancel();
      return null;
    }
    body += decoder.decode(value, { stream: true });
  }
  return size ? new URLSearchParams(body + decoder.decode()) : null;
}

const londonClock = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

export default {
  async scheduled(event, env) {
    await env.DB.prepare("INSERT OR REPLACE INTO crew_health VALUES('scheduler',unixepoch(),'running')").run();
    const outcomes=await Promise.allSettled([syncFixrDaily(env,event.scheduledTime).then(()=>syncStarters(env,event.scheduledTime)).finally(()=>sendCrewMail(env)), sendQueuedInvites(env), runScheduled(event, env), syncBoards(env), sendPromoterSaleAlerts(env), sendSupportNotifications(env),syncAutomaticMissions(env,event.scheduledTime),
      env.DB.prepare('DELETE FROM crew_password_resets WHERE expires<=unixepoch()').run()]);
    const names=['FIXR or mail','invitations','form mail','board exports','sales alerts','support','automatic missions','reset cleanup'];
    const failed=names.filter((name,i)=>outcomes[i].status==='rejected');
    await env.DB.prepare("INSERT OR REPLACE INTO crew_health VALUES('scheduler',unixepoch(),?)")
      .bind(failed.length?'Failed · '+failed.join(', '):'Completed').run();
    if(failed.length) throw Error('Scheduled tasks failed: '+failed.join(', '));
  },
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/crew/boards") return Response.redirect(new URL("/crew/boards/", url), 302);
    if (url.pathname === "/crew/boards/") url.pathname = "/crew/boards/index.html";
    if (url.pathname.startsWith("/api/crew/")) {
      const result = await handleCrew(request, env, ctx);
      if(result.ok && url.pathname==='/api/crew/access/retry-sync') {
        ctx.waitUntil(syncFixrDaily(env,Date.now(),true).finally(()=>sendCrewMail(env)));
      }
      if (result.ok && ["/api/crew/payout", "/api/crew/admin/paid", "/api/crew/access/paid", "/api/crew/access/cancel", "/api/crew/help"].includes(url.pathname)) ctx.waitUntil(syncBoards(env));
      if (result.ok && ["/api/crew/admin/sales","/api/crew/access/sale-snapshot","/api/crew/access/fixr-report"].includes(url.pathname)) ctx.waitUntil(sendPromoterSaleAlerts(env));
      if (result.ok && /\/(payout|paid|cancel)$/.test(url.pathname)) ctx.waitUntil(sendCrewMail(env));
      if(result.ok && url.pathname==='/api/crew/access/sheet-corrections') {
        ctx.waitUntil(Promise.all([sendCrewMail(env),sendPromoterSaleAlerts(env)]));
      }
      if (result.ok && url.pathname === "/api/crew/help") ctx.waitUntil(sendSupportNotifications(env));
      return result;
    }
    if (url.pathname === "/crew" || url.pathname === "/crew/") url.pathname = "/crew/index.html";
    if (url.pathname === "/crew/finance" || url.pathname === "/crew/finance/") url.pathname = "/crew/finance.html";
    if (request.method !== "POST") {
      if (url.pathname === "/") url.pathname = "/index.html";
      return env.ASSETS.fetch(new Request(url, request));
    }
    const fields = formFields.get(url.pathname);
    if (!fields) return reply(404, "Unknown form.");
    const origin = request.headers.get("Origin");
    if (origin && origin !== url.origin) return reply(403, "Open the form on the local site.");
    if (request.headers.get("Content-Type")?.split(";")[0].trim() !== "application/x-www-form-urlencoded")
      return reply(415, "Use the form on this site.");

    const entry = {};
    try {
      const form = await readForm(request);
      if (!form) return reply(413, "Please shorten your entry.");
      if (form.size > Object.keys(fields).length) return reply(400, "Check the fields and try again.");
      for (const [key, max] of Object.entries(fields)) {
        const value = (form.get(key) ?? "").trim();
        const optionalSocial = url.pathname === "/api/djs" && Object.hasOwn(djSocialFields, key);
        if ((!value && !optionalSocial && !optionalFields.has(key) && !key.endsWith("_note")) || [...value].length > max)
          return reply(400, "Check the fields and try again.");
        entry[key] = value;
      }
    } catch {
      return reply(400, "Check the fields and try again.");
    }
    if (url.pathname === "/api/survey") {
      for (const q of survey) {
        if (q.type === 'text') continue;
        let values = [entry[q.id]];
        if (q.multiple && entry[q.id].startsWith("[")) {
          try { values = JSON.parse(entry[q.id]); } catch { return reply(400, "Check the fields and try again."); }
        }
        const exclusive = Array.isArray(q.exclusive) ? q.exclusive : [q.exclusive];
        if (!Array.isArray(values) || !values.length || values.length > (q.limit || 1) || values.some(value => !q.choices.includes(value)) ||
            new Set(values).size !== values.length || (values.length > 1 && values.some(value => exclusive.includes(value))) ||
            (entry[q.id + "_note"] && !values.includes(q.other)))
          return reply(400, "Check the fields and try again.");
        if (q.multiple) entry[q.id] = values;
      }
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(entry.email))
      return reply(400, "Please enter a valid email address.");
    if (url.pathname === "/api/djs") {
      if (!djPlatforms.some(key => entry[key])) return reply(400, "Add at least one social account.");
      for (const key of djPlatforms) {
        const count = entry[key + '_followers'];
        if (entry[key] ? !/^\d{1,10}$/.test(count) : count !== '')
          return reply(400, "Add both a profile and a whole-number follower count for each account.");
        if (!entry[key]) { delete entry[key]; delete entry[key + '_followers']; }
      }
    }
    if (entry.mobile) {
      if (!/^(?:0|\+44)7[1-57-9][0-9]{8}$/.test(entry.mobile.replace(/\s/g, "")))
        return reply(400, "Enter a UK mobile number, for example 07700 900123.");
    }
    if (entry.date) {
      const parsed = new Date(entry.date + "T00:00:00Z");
      if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0,10) !== entry.date ||
          !/^([01]\d|2[0-3]):[0-5]\d$/.test(entry.time))
        return reply(400, "Check the fields and try again.");
      if (entry.date + " " + entry.time <= londonClock.format(new Date()))
        return reply(400, "Choose a future meeting time.");
    }
    const newsletter = url.pathname === "/api/newsletter";
    if (newsletter && entry.consent !== "Email me about Knock Knock events and offers.")
      return reply(400, "Please confirm your email preference.");
    if (newsletter) entry.email = entry.email.toLowerCase();
    try {
      const writes = await env.DB.batch([
        env.DB.prepare("CREATE TABLE IF NOT EXISTS entries (id INTEGER PRIMARY KEY, kind TEXT, received TEXT, details TEXT)"),
        ...(newsletter ? [env.DB.prepare("CREATE UNIQUE INDEX IF NOT EXISTS newsletter_email ON entries(lower(json_extract(details,'$.email'))) WHERE kind='newsletter'")] : []),
        env.DB.prepare("INSERT OR IGNORE INTO entries(kind, received, details) VALUES (?, CURRENT_TIMESTAMP, ?)").bind(url.pathname.slice(5), JSON.stringify(entry)),
      ]);
      if (writes.at(-1).meta.changes) {
        ctx.waitUntil(syncBoards(env, writes.at(-1).meta.last_row_id));
      }
    } catch {
      return reply(503, "Couldn’t save your entry. Please try again.");
    }
    if (url.pathname === "/api/djs") return reply(201, "Thanks! Your DJ application is with the team.");
    if (newsletter) return reply(201, "You’re on the list. See you on a Friday!");
    if (url.pathname === "/api/survey") return reply(201, "Thanks for your answers.");
    return reply(201, entry.date
      ? "Your meeting request is saved. Your preferred time is awaiting confirmation."
      : "Thanks! Your promoter application is saved for the team.");
  },
};

import {teamMailer} from './notifications.mjs';
// Separate scheduled Worker. No public routes or browser credentials. Only read aggregate health data.
export default {
  async scheduled(event,env) {
    try { await env.DB.prepare("INSERT OR REPLACE INTO crew_health VALUES('monitor',unixepoch(),'running')").run(); }
    catch { console.error('Monitor heartbeat unavailable'); }
    const day=new Date(event.scheduledTime).toISOString().slice(0,10);
    let issue;
    try {
      const row=await env.DB.prepare(`SELECT
        (SELECT state FROM crew_sync WHERE day=?) state,
        (SELECT COUNT(*) FROM crew_mail WHERE receipt IS NULL AND
          (attempts>0 OR (payout IS NOT NULL AND retry_at=0 AND EXISTS
            (SELECT 1 FROM crew_payouts p WHERE p.id=crew_mail.payout AND unixepoch(p.created)<unixepoch()-900)))) queued,
        (SELECT COUNT(*) FROM board_exports WHERE retry_after>0 AND kind='payout') board
      `).bind(day).first();
      const problems=[];
      if(row.state!=='done') problems.push('Night Shift report '+(row.state||'missing'));
      if(row.queued) problems.push(row.queued+' unconfirmed emails');
      if(row.board) problems.push(row.board+' payout board writes waiting for retry');
      issue=problems.join(' · ');
      if(!issue) return;
      const claim=await env.DB.prepare(`INSERT OR IGNORE INTO delivery VALUES(?,'running',unixepoch())`)
        .bind('watchdog-'+day+'-'+issue).run();
      if(!claim.meta.changes) return;
    } catch {
      issue='Could not read the production ledger. Check Cloudflare D1.';
    }
    try {
      const send=await teamMailer(env);
      const subject='Knock Knock · daily checks need attention';
      const body=day+' · '+issue+'\nhttps://knockknockox.com/crew/admin.html?page=payouts';
      await send(subject,body,undefined,'watchdog-'+day+'-'+issue).catch(async error=>{
        if(!env.RESEND_API_KEY || !env.TEAM_EMAIL) throw error;
        const backup=await teamMailer({TEAM_EMAIL:env.TEAM_EMAIL});
        await backup(subject,body);
      });
    } catch(error) {
      await env.DB.prepare("DELETE FROM delivery WHERE key=?").bind('watchdog-'+day+'-'+issue).run();
      throw error;
    }
  }
};

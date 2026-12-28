import { mountMissions } from './missions.js?v=1';
import { fillCup } from './cupman.js';
const $ = id => document.getElementById(id);
const tierArt = ['/assets/sticker-cup.webp','/assets/sticker-camera.webp','/instagram/runner-ice-cube.jpg','/assets/disco-ball-360.webp'];
const pounds = pence => new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', minimumFractionDigits: pence % 100 ? 2 : 0 }).format(pence / 100);
const params = new URLSearchParams(location.search);
const totalSales = data => data.events.reduce((sum, event) => sum + event.sold, 0);
let resetToken = '';
let account, registering = false, audio, polling, refreshing = false, requestVersion = 0;

async function api(route, body) {
  const options = { cache: 'no-store', credentials: 'same-origin' };
  if (body !== undefined) Object.assign(options, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  const response = await fetch('/api/crew/' + route, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) {
    const error = new Error(data.error || 'The portal is unavailable. Please try again.');
    error.status = response.status;
    throw error;
  }
  return data;
}
function setRegistration(value) {
  registering = value;
  $('auth-heading').textContent = value ? 'Create your account' : 'Sign in';
  $('auth-submit').textContent = value ? 'Create account' : 'Sign in';
  $('auth-intro').textContent = value ? 'Use the invite code from the Knock Knock team.' : 'Get your ticket link, track your sales and collect your rewards.';
  $('switch').hidden = !value;
  $('forgot-password').hidden = value;
  $('invite-label').hidden = !value;
  $('auth').elements.invite.required = value;
  $('auth').elements.password.autocomplete = value ? 'new-password' : 'current-password';
  $('auth').elements.password.minLength = value ? 12 : 1;
  $('auth-message').textContent = '';
}
$('switch').onclick = () => setRegistration(false);

function showRecovery(complete) {
  $('sign-in-panel').hidden = true;
  $('recovery-panel').hidden = false;
  $('recovery-request').hidden = complete;
  $('recovery-complete').hidden = !complete;
  $('recovery-resend').hidden = !complete;
  $('recovery-heading').textContent = complete ? 'Choose a new password' : 'Reset your password';
  $('recovery-message').textContent = '';
  $('recovery-heading').focus();
}
function leaveRecovery() {
  resetToken = '';
  $('recovery-complete').reset();
  $('recovery-panel').hidden = true;
  $('sign-in-panel').hidden = false;
  setRegistration(false);
  $('auth').elements.email.focus();
}
$('forgot-password').onclick = () => {
  $('recovery-request').elements.email.value = $('auth').elements.email.value;
  $('auth').elements.password.value = '';
  showRecovery(false);
};
$('recovery-back').onclick = leaveRecovery;
$('recovery-resend').onclick = () => {
  resetToken = '';
  $('recovery-complete').reset();
  showRecovery(false);
};
$('recovery-request').onsubmit = async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = event.submitter;
  button.disabled = true;
  try {
    const result = await api('password-reset/request', {email:form.elements.email.value});
    $('recovery-message').textContent = result.message;
  } catch (error) { $('recovery-message').textContent = error.message; }
  finally { button.disabled = false; }
};
$('recovery-complete').onsubmit = async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const password = form.elements.password.value;
  if (password !== form.elements.confirmation.value) {
    $('recovery-message').textContent = 'The passwords don’t match.';
    form.elements.confirmation.focus();
    return;
  }
  const button = event.submitter;
  button.disabled = true;
  try {
    await api('password-reset/complete',{token:resetToken,password});
    leaveRecovery();
    $('auth-message').textContent = 'Password updated. Sign in with your new password.';
  } catch (error) { $('recovery-message').textContent = error.message; }
  finally { button.disabled = false; }
};
$('auth').onsubmit = async e => {
  e.preventDefault();
  $('auth-submit').disabled = true;
  try {
    await api(registering ? 'register' : 'login', Object.fromEntries(new FormData(e.target)));
    $('auth').reset();
    await refresh();
  } catch (err) { $('auth-message').textContent = err.message; }
  finally { $('auth-submit').disabled = false; }
};
function clearSession() {
  requestVersion++;
  clearInterval(polling);
  polling = null;
  account = null;
  $('missions').replaceChildren();
  $('missions').onmissionsrefresh=null;
  for (const kind of ['starter', 'bonus']) {
    $(kind + '-ticket-share').hidden = true;
    $(kind + '-ticket-code').textContent = '';
    $(kind + '-ticket-copy-status').textContent = '';
  }
  $('dashboard').hidden = true;
  $('entry').hidden = false;
  $('help-form').reset();
  $('request-form').reset();
  $('request-details').open=false;
  $('request-status').textContent='';
  $('logout').hidden = true;
  $('feedback').textContent = '';
  setRegistration(false);
}
$('logout').onclick = async () => {
  try { await api('logout', {}); clearSession(); }
  catch (err) { $('feedback').textContent = err.message; }
};
function eventLink(value) {
  try { const url = new URL(value); return url.protocol === 'https:' ? url.href : ''; }
  catch { return ''; }
}
function announceSale(milestone) {
  const card = document.querySelector('.scorecard');
  card.classList.remove('celebrate', 'milestone');
  void card.offsetWidth;
  card.classList.add('celebrate');
  if (milestone) card.classList.add('milestone');
  if (!audio || audio.state !== 'running') return;
  (milestone ? [440, 554, 659, 880] : [523, 659]).forEach((frequency, i) => {
    const osc = audio.createOscillator(), gain = audio.createGain();
    const start = audio.currentTime + i * .085;
    osc.frequency.value = frequency;
    gain.gain.setValueAtTime(.0001, start);
    gain.gain.exponentialRampToValueAtTime(.075, start + .012);
    gain.gain.exponentialRampToValueAtTime(.0001, start + .16);
    osc.connect(gain).connect(audio.destination);
    osc.start(start); osc.stop(start + .17);
  });
}
$('sound').onclick = async () => {
  try {
    if (!audio) audio = new AudioContext();
    if ($('sound').getAttribute('aria-pressed') === 'true') await audio.suspend();
    else await audio.resume();
    $('sound').setAttribute('aria-pressed', String(audio.state === 'running'));
    $('sound').textContent = audio.state === 'running' ? 'Sound on' : 'Sound off';
  } catch { $('feedback').textContent = 'Sound is unavailable in this browser.'; }
};
function renderProgress(previous) {
  const sold = totalSales(account);
  const settled = account.events.reduce((sum, event) => sum + event.settled, 0);
  const milestones=account.tiers.map((tier,index)=>({...tier,art:tierArt[index]}));
  const current = milestones.findLast(milestone => milestone.count <= sold);
  const next = milestones.find(milestone => milestone.count > sold);
  const goal = next?.count ?? milestones.at(-1).count;
  const floor = current?.count ?? 0;
  const cupLevel = next ? 100 * (sold-floor) / (goal-floor) : 100;
  if (sold !== previous) fillCup(cupLevel, sold > (previous ?? 0));
  const reported = account.salesReported;
  $('count').textContent = reported ? sold : '—';
  $('sales-source').textContent = reported
    ? 'Last recorded FIXR totals. Check your Rep Portal for recent sales.'
    : 'Awaiting your FIXR sales report. Check your Rep Portal for current sales.';
  const rep = account.events.find(event => event.rep_rank != null);
  $('rep-rank').hidden = !rep;
  if (rep) {
    $('rep-rank').textContent = 'Night Shift · Rank ' + rep.rep_rank + ' of ' + rep.rep_count;
    const date = new Date(rep.reported_at * 1000).toLocaleString('en-GB', {
      day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',timeZone:'Europe/London'
    });
    $('sales-source').textContent = 'FIXR import · ' + date + ' UK time';
    if(rep.corrected) {
      $('rep-rank').textContent+=' · FIXR ranking';
      $('sales-source').textContent+=' · Team correction applied to '+rep.fixr_sold+' FIXR sales';
    }
  }
  $('tier-name').textContent = reported ? (current?.name ?? 'New recruit') : 'Pending';
  $('tier-settled').textContent = settled + ' verified of ' + sold + ' sold';
  $('next-title').textContent = next ? next.name + ' · +' + pounds(next.cash) : 'Top tier reached';
  const remaining = next ? next.count - sold : 0;
  $('next-description').textContent = next
    ? remaining + (remaining === 1 ? ' more ticket' : ' more tickets') + ' to unlock your next bonus.'
    : 'All four bonuses unlocked.';
  if (!reported) {
    $('tier-settled').textContent = 'Waiting for confirmed sales';
    $('next-description').textContent = 'Your progress will update once the team records your FIXR totals.';
  }
  const progress = Math.min(goal, sold);
  document.querySelector('.scorecard').style.setProperty('--level', (progress / goal * 100) + '%');
  const meter = document.querySelector('.meter');
  meter.parentElement.hidden = !reported;
  meter.setAttribute('aria-valuemax', goal);
  meter.setAttribute('aria-valuenow', progress);
  $('meter-goal').textContent = goal + ' tickets';
  $('cupman').setAttribute('aria-label',sold+' tickets sold. '+(next?remaining+' to '+next.name:'Top tier reached'));
  $('badge-count').textContent = reported ? milestones.filter(m => sold >= m.count).length + ' of ' + milestones.length + ' unlocked' : 'Awaiting sales';
  let bonuses = 0;
  $('badges').replaceChildren(...milestones.map(m => {
    bonuses += m.cash;
    const tile = document.createElement('article');
    const earned = sold >= m.count;
    tile.className = 'badge' + (earned ? ' earned' : '') + (m === next ? ' next-tier' : '');
    const art = document.createElement('img'); art.alt = ''; art.src = m.art;
    const seal = document.createElement('div'); seal.className = 'seal'; seal.append(art);
    const title = document.createElement('h3'); title.textContent = m.name;
    const target = document.createElement('span'); target.textContent = m.count + ' tickets sold';
    const bonus = document.createElement('strong'); bonus.textContent = '+' + pounds(m.cash) + ' bonus';
    const total = document.createElement('span'); total.textContent = pounds(bonuses) + ' in bonuses so far';
    const state = document.createElement('span'); state.className = 'badge-state';
    state.textContent = !reported ? 'Pending' : m === current ? 'Current tier' : m === next ? 'Next tier' : earned ? 'Unlocked' : 'Locked';
    tile.append(seal, title, target, bonus, total, state);
    if (m === milestones[0]) {
      const perkLink = document.createElement('a');
      perkLink.href = '#bonus-ticket-card';
      perkLink.textContent = '+1 free ticket at 10 sales';
      tile.append(perkLink);
    }
    return tile;
  }));
  if (previous !== undefined && sold > previous) {
    announceSale(false);
    $('feedback').textContent = 'Ticket tally updated to ' + sold + '.';
  }
}
function renderTicketPerks(data) {
  const sold = totalSales(data);
  const perk = data.perk || {};
  const unlocked = Boolean(perk.unlocked);
  $('starter-ticket-label').textContent = perk.starter_active ? 'Ready to share' : 'FIXR setup pending';
  $('starter-ticket-status').textContent = perk.starter_active
    ? 'Send your code to anyone. They enter it at FIXR checkout for Night Shift. It covers up to two tickets total.'
    : 'Your two tickets are reserved. Wait until your code is marked ready before sharing it.';
  if(perk.redeemed) {
    $('starter-ticket-label').textContent='Both tickets claimed';
    $('starter-ticket-status').textContent='Your two free tickets have been used. Sell 10 tickets to unlock your extra ticket.';
  }
  const goal = Number($('bonus-ticket-progress').max);
  const progress = unlocked ? goal : Math.min(goal,sold);
  const remaining = goal - progress;
  $('bonus-ticket-label').textContent = unlocked ? 'Unlocked' : remaining ? 'Locked' : 'Awaiting confirmation';
  $('bonus-ticket-card').classList.toggle('perk-unlocked', unlocked);
  $('bonus-ticket-progress').value = progress;
  $('bonus-ticket-count').textContent = progress + ' / ' + goal + ' sold';
  $('bonus-ticket-remaining').textContent = unlocked ? 'Goal reached' : remaining ? remaining + ' to go' : 'Goal reached';
  $('bonus-ticket-status').textContent = unlocked
    ? (perk.bonus_code ? 'Your extra ticket is ready. Use this code in FIXR checkout.' : 'You’ve earned it. Your FIXR code will appear here once the team activates it.')
    : remaining ? 'Your extra ticket unlocks when the tenth sale is recorded.' : 'The team is confirming your unlock.';
  if (!data.salesReported && !unlocked) {
    $('bonus-ticket-label').textContent = 'Pending';
    $('bonus-ticket-count').textContent = 'Awaiting FIXR totals';
    $('bonus-ticket-remaining').textContent = '';
    $('bonus-ticket-progress').value = 0;
    $('bonus-ticket-status').textContent = 'Your third ticket unlocks at 10 recorded sales.';
  }
  for (const [kind,code] of [['starter',perk.starter_code],['bonus',perk.bonus_code]]) {
    const codeField = $(kind + '-ticket-code');
    if (codeField.textContent !== (code || '')) {
      $(kind + '-ticket-copy-status').textContent = '';
      codeField.textContent = code || '';
    }
    $(kind + '-ticket-share').hidden = !code || (kind==='starter' && Boolean(perk.redeemed));
  }
}
for (const kind of ['starter', 'bonus']) {
  $(kind + '-ticket-copy').onclick = async () => {
    const code = account?.perk?.[kind + '_code'];
    if (!code) return;
    const status = $(kind + '-ticket-copy-status');
    try {
      await navigator.clipboard.writeText(code);
      if (account?.perk?.[kind + '_code'] === code) status.textContent = 'Code copied.';
    } catch {
      if (account?.perk?.[kind + '_code'] !== code) return;
      const range = document.createRange();
      range.selectNodeContents($(kind + '-ticket-code'));
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      status.textContent = 'Code selected. Copy it manually.';
    }
  };
}
function renderAccount(data) {
  const previous = account ? totalSales(account) : undefined;
  const justUnlocked = previous !== undefined && !account.perk?.unlocked && data.perk?.unlocked;
  if(account?.email!==data.email)mountMissions($('missions'),api);
  else if(data.events.some(e=>!account.events.some(old=>old.id===e.id&&old.fixr_sold===e.fixr_sold&&old.url===e.url))) {
    $('missions').onmissionsrefresh?.();
  }
  account = data;
  $('entry').hidden = true; $('dashboard').hidden = false;
  $('logout').hidden = false;
  if (!$('help-form').elements.email.value) $('help-form').elements.email.value = data.email;
  renderProgress(previous);
  const pending=data.payouts.some(p=>p.status==='pending');
  const stale=data.events.some(e=>e.id==='NIGHT_SHIFT' && (!e.reported_at || Date.now()/1000-e.reported_at>93600));
  if(stale) $('sales-source').textContent+=' · Refresh overdue. Payment requests paused.';
  $('bonus-balance').textContent=pounds(data.available)+' available to request';
  $('bonus-note').textContent=pounds(data.earned)+' in lifetime bonuses · '+pounds(data.confirmed)+' verified for payment.'
    +(pending?' Your request is awaiting review.':'');
  $('request-details').hidden=pending || !data.available || stale;
  if(previous!==undefined && previous!==totalSales(data)) {
    $('request-details').open=false;
    $('request-form').reset();
  }
  if($('request-details').hidden) {
    $('request-details').open=false;
    $('request-form').reset();
  }
  $('request-button').textContent='Request '+pounds(data.available)+' from Knock Knock';
  $('history').replaceChildren(...data.payouts.map(p => {
    const row = document.createElement('li'), amt = document.createElement('b'), time = document.createElement('time'), status = document.createElement('span');
    amt.textContent = pounds(p.amount);
    const date = new Date(typeof p.created === 'number' && p.created < 1e12 ? p.created * 1000 : p.created);
    time.textContent = Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('en-GB');
    status.textContent = p.status; row.append(amt, time, status); return row;
  }));
  if (!data.payouts.length) { const row = document.createElement('li'); row.textContent = 'No cash-outs yet.'; $('history').append(row); }
  const assets = data.assets || [];
  const isAnnouncement = asset => /^Announcement: /i.test(asset.title);
  function assetCard(asset) {
    const row=document.createElement('article'), title=document.createElement('h3'), content=document.createElement(asset.kind==='message'?'p':'a');
    title.textContent=asset.event_name+' · '+asset.title.replace(/^Announcement: /i,'');
    if(asset.kind==='message') { content.textContent=asset.content; content.style.whiteSpace='pre-wrap'; }
    else { const link=eventLink(asset.content); if(link) { content.href=link; content.target='_blank'; content.rel='noopener noreferrer'; content.textContent=asset.kind==='story'?'Open story asset ↗':'Open asset ↗'; } }
    row.append(title,content); return row;
  }
  $('announcement-assets').replaceChildren(...assets.filter(isAnnouncement).map(assetCard));
  const campaignAssets = assets.filter(asset => !isAnnouncement(asset));
  $('story-assets').replaceChildren(...campaignAssets.filter(asset => asset.kind === 'story').map(assetCard));
  $('campaign-assets').replaceChildren(...campaignAssets.filter(asset => asset.kind !== 'story').map(assetCard));
  renderTicketPerks(data);
  if (justUnlocked) {
    announceSale(true);
    $('feedback').textContent = 'Extra free ticket unlocked!';
  }
}
async function refresh() {
  const version = requestVersion;
  const data = await api('me');
  if (version !== requestVersion) return;
  renderAccount(data);
  if (!polling) polling = setInterval(refreshSales, 30000);
}
async function refreshSales() {
    if (document.hidden || refreshing || !account) return;
    refreshing = true;
    try { await refresh(); }
    catch (err) {
      if (err.status === 401) { clearSession(); $('auth-message').textContent = 'Your session expired. Sign in again.'; }
      else $('feedback').textContent = 'Sales refresh delayed. Retrying shortly.';
    } finally { refreshing = false; }
}
document.addEventListener('visibilitychange', refreshSales);
const hash = new URLSearchParams(location.hash.slice(1));
const invite = hash.get('invite') || params.get('invite');
if (hash.has('reset')) {
  resetToken = hash.get('reset');
  history.replaceState(null, '', location.pathname);
  showRecovery(true);
} else {
  if (invite) {
    $('auth').elements.invite.value = invite;
    setRegistration(true);
    history.replaceState(null, '', location.pathname);
  }
  refresh().catch(err => { if (err.status !== 401) $('auth-message').textContent = err.message; });
}

$('request-form').onsubmit = async event => {
  event.preventDefault();
  const form=event.currentTarget, button=$('request-button');
  button.disabled=true;
  try {
    const result=await api('payout',{...Object.fromEntries(new FormData(form)),amount:account.available});
    $('request-status').textContent='Request received for '+pounds(result.amount)+'. Reference '+result.id;
    $('request-details').open=false;
    $('request-details').hidden=true;
    await refresh().catch(()=>{});
  } catch(err) {
    $('request-status').textContent=err.status===503?'Check payment history before retrying. The request may have been saved.':err.message;
    await refresh().catch(()=>{});
  } finally {
    form.reset();
    button.disabled=false;
  }
};

$('help-form').onsubmit = async e => {
  e.preventDefault();
  const form=e.currentTarget, button=form.querySelector('button'); button.disabled=true;
  try {
    const result=await api('help',Object.fromEntries(new FormData(form)));
    $('help-status').textContent='Request received. Your reference is '+result.reference+'.';
    form.elements.message.value='';
  } catch(err) { $('help-status').textContent=err.message; }
  finally { button.disabled=false; }
};

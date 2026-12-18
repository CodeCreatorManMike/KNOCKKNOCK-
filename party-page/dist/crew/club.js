import { fillCup } from './cupman.js';
const $ = id => document.getElementById(id);
const firstReward = 20;
const pounds = pence => new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', minimumFractionDigits: pence % 100 ? 2 : 0 }).format(pence / 100);
const params = new URLSearchParams(location.search);
const totalSales = data => data.events.reduce((sum, event) => sum + event.sold, 0);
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
  $('invite-label').hidden = !value;
  $('auth').elements.invite.required = value;
  $('auth').elements.password.autocomplete = value ? 'new-password' : 'current-password';
  $('auth').elements.password.minLength = value ? 12 : 1;
  $('auth-message').textContent = '';
}
$('switch').onclick = () => setRegistration(false);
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
  $('dashboard').hidden = true;
  $('entry').hidden = false;
  $('help-form').reset();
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
  const reached = sold >= firstReward;
  fillCup(sold, previous !== undefined && sold > previous);
  $('count').textContent = sold;
  $('next-title').textContent = reached ? '20-ticket milestone reached' : 'First goal · 20 tickets';
  const remaining = Math.max(0, firstReward - sold);
  $('next-description').textContent = reached ? 'The team will confirm your qualifying sales.' :
    remaining + (remaining === 1 ? ' ticket' : ' tickets') + ' to the first reward milestone.';
  const progress = Math.min(firstReward, sold);
  document.querySelector('.scorecard').style.setProperty('--level', (progress / firstReward * 100) + '%');
  document.querySelector('.meter').setAttribute('aria-valuenow', progress);
  $('first-reward').classList.toggle('earned', reached);
  $('reward-state').textContent = reached ? 'Sales target met' : 'In progress';
  if (previous !== undefined && sold > previous) {
    announceSale(reached && previous < firstReward);
    $('feedback').textContent = 'Ticket tally updated to ' + sold + '.';
  }
}
function renderAccount(data) {
  const previous = account ? totalSales(account) : undefined;
  account = data;
  $('entry').hidden = true; $('dashboard').hidden = false;
  $('logout').hidden = false;
  if (!$('help-form').elements.email.value) $('help-form').elements.email.value = data.email;
  const links = data.events.filter(e => eventLink(e.url));
  $('links').replaceChildren(...links.map(event => {
    const row = document.createElement('div'), title = document.createElement('h3'), copy = document.createElement('button');
    const field = document.createElement('input');
    title.textContent = event.name;
    field.readOnly = true; field.value = event.url; field.setAttribute('aria-label',event.name+' ticket link');
    copy.className='secondary'; copy.textContent='Copy link';
    copy.onclick=async () => {
      try { await navigator.clipboard.writeText(event.url); $('feedback').textContent='Ticket link copied.'; }
      catch { field.select(); $('feedback').textContent='Your ticket link is selected for copying.'; }
    };
    const open = document.createElement('a');
    open.href = eventLink(event.url); open.target = '_blank'; open.rel = 'noopener noreferrer';
    open.textContent = 'Open ticket link ↗';
    row.append(title,field,copy,open); return row;
  }));
  $('link-empty').hidden = links.length > 0;
  $('history').replaceChildren(...data.payouts.map(p => {
    const row = document.createElement('li'), amt = document.createElement('b'), time = document.createElement('time'), status = document.createElement('span');
    amt.textContent = pounds(p.amount);
    const date = new Date(typeof p.created === 'number' && p.created < 1e12 ? p.created * 1000 : p.created);
    time.textContent = Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('en-GB');
    status.textContent = p.status; row.append(amt, time, status); return row;
  }));
  if (!data.payouts.length) { const row = document.createElement('li'); row.textContent = 'No cash-outs yet.'; $('history').append(row); }
  const assets = data.assets || [];
  $('campaign-assets').replaceChildren(...assets.map(asset => {
    const row=document.createElement('article'), title=document.createElement('h3'), content=document.createElement(asset.kind==='message'?'p':'a');
    title.textContent=asset.event_name+' · '+asset.title;
    if(asset.kind==='message') { content.textContent=asset.content; content.style.whiteSpace='pre-wrap'; }
    else { const link=eventLink(asset.content); if(link) { content.href=link; content.target='_blank'; content.rel='noopener noreferrer'; content.textContent=asset.kind==='story'?'Open story asset ↗':'Open asset ↗'; } }
    row.append(title,content); return row;
  }));
  $('assets-empty').hidden=assets.length>0;
  renderProgress(previous);
}
async function refresh() {
  const version = requestVersion;
  const data = await api('me');
  if (version !== requestVersion) return;
  renderAccount(data);
  if (!polling) polling = setInterval(async () => {
    if (document.hidden || refreshing) return;
    refreshing = true;
    try { await refresh(); }
    catch (err) {
      if (err.status === 401) { clearSession(); $('auth-message').textContent = 'Your session expired. Sign in again.'; }
      else $('feedback').textContent = 'Sales refresh delayed. Retrying shortly.';
    } finally { refreshing = false; }
  }, 30000);
}
  const invite = new URLSearchParams(location.hash.slice(1)).get('invite') || params.get('invite');
  if (invite) { $('auth').elements.invite.value = invite; setRegistration(true); history.replaceState(null, '', location.pathname); }
  refresh().catch(err => { if (err.status !== 401) $('auth-message').textContent = err.message; });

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

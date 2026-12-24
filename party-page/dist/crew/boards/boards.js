import {renderBoard, display, editable} from '../board-grid.js?v=staff-edit-1';

const api = 'https://iplqbrzaanwnjegdoibb.supabase.co';
const el = id => document.getElementById(id);
let key, token, currentBoard, generation = 0;

async function request(path, options = {}) {
  const response = await fetch(api + path, {
    ...options, cache: 'no-store', credentials: 'omit',
    headers: {apikey: key, ...(token && {Authorization: 'Bearer ' + token}), 'Content-Type': 'application/json'}
  });
  if (!response.ok) {
    const error = await response.json().catch(()=>({}));
    const code = error.error_code || error.code;
    const feedback = {invalid_credentials:'Email or password could not be verified. You can reset your password here.',
      email_not_confirmed:'Confirm your email using the link sent to your work address.',
      over_email_send_rate_limit:'Please wait before requesting another email.',
      '40001':'This record changed since you opened it. Cancel and reload the board.'};
    throw new Error(feedback[code] || (response.status === 401 ? 'Your session has expired. Sign in again.' : 'The request could not be completed.'));
  }
  return response.json();
}

function reset() {
  generation++;
  currentBoard = null;
  token = null;
  el('grid').replaceChildren();
  el('boards').replaceChildren();
  el('workspace').hidden = el('logout').hidden = true;
  el('login').hidden = false;
  el('activate').hidden = true;
}
let redraw;
async function fetchRows(filter, version) {
    const rows = [];
    let last = '';
    for (;;) {
      const page = await request('/rest/v1/kk_items?board_id=eq.' + filter + '&order=id.asc&limit=100' + (last ? '&id=gt.' + encodeURIComponent(last) : ''));
      if (version !== generation) return null;
      rows.push(...page);
      if (page.length < 100) break;
      last = page.at(-1).id;
    }
    return rows;
}
async function openBoard() {
  const version = ++generation;
  const id = el('boards').value;
  currentBoard = null;
  el('add-column').disabled = el('add').disabled = el('download').disabled = true;
  el('grid').replaceChildren();
  el('title').textContent = '';
  el('status').textContent = 'Loading board…';
  try {
    const filter = encodeURIComponent(id);
    const [board] = await request('/rest/v1/kk_boards?id=eq.' + filter + '&select=*');
    if (!board) throw new Error('This board is unavailable.');
    const rows = await fetchRows(filter, version);
    if (!rows || version !== generation) return;
    if(id==='crew-payouts') {
      board.groups=board.groups.map(group=>group.id==='paid'?{...group,title:'Closed · paid or cancelled'}:group);
    }
    currentBoard = {...board, rows};
    redraw = renderBoard(el('grid'), currentBoard, editRecord, editColumn);
    el('title').textContent = board.title;
    el('status').textContent = rows.length + ' records';
    el('add-column').disabled = el('add').disabled = el('download').disabled = false;
  } catch (error) { if (version === generation) el('status').textContent = error.message; }
}
async function showWorkspace() {
    const boards = await request('/rest/v1/kk_boards?select=id,title&order=title');
    if (!boards.length) throw new Error('No boards are available to this account.');
    el('boards').replaceChildren(...boards.map(board => new Option(board.title, board.id)));
    const linked = new URLSearchParams(location.search).get('board');
    if (boards.some(board => board.id === linked)) el('boards').value = linked;
    el('workspace').hidden = el('logout').hidden = false;
    el('login').hidden = true;
    await openBoard();
}
async function loadKey() {
  if (key) return;
  const config = await fetch('/crew/boards/config.json', {cache:'no-store'});
  const value = config.ok && (await config.json()).publishableKey;
  if (!value?.startsWith('sb_publishable_')) throw new Error('Staff sign-in is awaiting configuration.');
  key = value;
}
el('reset-password').onclick = async event => {
  const email = el('login').elements.email;
  if (!email.reportValidity()) return;
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await loadKey();
    const redirect = encodeURIComponent(location.origin + '/crew/boards/');
    await request('/auth/v1/recover?redirect_to='+redirect,{
      method:'POST',body:JSON.stringify({email:email.value.trim().toLowerCase()})
    });
    el('status').textContent='If the email is registered, check your inbox for a password-reset link.';
  } catch (error) { el('status').textContent=error.message; }
  finally { button.disabled=false; }
};
el('login').onsubmit = async event => {
  event.preventDefault();
  try {
    await loadKey();
    const input = Object.fromEntries(new FormData(el('login')));
    const session = await request('/auth/v1/token?grant_type=password', {method:'POST', body:JSON.stringify({...input,email:input.email.trim().toLowerCase()})});
    token = session.access_token;
    el('login').reset();
    await showWorkspace();
  } catch (error) { reset(); el('status').textContent = error.message; }
};
el('boards').onchange = openBoard;
el('logout').onclick = () => { reset(); el('status').textContent = 'Signed out.'; };
el('download').onclick = () => {
  if (!currentBoard) return;
  const link = document.createElement('a');
  const url = URL.createObjectURL(new Blob([JSON.stringify(currentBoard, null, 2)], {type:'application/json'}));
  link.href = url; link.download = 'knock-knock-' + currentBoard.id + '.json'; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

function editRecord(row, focus) {
  const board = currentBoard;
  const fields = el('fields');
  fields.replaceChildren();
  function field(label, control) {
    const wrapper = document.createElement('label');
    wrapper.append(label, control);
    fields.append(wrapper);
    return control;
  }
  const title = field('Name', document.createElement('input'));
  title.required = true;
  title.maxLength = 500;
  title.value = row?.title || '';
  const group = field('Group', document.createElement('select'));
  group.append(new Option('Ungrouped', ''), ...board.groups.map(g => new Option(g.title, g.id)));
  group.value = row?.group_id || '';
  const inputs = [];
  const inputTypes = {numbers:'number',date:'date',email:'email',link:'url',phone:'tel',checkbox:'checkbox'};
  for (const col of board.columns.filter(editable)) {
    const original = row?.values[col.id];
    const control = field(col.title, document.createElement(col.type === 'long_text' ? 'textarea' : 'input'));
    if (inputTypes[col.type]) control.type = inputTypes[col.type];
    if (col.type === 'numbers') control.step = 'any';
    if (col.type === 'checkbox') control.checked = original === true;
    else control.value = col.type === 'date' ? display(original).slice(0,10) : display(original);
    const read = () => col.type === 'checkbox' ? control.checked : control.value;
    inputs.push({col,read,initial:read(),control});
  }
  el('edit-title').textContent = row ? 'Edit record' : 'Add record';
  el('edit-status').textContent = '';
  const id = row?.id || crypto.randomUUID();
  el('edit-form').onsubmit = async event => {
    event.preventDefault();
    const changed = Object.fromEntries(inputs.filter(i => i.read() !== i.initial).map(({col,read}) => {
      const value=read();
      return [col.id,value === '' ? null : col.type === 'numbers' ? Number(value) : value];
    }));
    const save = event.submitter;
    save.disabled = true;
    try {
      await request('/rest/v1/rpc/kk_save_record', {method:'POST', body: JSON.stringify({
        p_board:board.id,p_id:id,p_title:title.value,p_group:group.value || null,p_values:changed,p_revision:row?.revision || 0
      })});
      el('editor').close();
      await openBoard();
    } catch (error) { el('edit-status').textContent = error.message; }
    finally { save.disabled = false; }
  };
  el('editor').showModal();
  (inputs.find(i=>i.col.id===focus?.id)?.control || title).focus();
}
function editColumn(column) {
  const board = currentBoard;
  const form = el('column-form');
  form.reset();
  form.elements.title.value = column?.title || '';
  el('column-status').textContent = '';
  el('column-heading').textContent = column ? 'Rename column' : 'Add column';
  el('column-type-label').hidden = Boolean(column);
  form.onsubmit = async event => {
    event.preventDefault();
    const button=event.submitter;
    button.disabled=true;
    try {
      await request('/rest/v1/rpc/kk_save_column',{method:'POST',body:JSON.stringify({
        p_board:board.id,p_column:column?.id ?? null,p_title:form.elements.title.value,p_type:column ? null : form.elements.type.value
      })});
      el('column-editor').close();
      await openBoard();
    } catch (error){el('column-status').textContent=error.message;}
    finally {button.disabled=false;}
  };
  el('column-editor').showModal();
  form.elements.title.focus();
}
el('add-column').onclick = () => editColumn();
el('cancel-column').onclick = () => el('column-editor').close();
el('add').onclick = () => editRecord();
el('cancel').onclick = () => el('editor').close();

async function receiveInvitation() {
  const hash = new URLSearchParams(location.hash.slice(1));
  if (!hash.has('access_token') && !hash.has('error')) return;
  history.replaceState(null, '', location.pathname);
  if (hash.has('error')) {
    el('status').textContent = 'This sign-in link has expired. Request a new invitation.';
    return;
  }
  try {
    await loadKey();
    token = hash.get('access_token');
    await request('/auth/v1/user');
    if (['invite','recovery','signup'].includes(hash.get('type'))) {
      el('login').hidden = true;
      el('activate').hidden = false;
    } else {
      await showWorkspace();
    }
  } catch { reset(); el('status').textContent = 'The sign-in link could not be verified.'; }
}
el('activate').onsubmit = async event => {
  event.preventDefault();
  const form = event.currentTarget;
  try {
    await request('/auth/v1/user', {method:'PUT', body:JSON.stringify({password:new FormData(form).get('password')})});
    form.reset();
    form.hidden = true;
    await showWorkspace();
  } catch (error) { if (form.hidden) reset(); el('status').textContent = error.message; }
};
receiveInvitation();

let refreshing = false;
async function refreshVisibleBoard() {
  if (refreshing || !currentBoard || document.hidden || (el('editor').open || el('column-editor').open)) return;
  refreshing = true;
  const board = currentBoard;
  try {
    const rows = await fetchRows(encodeURIComponent(board.id), generation);
    if (!rows || board !== currentBoard) return;
    if (JSON.stringify(rows) !== JSON.stringify(board.rows)) {
      board.rows = rows;
      redraw();
    }
    el('status').textContent = rows.length + ' records';
  } catch (error) {
    if (board === currentBoard) el('status').textContent = error.message;
  } finally { refreshing = false; }
}
setInterval(refreshVisibleBoard, 30000);
document.addEventListener('visibilitychange', refreshVisibleBoard);

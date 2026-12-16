import {renderBoard} from '../board-grid.js';

const api = 'https://iplqbrzaanwnjegdoibb.supabase.co';
const el = id => document.getElementById(id);
let key, token, currentBoard, generation = 0;

async function request(path, options = {}) {
  const response = await fetch(api + path, {
    ...options, cache: 'no-store', credentials: 'omit',
    headers: {apikey: key, ...(token && {Authorization: 'Bearer ' + token}), 'Content-Type': 'application/json'}
  });
  if (!response.ok) throw new Error(response.status === 401 ? 'Please sign in again.' : 'The request could not be completed.');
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
}
async function openBoard() {
  const version = ++generation;
  const id = el('boards').value;
  currentBoard = null;
  el('download').disabled = true;
  el('grid').replaceChildren();
  el('title').textContent = '';
  el('status').textContent = 'Loading board…';
  try {
    const filter = encodeURIComponent(id);
    const [board] = await request('/rest/v1/kk_boards?id=eq.' + filter + '&select=*');
    if (!board) throw new Error('This board is unavailable.');
    const rows = [];
    let last = '';
    for (;;) {
      const page = await request('/rest/v1/kk_items?board_id=eq.' + filter + '&order=id.asc&limit=100' + (last ? '&id=gt.' + encodeURIComponent(last) : ''));
      if (version !== generation) return;
      rows.push(...page);
      if (page.length < 100) break;
      last = page.at(-1).id;
    }
    currentBoard = {...board, rows};
    renderBoard(el('grid'), currentBoard);
    el('title').textContent = board.title;
    el('status').textContent = rows.length + ' records';
    el('download').disabled = false;
  } catch (error) { if (version === generation) el('status').textContent = error.message; }
}
el('login').onsubmit = async event => {
  event.preventDefault();
  try {
    const config = await fetch('/crew/boards/config.json', {cache:'no-store'});
    if (!config.ok) throw new Error('The staff database connection is awaiting configuration.');
    key = (await config.json()).publishableKey;
    if (!key?.startsWith('sb_publishable_')) throw new Error('Staff sign-in is awaiting configuration.');
    const session = await request('/auth/v1/token?grant_type=password', {method:'POST', body:JSON.stringify(Object.fromEntries(new FormData(el('login'))))});
    token = session.access_token;
    el('login').reset();
    const boards = await request('/rest/v1/kk_boards?select=id,title&order=title');
    if (!boards.length) throw new Error('No boards are available to this account.');
    el('boards').replaceChildren(...boards.map(board => new Option(board.title, board.id)));
    el('workspace').hidden = el('logout').hidden = false;
    el('login').hidden = true;
    await openBoard();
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

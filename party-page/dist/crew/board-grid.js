// Render one board page using the board's actual column IDs and group order.
function element(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

export function display(value) {
  if (value == null || value === '') return '';
  if (Array.isArray(value)) return value.map(display).filter(Boolean).join(', ');
  if (typeof value === 'object') {
    for (const key of ['display_value', 'text', 'label', 'name', 'email', 'date', 'url', 'phone']) {
      if (value[key] != null && value[key] !== '') return display(value[key]);
    }
    return Object.entries(value).map(([key, entry]) => key + ': ' + display(entry)).join(' · ');
  }
  return String(value);
}

const fieldTypes = new Set(['text','long_text','numbers','date','email','phone','link','status','dropdown','checkbox']);
export const editable = column => fieldTypes.has(column.type) && !['text_mm9qf8x1','text_mm9zash6'].includes(column.id);

function safeLink(raw) {
  try {
    const url = new URL(raw);
    if (['https:','http:'].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch {}
  return '';
}

function formatCell(cell, raw, column) {
  const value = display(raw);
  if (!value) return;
  const timestamp = column.type === 'date' && /^\d{4}-\d{2}-\d{2}/.test(value)
    ? new Date(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value) ? value.replace(' ', 'T') + 'Z' : value)
    : null;
  if (['status','dropdown','checkbox'].includes(column.type)) {
    const status = element('span', column.type === 'checkbox' ? (raw === true ? 'Yes' : 'No') : value);
    status.className = 'cell-status';
    if (/^(?:paid|done|approved|resolved|complete|completed)$/i.test(value)) status.classList.add('status-done');
    if (/waiting|pending|open|needs/i.test(value)) status.classList.add('status-pending');
    if (/cancel|reject|blocked/i.test(value)) status.classList.add('status-blocked');
    cell.append(status);
  } else if (timestamp && Number.isFinite(timestamp.getTime())) {
    cell.append(element('time',new Intl.DateTimeFormat('en-GB',{dateStyle:'medium',timeZone:'Europe/London',
      ...(value.length>10 ? {timeStyle:'short'} : {})}).format(timestamp)));
  } else if (column.type === 'numbers' && Number.isFinite(Number(value))) {
    cell.classList.add('cell-number');
    const format = column.title.includes('£') ? {style:'currency',currency:'GBP'} :
      /(?:rate|%)/i.test(column.title) ? {maximumFractionDigits:4} : {maximumFractionDigits:6};
    cell.textContent=new Intl.NumberFormat('en-GB',format).format(Number(value));
  } else if (column.type === 'long_text' && value.length > 100) {
    const detail=element('details');
    detail.append(element('summary',value.slice(0,90)+'…'),element('p',value));
    cell.append(detail);
  } else {
    const url=column.type==='link' ? safeLink(raw?.url || value) : '';
    if (url) {
      const link=element('a',value);
      link.href=url;link.target='_blank';link.rel='noopener noreferrer';cell.append(link);
    } else cell.textContent=value;
  }
}

export function renderBoard(container, board, edit, editColumn) {
  const filter = element('input');
  filter.type = 'search';
  filter.placeholder = 'Search this board';
  filter.setAttribute('aria-label', 'Search this board');
  const region = element('div');
  region.className = 'board-scroll';
  region.tabIndex = 0;
  const columns = board.columns;
  let order = null;
  let direction = 1;
  const collator = new Intl.Collator('en-GB', {numeric: true, sensitivity: 'base'});
  const value = (row, column) => display(column.type === 'name' ? row.title : row.values[column.id]);
  function draw() {
    const needle = filter.value.trim().toLocaleLowerCase('en-GB');
    const rows = board.rows.filter(row => !needle || columns.some(col => value(row, col).toLocaleLowerCase('en-GB').includes(needle)));
    if (order) rows.sort((a,b) => direction * collator.compare(value(a, order), value(b, order)));
    const groups = new Map(board.groups.map(group => [group.id, {title: group.title, rows: []}]));
    for (const row of rows) {
      if (!groups.has(row.group_id)) groups.set(row.group_id, {title: row.group_id || 'Ungrouped', rows: []});
      groups.get(row.group_id).rows.push(row);
    }
    const content = document.createDocumentFragment();
    for (const group of groups.values()) {
      if (needle && !group.rows.length) continue;
      const table = element('table');
      table.append(element('caption', group.title + ' (' + group.rows.length + ')'));
      const header = table.createTHead().insertRow();
      if (edit) header.append(element('th', 'Record'));
      for (const column of columns) {
        const cell = element('th');
        cell.scope = 'col';
        if (order === column) cell.setAttribute('aria-sort', direction === 1 ? 'ascending' : 'descending');
        const button = element('button', column.title);
        button.onclick = () => {
          direction = order === column ? -direction : 1;
          order = column;
          draw();
        };
        cell.append(button);
        const rename = element('button', '✎');
        rename.className = 'column-edit';
        rename.setAttribute('aria-label','Rename column '+column.title);
        rename.onclick = () => editColumn(column);
        cell.append(rename);
        header.append(cell);
      }
      const body = table.createTBody();
      for (const row of group.rows) {
        const tr = body.insertRow();
        if (edit) {
          const button = element('button', 'Edit');
          button.onclick = () => edit(row);
          tr.insertCell().append(button);
        }
        for (const col of columns) {
          const cell = tr.insertCell();
          formatCell(cell, col.type === 'name' ? row.title : row.values[col.id], col);
          if (editable(col) || col.type === 'name') {
            cell.classList.add('editable-cell');
            cell.title='Double-click to edit';
            cell.ondblclick = () => edit(row,col);
          }
        }
      }
      content.append(table);
    }
    if (!content.childNodes.length) content.append(element('p', 'No matching records.'));
    region.replaceChildren(content);
  }
  filter.oninput = draw;
  container.replaceChildren(filter, region);
  draw();
  return draw;
}

// Render one board page using the board's actual column IDs and group order.
function element(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

function display(value) {
  if (value == null || value === '') return '';
  if (Array.isArray(value)) return value.map(display).filter(Boolean).join(', ');
  if (typeof value === 'object') {
    for (const key of ['display_value', 'text', 'label', 'name', 'email', 'date']) {
      if (value[key] != null && value[key] !== '') return display(value[key]);
    }
    return Object.entries(value).map(([key, entry]) => key + ': ' + display(entry)).join(' · ');
  }
  return String(value);
}

export function renderBoard(container, board, edit) {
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
        for (const col of columns) tr.insertCell().textContent = value(row, col);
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

export function readFixrReport(text) {
  const records = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i+1] === '"') { field += '"'; i++; }
      else quoted = !quoted;
    } else if (!quoted && (c === ',' || c === '\n')) {
      row.push(field.trim());
      field = '';
      if (c === '\n') {
        if (row.some(Boolean)) records.push(row);
        row = [];
      }
    } else field += c;
  }
  if (quoted) throw Error('Incomplete quoted field in CSV.');
  row.push(field.trim());
  if (row.some(Boolean)) records.push(row);
  const headers = records.shift() || [];
  const event = headers.indexOf('Event name');
  const email = headers.indexOf('Rep email');
  const sold = headers.indexOf('Number of tickets sold');
  if (Math.min(event,email,sold)<0 || !records.length) throw Error('Choose the FIXR Rep performance summary CSV.');
  return records.map(record => {
    if (record.length !== headers.length || record[event] !== 'NIGHT SHIFT (KNOCK KNOCK)' ||
        !record[email] || !/^\d+$/.test(record[sold])) throw Error('Check the event, rep emails and ticket totals.');
    return [record[email].toLowerCase(),Number(record[sold])];
  });
}

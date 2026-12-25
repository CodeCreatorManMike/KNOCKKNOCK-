export function readCSV(text) {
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
  return records;
}
export function readFixrReport(text) {
  const records=readCSV(text);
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

export function readCorrections(text) {
  const records=readCSV(text.replace(/^\uFEFF/,''));
  const headers=records.shift();
  const expected=['Login email','FIXR ID','Match','FIXR sold','Live sold','Other nights','Settled','Correction','Reason','Preview sold','Lifetime','Preview tier','Bonus','To next','Live tier','Revision','Report UTC'];
  if(!headers || headers.join('|')!==expected.join('|')) throw Error('Download the Sales tab as CSV with its original columns.');
  const changes=[];
  for(const row of records) {
    if(!row[7] && !row[8]) continue;
    if(row[2]!=='Matched'||!row[8]||![1,3,4,7,15].every(i=>/^\d+$/.test(row[i]))||Number(row[7])>350)
      throw Error('Check the match, corrected total and reason for '+row[0]);
    if(Number(row[7])===Number(row[4])) continue;
    changes.push({email:row[0],id:row[1],source:Number(row[3]),sold:Number(row[7]),revision:Number(row[15]),reason:row[8]});
  }
  if(!changes.length) throw Error('No changed totals found.');
  return changes;
}

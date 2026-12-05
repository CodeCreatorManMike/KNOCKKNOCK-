const el = id => document.getElementById(id);
const answers = {};
let questions;
let page = 0;
let busy = false;

function show(focus = true) {
  const q = questions[page];
  el('intro').hidden = page !== 0;
  el('back').hidden = page === 0;
  el('step').textContent = (page + 1) + ' of ' + questions.length;
  el('progress').value = page + 1;
  el('question').textContent = q.title;
  const selected = answers[q.id] || [];
  el('choices').classList.toggle('multi', Boolean(q.multiple));
  el('hint').textContent = q.multiple ? `Choose up to ${q.limit}. ${selected.length} selected.` : q.hint || '';
  el('hint').hidden = !el('hint').textContent;
  el('status').textContent = '';
  el('choices').replaceChildren();
  let accommodation;
  if (q.accommodation) {
    accommodation = document.createElement('details');
    const label = document.createElement('summary');
    label.textContent = 'Oxford Brookes halls and housing';
    accommodation.append(label);
    accommodation.open = q.accommodation.includes(answers[q.id]);
    el('choices').append(accommodation);
  }
  for (const option of q.choices || []) {
    const button = document.createElement('button');
    button.textContent = option;
    button.setAttribute('aria-pressed', String(q.multiple ? (answers[q.id] || []).includes(option) : answers[q.id] === option));
    button.disabled = Boolean(q.multiple && selected.length >= q.limit && !selected.includes(option) && option !== q.exclusive);
    button.onclick = () => {
      if (q.multiple) {
        const selected = answers[q.id] || [];
        const exclusive = Array.isArray(q.exclusive) ? q.exclusive : [q.exclusive];
        if (selected.includes(option)) answers[q.id] = selected.filter(value => value !== option);
        else if (exclusive.includes(option)) answers[q.id] = [option];
        else answers[q.id] = [...selected.filter(value => !exclusive.includes(value)), option];
        if (!answers[q.id].includes(q.other)) delete answers[q.id + '_note'];
        show(false);
        [...el('choices').children].find(b => b.textContent === option).focus({preventScroll:true});
        return;
      }
      answers[q.id] = option;
      if (option !== q.other) delete answers[q.id + '_note'];
      if (page === questions.length - 1 && option !== q.other) {
        show(false);
        el('next').click();
      } else if (option !== q.other && page < questions.length - 1) {
        page++;
        show();
      } else {
        show(false);
        [...el('choices').children].find(b => b.textContent === option).focus({preventScroll:true});
      }
    };
    const group = q.accommodation?.includes(option) ? accommodation : el('choices');
    group.append(button);
  }
  const other = Boolean(q.other && (q.multiple ? (answers[q.id] || []).includes(q.other) : answers[q.id] === q.other));
  const freeText = q.type === 'text';
  el('comment').hidden = !other && !freeText;
  el('comment').querySelector('span').textContent = q.note || '';
  const note = el('comment').querySelector('textarea');
  const textKey = freeText ? q.id : q.id + '_note';
  note.value = answers[textKey] || '';
  note.oninput = () => { answers[textKey] = note.value; };
  const answered = q.multiple ? (answers[q.id] || []).length > 0 : Boolean(answers[q.id]);
  el('next').hidden = !freeText && (!answered || (!q.multiple && !other && page !== questions.length - 1));
  el('next').textContent = page === questions.length - 1 ? 'Send my answers' : 'Continue';
  if (focus) {
    el('question').focus({preventScroll:true});
    window.scrollTo(0,0);
  }
}

el('back').onclick = () => { if (!busy && page > 0) { page--; show(); } };
el('next').onclick = async () => {
  if (busy) return;
  if (page < questions.length - 1) { page++; show(); return; }
  busy = true;
  el('card').inert = true;
  el('status').textContent = 'Sending…';
  try {
    const form = new URLSearchParams();
    for (const [key, value] of Object.entries(answers)) form.set(key, Array.isArray(value) ? JSON.stringify(value) : value);
    const response = await fetch('/api/survey', {method:'POST', body:form});
    if (!response.ok) throw new Error();
    el('card').hidden = true;
    el('status').textContent = 'Thanks! Your answers are in. We’ll share the results with Oxford venues.';
  } catch {
    el('status').textContent = 'Your answers are still here. Check your connection and tap Send again.';
  } finally {
    busy = false;
    el('card').inert = false;
  }
};
try {
  questions = await (await fetch('survey.json')).json();
  el('progress').max = questions.length;
  el('card').hidden = false;
  show(false);
} catch {
  el('status').textContent = 'Couldn’t load the survey. Refresh to try again.';
}

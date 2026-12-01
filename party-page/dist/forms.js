const form = document.querySelector('form');
const statusLine = form.querySelector('[role=status]');
const submitButton = form.querySelector('button');
if (form.elements.date) {
  form.elements.date.min = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(new Date());
}
form.addEventListener('submit', async event => {
  event.preventDefault();
  if (submitButton.disabled) return;
  submitButton.disabled = true;
  statusLine.textContent = 'Saving…';
  try {
    const response = await fetch(form.action, { method: 'POST', body: new URLSearchParams(new FormData(form)) });
    const result = await response.json();
    statusLine.textContent = result.message;
    if (response.ok) form.reset();
  } catch {
    statusLine.textContent = 'Couldn’t reach the local site. Please try again.';
  } finally {
    submitButton.disabled = false;
  }
});

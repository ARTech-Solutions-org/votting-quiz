import { api, countdown, find, polling, withClock } from './shared.js';

const art = find('.show-art');
const link = find('#vote-link');
const timer = find('#timer');
const connection = find('#connection');
let state;

polling(async () => {
  try {
    const latest = await api('/api/screen');
    if (state?.section !== latest.section || state?.origin !== latest.origin) {
      const section = latest.section.toLowerCase();
      art.dataset.section = latest.section;
      find('#section').textContent = latest.section;
      find('.desktop-logo').src = '/design/' + latest.section + '/biogen.png';
      link.href = latest.origin + '/vote/' + section;
      link.hidden = false;
      const qr = new Image();
      qr.id = 'qr';
      qr.alt = '';
      qr.src = '/qr/' + section + '.png?origin=' + encodeURIComponent(latest.origin);
      link.replaceChildren(qr);
    }
    state = withClock(latest);
    connection.hidden = true;
    timer.textContent = countdown(state);
  } catch {
    connection.hidden = false;
  }
});

setInterval(() => { timer.textContent = countdown(state); }, 250);

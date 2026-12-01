import { api, find } from './shared.js';

const art = find('.show-art');
const link = find('#vote-link');
const timer = find('#timer');
const connection = find('#connection');
const section = new URLSearchParams(location.search).get('section')?.toLowerCase() === 'sle' ? 'sle' : 'cle';
const name = section.toUpperCase();

art.dataset.section = name;
find('#section').textContent = name;
find('.desktop-logo').src = '/design/' + name + '/biogen.png';

async function loadQr() {
  try {
    const { origin } = await api('/api/screen');
    const qr = find('#qr');
    qr.src = '/qr/' + section + '.png?origin=' + encodeURIComponent(origin);
    await qr.decode();
    link.href = origin + '/vote/' + section;
    link.hidden = false;
    connection.hidden = true;
    timer.textContent = '5 minutes to vote';
  } catch {
    connection.hidden = false;
    setTimeout(loadQr, 2000);
  }
}

loadQr();

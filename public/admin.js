import { answers, sections } from './questions.js';
import { api, find, polling } from './shared.js';

const login = find('#login');
const dashboard = find('#dashboard');
const section = find('#section');
const phase = find('#phase');
const start = find('#start');
const stop = find('#stop');
const menu = find('#control-menu');
const menuButton = menu.querySelector('summary');
const adminError = find('#admin-error');
const loading = find('#admin-loading');
const bars = answers.map(({ id, label }) => {
  const bar = document.createElement('div');
  bar.className = 'bar ' + id;
  bar.innerHTML = '<span class="bar-fill"></span><span class="bar-value"></span>';
  bar.setAttribute('role', 'img');
  find('#bars').append(bar);
  return { id, label, bar, value: bar.querySelector('.bar-value') };
});
let state;
let busy = false;
let requestVersion = 0;

function showLogin() {
  state = undefined;
  menu.open = false;
  loading.hidden = true;
  dashboard.hidden = true;
  login.hidden = false;
}

function loadPhases() {
  phase.replaceChildren(...sections[section.value].map((name, index) => new Option(name, index)));
}

function renderToolbar() {
  if (!state) return;
  find('#session').textContent = state.open
    ? state.section + ' live · 5 min per participant'
    : 'Voting closed';
  start.disabled = busy || (state.open && state.section === section.value);
  start.textContent = state.open && state.section !== section.value ? 'Switch to ' + section.value : 'Start ' + section.value;
  stop.disabled = busy || !state.open;
}

function renderResults() {
  if (!state) return;
  const selected = section.value;
  const selectedPhase = Number(phase.value);
  const rows = state.results.filter((row) => row.section === selected && row.phase === selectedPhase);
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  find('.results-art').dataset.section = selected;
  find('#results-title').textContent = selected + ' Results';
  find('#results-phase').textContent = sections[selected][selectedPhase];
  find('#result-total').textContent = total + (total === 1 ? ' response' : ' responses');
  for (const { id, bar, label, value } of bars) {
    const count = rows.find((row) => row.answer === id)?.count ?? 0;
    const percent = total ? 100 * count / total : 0;
    const rounded = Math.round(percent) + '%';
    bar.style.setProperty('--percent', percent + '%');
    bar.classList.toggle('value-inside', percent >= 14);
    bar.setAttribute('aria-label', label + ', ' + rounded + ', ' + count + (count === 1 ? ' vote' : ' votes'));
    value.textContent = rounded;
    value.title = label;
  }
  renderToolbar();
}

function accept(latest) {
  if (!state) {
    section.value = latest.section;
    loadPhases();
  }
  state = latest;
  loading.hidden = true;
  login.hidden = true;
  dashboard.hidden = false;
  renderResults();
}

function report(message) {
  adminError.textContent = message;
  adminError.hidden = !message;
}

async function refresh() {
  if (busy) return;
  const version = requestVersion;
  try {
    const latest = await api('/api/admin/results');
    if (version !== requestVersion) return;
    accept(latest);
    if (adminError.dataset.connection) report('');
    delete adminError.dataset.connection;
  } catch (error) {
    if (version !== requestVersion) return;
    if (error.status === 401) {
      showLogin();
    } else if (state) {
      adminError.dataset.connection = 'true';
      report('Connection interrupted. Reconnecting…');
    } else {
      loading.textContent = 'Connecting to the dashboard…';
    }
  }
}

login.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = login.querySelector('button');
  button.disabled = true;
  busy = true;
  requestVersion++;
  find('#login-error').textContent = '';
  try {
    await api('/api/admin/login', { code: new FormData(login).get('code') });
    login.reset();
    accept(await api('/api/admin/results'));
  } catch (error) {
    find('#login-error').textContent = error.status ? error.message : 'Connection interrupted. Try again.';
  } finally {
    busy = false;
    button.disabled = false;
  }
});

async function changeSession(action) {
  busy = true;
  requestVersion++;
  report('');
  renderToolbar();
  try {
    accept(await api('/api/admin/session', { action, section: section.value }));
  } catch (error) {
    if (error.status === 401) showLogin();
    else report(error.status ? error.message : 'Connection interrupted. Try again.');
  } finally {
    busy = false;
    renderToolbar();
  }
}

section.addEventListener('change', () => {
  loadPhases();
  renderResults();
});
phase.addEventListener('change', renderResults);
start.addEventListener('click', () => changeSession('start'));
stop.addEventListener('click', () => changeSession('stop'));
document.addEventListener('click', (event) => {
  if (menu.open && !menu.contains(event.target)) menu.open = false;
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && menu.open) {
    menu.open = false;
    menuButton.focus();
  }
});
polling(refresh);

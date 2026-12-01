import { answers, sections } from './questions.js';
import { api, find, polling } from './shared.js';

const login = find('#login');
const dashboard = find('#dashboard');
const section = find('#section');
const phase = find('#phase');
const screenLink = find('#screen-link');
const menu = find('#control-menu');
const menuButton = menu.querySelector('summary');
const adminError = find('#admin-error');
const loading = find('#admin-loading');
const resultsArt = find('.results-art');
const singleChart = find('#bars');
const overview = find('#results-overview');
const overviewPhases = find('#overview-phases');
const phaseTemplate = find('#phase-result-template');
const singleBars = createBars(singleChart);
let overviewCards = [];
let state;
let busy = false;
let requestVersion = 0;

function createBars(container) {
  return answers.map(({ id, label }) => {
    const bar = document.createElement('div');
    bar.className = 'bar ' + id;
    bar.innerHTML = '<span class="bar-track"><span class="bar-fill"></span></span><span class="bar-value"></span>';
    bar.setAttribute('role', 'img');
    container.append(bar);
    return { id, label, bar, value: bar.querySelector('.bar-value') };
  });
}

function showLogin() {
  state = undefined;
  menu.open = false;
  loading.hidden = true;
  dashboard.hidden = true;
  login.hidden = false;
}

function loadPhases() {
  const previous = phase.value || '0';
  const names = sections[section.value];
  phase.replaceChildren(new Option('All phases', 'all'), ...names.map((name, index) => new Option(name, index)));
  phase.value = previous === 'all' || names[Number(previous)] ? previous : '0';
  overviewCards = names.map((name) => {
    const card = phaseTemplate.content.firstElementChild.cloneNode(true);
    card.querySelector('h3').textContent = name;
    return { card, count: card.querySelector('p'), bars: createBars(card) };
  });
  overviewPhases.replaceChildren(...overviewCards.map(({ card }) => card));
}

function renderBars(bars, rows) {
  const total = rows.reduce((sum, row) => sum + row.count, 0);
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
  return total;
}

function responseCount(total) {
  return total + (total === 1 ? ' response' : ' responses');
}

function renderResults() {
  if (!state) return;
  const selected = section.value;
  const selectedPhase = Number(phase.value);
  const showAll = phase.value === 'all';
  const rows = state.results.filter((row) => row.section === selected);
  resultsArt.dataset.section = selected;
  resultsArt.dataset.view = showAll ? 'all' : 'single';
  find('#results-title').textContent = selected + ' Results';
  find('#results-phase').textContent = showAll ? 'All phases' : sections[selected][selectedPhase];
  singleChart.hidden = showAll;
  overview.hidden = !showAll;
  screenLink.href = '/screen?section=' + selected.toLowerCase();
  screenLink.textContent = 'Open ' + selected + ' QR screen';
  if (showAll) {
    let answersTotal = 0;
    overviewCards.forEach(({ bars, count }, index) => {
      const total = renderBars(bars, rows.filter((row) => row.phase === index));
      count.textContent = responseCount(total);
      answersTotal += total;
    });
    find('#result-total').textContent = answersTotal + (answersTotal === 1 ? ' answer' : ' answers');
  } else {
    const total = renderBars(singleBars, rows.filter((row) => row.phase === selectedPhase));
    find('#result-total').textContent = responseCount(total);
  }
}

function accept(latest) {
  if (!state) loadPhases();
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

section.addEventListener('change', () => {
  loadPhases();
  renderResults();
});
phase.addEventListener('change', renderResults);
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

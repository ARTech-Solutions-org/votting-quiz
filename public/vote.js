import { answers, sections } from './questions.js';
import { api, clockLabel, find, polling, secondsLeft, withClock } from './shared.js';

const section = location.pathname.replace(/\/+$/, '').split('/').pop().toUpperCase();
const phases = sections[section];
const endpoint = '/api/vote/' + section;
const choices = find('#choices');
const back = find('#back');
const next = find('#next');
const status = find('#vote-status');
let state;
let phase = 0;
let pendingAnswer;
let connected = false;
let complete = false;
let requestVersion = 0;

find('.ballot').dataset.section = section;
find('#section').textContent = section;
find('#mobile-footer').src = '/design/' + section + '/mobile-footer.png';
document.title = section + ' · Traffic Light Question';

const buttons = answers.map(({ id, label }) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'choice ' + id;
  const dot = document.createElement('span');
  dot.className = 'choice-dot';
  dot.setAttribute('aria-hidden', 'true');
  const text = document.createElement('span');
  text.textContent = label;
  button.append(dot, text);
  button.addEventListener('click', () => save(id));
  choices.append(button);
  return { id, button };
});

function renderTime() {
  const active = state?.open && state.section === section;
  const seconds = secondsLeft(state);
  const timer = find('#timer');
  if (!state) timer.textContent = connected ? 'Connecting…' : 'Waiting for connection';
  else if (!active) timer.textContent = 'Waiting for the host to open ' + section;
  else if (state.endsAt === null) timer.textContent = 'Starting your session…';
  else timer.textContent = seconds ? clockLabel(seconds) : 'Your five minutes are up';

  for (const { button } of buttons) button.disabled = !connected || !active || !seconds || !!pendingAnswer;
}

function render() {
  const selected = state?.votes[phase];
  find('.ballot-form').hidden = complete;
  find('#done').hidden = !complete;
  find('#question').textContent = phases[phase];
  find('#progress').textContent = 'Phase ' + (phase + 1) + ' of ' + phases.length;
  back.disabled = !!pendingAnswer || phase === 0;
  next.textContent = phase === phases.length - 1 ? 'Finish' : 'Next';
  next.disabled = !!pendingAnswer || !selected;
  for (const { id, button } of buttons) button.setAttribute('aria-pressed', String(id === (pendingAnswer ?? selected)));
  renderTime();
}

function accept(latest) {
  if (!state) {
    const firstUnanswered = phases.findIndex((_, index) => !latest.votes[index]);
    complete = firstUnanswered === -1;
    phase = complete ? 0 : firstUnanswered;
  }
  state = withClock(latest);
  connected = true;
  render();
}

async function refresh() {
  if (pendingAnswer) return;
  const version = requestVersion;
  try {
    const latest = await api(endpoint);
    if (version !== requestVersion) return;
    if (!connected) status.textContent = '';
    accept(latest);
  } catch (error) {
    if (version !== requestVersion) return;
    connected = false;
    status.textContent = error.status === 503 ? error.message : 'Connection interrupted. Reconnecting…';
    render();
  }
}

async function save(answer) {
  pendingAnswer = answer;
  requestVersion++;
  status.textContent = 'Saving your answer…';
  render();
  try {
    accept(await api(endpoint, { phase, answer }));
    advance();
    status.textContent = 'Answer saved.';
    const heading = complete ? find('#done h2') : find('#question');
    heading.focus({ preventScroll: true });
  } catch (error) {
    status.textContent = error.status ? error.message : 'Could not save your answer. Try again.';
  } finally {
    pendingAnswer = undefined;
    render();
  }
}

function moveTo(index) {
  phase = index;
  status.textContent = '';
  render();
}

back.addEventListener('click', () => moveTo(phase - 1));
function advance() {
  if (phase === phases.length - 1) complete = true;
  moveTo(complete ? phase : phase + 1);
}
next.addEventListener('click', advance);
find('#review').addEventListener('click', () => {
  complete = false;
  moveTo(0);
});
render();
setInterval(renderTime, 250);
polling(refresh);

import { answers, sections } from './questions.js';
import { api, clockLabel, find, polling, secondsLeft, withClock } from './shared.js';

const section = location.pathname.replace(/\/+$/, '').split('/').pop().toUpperCase();
const phases = sections[section];
const endpoint = '/api/vote/' + section;
const choices = find('#choices');
const question = find('#question');
const questionPanel = find('#question-panel');
const form = find('.ballot-form');
const done = find('#done');
const back = find('#back');
const next = find('#next');
const status = find('#vote-status');
const progress = find('#answers-progress');
const reviewNote = find('#review-note');
const motionPreference = matchMedia('(prefers-reduced-motion: reduce)');
const selectionFeedbackDuration = 490;
let state;
let phase = 0;
let renderedPhase;
let buttons = [];
let pending;
let connected = false;
let complete = false;
let locked = false;
let requestVersion = 0;
let phaseAnimation;

find('.ballot').dataset.section = section;
find('#section').textContent = section;
find('#mobile-footer').src = '/design/' + section + '/mobile-footer.png';
document.title = section + ' · Traffic Light Question';

function renderChoices() {
  buttons = answers.map(({ id, label }) => {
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
    return { id, button };
  });
  choices.replaceChildren(...buttons.map(({ button }) => button));
  renderedPhase = phase;
}

function renderTime() {
  const seconds = secondsLeft(state);
  const timer = find('#timer');
  const message = !state ? 'Connecting…'
    : locked ? 'Voting complete'
    : state.endsAt === null ? 'Starting your session…'
    : seconds ? clockLabel(seconds) : 'Your five minutes are up';
  if (timer.textContent !== message) timer.textContent = message;
  for (const { button } of buttons) button.disabled = locked || !connected || !seconds || !!pending;
}

function render() {
  const selected = state?.votes[phase];
  const saving = pending?.phase === phase ? pending.answer : undefined;
  form.hidden = complete;
  done.hidden = !complete;
  reviewNote.hidden = !locked || complete;
  if (renderedPhase !== phase) {
    question.textContent = phases[phase];
    find('#progress').textContent = 'Phase ' + (phase + 1) + ' of ' + phases.length;
    renderChoices();
  }
  progress.max = phases.length;
  progress.value = Object.keys(state?.votes ?? {}).length;
  back.hidden = phase === 0;
  back.disabled = !!pending;
  next.hidden = !selected || !!pending;
  next.textContent = phase === phases.length - 1 ? 'Finish' : 'Next';
  for (const { id, button } of buttons) {
    button.setAttribute('aria-pressed', String(id === (saving ?? selected)));
  }
  renderTime();
}

function firstUnanswered(votes) {
  return phases.findIndex((_, index) => !votes[index]);
}

function accept(latest) {
  const reset = state && state.version !== latest.version;
  const missing = firstUnanswered(latest.votes);
  locked = missing === -1;
  if (!state || reset) {
    complete = locked;
    phase = complete ? 0 : missing;
  }
  if (reset) status.textContent = 'Voting was reset. Start again at the first phase.';
  state = withClock(latest);
  connected = true;
}

async function refresh() {
  if (pending) return;
  const version = requestVersion;
  try {
    const latest = await api(endpoint);
    if (version !== requestVersion) return;
    if (!connected) status.textContent = '';
    accept(latest);
    render();
  } catch (error) {
    if (version !== requestVersion) return;
    connected = false;
    status.textContent = error.status === 503 ? error.message : 'Connection interrupted. Reconnecting…';
    render();
  }
}

async function save(answer) {
  if (locked || pending) return;
  pending = { phase, answer, version: state.version };
  requestVersion++;
  status.textContent = 'Saving your answer…';
  render();
  try {
    const fill = motionPreference.matches
      ? Promise.resolve()
      : new Promise((resolve) => setTimeout(resolve, selectionFeedbackDuration));
    const [saved] = await Promise.all([api(endpoint, pending), fill]);
    pending = undefined;
    accept(saved);
    advance('Answer saved.');
  } catch (error) {
    pending = undefined;
    status.textContent = error.status ? error.message : 'Could not save your answer. Try again.';
    render();
  }
}

function moveTo(index, message = '') {
  const offset = index < phase ? -12 : 12;
  phase = index;
  status.textContent = message;
  render();
  const panel = complete ? done : questionPanel;
  panel.querySelector('h2').focus({ preventScroll: true });
  phaseAnimation?.cancel();
  if (!motionPreference.matches && typeof panel.animate === 'function') {
    phaseAnimation = panel.animate([
      { opacity: 0, transform: 'translateY(' + offset + 'px)' },
      { opacity: 1, transform: 'translateY(0)' },
    ], { duration: 240, easing: 'cubic-bezier(.2,.75,.25,1)' });
  }
}

back.addEventListener('click', () => moveTo(phase - 1));
function advance(message) {
  if (pending || !state?.votes[phase]) return;
  const missing = firstUnanswered(state.votes);
  complete = phase === phases.length - 1 && missing === -1;
  const nextPhase = missing < 0 ? phase + 1 : Math.min(phase + 1, missing);
  moveTo(complete ? phase : nextPhase, message);
}
next.addEventListener('click', () => advance());
find('#review').addEventListener('click', () => {
  complete = false;
  moveTo(0);
});
render();
setInterval(renderTime, 250);
polling(refresh);

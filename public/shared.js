export const find = (selector) => document.querySelector(selector);

export async function api(path, data) {
  const options = data === undefined ? {} : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  };
  const response = await fetch(path, { ...options, signal: AbortSignal.timeout(8000) });
  const payload = await response.json();
  if (!response.ok) {
    const error = new Error(payload.error);
    error.status = response.status;
    throw error;
  }
  return payload;
}

export function polling(refresh) {
  async function poll() {
    try {
      await refresh();
    } finally {
      setTimeout(poll, 1200);
    }
  }
  poll();
}

export function withClock(state) {
  return { ...state, clockOffset: state.now - Date.now() };
}

export function secondsLeft(state) {
  if (!state?.endsAt) return 0;
  return Math.max(0, Math.ceil((state.endsAt - Date.now() - state.clockOffset) / 1000));
}

export function clockLabel(seconds) {
  if (seconds === 300) return '5 minutes left';
  const minutes = Math.floor(seconds / 60);
  return minutes + ':' + String(seconds % 60).padStart(2, '0') + ' left';
}

export function countdown(state, section = state?.section) {
  if (!state) return 'Connecting…';
  if (!state.endsAt || state.section !== section) return 'Waiting for voting';
  const seconds = secondsLeft(state);
  return seconds ? clockLabel(seconds) : 'Voting closed';
}

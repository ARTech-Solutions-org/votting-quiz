export const find = (selector) => document.querySelector(selector);

export async function api(path, data) {
  const options = data === undefined ? {} : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  };
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(path, { ...options, signal: controller.signal });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      const error = new Error(payload.error || 'The voting service returned an error. Try again.');
      error.status = response.status;
      throw error;
    }
    return await response.json();
  } finally {
    clearTimeout(timeout);
  }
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

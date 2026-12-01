import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import QRCode from 'qrcode';
import { answers, sections } from './public/questions.js';

const sessionLifetime = 12 * 60 * 60;
const voteDuration = 5 * 60 * 1000;

export const securityHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
};

function json(payload, status = 200, headers = {}) {
  return Response.json(payload, { status, headers: { ...securityHeaders, 'Cache-Control': 'no-store', ...headers } });
}

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function body(request) {
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') {
    throw new RequestError(415, 'Send a JSON request.');
  }
  const reader = request.body?.getReader();
  if (!reader) throw new RequestError(400, 'Invalid JSON request.');
  let length = 0;
  const chunks = [];
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > 4096) {
      await reader.cancel();
      throw new RequestError(413, 'Request too large.');
    }
    chunks.push(value);
  }
  try {
    const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error();
    return payload;
  } catch {
    throw new RequestError(400, 'Invalid JSON request.');
  }
}

function cookie(request, name) {
  return request.headers.get('cookie')?.split(';').map((part) => part.trim())
    .find((part) => part.startsWith(name + '='))?.slice(name.length + 1);
}

function setCookie(request, name, value, maxAge) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return { 'Set-Cookie': name + '=' + value + '; Path=/; Max-Age=' + maxAge + '; HttpOnly; SameSite=Strict' + secure };
}

function sameValue(left, right) {
  const first = Buffer.from(left);
  const second = Buffer.from(right);
  return first.length === second.length && timingSafeEqual(first, second);
}

export function publicOrigin(value) {
  if (!value) return undefined;
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.pathname !== '/' ||
    url.username || url.password || url.search || url.hash) {
    throw new Error('PUBLIC_URL must be an HTTP(S) origin.');
  }
  return url.origin;
}

export function createHandler({ store, adminCode, signingKey, voterOrigin, clientAddress }) {
  const sign = (value) => createHmac('sha256', signingKey).update(value).digest('base64url');

  return async function handle(request, pathname = new URL(request.url).pathname) {
    try {
      const { method } = request;
      if (method === 'GET' && pathname === '/api/screen') {
        return json({ origin: voterOrigin(request) });
      }
      const qr = pathname.match(/^\/qr\/(cle|sle)\.png$/);
      if (method === 'GET' && qr) {
        const png = await QRCode.toBuffer(voterOrigin(request) + '/vote/' + qr[1], { width: 480, margin: 4 });
        return new Response(png, {
          headers: { ...securityHeaders, 'Content-Type': 'image/png', 'Cache-Control': 'no-cache' },
        });
      }
      const voting = pathname.match(/^\/api\/vote\/(CLE|SLE)$/);
      if (voting && ['GET', 'POST'].includes(method)) {
        const section = voting[1];
        const existing = cookie(request, 'traffic_voter');
        const voter = /^[\da-f-]{36}$/.test(existing ?? '') ? existing : randomUUID();
        if (method === 'POST') {
          const { phase, answer, version = 0 } = await body(request);
          if (!Number.isInteger(phase) || !sections[section][phase] || !answers.some((option) => option.id === answer) ||
              !Number.isSafeInteger(version) || version < 0) {
            throw new RequestError(400, 'Choose a valid phase and answer.');
          }
          const phaseCount = sections[section].length;
          if (!(await store.saveVote(section, phase, voter, answer, version, Date.now(), phaseCount))) {
            const ballot = await store.ballot(section, voter);
            if (ballot.version !== version) throw new RequestError(409, 'Voting was reset. Start again at the first phase.');
            if (Object.keys(ballot.votes).length === phaseCount) {
              throw new RequestError(409, 'Your completed answers are read-only.');
            }
            if (ballot.endsAt === null) throw new RequestError(409, 'Reopen this page to start your voting session.');
            if (ballot.endsAt <= ballot.now) throw new RequestError(409, 'Your five minutes are up.');
            throw new RequestError(409, 'Answer the previous phases first.');
          }
          const ballot = await store.ballot(section, voter);
          if (ballot.version !== version) throw new RequestError(409, 'Voting was reset. Start again at the first phase.');
          return json(ballot);
        }
        let ballot = await store.ballot(section, voter);
        if (ballot.endsAt === null) {
          await store.startVoterSession(section, voter, ballot.version, Date.now() + voteDuration);
          ballot = await store.ballot(section, voter);
        }
        const headers = voter === existing ? {} : setCookie(request, 'traffic_voter', voter, 365 * 24 * 60 * 60);
        return json(ballot, 200, headers);
      }
      if (method === 'POST' && pathname === '/api/admin/login') {
        const { code } = await body(request);
        const address = clientAddress(request);
        const now = Date.now();
        if (await store.loginAttempt(address, now) > 10) {
          throw new RequestError(429, 'Too many attempts. Try again in a minute.');
        }
        if (typeof code !== 'string' || !sameValue(code, adminCode)) {
          throw new RequestError(401, 'Incorrect admin code.');
        }
        await store.clearLoginAttempts(address, now);
        const expires = String(now + sessionLifetime * 1000);
        return json({ ok: true }, 200, setCookie(request, 'traffic_admin', expires + '.' + sign(expires), sessionLifetime));
      }
      if (pathname.startsWith('/api/admin/')) {
        const [expires, signature] = (cookie(request, 'traffic_admin') ?? '').split('.');
        if (!(Number(expires) > Date.now() && signature && sameValue(signature, sign(expires)))) {
          throw new RequestError(401, 'Enter your admin code.');
        }
        if (method === 'GET' && pathname === '/api/admin/results') return json({ results: await store.results() });
        if (method === 'POST' && pathname === '/api/admin/clear') {
          const { section } = await body(request);
          if (typeof section !== 'string' || !Object.hasOwn(sections, section)) {
            throw new RequestError(400, 'Choose CLE or SLE.');
          }
          await store.clearVotes(section);
          return json({ results: await store.results() });
        }
      }
      return json({ error: 'Page not found.' }, 404);
    } catch (error) {
      if (error instanceof RequestError) return json({ error: error.message }, error.status);
      console.error(error.name, error.code ?? 'REQUEST_FAILED');
      return json({ error: 'Something went wrong. Try again.' }, 500);
    }
  };
}

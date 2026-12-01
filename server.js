import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { dirname, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { createHandler, publicOrigin, securityHeaders } from './app.js';
import { designFiles, pages } from './assets.js';
import { schema, votingStore } from './storage.js';

const root = dirname(fileURLToPath(import.meta.url));
const database = process.env.QUIZ_DB ?? resolve(root, 'data', 'quiz.sqlite');
if (database !== ':memory:') mkdirSync(dirname(database), { recursive: true });
const db = new DatabaseSync(database);
db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
for (const command of schema) db.exec(command);

const port = Number(process.env.PORT ?? '3000');
const host = process.env.HOST ?? '0.0.0.0';
const configuredOrigin = publicOrigin(process.env.PUBLIC_URL);
const adminCode = process.env.ADMIN_CODE || randomBytes(6).toString('base64url');
const clients = new WeakMap();
const statements = new Map();
const contentTypes = {
  html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8', png: 'image/png', ttf: 'font/ttf',
};

function voterOrigin(request) {
  if (configuredOrigin) return configuredOrigin;
  const origin = new URL(request.url);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)) return origin.origin;
  const physical = Object.entries(networkInterfaces())
    .filter(([name]) => !/virtual|vmware|vethernet|loopback|docker|wsl|tailscale|vpn|hyper-v/i.test(name));
  const address = physical.flatMap(([, addresses]) => addresses)
    .find((item) => item.family === 'IPv4' && !item.internal && !item.address.startsWith('169.254.'))?.address;
  return address ? 'http://' + address + ':' + server.address().port : origin.origin;
}

function query(sql, parameters = []) {
  if (!statements.has(sql)) statements.set(sql, db.prepare(sql));
  return statements.get(sql).all(...parameters);
}

function transaction(commands) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const results = commands.map(([statement, parameters]) => query(statement, parameters));
    db.exec('COMMIT');
    return results;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

const handle = createHandler({
  store: votingStore(query, transaction),
  adminCode,
  signingKey: process.env.SESSION_SECRET || randomBytes(32),
  voterOrigin,
  clientAddress: (request) => clients.get(request) ?? 'local',
});

const publicFiles = new Set([
  'styles.css', 'shared.js', 'screen.js', 'admin.js', 'vote.js', 'questions.js', 'franklin-demi.ttf', 'lupus-footer.png',
]);

function staticFile(response, pathname) {
  const page = pages.get(pathname);
  const asset = pathname.match(/^\/design\/(CLE|SLE)\/([a-z-]+)\.png$/);
  let file;
  if (page) file = resolve(root, 'public', page);
  if (publicFiles.has(pathname.slice(1))) file = resolve(root, 'public', pathname.slice(1));
  if (asset && designFiles.has(asset[2])) file = resolve(root, 'design (1)', asset[1], designFiles.get(asset[2]));
  if (!file) return false;
  const bytes = readFileSync(file);
  response.writeHead(200, {
    ...securityHeaders,
    'Content-Type': contentTypes[file.split('.').at(-1)],
    'Cache-Control': asset ? 'public, max-age=3600' : 'no-cache',
  });
  response.end(bytes);
  return true;
}

const server = createServer(async (incoming, response) => {
  try {
    const url = new URL(incoming.url, 'http://' + (incoming.headers.host || 'localhost:' + port));
    if (incoming.method === 'GET' && staticFile(response, url.pathname)) return;
    const options = { method: incoming.method, headers: incoming.headers };
    if (incoming.method !== 'GET' && incoming.method !== 'HEAD') {
      options.body = Readable.toWeb(incoming);
      options.duplex = 'half';
    }
    const request = new Request(url, options);
    clients.set(request, incoming.socket.remoteAddress);
    const result = await handle(request);
    const bytes = Buffer.from(await result.arrayBuffer());
    response.writeHead(result.status, Object.fromEntries(result.headers));
    response.end(bytes);
  } catch (error) {
    if (response.destroyed) return;
    console.error(error.name, error.code ?? 'REQUEST_FAILED');
    response.writeHead(500, { ...securityHeaders, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify({ error: 'Something went wrong. Try again.' }));
  }
});

server.on('close', () => db.close());
server.listen(port, host, () => {
  if (process.env.NODE_ENV === 'test') return;
  const local = 'http://localhost:' + server.address().port;
  const origin = voterOrigin(new Request(local));
  console.log('Screen: ' + local + '/screen');
  console.log('Admin:  ' + local + '/admin');
  console.log('CLE:    ' + origin + '/vote/cle');
  console.log('SLE:    ' + origin + '/vote/sle');
  console.log(process.env.ADMIN_CODE ? 'Admin code: configured via ADMIN_CODE' : 'Admin code: ' + adminCode);
});

// Browser test harness: actual Worker OAuth handler, exact schema in memory,
// no Cloudflare credentials, network calls, user accounts or remote D1 bindings.
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';

const built = await build({ entryPoints: ['worker/oauth.ts'], bundle: true, format: 'esm', platform: 'node', write: false });
const { handleOAuthRequest } = await import('data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].contents).toString('base64'));
const sql = new DatabaseSync(':memory:');
for (const name of ['0001_initial.sql', '0003_mcp_oauth.sql']) {
  sql.exec(await readFile(new URL('../worker/migrations/' + name, import.meta.url), 'utf8'));
}
const AUTH_SECRET = 'synthetic-browser-test-secret';
const email = 'browser-fixture@example.invalid';
const password = 'synthetic-browser-test-password';
const salt = crypto.getRandomValues(new Uint8Array(16));
const encoder = new TextEncoder();
const material = await crypto.subtle.importKey('raw', encoder.encode(`${password}:${AUTH_SECRET}`), 'PBKDF2', false, ['deriveBits']);
const hash = Buffer.from(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 100_000, hash: 'SHA-256' }, material, 256)).toString('hex');
sql.prepare('INSERT INTO users(email, password_hash, created_at) VALUES (?, ?, ?)').run(email, Buffer.from(salt).toString('hex') + ':' + hash, new Date().toISOString());
const DB = {
  prepare(query) {
    let values = [];
    return {
      bind(...args) { values = args; return this; },
      async first() { return sql.prepare(query).get(...values) ?? null; },
      async run() { return { meta: { changes: Number(sql.prepare(query).run(...values).changes) } }; },
      async all() { return { results: sql.prepare(query).all(...values) }; },
    };
  },
};
const toBody = async (req) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
};
const listen = (server) => new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`));
});

// Different ports make the authorization server and callback distinct origins.
const callback = createServer(async (req, res) => {
  const body = await toBody(req);
  res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify({ method: req.method, bodyBytes: body.length, referer: req.headers.referer ?? null }));
});
const callbackOrigin = await listen(callback);
let issuer;
const authorizationServer = createServer(async (req, res) => {
  try {
    const body = await toBody(req);
    const request = new Request(issuer + req.url, { method: req.method, headers: req.headers, ...(!['GET','HEAD'].includes(req.method) ? { body } : {}) });
    const response = await handleOAuthRequest(request, { DB, AUTH_SECRET, APP_ENV: 'test' });
    if (!response) { res.writeHead(404); res.end(); return; }
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    console.error('Synthetic OAuth fixture error:', error.message);
    res.writeHead(500);
    res.end('Fixture error');
  }
});
issuer = await listen(authorizationServer);
console.log(JSON.stringify({ issuer, redirectUri: callbackOrigin + '/callback?source=browser-test' }));
const stop = () => {
  authorizationServer.close();
  callback.close();
  sql.close();
  process.exit(0);
};
process.once('SIGTERM', stop);
process.once('SIGINT', stop);

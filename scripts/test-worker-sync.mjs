import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { build } from 'esbuild';

const built = await build({ entryPoints: ['worker/index.ts'], bundle: true, format: 'esm', platform: 'node', write: false });
const { default: worker } = await import('data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].contents).toString('base64'));
const sql = new DatabaseSync(':memory:');
sql.exec(`
  CREATE TABLE users(id INTEGER PRIMARY KEY, email TEXT);
  CREATE TABLE sessions(token_hash TEXT, user_id INTEGER, expires_at INTEGER);
  CREATE TABLE user_data(user_id INTEGER PRIMARY KEY, payload TEXT, revision INTEGER, updated_at TEXT);
  INSERT INTO users VALUES(42, 'sync-test@example.invalid');
`);
const secret = 'local-test-secret';
const session = 'local-test-session';
const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
const hash = Buffer.from(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(session))).toString('hex');
sql.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(hash, 42, Date.now() + 60_000);
const record = topic => ({id:'one',topic,platform:'Instagram',format:'Instagram Post',status:'idea',date:'',time:'12:00'});
let injectMcpWrite = false;
const DB = {
  prepare(query) {
    let values = [];
    return {
      bind(...args) { values = args; return this; },
      async first() { return sql.prepare(query).get(...values) ?? null; },
      async run() {
        if (injectMcpWrite && /(?:INSERT INTO|UPDATE) user_data/.test(query)) {
          injectMcpWrite = false;
          sql.prepare('UPDATE user_data SET payload = ?, revision = revision + 1 WHERE user_id = 42')
            .run(JSON.stringify({ posts:[record('MCP winner')],ideas:[] }));
        }
        return { meta: { changes: Number(sql.prepare(query).run(...values).changes) } };
      },
    };
  },
};
const env = { DB, AUTH_SECRET: secret, APP_ENV: 'test', APP_ORIGIN: 'https://planner.example' };
const put = (revision, posts) => worker.fetch(new Request('https://planner.example/api/sync', {
  method: 'PUT', headers: { Cookie: `acp_session=${session}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ revision, data: { posts: posts.map(record),ideas:[] } }),
}), env);
assert.equal((await put(0, ['first'])).status, 200);
assert.equal((await put(0, ['duplicate insert'])).status, 409);
injectMcpWrite = true;
const conflict = await put(1, ['web stale write']);
assert.equal(conflict.status, 409);
assert.equal((await conflict.json()).revision, 2);
const current = sql.prepare('SELECT payload, revision FROM user_data WHERE user_id = 42').get();
assert.deepEqual(JSON.parse(current.payload), { posts:[record('MCP winner')],ideas:[] });
assert.equal(current.revision, 2);
assert.equal((await put(2, ['new web write'])).status, 200);
assert.equal((await put(2, ['stale overwrite'])).status, 409);
assert.equal((await put(null, ['invalid revision'])).status, 400);
sql.close();
console.log('Worker snapshot CAS: initial insert, concurrent MCP write, revision conflict, retry and validation passed.');

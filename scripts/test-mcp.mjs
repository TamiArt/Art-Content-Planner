import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const temporaryDirectory = await mkdtemp(join(tmpdir(), 'art-content-planner-mcp-tests-'));

class MemoryStatement {
  constructor(database, query) { this.database = database; this.query = query.replace(/\s+/g, ' ').trim(); this.values = []; }
  bind(...values) { this.values = values; return this; }
  async first() {
    const q = this.query;
    if (q.includes('FROM mcp_tokens WHERE token_hash')) {
      return [...this.database.tokens.values()].find((row) => row.token_hash === this.values[0] && !row.revoked_at) ?? null;
    }
    if (q.includes('SELECT revision FROM user_data')) return this.database.snapshot ? { revision: this.database.snapshot.revision } : null;
    if (q.includes('SELECT payload, revision FROM user_data')) return this.database.snapshot ? { ...this.database.snapshot } : null;
    if (q.includes('COUNT(*) AS count FROM mcp_tokens')) return { count: [...this.database.tokens.values()].filter((row) => row.user_id === this.values[0] && !row.revoked_at).length };
    return null;
  }
  async all() {
    if (this.query.includes('FROM mcp_tokens')) return { results: [...this.database.tokens.values()].filter((row) => row.user_id === this.values[0]) };
    return { results: [] };
  }
  async run() {
    const q = this.query;
    if (q.startsWith('INSERT INTO mcp_tokens')) {
      const [id, user_id, token_hash, label, created_at] = this.values;
      this.database.tokens.set(id, { id, user_id, token_hash, label, created_at, last_used_at: null, rate_window_started_at: null, rate_window_count: 0, revoked_at: null });
      return { meta: { changes: 1 } };
    }
    if (q.startsWith('UPDATE mcp_tokens SET last_used_at')) {
      const row = this.database.tokens.get(this.values[4]);
      if (!row) return { meta: { changes: 0 } };
      const [now, windowStart] = this.values;
      if (!row.rate_window_started_at || row.rate_window_started_at <= windowStart) {
        row.rate_window_started_at = this.values[3];
        row.rate_window_count = 1;
      } else if (row.rate_window_count >= 60) {
        return { meta: { changes: 0 } };
      } else {
        row.rate_window_count += 1;
      }
      row.last_used_at = now;
      return { meta: { changes: 1 } };
    }
    if (q.startsWith('UPDATE mcp_tokens SET revoked_at')) {
      const row = this.database.tokens.get(this.values[1]);
      if (row && row.user_id === this.values[2] && !row.revoked_at) {
        row.revoked_at = this.values[0];
        return { meta: { changes: 1 } };
      }
      return { meta: { changes: 0 } };
    }
    if (q.startsWith('UPDATE user_data SET payload')) {
      const [payload, revision, updated_at, user_id, expected] = this.values;
      if (!this.database.snapshot || this.database.snapshot.revision !== expected) return { meta: { changes: 0 } };
      this.database.snapshot = { payload, revision, updated_at };
      return { meta: { changes: 1 } };
    }
    return { meta: { changes: 0 } };
  }
}

class MemoryDatabase {
  tokens = new Map();
  snapshot = {
    payload: JSON.stringify({
      version: '2.0.0', posts: [], ideas: [{ id: 'existing-idea', title: 'Keep me' }],
      paintings: [], services: [], offers: [], campaigns: [], __syncDeleted: { posts: ['deleted-id'] },
    }),
    revision: 4,
    updated_at: '2026-12-01T00:00:00.000Z',
  };
  prepare(query) { return new MemoryStatement(this, query); }
}

try {
  await build({ entryPoints: ['worker/index.ts'], bundle: true, format: 'esm', platform: 'browser', write: false });
  const result = await build({ entryPoints: ['worker/mcp.ts'], bundle: true, format: 'esm', platform: 'node', write: false });
  const outputPath = join(temporaryDirectory, 'mcp.mjs');
  await writeFile(outputPath, result.outputFiles[0].contents);
  const { createMcpToken, handleMcpRequest, revokeMcpToken } = await import(pathToFileURL(outputPath).href);
  const db = new MemoryDatabase();
  const created = await createMcpToken(db, 42, 'test-client');
  assert.ok(created.token.startsWith('acp_mcp_'));
  assert.notEqual([...db.tokens.values()][0].token_hash, created.token, 'only token hash must be stored');

  const env = { DB: db, APP_ORIGIN: 'https://planner.example' };
  const call = async (message) => {
    const response = await handleMcpRequest(new Request('https://planner.example/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${created.token}` },
      body: JSON.stringify(message),
    }), env);
    return { response, body: response.status === 202 ? null : await response.json() };
  };

  const initialized = await call({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } });
  assert.equal(initialized.body.result.protocolVersion, '2025-11-25');
  assert.equal(initialized.body.result.serverInfo.name, 'art-content-planner');

  const tools = await call({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  assert.ok(tools.body.result.tools.some((tool) => tool.name === 'create_post'));

  const createdPost = await call({
    jsonrpc: '2.0', id: 3, method: 'tools/call',
    params: { name: 'create_post', arguments: { topic: 'MCP test post', caption: 'Test caption', date: '2026-12-20', time: '10:30', media_urls: ['https://cdn.example.test/art.png'] } },
  });
  assert.equal(createdPost.body.result.structuredContent.post.topic, 'MCP test post');
  assert.equal(createdPost.body.result.structuredContent.post.status, 'scheduled');
  assert.equal(db.snapshot.revision, 5);

  for (let index = 0; index < 57; index += 1) await call({ jsonrpc: '2.0', id: 10 + index, method: 'ping' });
  const limited = await call({ jsonrpc: '2.0', id: 99, method: 'ping' });
  assert.equal(limited.response.status, 429, 'MCP tokens must be rate limited to 60 requests per minute');

  const saved = JSON.parse(db.snapshot.payload);
  assert.equal(saved.ideas[0].title, 'Keep me', 'other collections must be preserved');
  assert.deepEqual(saved.__syncDeleted.posts, ['deleted-id'], 'sync tombstones must be preserved');
  assert.equal(saved.posts.length, 1);
  assert.deepEqual(saved.posts[0].mediaUrls, ['https://cdn.example.test/art.png']);

  assert.equal(await revokeMcpToken(db, 42, created.id), true);
  const unauthorized = await call({ jsonrpc: '2.0', id: 4, method: 'tools/list' });
  assert.equal(unauthorized.response.status, 401);
  console.log('MCP authentication, discovery, post creation, snapshot preservation and revocation checks passed.');
} finally {
  await rm(temporaryDirectory, { recursive: true, force: true });
}

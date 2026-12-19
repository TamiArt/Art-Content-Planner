import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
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
    if (q.includes('SELECT email FROM users WHERE id')) return { email: `account-${this.values[0]}@example.test` };
    if (q.includes('FROM mcp_tokens WHERE token_hash')) {
      return [...this.database.tokens.values()].find((row) => row.token_hash === this.values[0] && !row.revoked_at) ?? null;
    }
    if (q.includes('SELECT revision FROM user_data')) { const row = this.database.snapshots.get(this.values[0]); return row ? { revision: row.revision } : null; }
    if (q.includes('SELECT payload, revision FROM user_data')) { const row = this.database.snapshots.get(this.values[0]); return row ? { ...row } : null; }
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
      const current = this.database.snapshots.get(user_id);
      if (!current || current.revision !== expected) return { meta: { changes: 0 } };
      if (this.database.forceRevisionChangeForUser === user_id) {
        this.database.snapshots.set(user_id, { ...current, revision: current.revision + 1 });
        this.database.forceRevisionChangeForUser = null;
        return { meta: { changes: 0 } };
      }
      this.database.snapshots.set(user_id, { payload, revision, updated_at });
      return { meta: { changes: 1 } };
    }
    return { meta: { changes: 0 } };
  }
}

class MemoryDatabase {
  tokens = new Map();
  snapshots = new Map([
    [42, { payload: JSON.stringify({ version: '2.0.0', posts: [], ideas: [{ id: 'existing-idea', title: 'Keep me' }], paintings: [], services: [], offers: [], campaigns: [], __syncDeleted: { posts: ['deleted-id'] } }), revision: 4, updated_at: '2026-12-01T00:00:00.000Z' }],
    [84, { payload: JSON.stringify({ version: '2.0.0', posts: [], ideas: [{ id: 'private-to-user-84', title: 'Private' }], paintings: [], services: [], offers: [], campaigns: [] }), revision: 1, updated_at: '2026-12-01T00:00:00.000Z' }],
  ]);
  forceRevisionChangeForUser = null;
  get snapshot() { return this.snapshots.get(42); }
  set snapshot(value) { this.snapshots.set(42, value); }
  prepare(query) { return new MemoryStatement(this, query); }
}

try {
  const migration = await readFile(new URL('../worker/migrations/0002_mcp_tokens.sql', import.meta.url), 'utf8');
  assert.match(migration, /CREATE TABLE IF NOT EXISTS mcp_tokens/i, 'MCP migration must be safe to re-apply');
  assert.match(migration, /token_hash TEXT NOT NULL UNIQUE/i, 'token hashes must be unique');
  assert.match(migration, /FOREIGN KEY \(user_id\) REFERENCES users\(id\) ON DELETE CASCADE/i, 'tokens must be scoped to existing users');
  assert.match(migration, /idx_mcp_tokens_user_id/i, 'user token lookup must be indexed');
  assert.match(migration, /CREATE TRIGGER IF NOT EXISTS enforce_mcp_active_token_limit/i, 'the active token cap must be enforced atomically in D1');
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
  const callWithToken = async (token, message, requestHeaders = {}) => {
    const response = await handleMcpRequest(new Request('https://planner.example/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-11-25', Authorization: `Bearer ${token}`, ...requestHeaders },
      body: JSON.stringify(message),
    }), env);
    return { response, body: response.status === 202 ? null : await response.json() };
  };
  const call = (message) => callWithToken(created.token, message);

  const initialized = await call({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } });
  assert.equal(initialized.body.result.protocolVersion, '2025-11-25');
  assert.equal(initialized.body.result.serverInfo.name, 'art-content-planner');

  const tools = await call({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  assert.deepEqual(tools.body.result.tools.map((tool) => tool.name), ['upload_image', 'list_paintings', 'list_services', 'list_campaigns', 'get_profile', 'get_planner_overview', 'list_posts', 'get_post', 'list_monthly_plans', 'create_post', 'create_monthly_plan', 'update_post', 'list_ideas', 'get_idea', 'create_idea', 'update_idea', 'convert_idea_to_post']);
  const profileDefinition = tools.body.result.tools.find((tool) => tool.name === 'get_profile');
  assert.equal(profileDefinition._meta['openai/profile'], true, 'ChatGPT profile metadata must identify the authenticated account tool');
  assert.deepEqual(profileDefinition._meta.securitySchemes[0], { type: 'oauth2', scopes: ['planner:read'] });
  assert.deepEqual(tools.body.result.tools.find(tool => tool.name === 'create_monthly_plan')._meta.securitySchemes[0], { type: 'oauth2', scopes: ['planner:write'] });
  const writeDefinition = tools.body.result.tools.find((tool) => tool.name === 'create_post');
  assert.deepEqual(writeDefinition._meta.securitySchemes[0], { type: 'oauth2', scopes: ['planner:write'] });
  const profile = await call({ jsonrpc: '2.0', id: 21, method: 'tools/call', params: { name: 'get_profile', arguments: {} } });
  assert.ok(profile.body.result.structuredContent.id.startsWith('acp_profile_'));
  assert.equal(profile.body.result.structuredContent.email, 'account-42@example.test');
  const secondProfile = await callWithToken((await createMcpToken(db, 84, 'profile-check')).token, { jsonrpc: '2.0', id: 22, method: 'tools/call', params: { name: 'get_profile', arguments: {} } });
  assert.notEqual(profile.body.result.structuredContent.id, secondProfile.body.result.structuredContent.id, 'different accounts must have distinct stable profile IDs');

  const createdPost = await call({
    jsonrpc: '2.0', id: 3, method: 'tools/call',
    params: { name: 'create_post', arguments: { topic: 'MCP test post', caption: 'Test caption', date: '2026-12-20', time: '10:30', media_urls: ['https://cdn.example.test/art.png'] } },
  });
  assert.equal(createdPost.body.result.structuredContent.post.topic, 'MCP test post');
  assert.equal(createdPost.body.result.structuredContent.post.status, 'scheduled');
  assert.equal(db.snapshot.revision, 5);
  const saved = JSON.parse(db.snapshot.payload);
  const updatedPost = await call({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'update_post', arguments: { post_id: createdPost.body.result.structuredContent.post.id, updates: { caption: 'Updated caption' } } } });
  assert.equal(updatedPost.body.result.structuredContent.post.aiResponse, 'Updated caption');
  assert.equal(db.snapshot.revision, 6, 'updating a post must increment the canonical snapshot revision');
  const createdIdea = await call({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'create_idea', arguments: { title: 'MCP test idea', description: 'Test idea description' } } });
  assert.equal(createdIdea.body.result.structuredContent.idea.title, 'MCP test idea');
  assert.equal(db.snapshot.revision, 7, 'creating an idea must use the same canonical snapshot');

  const idempotentArgs = { title: 'Idempotent idea', description: 'Same logical request', idempotency_key: 'idea-create-0001' };
  const firstIdempotent = await call({ jsonrpc: '2.0', id: 50, method: 'tools/call', params: { name: 'create_idea', arguments: idempotentArgs } });
  const revisionAfterFirst = db.snapshot.revision;
  const retryIdempotent = await call({ jsonrpc: '2.0', id: 51, method: 'tools/call', params: { name: 'create_idea', arguments: idempotentArgs } });
  assert.equal(retryIdempotent.body.result.structuredContent.idea.id, firstIdempotent.body.result.structuredContent.idea.id, 'a retry must return the original created record');
  assert.equal(db.snapshot.revision, revisionAfterFirst, 'an idempotent retry must not write another snapshot revision');
  const reusedKey = await call({ jsonrpc: '2.0', id: 52, method: 'tools/call', params: { name: 'create_idea', arguments: { ...idempotentArgs, title: 'Different payload' } } });
  assert.equal(reusedKey.body.result.isError, true, 'reusing a key with different arguments must fail');

  const tinyPng = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEUlEQVR4nGP4z8AARGDiPwMAHfAD/aAzCYkAAAAASUVORK5CYII=';
  const imageUpload = await call({ jsonrpc: '2.0', id: 53, method: 'tools/call', params: { name: 'upload_image', arguments: { target_type: 'post', target_id: saved.posts[0].id, mime_type: 'image/png', image_base64: tinyPng } } });
  assert.equal(imageUpload.body.result.structuredContent.uploaded, true, 'a valid raster image should attach to an owned post');
  const imageRetry = await call({ jsonrpc: '2.0', id: 54, method: 'tools/call', params: { name: 'upload_image', arguments: { target_type: 'post', target_id: saved.posts[0].id, mime_type: 'image/png', image_base64: tinyPng } } });
  assert.equal(imageRetry.body.result.structuredContent.duplicate, true, 'uploading the same image twice must not create duplicate attachments');
  assert.equal(JSON.parse(db.snapshot.payload).posts[0].mediaUrls.length, 2, 'one uploaded image is appended alongside the existing external image');
  const spoofedImage = await call({ jsonrpc: '2.0', id: 55, method: 'tools/call', params: { name: 'upload_image', arguments: { target_type: 'post', target_id: saved.posts[0].id, mime_type: 'image/svg+xml', image_base64: tinyPng } } });
  assert.equal(spoofedImage.body.result.isError, true, 'SVG and unsupported MIME types must be rejected');
  for (const [index, address] of ['127.0.0.1', '169.254.1.1', '100.64.0.1', '8.8.8.8', '2130706433'].entries()) {
    const unsafeImageUrl = await call({
      jsonrpc: '2.0', id: 56 + index, method: 'tools/call',
      params: { name: 'create_post', arguments: { topic: `IP literal URL test ${address}`, media_urls: [`https://${address}/image.png`] } },
    });
    assert.equal(unsafeImageUrl.body.result.isError, true, `IPv4 literal image URL must be rejected: ${address}`);
  }


  const secondToken = await createMcpToken(db, 84, 'second-account');
  const secondAccountRead = await callWithToken(secondToken.token, { jsonrpc: '2.0', id: 30, method: 'tools/call', params: { name: 'list_ideas', arguments: {} } });
  assert.equal(secondAccountRead.body.result.structuredContent.result.length, 1);
  assert.equal(secondAccountRead.body.result.structuredContent.result[0].id, 'private-to-user-84', 'a token must read only its own account snapshot');
  const crossAccountWrite = await callWithToken(secondToken.token, { jsonrpc: '2.0', id: 31, method: 'tools/call', params: { name: 'update_post', arguments: { post_id: saved.posts[0].id, updates: { topic: 'unauthorized overwrite' } } } });
  assert.equal(crossAccountWrite.body.result.isError, true, 'a token must not update another account post');
  assert.equal(JSON.parse(db.snapshots.get(84).payload).posts.length, 0);

  const rawCall = async (token, rawBody, headers = {}) => {
    const response = await handleMcpRequest(new Request('https://planner.example/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${token}`, ...headers },
      body: rawBody,
    }), env);
    return { response, body: await response.json() };
  };
  const malformedJson = await rawCall(created.token, '{');
  assert.equal(malformedJson.response.status, 400);
  assert.equal(malformedJson.body.error.code, -32700);
  const invalidRequest = await rawCall(created.token, JSON.stringify({ jsonrpc: '1.0', id: 40, method: 'ping' }));
  assert.equal(invalidRequest.body.error.code, -32600);
  const missingVersion = await rawCall(created.token, JSON.stringify({ jsonrpc: '2.0', id: 41, method: 'ping' }), { 'MCP-Protocol-Version': '' });
  assert.equal(missingVersion.response.status, 400);
  const unsupportedVersion = await rawCall(created.token, JSON.stringify({ jsonrpc: '2.0', id: 42, method: 'ping' }), { 'MCP-Protocol-Version': '1900-01-01' });
  assert.equal(unsupportedVersion.response.status, 400);

  const wrongOrigin = await callWithToken(created.token, { jsonrpc: '2.0', id: 32, method: 'ping' }, { Origin: 'https://attacker.example' });
  assert.equal(wrongOrigin.response.status, 403, 'untrusted browser origins must be rejected');
  const badAccept = await callWithToken(created.token, { jsonrpc: '2.0', id: 33, method: 'ping' }, { Accept: 'application/json' });
  assert.equal(badAccept.response.status, 406, 'Streamable HTTP clients must advertise both supported response types');
  const unsupported = await call({ jsonrpc: '2.0', id: 34, method: 'resources/list' });
  assert.equal(unsupported.body.error.code, -32601);
  const invalidTool = await call({ jsonrpc: '2.0', id: 35, method: 'tools/call', params: { name: 'not_a_tool', arguments: {} } });
  assert.equal(invalidTool.body.error.code, -32602);

  const invalidLimit = await call({ jsonrpc: '2.0', id: 43, method: 'tools/call', params: { name: 'list_posts', arguments: { limit: 0 } } });
  assert.equal(invalidLimit.body.result.isError, true, 'limits outside the schema must be rejected server-side');
  const invalidDate = await call({ jsonrpc: '2.0', id: 44, method: 'tools/call', params: { name: 'list_posts', arguments: { date_from: '2026-02-31' } } });
  assert.equal(invalidDate.body.result.isError, true, 'invalid calendar dates must be rejected');
  const unsafeMedia = await call({ jsonrpc: '2.0', id: 45, method: 'tools/call', params: { name: 'create_post', arguments: { topic: 'Invalid media test', media_urls: ['http://not-secure.example/image.png'] } } });
  assert.equal(unsafeMedia.body.result.isError, true, 'non-HTTPS media URLs must be rejected');
  assert.equal(JSON.parse(db.snapshot.payload).posts.length, 1, 'rejected tool inputs must not mutate the account snapshot');

  const revisionBeforeRace = db.snapshot.revision;
  db.forceRevisionChangeForUser = 42;
  const raced = await call({ jsonrpc: '2.0', id: 36, method: 'tools/call', params: { name: 'update_post', arguments: { post_id: saved.posts[0].id, updates: { topic: 'must not overwrite concurrent edit' } } } });
  assert.equal(raced.body.result.isError, true, 'a stale revision must be reported as a tool error');
  assert.match(raced.body.result.content[0].text, /REVISION_CONFLICT/);
  assert.equal(db.snapshot.revision, revisionBeforeRace + 1, 'the concurrent revision must remain intact');

  for (let index = 0; index < 44; index += 1) await call({ jsonrpc: '2.0', id: 100 + index, method: 'ping' });
  const limited = await call({ jsonrpc: '2.0', id: 99, method: 'ping' });
  assert.equal(limited.response.status, 429, 'MCP tokens must be rate limited to 60 requests per minute');

  assert.equal(saved.ideas[0].title, 'Keep me', 'other collections must be preserved');
  assert.deepEqual(saved.__syncDeleted.posts, ['deleted-id'], 'sync tombstones must be preserved');
  assert.equal(saved.posts.length, 1);
  assert.deepEqual(saved.posts[0].mediaUrls, ['https://cdn.example.test/art.png']);

  assert.equal(await revokeMcpToken(db, 84, created.id), false, 'one account must not revoke another account token');
  assert.equal(await revokeMcpToken(db, 42, created.id), true);
  const unauthorized = await call({ jsonrpc: '2.0', id: 4, method: 'tools/list' });
  assert.equal(unauthorized.response.status, 401);
  assert.match(unauthorized.response.headers.get('WWW-Authenticate') ?? '', /oauth-protected-resource\/mcp/, 'unauthenticated MCP requests must advertise OAuth resource metadata');
  console.log('MCP protocol discovery, per-account isolation, origin policy, tool errors, revision conflict, rate limiting, snapshot preservation and revocation checks passed.');
} finally {
  await rm(temporaryDirectory, { recursive: true, force: true });
}

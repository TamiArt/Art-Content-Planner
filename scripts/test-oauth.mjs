import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const temp = await mkdtemp(join(tmpdir(), 'acp-oauth-test-'));
const secret = 'test-auth-secret-that-is-long-enough';
const email = 'artist@example.test';
const password = 'correct-horse-battery-staple';
const encoder = new TextEncoder();
const toHex = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
const salt = crypto.getRandomValues(new Uint8Array(16));
const material = await crypto.subtle.importKey('raw', encoder.encode(`${password}:${secret}`), 'PBKDF2', false, ['deriveBits']);
const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 100000 }, material, 256);
const passwordHash = `${toHex(salt)}:${toHex(new Uint8Array(bits))}`;
const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const digest = async (value) => new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value)));

// A browser POST must complete on the authorization origin before navigation.
// Extract the fallback link also used by the nonce-authorized script.
const browserCallback = async (response) => {
  assert.equal(response.status, 200, 'POST must not redirect the password-bearing form');
  assert.equal(response.headers.get('Location'), null);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.equal(response.headers.get('Referrer-Policy'), 'no-referrer');
  const csp = response.headers.get('Content-Security-Policy') ?? '';
  assert.match(csp, /form-action 'none'/);
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /frame-ancestors 'none'/);
  const body = await response.text();
  const nonce = csp.match(/script-src 'nonce-([A-Za-z0-9_-]+)'/)?.[1];
  assert.ok(nonce, 'navigation script must use a CSP nonce');
  assert.ok(body.includes(`<script nonce="${nonce}">`));
  assert.match(body, /window\.location\.replace\(/);
  assert.ok(!body.includes('<form'), 'callback document must not contain a form');
  assert.ok(!body.includes(email) && !body.includes(password), 'credentials must not appear in callback document');
  const href = body.match(/id="oauth-continue" href="([^"]+)"/)?.[1];
  assert.ok(href, 'provide a fallback link for browsers without JavaScript');
  return new URL(href.replaceAll('&amp;', '&'));
};

class OAuthDbStatement {
  constructor(db, query) { this.db = db; this.query = query.replace(/\s+/g, ' ').trim(); this.values = []; }
  bind(...values) { this.values = values; return this; }
  async first() {
    const q = this.query;
    if (q.includes('FROM oauth_clients WHERE client_id')) return this.db.clients.get(this.values[0]) ?? null;
    if (q.includes('COUNT(*) AS count FROM oauth_clients')) return { count: [...this.db.clients.values()].filter((row) => row.registration_source_hash === this.values[0] && row.created_at > this.values[1]).length };
    if (q.includes('FROM oauth_login_attempts WHERE identifier_hash')) return this.db.attempts.get(this.values[0]) ?? null;
    if (q.includes('FROM users WHERE email')) return this.values[0] === email ? { id: 17, password_hash: passwordHash } : null;
    if (q.includes('FROM oauth_authorization_codes WHERE code_hash')) {
      const row = this.db.codes.get(this.values[0]);
      return row && !row.used_at ? row : null;
    }
    if (q.includes('FROM oauth_access_tokens WHERE token_hash')) { const row = this.db.access.get(this.values[0]); return row && !row.revoked_at ? row : null; }
    if (q.includes('FROM oauth_refresh_tokens WHERE token_hash')) return this.db.refresh.get(this.values[0]) ?? null;
    return null;
  }
  async run() {
    const q = this.query;
    if (q.startsWith('INSERT INTO oauth_clients')) {
      const [client_id, client_name, registration_source_hash, redirect_uris, grant_types, response_types, token_endpoint_auth_method, created_at] = this.values;
      this.db.clients.set(client_id, { client_id, client_name, registration_source_hash, redirect_uris, grant_types, response_types, token_endpoint_auth_method, created_at });
      return { meta: { changes: 1 } };
    }
    if (q.startsWith('INSERT INTO oauth_authorization_codes')) {
      const [code_hash, client_id, user_id, redirect_uri, code_challenge, code_challenge_method, resource, scope, expires_at, created_at] = this.values;
      this.db.codes.set(code_hash, { code_hash, client_id, user_id, redirect_uri, code_challenge, code_challenge_method, resource, scope, expires_at, created_at, used_at: null });
      return { meta: { changes: 1 } };
    }
    if (q.startsWith('UPDATE oauth_authorization_codes')) {
      const row = this.db.codes.get(this.values[1]);
      if (!row || row.used_at || row.expires_at <= this.values[2]) return { meta: { changes: 0 } };
      row.used_at = this.values[0];
      return { meta: { changes: 1 } };
    }
    if (q.startsWith('INSERT INTO oauth_access_tokens')) {
      const [token_hash, user_id, client_id, resource, scope, expires_at, created_at, family_id] = this.values;
      this.db.access.set(token_hash, { token_hash, user_id, client_id, resource, scope, expires_at, created_at, family_id, revoked_at: null });
      return { meta: { changes: 1 } };
    }
    if (q.startsWith('INSERT INTO oauth_refresh_tokens')) {
      const [token_hash, user_id, client_id, resource, scope, family_id, expires_at, created_at] = this.values;
      this.db.refresh.set(token_hash, { token_hash, user_id, client_id, resource, scope, family_id, expires_at, created_at, used_at: null, revoked_at: null });
      return { meta: { changes: 1 } };
    }
    if (q.startsWith('UPDATE oauth_refresh_tokens SET used_at')) {
      const row = this.db.refresh.get(this.values[1]);
      if (!row || row.used_at || row.revoked_at) return { meta: { changes: 0 } };
      row.used_at = this.values[0];
      return { meta: { changes: 1 } };
    }
    if (q.startsWith('UPDATE oauth_access_tokens SET revoked_at')) {
      for (const row of this.db.access.values()) if (row.family_id === this.values[1] && !row.revoked_at) row.revoked_at = this.values[0];
      return { meta: { changes: 1 } };
    }
    if (q.startsWith('DELETE FROM oauth_login_attempts')) { this.db.attempts.delete(this.values[0]); return { meta: { changes: 1 } }; }
    if (q.startsWith('UPDATE oauth_refresh_tokens SET revoked_at')) {
      for (const row of this.db.refresh.values()) if (row.family_id === this.values[1] && !row.revoked_at) row.revoked_at = this.values[0];
      return { meta: { changes: 1 } };
    }
    return { meta: { changes: 0 } };
  }
}
class OAuthDb {
  clients = new Map();
  codes = new Map();
  access = new Map();
  refresh = new Map();
  attempts = new Map();
  prepare(query) { return new OAuthDbStatement(this, query); }
}

try {
  const migration = await readFile(new URL('../worker/migrations/0003_mcp_oauth.sql', import.meta.url), 'utf8');
  for (const table of ['oauth_clients', 'oauth_authorization_codes', 'oauth_access_tokens', 'oauth_refresh_tokens', 'oauth_login_attempts']) {
    assert.match(migration, new RegExp(`CREATE TABLE IF NOT EXISTS ${table}`, 'i'), `OAuth migration must create ${table}`);
  }
  assert.match(migration, /family_id TEXT NOT NULL/i, 'access tokens must be associated with a refresh-token family');
  const built = await build({ entryPoints: ['worker/oauth.ts'], bundle: true, format: 'esm', platform: 'node', write: false });
  const file = join(temp, 'oauth.mjs');
  await writeFile(file, built.outputFiles[0].contents);
  const { handleOAuthRequest, authenticateOAuthAccessToken } = await import(pathToFileURL(file).href);
  const db = new OAuthDb();
  const env = { DB: db, APP_ENV: 'test', AUTH_SECRET: secret };
  const base = 'https://planner.example';
  const resource = `${base}/mcp`;

  const metadataResponse = await handleOAuthRequest(new Request(`${base}/.well-known/oauth-authorization-server`), env);
  const metadata = await metadataResponse.json();
  assert.equal(metadata.issuer, base);
  assert.equal(metadata.authorization_response_iss_parameter_supported, true);
  assert.deepEqual(metadata.code_challenge_methods_supported, ['S256']);
  assert.equal(metadata.token_endpoint_auth_methods_supported.includes('none'), true);

  const resourceResponse = await handleOAuthRequest(new Request(`${base}/.well-known/oauth-protected-resource/mcp`), env);
  const resourceMetadata = await resourceResponse.json();
  assert.equal(resourceMetadata.resource, resource);
  assert.deepEqual(resourceMetadata.authorization_servers, [base]);

  const invalidRegistration = await handleOAuthRequest(new Request(`${base}/oauth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ redirect_uris: ['javascript:alert(1)'], grant_types: ['authorization_code'], response_types: ['code'] }),
  }), env);
  assert.equal(invalidRegistration.status, 400, 'untrusted redirect URI schemes must be rejected');

  const redirectUri = 'https://chatgpt.com/connector/oauth/test-callback';
  const registration = await handleOAuthRequest(new Request(`${base}/oauth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_name: 'ChatGPT test', redirect_uris: [redirectUri], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' }),
  }), env);
  assert.equal(registration.status, 201);
  const client = await registration.json();

  const verifier = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-._~';
  const challenge = b64url(await digest(verifier));
  const authParams = new URLSearchParams({
    response_type: 'code', client_id: client.client_id, redirect_uri: redirectUri,
    state: 'state-value-123', resource, scope: 'planner:read planner:write offline_access',
    code_challenge: challenge, code_challenge_method: 'S256',
  });
  const tamperedRedirect = new URLSearchParams(authParams);
  tamperedRedirect.set('redirect_uri', 'https://attacker.example/callback');
  const rejectedRedirect = await handleOAuthRequest(new Request(`${base}/oauth/authorize?${tamperedRedirect}`), env);
  assert.equal(rejectedRedirect.status, 400, 'authorization must reject a redirect URI not registered for the client');

  const authPage = await handleOAuthRequest(new Request(`${base}/oauth/authorize?${authParams}`), env);
  assert.equal(authPage.status, 200);
  assert.match(authPage.headers.get('Content-Security-Policy'), /form-action 'self'/);
  const authorizationHtml = await authPage.text();
  assert.match(authorizationHtml, /Подключение Art Content Planner/);
  assert.match(authorizationHtml, /ChatGPT test/, 'the consent screen must identify the OAuth client requesting access');

  const defaultScopeParams = new URLSearchParams(authParams);
  defaultScopeParams.delete('scope');
  const defaultScopePage = await handleOAuthRequest(new Request(`${base}/oauth/authorize?${defaultScopeParams}`), env);
  assert.equal(defaultScopePage.status, 200);
  assert.match(await defaultScopePage.text(), /name="scope" value="planner:read planner:write offline_access"/,
    'default scopes must survive the consent form when the client omits scope');

  const invalidScope = new URLSearchParams(authParams);
  invalidScope.set('scope', 'not-a-real-scope');
  const invalidScopeGet = await handleOAuthRequest(new Request(`${base}/oauth/authorize?${invalidScope}`), env);
  assert.equal(invalidScopeGet.status, 302, 'safe GET error redirects are retained');
  assert.equal(new URL(invalidScopeGet.headers.get('Location')).searchParams.get('error'), 'invalid_scope');
  const invalidScopePost = await handleOAuthRequest(new Request(`${base}/oauth/authorize`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: invalidScope.toString(),
  }), env);
  assert.equal((await browserCallback(invalidScopePost)).searchParams.get('error'), 'invalid_scope');

  authParams.set('email', email);
  authParams.set('password', password);
  authParams.set('consent', 'yes');
  const authorized = await handleOAuthRequest(new Request(`${base}/oauth/authorize`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: authParams.toString(),
  }), env);
  const callback = await browserCallback(authorized);
  assert.equal(callback.origin + callback.pathname, redirectUri);
  assert.equal(callback.searchParams.get('state'), 'state-value-123');
  assert.equal(callback.searchParams.get('iss'), base);
  const code = callback.searchParams.get('code');
  assert.ok(code);

  const exchangeParams = new URLSearchParams({ grant_type: 'authorization_code', client_id: client.client_id, code, redirect_uri: redirectUri, code_verifier: verifier, resource });
  const wrongVerifierParams = new URLSearchParams(exchangeParams);
  wrongVerifierParams.set('code_verifier', 'wrong-verifier-value-that-is-long-enough-to-pass-basic-validation');
  const wrongVerifier = await handleOAuthRequest(new Request(`${base}/oauth/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: wrongVerifierParams.toString(),
  }), env);
  assert.equal(wrongVerifier.status, 400, 'PKCE verifier mismatch must reject token exchange without consuming the code');
  const exchanged = await handleOAuthRequest(new Request(`${base}/oauth/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: exchangeParams.toString(),
  }), env);
  assert.equal(exchanged.status, 200);
  const tokens = await exchanged.json();
  assert.equal(tokens.token_type, 'Bearer');
  assert.ok(tokens.access_token.startsWith('acp_at_'));
  assert.ok(tokens.refresh_token.startsWith('acp_rt_'));
  const identity = await authenticateOAuthAccessToken(db, tokens.access_token, resource);
  assert.deepEqual(identity.scopes, ['planner:read', 'planner:write', 'offline_access']);
  assert.equal(identity.userId, 17);
  const replayedCode = await handleOAuthRequest(new Request(`${base}/oauth/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: exchangeParams.toString(),
  }), env);
  assert.equal(replayedCode.status, 400, 'authorization codes must be single-use');
  assert.equal(await authenticateOAuthAccessToken(db, tokens.access_token, `${base}/other`), null);

  const refreshParams = new URLSearchParams({ grant_type: 'refresh_token', client_id: client.client_id, refresh_token: tokens.refresh_token, resource });
  const refreshed = await handleOAuthRequest(new Request(`${base}/oauth/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: refreshParams.toString(),
  }), env);
  assert.equal(refreshed.status, 200);
  const rotated = await refreshed.json();
  assert.notEqual(rotated.refresh_token, tokens.refresh_token);
  assert.equal(await authenticateOAuthAccessToken(db, tokens.access_token, resource), null);
  const replay = await handleOAuthRequest(new Request(`${base}/oauth/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: refreshParams.toString(),
  }), env);
  assert.equal(replay.status, 400, 'refresh-token replay must be rejected');
  assert.equal(await authenticateOAuthAccessToken(db, rotated.access_token, resource), null, 'refresh-token reuse must revoke the token family');

  const registration2 = await handleOAuthRequest(new Request(`${base}/oauth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_name: 'Second ChatGPT connection', redirect_uris: [redirectUri], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' }),
  }), env);
  const client2 = await registration2.json();
  const verifier2 = 'zyxwvutsrqponmlkjihgfedcbaZYXWVUTSRQPONMLKJIHGFEDCBA0123456789-._~';
  const challenge2 = b64url(await digest(verifier2));
  const authParams2 = new URLSearchParams({
    response_type: 'code', client_id: client2.client_id, redirect_uri: redirectUri,
    state: 'state-value-456', resource, scope: 'planner:read planner:write offline_access',
    code_challenge: challenge2, code_challenge_method: 'S256',
  });
  const login2 = new URLSearchParams(authParams2);
  login2.set('email', email); login2.set('password', password); login2.set('consent', 'yes');
  const authorized2 = await handleOAuthRequest(new Request(`${base}/oauth/authorize`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: login2.toString(),
  }), env);
  const code2 = (await browserCallback(authorized2)).searchParams.get('code');
  const exchange2 = new URLSearchParams({ grant_type: 'authorization_code', client_id: client2.client_id, code: code2, redirect_uri: redirectUri, code_verifier: verifier2, resource });
  const response2 = await handleOAuthRequest(new Request(`${base}/oauth/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: exchange2.toString(),
  }), env);
  const tokens2 = await response2.json();
  const revokeParams = new URLSearchParams({ client_id: client2.client_id, token: tokens2.access_token, token_type_hint: 'access_token' });
  const revoked = await handleOAuthRequest(new Request(`${base}/oauth/revoke`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: revokeParams.toString(),
  }), env);
  assert.equal(revoked.status, 200);
  assert.equal(await authenticateOAuthAccessToken(db, tokens2.access_token, resource), null, 'revoking an access token must revoke its token family');
  const revokedRefresh = new URLSearchParams({ grant_type: 'refresh_token', client_id: client2.client_id, refresh_token: tokens2.refresh_token, resource });
  const rejectedRefresh = await handleOAuthRequest(new Request(`${base}/oauth/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: revokedRefresh.toString(),
  }), env);
  assert.equal(rejectedRefresh.status, 400, 'revoking an access token must also invalidate its refresh token');
  console.log('OAuth discovery, DCR, PKCE authorization, account login/consent, resource binding, token exchange, refresh rotation and replay detection passed.');
} finally {
  await rm(temp, { recursive: true, force: true });
}

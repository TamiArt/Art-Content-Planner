type OAuthStatement = {
  bind(...values: unknown[]): OAuthStatement;
  first<T>(): Promise<T | null>;
  run(): Promise<{ meta?: { changes?: number } }>;
  all<T>(): Promise<{ results: T[] }>;
};
type OAuthDatabase = { prepare(query: string): OAuthStatement };
type OAuthEnv = { DB: OAuthDatabase; APP_ENV: string; AUTH_SECRET: string };

type OAuthClient = {
  client_id: string;
  client_name: string;
  redirect_uris: string;
  grant_types: string;
  token_endpoint_auth_method: string;
};

const ACCESS_TTL = 60 * 60;
const REFRESH_TTL = 30 * 24 * 60 * 60;
const CODE_TTL = 5 * 60;
const RESOURCE_PATH = '/mcp';
const encoder = new TextEncoder();
const allowedScopes = new Set(['planner:read', 'planner:write', 'offline_access']);

const json = (data: unknown, status = 200, headers?: HeadersInit) => {
  const h = new Headers(headers);
  h.set('Content-Type', 'application/json; charset=utf-8');
  h.set('Cache-Control', 'no-store');
  h.set('Pragma', 'no-cache');
  return new Response(JSON.stringify(data), { status, headers: h });
};
const html = (body: string, status = 200, navigationNonce?: string) => new Response(body, {
  status,
  headers: {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Pragma': 'no-cache',
    'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; form-action ${navigationNonce ? "'none'" : "'self'"}; base-uri 'none'; frame-ancestors 'none'${navigationNonce ? `; script-src 'nonce-${navigationNonce}'` : ''}`,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  },
});
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] ?? char);
const randomToken = (bytes = 32) => {
  const raw = crypto.getRandomValues(new Uint8Array(bytes));
  let binary = '';
  raw.forEach((value) => { binary += String.fromCharCode(value); });
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
};
const sha256 = async (value: string) => {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
};
const bytesToHex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
const hexToBytes = (value: string) => Uint8Array.from(value.match(/.{1,2}/g) ?? [], (pair) => Number.parseInt(pair, 16));
const derivePassword = async (password: string, salt: Uint8Array, secret: string) => {
  const material = await crypto.subtle.importKey('raw', encoder.encode(`${password}:${secret}`), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations: 100_000 }, material, 256);
  return bytesToHex(new Uint8Array(bits));
};
const verifyPassword = async (password: string, stored: string, secret: string) => {
  const [saltHex, expected] = stored.split(':');
  if (!saltHex || !expected || saltHex.length !== 32 || !/^[a-f0-9]{64}$/i.test(expected)) return false;
  const actual = await derivePassword(password, hexToBytes(saltHex), secret);
  let difference = 0;
  for (let index = 0; index < actual.length; index += 1) difference |= actual.charCodeAt(index) ^ expected.charCodeAt(index);
  return difference === 0;
};
const formBody = async (request: Request) => {
  const type = request.headers.get('Content-Type') ?? '';
  if (!type.toLowerCase().startsWith('application/x-www-form-urlencoded')) return new URLSearchParams();
  const raw = await request.text();
  if (raw.length > 16_384) throw new Error('Request too large');
  return new URLSearchParams(raw);
};
const issuerFor = (request: Request) => new URL(request.url).origin;
const resourceFor = (request: Request) => `${issuerFor(request)}${RESOURCE_PATH}`;
const parseScopes = (value: string) => [...new Set(value.split(/\s+/).filter(Boolean))];
const safeRedirect = (redirectUri: string, registered: string[]) => registered.includes(redirectUri);

const page = (params: URLSearchParams, clientName: string, message = '') => {
  const fields = ['client_id', 'redirect_uri', 'response_type', 'scope', 'state', 'resource', 'code_challenge', 'code_challenge_method'].map((key) =>
    `<input type="hidden" name="${key}" value="${escapeHtml(params.get(key) ?? '')}">`).join('');
  return html(`<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Подключение Art Content Planner</title><body style="margin:0;background:#f5f3f8;font:16px system-ui;color:#211d2b"><main style="max-width:440px;margin:8vh auto;padding:32px;background:white;border-radius:18px;box-shadow:0 12px 40px #211d2b18"><h1 style="font-size:24px;margin-top:0">Подключение Art Content Planner</h1><p>Подключение запрашивает: <strong>${escapeHtml(clientName)}</strong>.</p><p>Войди в свой существующий аккаунт и разреши этому клиенту доступ к данным планировщика. Пароль используется только для проверки входа и не передаётся ChatGPT.</p>${message ? `<p role="alert" style="color:#a32136">${escapeHtml(message)}</p>` : ''}<form method="post" action="/oauth/authorize">${fields}<label style="display:block;margin:16px 0 6px">Электронная почта</label><input required type="email" name="email" autocomplete="username" style="box-sizing:border-box;width:100%;padding:12px;border:1px solid #c9c3d1;border-radius:8px"><label style="display:block;margin:16px 0 6px">Пароль</label><input required type="password" name="password" autocomplete="current-password" style="box-sizing:border-box;width:100%;padding:12px;border:1px solid #c9c3d1;border-radius:8px"><label style="display:flex;gap:10px;align-items:flex-start;margin:20px 0"><input required type="checkbox" name="consent" value="yes" style="margin-top:4px"><span>Разрешаю этому MCP-подключению читать и изменять мои данные в Art Content Planner.</span></label><button type="submit" style="width:100%;padding:13px;border:0;border-radius:9px;background:#6b4ca5;color:white;font-weight:600">Войти и разрешить доступ</button></form><p style="font-size:12px;color:#716b78;margin-bottom:0">Подключение можно отозвать позднее в настройках аккаунта.</p></main></body></html>`);
};

const clientById = async (db: OAuthDatabase, clientId: string) =>
  db.prepare('SELECT client_id, client_name, redirect_uris, grant_types, token_endpoint_auth_method FROM oauth_clients WHERE client_id = ?')
    .bind(clientId).first<OAuthClient>();

const validateRedirectUri = (value: unknown) => {
  if (typeof value !== 'string' || value.length > 2048) return false;
  try {
    const url = new URL(value);
    if (url.username || url.password || url.hash) return false;
    if (url.protocol === 'https:') return true;
    return url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]');
  } catch { return false; }
};

// A cross-origin HTTP redirect in response to a form POST is blocked by
// Chromium's CSP form-action 'self'. Finish the same-origin POST with a
// fresh document, then navigate separately via a nonce-authorized script.
// The external callback receives only OAuth response parameters, never form data.
const returnToClient = (request: Request, target: URL): Response => {
  if (request.method === 'GET') {
    return new Response(null, { status: 302, headers: { Location: target.toString(), 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
  }
  const nonce = randomToken(16);
  return html(`<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Возврат в приложение</title><body style="margin:0;background:#f5f3f8;font:16px system-ui;color:#211d2b"><main style="max-width:440px;margin:8vh auto;padding:24px;background:white;border-radius:18px"><h1 style="font-size:24px">Возвращаемся в приложение</h1><p>Если переход не произошёл автоматически, нажми кнопку ниже.</p><a id="oauth-continue" href="${escapeHtml(target.toString())}" style="display:inline-block;padding:12px 20px;border-radius:9px;background:#6b4ca5;color:white;text-decoration:none;font-weight:600">Продолжить</a></main><script nonce="${nonce}">window.location.replace(document.getElementById('oauth-continue').href);</script></body></html>`, 200, nonce);
};

const authErrorRedirect = (request: Request, uri: string, state: string, issuer: string, error: string, description: string) => {
  const target = new URL(uri);
  target.searchParams.set('error', error);
  target.searchParams.set('error_description', description);
  if (state) target.searchParams.set('state', state);
  target.searchParams.set('iss', issuer);
  return returnToClient(request, target);
};

async function pruneOAuthArtifacts(env: OAuthEnv) {
  const now = Date.now();
  const retentionCutoff = new Date(now - 30 * 24 * 60 * 60 * 1000).toISOString();
  await env.DB.prepare('DELETE FROM oauth_authorization_codes WHERE expires_at < ?').bind(now - 24 * 60 * 60 * 1000).run();
  await env.DB.prepare('DELETE FROM oauth_access_tokens WHERE expires_at < ? OR (revoked_at IS NOT NULL AND created_at < ?)').bind(now, retentionCutoff).run();
  await env.DB.prepare('DELETE FROM oauth_refresh_tokens WHERE expires_at < ? OR (revoked_at IS NOT NULL AND created_at < ?)').bind(now, retentionCutoff).run();
  await env.DB.prepare('DELETE FROM oauth_login_attempts WHERE (locked_until IS NULL AND window_started_at < ?) OR (locked_until IS NOT NULL AND locked_until < ?)').bind(now - 24 * 60 * 60 * 1000, now - 24 * 60 * 60 * 1000).run();
}

async function registerClient(request: Request, env: OAuthEnv) {
  await pruneOAuthArtifacts(env);
  const contentLength = Number(request.headers.get('Content-Length') ?? 0);
  if (contentLength > 16_384) return json({ error: 'invalid_client_metadata' }, 413);
  let body: Record<string, unknown>;
  try {
    const raw = await request.text();
    if (raw.length > 16_384) return json({ error: 'invalid_client_metadata' }, 413);
    body = JSON.parse(raw) as Record<string, unknown>;
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Invalid client metadata');
  } catch { return json({ error: 'invalid_client_metadata' }, 400); }
  const redirects = body.redirect_uris;
  const grantTypes = Array.isArray(body.grant_types) ? body.grant_types : ['authorization_code', 'refresh_token'];
  const responseTypes = Array.isArray(body.response_types) ? body.response_types : ['code'];
  if (!Array.isArray(redirects) || redirects.length < 1 || redirects.length > 10 ||
      !redirects.every(validateRedirectUri) ||
      !grantTypes.includes('authorization_code') || !grantTypes.every((grant) => ['authorization_code', 'refresh_token'].includes(String(grant))) || !responseTypes.includes('code') || !responseTypes.every((type) => type === 'code') ||
      (body.token_endpoint_auth_method !== undefined && body.token_endpoint_auth_method !== 'none')) {
    return json({ error: 'invalid_client_metadata' }, 400);
  }
  const sourceIp = request.headers.get('CF-Connecting-IP') ?? 'unknown';
  const sourceHash = await sha256(sourceIp);
  const registrations = await env.DB.prepare('SELECT COUNT(*) AS count FROM oauth_clients WHERE registration_source_hash = ? AND created_at > ?')
    .bind(sourceHash, new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()).first<{ count: number }>();
  if ((registrations?.count ?? 0) >= 20) return json({ error: 'registration_rate_limited' }, 429);
  const clientId = `acp_client_${randomToken(24)}`;
  const name = typeof body.client_name === 'string' ? body.client_name.trim().slice(0, 100) : 'MCP client';
  await env.DB.prepare('INSERT INTO oauth_clients(client_id, client_name, registration_source_hash, redirect_uris, grant_types, response_types, token_endpoint_auth_method, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(clientId, name || 'MCP client', sourceHash, JSON.stringify(redirects), JSON.stringify(grantTypes), JSON.stringify(responseTypes), 'none', new Date().toISOString()).run();
  return json({ client_id: clientId, client_name: name || 'MCP client', redirect_uris: redirects, grant_types: grantTypes, response_types: ['code'], token_endpoint_auth_method: 'none' }, 201);
}

async function authorize(request: Request, env: OAuthEnv) {
  const issuer = issuerFor(request);
  const params = request.method === 'GET' ? new URL(request.url).searchParams : await formBody(request);
  const clientId = params.get('client_id') ?? '';
  const redirectUri = params.get('redirect_uri') ?? '';
  const state = params.get('state') ?? '';
  const resource = params.get('resource') ?? '';
  const challenge = params.get('code_challenge') ?? '';
  const challengeMethod = params.get('code_challenge_method') ?? '';
  const client = await clientById(env.DB, clientId);
  if (!client) return json({ error: 'unauthorized_client' }, 400);
  const redirects = JSON.parse(client.redirect_uris) as string[];
  if (!safeRedirect(redirectUri, redirects)) return json({ error: 'invalid_request', error_description: 'redirect_uri is not registered' }, 400);
  if (params.get('response_type') !== 'code' || !state || state.length > 512 ||
      resource !== resourceFor(request) || challengeMethod !== 'S256' || !/^[A-Za-z0-9_-]{43,128}$/.test(challenge)) {
    return authErrorRedirect(request, redirectUri, state, issuer, 'invalid_request', 'OAuth request must include state, the correct resource and PKCE S256.');
  }
  const scopes = parseScopes(params.get('scope') ?? 'planner:read planner:write offline_access');
  if (scopes.length === 0 || scopes.some((scope) => !allowedScopes.has(scope))) {
    return authErrorRedirect(request, redirectUri, state, issuer, 'invalid_scope', 'Requested scope is not supported.');
  }
  // Persist the resolved default scope through the consent form even if the client omitted scope.
  params.set('scope', scopes.join(' '));
  if (request.method === 'GET') return page(params, client.client_name);
  const email = (params.get('email') ?? '').trim().toLowerCase();
  const password = params.get('password') ?? '';
  if (params.get('consent') !== 'yes') return page(params, client.client_name, 'Для продолжения необходимо подтвердить разрешение.');
  const sourceIp = request.headers.get('CF-Connecting-IP') ?? 'unknown';
  const attemptKey = await sha256(`${email}:${sourceIp}`);
  const now = Date.now();
  const attempt = await env.DB.prepare('SELECT window_started_at, attempt_count, locked_until FROM oauth_login_attempts WHERE identifier_hash = ?')
    .bind(attemptKey).first<{ window_started_at: number; attempt_count: number; locked_until: number | null }>();
  if (attempt?.locked_until && attempt.locked_until > now) return page(params, client.client_name, 'Слишком много неудачных попыток. Подожди 15 минут и попробуй снова.');
  const user = await env.DB.prepare('SELECT id, password_hash FROM users WHERE email = ?').bind(email)
    .first<{ id: number; password_hash: string }>();
  if (!user || password.length < 8 || !(await verifyPassword(password, user.password_hash, env.AUTH_SECRET))) {
    if (!attempt || attempt.window_started_at <= now - 15 * 60 * 1000) {
      await env.DB.prepare('INSERT INTO oauth_login_attempts(identifier_hash, window_started_at, attempt_count, locked_until) VALUES (?, ?, 1, NULL) ON CONFLICT(identifier_hash) DO UPDATE SET window_started_at = excluded.window_started_at, attempt_count = 1, locked_until = NULL')
        .bind(attemptKey, now).run();
    } else {
      const nextCount = attempt.attempt_count + 1;
      await env.DB.prepare('UPDATE oauth_login_attempts SET attempt_count = ?, locked_until = ? WHERE identifier_hash = ?')
        .bind(nextCount, nextCount >= 8 ? now + 15 * 60 * 1000 : null, attemptKey).run();
    }
    return page(params, client.client_name, 'Не удалось войти. Проверь почту и пароль.');
  }
  await env.DB.prepare('DELETE FROM oauth_login_attempts WHERE identifier_hash = ?').bind(attemptKey).run();
  const code = randomToken(32);
  const codeHash = await sha256(code);
  const expiresAt = Date.now() + CODE_TTL * 1000;
  await env.DB.prepare('INSERT INTO oauth_authorization_codes(code_hash, client_id, user_id, redirect_uri, code_challenge, code_challenge_method, resource, scope, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(codeHash, clientId, user.id, redirectUri, challenge, 'S256', resource, scopes.join(' '), expiresAt, new Date().toISOString()).run();
  const target = new URL(redirectUri);
  target.searchParams.set('code', code);
  target.searchParams.set('state', state);
  target.searchParams.set('iss', issuer);
  return returnToClient(request, target);
}

async function issueTokens(env: OAuthEnv, userId: number, clientId: string, resource: string, scope: string, allowRefresh: boolean, familyId = randomToken(16)) {
  const accessToken = `acp_at_${randomToken()}`;
  const now = new Date();
  const accessExpires = now.getTime() + ACCESS_TTL * 1000;
  await env.DB.prepare('INSERT INTO oauth_access_tokens(token_hash, user_id, client_id, resource, scope, expires_at, created_at, family_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(await sha256(accessToken), userId, clientId, resource, scope, accessExpires, now.toISOString(), familyId).run();
  const issued: Record<string, unknown> = { access_token: accessToken, token_type: 'Bearer', expires_in: ACCESS_TTL, scope };
  if (allowRefresh && parseScopes(scope).includes('offline_access')) {
    const refreshToken = `acp_rt_${randomToken()}`;
    const refreshExpires = now.getTime() + REFRESH_TTL * 1000;
    await env.DB.prepare('INSERT INTO oauth_refresh_tokens(token_hash, user_id, client_id, resource, scope, family_id, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(await sha256(refreshToken), userId, clientId, resource, scope, familyId, refreshExpires, now.toISOString()).run();
    issued.refresh_token = refreshToken;
  }
  return issued;
}

async function token(request: Request, env: OAuthEnv) {
  await pruneOAuthArtifacts(env);
  const params = await formBody(request);
  const grantType = params.get('grant_type');
  const clientId = params.get('client_id') ?? '';
  const client = await clientById(env.DB, clientId);
  if (!client || client.token_endpoint_auth_method !== 'none') return json({ error: 'invalid_client' }, 401);
  const registeredGrants = JSON.parse(client.grant_types) as string[];
  if (!registeredGrants.includes(String(grantType))) return json({ error: 'unsupported_grant_type' }, 400);
  if (grantType === 'authorization_code') {
    const code = params.get('code') ?? '';
    const redirectUri = params.get('redirect_uri') ?? '';
    const verifier = params.get('code_verifier') ?? '';
    const resource = params.get('resource') ?? '';
    if (!code || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) || resource !== resourceFor(request)) return json({ error: 'invalid_grant' }, 400);
    const codeHash = await sha256(code);
    const record = await env.DB.prepare('SELECT user_id, client_id, redirect_uri, code_challenge, resource, scope, expires_at FROM oauth_authorization_codes WHERE code_hash = ? AND used_at IS NULL')
      .bind(codeHash).first<{ user_id: number; client_id: string; redirect_uri: string; code_challenge: string; resource: string; scope: string; expires_at: number }>();
    if (!record || record.client_id !== clientId || record.redirect_uri !== redirectUri || record.resource !== resource || record.expires_at <= Date.now()) return json({ error: 'invalid_grant' }, 400);
    const challenge = await sha256(verifier);
    const base64url = btoa(String.fromCharCode(...hexToBytes(challenge))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
    if (base64url !== record.code_challenge) return json({ error: 'invalid_grant' }, 400);
    const consumed = await env.DB.prepare('UPDATE oauth_authorization_codes SET used_at = ? WHERE code_hash = ? AND used_at IS NULL AND expires_at > ?')
      .bind(new Date().toISOString(), codeHash, Date.now()).run();
    if ((consumed.meta?.changes ?? 0) !== 1) return json({ error: 'invalid_grant' }, 400);
    return json(await issueTokens(env, record.user_id, clientId, resource, record.scope, registeredGrants.includes('refresh_token')));
  }
  if (grantType === 'refresh_token') {
    const refresh = params.get('refresh_token') ?? '';
    const resource = params.get('resource') ?? '';
    if (!refresh || resource !== resourceFor(request)) return json({ error: 'invalid_grant' }, 400);
    const hash = await sha256(refresh);
    const record = await env.DB.prepare('SELECT user_id, client_id, resource, scope, family_id, expires_at, used_at, revoked_at FROM oauth_refresh_tokens WHERE token_hash = ?')
      .bind(hash).first<{ user_id: number; client_id: string; resource: string; scope: string; family_id: string; expires_at: number; used_at: string | null; revoked_at: string | null }>();
    if (!record || record.client_id !== clientId || record.resource !== resource || record.expires_at <= Date.now() || record.revoked_at) return json({ error: 'invalid_grant' }, 400);
    if (record.used_at) {
      await env.DB.prepare('UPDATE oauth_refresh_tokens SET revoked_at = ? WHERE family_id = ? AND revoked_at IS NULL')
        .bind(new Date().toISOString(), record.family_id).run();
      await env.DB.prepare('UPDATE oauth_access_tokens SET revoked_at = ? WHERE family_id = ? AND revoked_at IS NULL')
        .bind(new Date().toISOString(), record.family_id).run();
      return json({ error: 'invalid_grant' }, 400);
    }
    const used = await env.DB.prepare('UPDATE oauth_refresh_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL AND revoked_at IS NULL')
      .bind(new Date().toISOString(), hash).run();
    if ((used.meta?.changes ?? 0) !== 1) return json({ error: 'invalid_grant' }, 400);
    await env.DB.prepare('UPDATE oauth_access_tokens SET revoked_at = ? WHERE family_id = ? AND revoked_at IS NULL')
      .bind(new Date().toISOString(), record.family_id).run();
    return json(await issueTokens(env, record.user_id, clientId, resource, record.scope, true, record.family_id));
  }
  return json({ error: 'unsupported_grant_type' }, 400);
}

export async function authenticateOAuthAccessToken(db: OAuthDatabase, token: string, resource: string) {
  if (!token.startsWith('acp_at_')) return null;
  const row = await db.prepare('SELECT user_id, client_id, resource, scope, expires_at FROM oauth_access_tokens WHERE token_hash = ? AND revoked_at IS NULL')
    .bind(await sha256(token)).first<{ user_id: number; client_id: string; resource: string; scope: string; expires_at: number }>();
  if (!row || row.expires_at <= Date.now() || row.resource !== resource) return null;
  return { userId: row.user_id, clientId: row.client_id, scopes: parseScopes(row.scope) };
}

export async function handleOAuthRequest(request: Request, env: OAuthEnv): Promise<Response | null> {
  const url = new URL(request.url);
  const issuer = url.origin;
  if (request.method === 'GET' && (url.pathname === '/.well-known/oauth-authorization-server' || url.pathname === '/.well-known/openid-configuration')) {
    return json({
      issuer,
      authorization_endpoint: `${issuer}/oauth/authorize`,
      token_endpoint: `${issuer}/oauth/token`,
      registration_endpoint: `${issuer}/oauth/register`,
      revocation_endpoint: `${issuer}/oauth/revoke`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      token_endpoint_auth_methods_supported: ['none'],
      code_challenge_methods_supported: ['S256'],
      scopes_supported: ['planner:read', 'planner:write', 'offline_access'],
      authorization_response_iss_parameter_supported: true,
      client_id_metadata_document_supported: false,
    });
  }
  if (request.method === 'GET' && (url.pathname === '/.well-known/oauth-protected-resource' || url.pathname === '/.well-known/oauth-protected-resource/mcp')) {
    return json({
      resource: `${issuer}${RESOURCE_PATH}`,
      authorization_servers: [issuer],
      scopes_supported: ['planner:read', 'planner:write', 'offline_access'],
      resource_documentation: 'https://github.com/TamiArt/Art-Content-Planner/blob/main/MCP_CONNECTOR.md',
    });
  }
  if (url.pathname === '/oauth/register' && request.method === 'POST') return registerClient(request, env);
  if (url.pathname === '/oauth/authorize' && (request.method === 'GET' || request.method === 'POST')) return authorize(request, env);
  if (url.pathname === '/oauth/token' && request.method === 'POST') return token(request, env);
  if (url.pathname === '/oauth/revoke' && request.method === 'POST') {
    const params = await formBody(request);
    const client = await clientById(env.DB, params.get('client_id') ?? '');
    if (!client) return json({ error: 'invalid_client' }, 401);
    const tokenValue = params.get('token') ?? '';
    const hash = await sha256(tokenValue);
    const access = await env.DB.prepare('SELECT family_id FROM oauth_access_tokens WHERE token_hash = ? AND client_id = ?')
      .bind(hash, client.client_id).first<{ family_id: string }>();
    if (access) {
      const revokedAt = new Date().toISOString();
      await env.DB.prepare('UPDATE oauth_access_tokens SET revoked_at = ? WHERE family_id = ? AND revoked_at IS NULL')
        .bind(revokedAt, access.family_id).run();
      await env.DB.prepare('UPDATE oauth_refresh_tokens SET revoked_at = ? WHERE family_id = ? AND revoked_at IS NULL')
        .bind(revokedAt, access.family_id).run();
    } else {
      const refresh = await env.DB.prepare('SELECT family_id FROM oauth_refresh_tokens WHERE token_hash = ? AND client_id = ?')
        .bind(hash, client.client_id).first<{ family_id: string }>();
      if (refresh) {
        const revokedAt = new Date().toISOString();
        await env.DB.prepare('UPDATE oauth_refresh_tokens SET revoked_at = ? WHERE family_id = ? AND revoked_at IS NULL')
          .bind(revokedAt, refresh.family_id).run();
        await env.DB.prepare('UPDATE oauth_access_tokens SET revoked_at = ? WHERE family_id = ? AND revoked_at IS NULL')
          .bind(revokedAt, refresh.family_id).run();
      }
    }
    return new Response(null, { status: 200, headers: { 'Cache-Control': 'no-store' } });
  }
  return null;
}

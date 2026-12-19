# MCP capabilities — Stage 3 test report

**Branch:** feat/mcp-capabilities-image-idempotency  
**Latest verified deployment commit:** 5c0c9bce9c07654bc1451a3faa984a82aacad6ce (CI #218, 2026-12-19)  
**GitHub Actions:** PASS — [run #218](https://github.com/TamiArt/Art-Content-Planner/actions/runs/50466445880), including typecheck, regression tests, Chromium browser OAuth test, frontend and Worker builds, verified deployment and post-deploy smoke.  
**Runtime:** Node.js 22

## Implemented

### Expanded MCP toolset

The server exposes eleven tools, including `get_profile` for stable account identity: get_planner_overview, list_posts, create_post, update_post, list_ideas, create_idea, list_paintings, list_services, list_campaigns and upload_image.

All list and mutation operations resolve the account exclusively from the authenticated MCP token. Existing records remain in the single canonical user_data snapshot; no second calendar or content store is introduced.

### Safe image upload

- upload_image attaches an image to an existing post or idea in the authenticated account.
- Accepts PNG, JPEG, WebP and GIF only; SVG and arbitrary MIME types are rejected.
- Validates base64 syntax, a maximum decoded size of 180 KiB per file and 512 KiB total inline image bytes per account, and the file signature against the declared MIME type.
- Limits each post/idea to three images.
- Re-uploading the exact same image to the same record is treated as a duplicate and does not write another revision.
- Uploaded bytes are stored as data URLs inside the canonical snapshot, so normal account sync carries the image with the record. No new D1 table, migration, R2 bucket or external storage binding is required.
- External image references must be HTTPS, have no credentials or non-standard port, and cannot use localhost, metadata hosts or IP-literal hosts. The MCP server does not fetch external image URLs.

**Storage trade-off:** this bounded upload path is for small still images, not video or large original artwork. Inline image bytes increase the account snapshot size and are subject to the existing snapshot-size/database limits. EXIF metadata is retained; the server validates format/signature but does not decode and re-encode images to strip metadata.

### Idempotent create operations

- create_post and create_idea accept optional caller-generated idempotency_key values (8–128 characters).
- The canonical snapshot stores a payload fingerprint and the original created record with the key.
- Repeating the same operation with the same key and arguments returns the original record without another write or revision increment.
- Reusing a key with different arguments returns IDEMPOTENCY_KEY_REUSED.
- The latest 200 idempotency records per account are retained.
- Snapshot compare-and-swap remains in force. If concurrent writes race, the losing call returns a revision conflict; retrying with the same key returns the winning record.

## Automated checks

GitHub Actions run #147 passed all quality steps on the Stage 3 branch:

1. npm ci
2. TypeScript typecheck
3. Data compatibility and sync-conflict regression tests
4. MCP regression suite
5. Vite production build
6. Cloudflare Worker bundle build with esbuild (`npm run build:worker`); the quality workflow also uploads the bundle artifact for the deployment handoff.

The MCP regression suite covers protocol initialization, discovery of all eleven tools, JSON-RPC tool calls, create/update post, create idea, account isolation, image signature/MIME validation, attachment and duplicate prevention, loopback/private/public IPv4 literal URL rejection (including non-dotted numeric host notation), idempotent retries, idempotency-key payload mismatch, origin policy, malformed JSON, protocol headers, unsupported methods, input validation, revision conflicts, rate limiting, snapshot preservation and token revocation.

## Database and deployment safety

- No D1 schema change was introduced by Stage 3; no migration was applied during that stage.
- A later read-only live verification on 2026-12-17 confirmed the target Worker binding `DB` points to `art-content-planner-db` with database ID `841f3c34-3c3e-4dab-87b8-adb1f4e88983` in account `1055f3d6bec0a23df877a926d829209e`.
- The verified D1 migration ledger now contains `0001_initial.sql`, `0002_mcp_tokens.sql`, and `0003_mcp_oauth.sql`; migration `0003_mcp_oauth.sql` was applied on 2026-12-17 at 18:11:32 UTC.
- 2026-12-18: Worker version d9044a94-3a90-4723-8b37-01f632e160f5 deployed and confirmed active; expected D1 UUID verified.
- Before any future deployment or database operation, re-verify the Cloudflare account, Worker binding and exact D1 ID against the live account.

## Remaining release checks

- Production Worker deployed; live MCP protocol/read/write tests passed on dedicated synthetic accounts.
- Production tenant isolation, raster upload and idempotency passed on two dedicated synthetic accounts; no real user publications were accessed.
- The CI install reports 11 dependency advisories (1 low, 3 moderate, 5 high, 2 critical). They remain untriaged; this branch does not claim a clean dependency audit.
- External MCP clients still require their own real connection tests. Documentation of a client command is not proof of a successful client connection.

## Stage decision

**Stage 3 code implementation and CI: PASS.**  
**Production MCP server release: PASS** for the tested protocol and operations. Real external client integration remains pending.

## Stage 4 — ChatGPT OAuth authorization (implementation and deployment complete; client acceptance pending)

### Implemented in the branch

- Added `worker/oauth.ts` with OAuth authorization-server metadata, MCP protected-resource metadata, dynamic client registration for public clients, authorization-code flow with PKCE S256, explicit account login/consent, token exchange, refresh-token rotation, token revocation, and RFC 9207 issuer identification.
- Added migration `0003_mcp_oauth.sql` for registered clients, one-time authorization codes, hashed access tokens, hashed refresh tokens, and token-family metadata. The migration was applied and verified against the exact ART database on 2026-12-17.
- Added resource/audience binding to the exact `/mcp` endpoint, expiry checks, scope separation (`planner:read` / `planner:write`), and a 60-request/minute access-token limit.
- Added `get_profile` with a stable opaque per-account ID and OpenAI's `_meta["openai/profile"]` marker. Tool OAuth `securitySchemes` are published under `_meta`, with separate read/write scopes.
- Kept legacy `acp_mcp_` Bearer credentials working for existing clients.
- MCP tools now advertise OAuth security schemes; unauthenticated requests receive a protected-resource metadata challenge.
- Added `scripts/test-oauth.mjs` covering metadata discovery, DCR, redirect validation, PKCE mismatch, account login/consent and client identity display, token exchange, resource binding, authorization-code replay, refresh rotation/replay, token-family revocation, and migration structure.
- Updated `MCP_CONNECTOR.md` with the URL + OAuth setup and the fact that Tunnel is not needed for the public Worker URL.

### Security and release checks still pending

- The first CI run for the initial OAuth implementation failed at TypeScript typecheck due to a Web Crypto salt type mismatch. The type was corrected. **GitHub Actions run #194 (commit `ce1155ce`) passed TypeScript typecheck, all regression tests (including the OAuth suite), and the Vite production build.**
- OAuth login attempts are throttled by a hashed email/IP identifier (eight failures lock the identifier for 15 minutes). These controls still require live operational validation.
- DCR registration is limited to 20 registrations per source IP per 24 hours. Expired authorization codes, access tokens, refresh tokens, and stale login-attempt records are pruned during registration/token operations. Live operational behavior still requires post-deployment validation.
- Migration 0003 applied previously; do not reapply.
- Deployment and live protocol tests passed on December 18.
- Complete a real OAuth connection in an eligible ChatGPT workspace and verify account isolation with a dedicated test account.

**Stage 4 code, security regression tests, and Worker bundle build: PASS — GitHub Actions run #209.**  
**Production OAuth protocol: PASS.** A real ChatGPT OAuth connection in its own UI has not yet been tested.

## Live acceptance — 2026-12-18

- Exact Worker/account/D1 binding verified before smoke; GitHub Actions run #214 successful; version d9044a94-3a90-4723-8b37-01f632e160f5 active.
- HTTP health, protected-resource metadata and authorization-server metadata; anonymous MCP HTTP 401 with discovery challenge: PASS.
- Synthetic remote OAuth client: DCR, authorization page, consent, PKCE mismatch rejected, successful token exchange, code reuse rejected: PASS.
- MCP initialize (2025-11-25), 11-tool discovery, profile, create/update post, unchanged ID on retry, PNG upload/retry dedup, same record through /api/sync: PASS.
- Second synthetic account cannot read or write the first account's post: PASS.
- Refresh rotation, old access-token invalidation, refresh replay family revocation, explicit revocation: PASS.
- Both synthetic accounts remain intentionally isolated; all issued test tokens revoked and sessions logged out. No deletion or data restore performed. No other project resources inspected.
- Separate client-level acceptance (ChatGPT, Gemini CLI, Claude Code, Manus), browser editor preview, load/rate-limit production tests and dependency audit remain open. No claim of actual external client connection.
- Added automated target verification, atomic web-sync CAS, default OAuth scope regression; check the next CI run for those changes.
- Runs #215 and #216: quality PASS, including four offline deployment gate tests and Worker snapshot CAS race test. #215 first deployment checkout failed on GitHub network access; retry and #216 stopped before deploy at Cloudflare D1 metadata HTTP 401 / code 10000. Last active version confirmed unchanged. Requires ART deployment token D1 metadata-read permission; re-run #216 after token update. Vercel proxy unauthenticated HTTP 401 observed.

## 2026-12-19 — Protected deployment acceptance

- [GitHub Actions #216](https://github.com/TamiArt/Art-Content-Planner/actions/runs/50378140840), deployment job 155707228057: PASS after the owner granted Account → D1 → Read. Quality suite remained green; only the failed deployment job was rerun.
- Exact target verification before and after deployment: PASS, `art-content-planner-api` / `DB` / `art-content-planner-db` / `841f3c34-3c3e-4dab-87b8-adb1f4e88983`.
- Active production Worker version `7b61977d-9a09-498f-b569-741963ab52ab` (100% traffic) independently confirmed via the exact Cloudflare Worker API. Deployment ID `2e14eb39-9199-4ef0-8aab-5a097e64ef85`.
- Live health, OAuth discovery, PKCE metadata, anonymous MCP HTTP 401: PASS. Previous authenticated two-account protocol smoke remains the 2026-12-18 evidence; no new production test records were needed for the deployment smoke.
- No migration, cross-project resource access, or changes to main. Deployment permission blocker closed. Real external client sign-in, UI media preview and dependency advisory triage remain open.

## 2026-12-19 — Browser OAuth form regression

- User observed Chromium CSP `form-action 'self'` rejecting the post-login 302 to ChatGPT. Reproduced the exact CSP violation on the previous Worker handler using a synthetic account and two loopback origins.
- Fix: successful/valid-error POST completes on ART with HTML 200 and a nonce-bound script initiating a new GET navigation; an escaped fallback link uses the already-validated redirect URI. GET errors retain regular 302. Login CSP remains self-only; completion CSP forbids forms and restricts scripts to the per-response nonce. No credential-bearing POST goes to the external origin.
- Local Chromium regression PASS: wrong password stays on the login form; successful browser navigation returns state/issuer/code; callback receives GET, zero body bytes, no Referer, and PKCE code exchanges successfully. JavaScript-disabled fallback also passes. Existing OAuth protocol regression PASS. Both tests use synthetic data and in-memory SQLite only. Browser test is now a mandatory CI quality step before Worker deployment. No remote database data or schema changes.
- CI #218 quality and production Worker deploy: PASS. Version `c8a6f7bc-731b-45c4-8dd4-65dc525ddeac` independently confirmed at 100% traffic; deployment `8050fa70-35e4-4b39-b285-7aaea9d7ddd1`. Exact ART D1 gate before/after, health, OAuth discovery/PKCE metadata and anonymous rejection: PASS. No migration or production test records. Actual ChatGPT client authorization remains pending user retry.

## 2026-12-19 — Stages 3–4: shared records and media (feature branch)

- PASS: `npm run typecheck`, `npm test` (including new model and raster suites), frontend and Worker production builds.
- PASS: bundled Worker + real SQLite in memory, migrations 0001–0003; 17 tools, two-account isolation, OAuth read-only scope, concurrent idempotent creation, stale revision, repeated edits, conversion, month plan, ledger preservation/forgery rejection, deletion and media policy.
- PASS: PNG/JPEG/GIF/WebP fixture validation, truncation, CRC, size/geometry/quota, unsafe references and legacy preservation.
- PASS: Chromium real Worker/SQLite planner round-trip: MCP image upload, decoded editor preview, second browser, MCP read, browser upload; board/calendar conflict, drag/drop and approval regressions. OAuth browser callback with and without JavaScript.
- PASS: deployment safety gate unit tests (no remote resources accessed).
- Branch release pending owner merge; no production database access, migrations or deploy in this test run. Server validates containers, not full raster decoding; browser performs decode. Previously evicted legacy idempotency keys cannot be restored.

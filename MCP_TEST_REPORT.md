# MCP capabilities — Stage 3 test report

**Branch:** feat/mcp-capabilities-image-idempotency  
**Latest implementation commit at report update:** f214d8eb49f6e9da1010e86f4333872e954f0cfb  
**Last completed GitHub Actions run:** PASS — [run #205](https://github.com/TamiArt/Art-Content-Planner/actions/runs/50122463677), including the new Cloudflare Worker bundle build.  
**Current HEAD artifact pipeline:** [run #207](https://github.com/TamiArt/Art-Content-Planner/actions/runs/50122609104) is running the same checks and uploads the built Worker bundle as a short-lived CI artifact.  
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
- The verified D1 migration ledger contains `0001_initial.sql` and `0002_mcp_tokens.sql`; `0003_mcp_oauth.sql` is still pending.
- The deployed Worker version is older than the current branch. No migration or deployment has been performed.
- Before any future deployment or database operation, re-verify the Cloudflare account, Worker binding and exact D1 ID against the live account.

## Remaining release checks

- Production Worker deployment and live MCP protocol/read/write tests are not performed by this branch.
- Production tenant-isolation, upload and idempotency tests remain to be run against a dedicated test account after deployment. Do not use important production content for write smoke tests.
- The CI install reports 11 dependency advisories (1 low, 3 moderate, 5 high, 2 critical). They remain untriaged; this branch does not claim a clean dependency audit.
- External MCP clients still require their own real connection tests. Documentation of a client command is not proof of a successful client connection.

## Stage decision

**Stage 3 code implementation and CI: PASS.**  
**Production release: NOT YET VERIFIED** until the Worker is deployed intentionally and live tests are completed.

## Stage 4 — ChatGPT OAuth authorization (implementation complete; release pending)

### Implemented in the branch

- Added `worker/oauth.ts` with OAuth authorization-server metadata, MCP protected-resource metadata, dynamic client registration for public clients, authorization-code flow with PKCE S256, explicit account login/consent, token exchange, refresh-token rotation, token revocation, and RFC 9207 issuer identification.
- Added migration `0003_mcp_oauth.sql` for registered clients, one-time authorization codes, hashed access tokens, hashed refresh tokens, and token-family metadata. The migration is a code artifact only; it has **not** been applied to any D1 database.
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
- Apply migration `0003_mcp_oauth.sql` only after re-verifying the exact ART CONTENT PLANNER Worker binding and D1 database ID. No database operation has been performed in this stage.
- Deploy only after CI and security review; no Worker deployment or production MCP test has been performed.
- Complete a real OAuth connection in an eligible ChatGPT workspace and verify account isolation with a dedicated test account.

**Stage 4 code implementation: PASS on the last completed CI run #199 before the latest IPv4-literal URL hardening.** The newest security regression commit is awaiting CI.  
**Production release: NOT YET VERIFIED** — the migration has not been applied, the Worker has not been deployed from this branch, and a real ChatGPT OAuth connection has not been tested.

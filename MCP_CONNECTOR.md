# Art Content Planner MCP

## Status

- Configured target endpoint: `https://art-content-planner-api.plantcare-tami.workers.dev/mcp` (live health, OAuth discovery and authenticated MCP verified on 2026-12-18).
- Transport implementation: MCP Streamable HTTP, stateless JSON responses; supports JSON responses and protocol-version negotiation.
- Authentication: legacy per-client Bearer tokens remain supported; ChatGPT custom MCP uses OAuth 2.1 with authorization code + PKCE S256.
- Legacy token lifecycle: create, list metadata, revoke. A newly issued token is masked by default, may be explicitly revealed or copied while its one-time panel is open, and is discarded from UI state on dismissal. CLI previews use a placeholder rather than the secret. Only hashes are stored in D1.
- Account isolation: token resolves to one user ID; every read/write uses that ID.
- Writes: update the existing `user_data` snapshot using revision compare-and-swap. Other collections and `__syncDeleted` tombstones are preserved.
- No external AI API is called by the MCP server.

## Available tools (17 in feature branch; production release after owner merge)

| Tool | Operation |
|---|---|
| `get_profile` | Stable identity of the connected account for multi-account recognition in ChatGPT |
| `get_planner_overview` | Counts of posts, ideas, paintings, services, offers and campaigns |
| `list_posts` | Read posts; filter by status, platform, date range, search query; offset/limit |
| `get_post` | Read one canonical post by ID, including text, images and revision |
| `list_monthly_plans` | Read monthly plans and canonical post IDs; month, offset/limit |
| `create_post` | Create a draft or calendar entry; attach up to three validated HTTPS image references (upload raster separately) |
| `create_monthly_plan` | Save an approved month (up to 100 entries) atomically; return canonical post IDs, skip occupied slots, require idempotency key and write scope |
| `update_post` | Update supported fields and image references on an existing post |
| `list_ideas` | Search/filter ideas by platform and conversion state; offset/limit |
| `get_idea` | Read an idea by ID and revision |
| `create_idea` | Save an idea |
| `update_idea` | Edit an existing idea by ID |
| `convert_idea_to_post` | Convert once, or schedule/open its existing linked publication |
| `list_paintings` | Read portfolio paintings |
| `list_services` | Read configured artist services |
| `list_campaigns` | Read campaigns; optionally filter by status |
| `upload_image` | Upload and attach a small PNG/JPEG/WebP/GIF image directly to an existing post or idea |

A post created with a date is assigned the `scheduled` status unless another allowed status is supplied. No date creates an unscheduled draft. Updating a draft date does not silently promote its status; clearing a scheduled date returns it to text-ready. Scheduled/published records require valid dates. Calendar entries are the same records as posts; there is no second calendar store.

## Safe reads, writes and media

- Fetch the canonical ID via `list_posts` or `list_ideas` (offset starts at 0, limit 1–100), then `get_post` / `get_idea`. List results retain their array shape.
- Use a stable caller-generated `idempotency_key` (8–128 chars) for each write; after a network failure retry exactly the same arguments. Reusing a key for different input is rejected. Identical `create_post` / `create_idea` requests without a key are deduplicated by fingerprint; use a distinct explicit key for intentional separate records.
- `update_post`, `update_idea`, `convert_idea_to_post` support optional `expected_revision` from a fresh read. Stale edits fail; refresh and review before submitting a new operation. Replays return current canonical records rather than stored copies, never recreate deleted records. Uploads also deduplicate identical bytes on that record.
- The server owns the durable idempotency journal; web imports cannot overwrite it. No automatic eviction; at 10,000 keys or the snapshot size limit, new journaled writes fail safely. Previously evicted legacy keys cannot be recovered.
- Add images via `upload_image` with target_type, target_id, mime_type and raw canonical Base64 (not a data URL). PNG/JPEG/GIF/WebP only, structural container validation; 180 KiB/image, 512 KiB total account inline media, max 3/record, 4096 px per side and 8 megapixels; GIF has additional frame/pixel limits. APNG and animated WebP are rejected. Browser uploads additionally decode the image. The server does not download external URLs or fully decode raster pixels. Existing legacy attachments are retained; limits apply to new additions.
- Use a public non-IP HTTPS reference or upload actual bytes; do not pass private chat attachment/sandbox URLs. The same stored attachments are shown in the editor and read through MCP. No automatic forwarding of chat attachments.
- No new D1 schema, external AI service or required subscription.

## Connect Gemini CLI

1. Open Settings → AI-подключения (MCP) in Art Content Planner.
2. Create a token with a clear name and copy it immediately.
3. In a terminal, run:

```bash
gemini mcp add --transport http --header "Authorization: Bearer YOUR_TOKEN" art-content-planner https://art-content-planner-api.plantcare-tami.workers.dev/mcp
```

4. Run `gemini mcp list` and verify the server is connected.

## Connect Claude Code

1. Create a separate token in Settings. Use a different token for each client.
2. In a terminal, run:

```bash
claude mcp add --transport http art-content-planner https://art-content-planner-api.plantcare-tami.workers.dev/mcp --header "Authorization: Bearer YOUR_TOKEN"
```

3. Run `claude mcp get art-content-planner` or `/mcp` to verify the connection.

Never commit tokens to a repository or share them in screenshots. Revoke a lost token in Settings.


### Verify a real client connection

A command being accepted is not proof that the server is connected. For each client, record all of the following:

1. The client reports the server as connected (not merely configured).
2. Tool discovery returns all tools advertised by the deployed version (17 after this feature release).
3. A read call to `get_planner_overview` returns the expected account's counts.
4. A read call to `list_posts` returns only that account's records.
5. In a dedicated test account or with a clearly labelled temporary draft, call `create_post`; confirm the same post ID appears in the web editor and in a second MCP read.
6. Update that exact post ID with `update_post`; confirm the changed field and revision are visible in the web editor.
7. Revoke the test token in Settings and confirm the client receives HTTP 401 on its next request.

Do not perform write smoke tests against important production content. The server currently has no delete tool, so use a dedicated test account or leave a clearly labelled test draft for manual cleanup.

### Client verification status

| Client | Configuration documented | Real connection verified |
|---|---|---|
| Gemini CLI | Yes; remote HTTP + Bearer header | Pending a test in the user's CLI |
| Claude Code | Yes; remote HTTP + Bearer header | Pending a test in the user's CLI |
| Manus | Remote URL supported; auth header not established by the published setup guide | Blocked pending confirmation of a supported secure auth mechanism |
| ChatGPT | Custom MCP setup exists for eligible workspaces | Owner confirmed OAuth login and visibility of a draft created from ChatGPT on 2026-12-19; recheck after feature release. |

## Connect Manus

Manus officially documents adding a custom remote MCP server by URL or importing a JSON configuration. Its public setup guide does not document custom HTTP headers for this custom MCP flow. Therefore URL support alone does not establish that this Bearer-protected server can authenticate from Manus.

1. In Art Content Planner, open Settings → AI-подключения (MCP).
2. Create a separate token named `Manus` and copy it once.
3. In Manus, open Connectors → Create → Add MCP by URL (or Custom MCP → Import MCP by JSON).
4. Use this server URL: `https://art-content-planner-api.plantcare-tami.workers.dev/mcp`.
5. Configure the token as an HTTP `Authorization: Bearer <token>` header if the current Manus custom MCP configuration exposes custom request headers. Do not put the token in the URL or share it in a prompt.
6. Verify that Manus discovers all eleven planner tools and can call `get_planner_overview` before using write tools.

**Verification status:** Manus URL configuration is documented, but secure Bearer-header configuration is not confirmed. Do not paste the token into the URL, a prompt, or an ordinary API-key field unless Manus explicitly documents that field as an HTTP Authorization header for custom MCP requests. Do not mark Manus as connected until a secure supported auth path and real read/write calls are verified.

Official Manus setup: https://manus.im/features/connectors and https://manus.im/docs/integrations/mcp-connectors.

## ChatGPT custom MCP connection (OAuth)

The Worker now includes an OAuth authorization-server implementation for the ChatGPT custom MCP flow. The additive D1 migration `0003_mcp_oauth.sql` was applied to the verified ART CONTENT PLANNER database on 2026-12-17. The Worker is deployed and the OAuth protocol flow has passed a live test. A real connection from ChatGPT still requires a supported workspace and the user's consent.

**Connection settings:**

Settings → AI-подключения (MCP) lists the public OAuth URL and a copy button independently of legacy Bearer token creation. Select URL and OAuth; do not generate or paste a Bearer token for this flow. The CLI token section is separate. If a secret appears in a screenshot or chat, revoke it and create a replacement only if the CLI still needs it.
- Connection: **URL**
- Server URL: `https://art-content-planner-api.plantcare-tami.workers.dev/mcp`
- Authentication: **OAuth**
- Tunnel: not required for this public HTTPS Cloudflare Worker. A Tunnel is for a private/local server and requires a separately provisioned Secure MCP Tunnel ID.

**Implemented OAuth endpoints:**
- Resource metadata: `/.well-known/oauth-protected-resource/mcp`
- Authorization-server metadata: `/.well-known/oauth-authorization-server`
- Dynamic client registration: `/oauth/register`
- Authorization: `/oauth/authorize`
- Token exchange and refresh: `/oauth/token`
- Token revocation: `/oauth/revoke`

The flow uses authorization code + PKCE S256, exact registered redirect URI validation, issuer identification (`iss`), resource/audience binding to the MCP endpoint, short-lived one-time authorization codes, opaque access and refresh tokens stored as hashes, refresh-token rotation and replay-family revocation. The user signs in with their existing Art Content Planner email/password and explicitly approves read/write access. No MCP token is manually generated or copied. The same-origin password POST now returns an HTML completion document (no HTTP cross-origin redirect). A nonce-authorized script navigates via GET to the exact registered client callback; a fallback link is available when JavaScript is disabled. The login page preserves `form-action 'self'`; the completion page uses `form-action 'none'`, no-store, and no-referrer. Only OAuth response parameters are sent to the client. This fixes Chromium's form-action CSP error; no browser security setting should be disabled.

Legacy per-client Bearer tokens remain supported for existing MCP clients. OAuth access tokens are bound to the authenticated user ID and the exact MCP resource. Read and write tools advertise separate scopes. OAuth does not create another content store; tool calls continue to use the canonical `user_data` snapshot and its revision compare-and-swap.

OpenAI currently documents custom MCP server connections for ChatGPT Business and Enterprise/Edu workspaces on web; Free, Go, Plus and Pro personal plans are not listed as eligible. Business creation is restricted to workspace admins/owners; Enterprise/Edu access follows workspace permissions and RBAC. This means a Free personal account cannot currently add this custom MCP server directly. The connection flow is configured in Plugins → Add custom MCP server, with a public HTTPS URL and OAuth authentication. The server advertises DCR (`client_id_metadata_document_supported: false`), which remains a supported registration path; OpenAI recommends CIMD where implemented. See https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt and https://developers.openai.com/plugins/build/auth.

**Verification status:** GitHub Actions [#214](https://github.com/TamiArt/Art-Content-Planner/actions/runs/50128509069) quality and deployment succeeded after the repository secrets were added. Cloudflare confirmed Worker version `d9044a94-3a90-4723-8b37-01f632e160f5` with 100% traffic and the expected ART D1 binding. A live synthetic OAuth client completed DCR, sign-in/consent, PKCE, token exchange, initialization, discovery of 11 tools, post creation/update, raster upload, deduplication, two-account isolation and revocation. [CI #218](https://github.com/TamiArt/Art-Content-Planner/actions/runs/50466445880) deployed the Chromium CSP login fix; Worker version `c8a6f7bc-731b-45c4-8dd4-65dc525ddeac` is active at 100%. Browser regression, deployment gate and live anonymous smoke passed. Close any stale authorization page and start a fresh OAuth flow. On 2026-12-19 the owner confirmed real ChatGPT OAuth connection and visibility of a draft created in chat in the web Kanban. Other external clients remain unverified.

## Monthly plan (stages 5–6)

Send `create_monthly_plan` only after the user approves the content/schedule. Arguments: `month` (YYYY-MM), a stable `idempotency_key`, and `posts` (1–100 entries, each with topic, date in month, HH:mm time; optional platform, format, caption, status, HTTPS media_urls). Validates all entries before saving; returns plan_id (null if nothing added), post_ids, created and skipped. Same key/payload returns the original IDs; different payload with same key is rejected. Dates/times already occupied are skipped, not overwritten. On revision conflict retry with the same key after refresh. Platforms: Instagram, TikTok, VK, LinkedIn. No automatic posting to social networks.

## Deploy and migrate

The stages 3–6 workflow deploys only after the owner merges to main (coordinated frontend/Worker release); feature-branch deploy is skipped intentionally. Use GitHub Actions; it runs the quality suite, verifies the exact ART account, Worker and D1 identity, deploys the pinned Wrangler configuration and rechecks binding and public OAuth discovery. Both repository secrets `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` are configured. **Deployment gate status (2026-12-19):** [CI #216](https://github.com/TamiArt/Art-Content-Planner/actions/runs/50378140840) quality and repeated deployment job passed after the owner granted D1 Read. The earlier HTTP 401 / Cloudflare 10000 blocker is resolved. The exact ART D1 binding was verified before and after deployment; public health, OAuth discovery, PKCE metadata and anonymous MCP 401 passed. Cloudflare independently confirms Worker version `7b61977d-9a09-498f-b569-741963ab52ab` active at 100% traffic. Retain Workers Scripts Edit and D1 Read (no D1 Edit needed). Do not weaken the gate or disclose secret values.

The verified migration ledger contains `0001_initial.sql`, `0002_mcp_tokens.sql` and `0003_mcp_oauth.sql`. Do not reapply them. Before every D1 operation re-verify Worker `art-content-planner-api`, binding `DB`, D1 name `art-content-planner-db` and UUID `841f3c34-3c3e-4dab-87b8-adb1f4e88983`. Do not list, open, inspect or use other projects. If verification fails, stop. A code rollback does not roll back D1 data.

## Current limitations

- MCP accepts up to three public HTTPS image URLs per post/idea. The editor displays these URLs as image previews.
- Small supported raster images can be transferred via the upload_image Base64 tool (180 KiB per image, 512 KiB total inline account quota). The client must supply the actual bytes; private chat attachments/sandbox links are not automatically forwarded.
- Instagram publishing is not implemented. MCP creates and edits planner records only.
- OAuth and D1 migration are deployed and live-tested at protocol level. Actual client sign-in and tool access still require a supported client/workspace.
- Manus supports custom remote MCP URLs; Bearer-header configuration and end-to-end connection still require verification.
- Tool writes can return a revision conflict if the app or another client updates the snapshot concurrently. Refresh and retry; never overwrite the newer snapshot. Idempotency keys make retries of writes safe after uncertain responses (see limits above).
- The server does not expose delete tools.

## Security

- Use a separate token per client and revoke unused/lost tokens.
- Tokens are 256-bit random secrets; only SHA-256 hashes are stored.
- Maximum 10 active tokens per account.
- Maximum 60 requests per minute per token; excess requests receive HTTP 429.
- Origin is checked when present. Add additional trusted browser origins only through the Worker `MCP_ALLOWED_ORIGINS` variable.
- The MCP endpoint is not a public anonymous API.


## Test report

Repository CI and MCP regression coverage: [MCP_TEST_REPORT.md](./MCP_TEST_REPORT.md). The report separates code/CI checks from external deployment and client tests that still require user-side access.

## Current external verification references

- Gemini CLI remote HTTP headers and OAuth support: https://geminicli.com/docs/tools/mcp-server/ and https://geminicli.com/docs/reference/configuration/. Claude Code remote HTTP + Bearer header: https://code.claude.com/docs/en/mcp.
- Manus custom remote MCP setup: https://manus.im/features/connectors. The public page documents URL/JSON import, but does not establish custom HTTP header support for the custom MCP connector.
- ChatGPT custom MCP plan availability and OAuth setup requirements: https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt.

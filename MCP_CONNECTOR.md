# Art Content Planner MCP

## Status

- Configured target endpoint: `https://art-content-planner-api.plantcare-tami.workers.dev/mcp` (production reachability and deployment are not yet verified from this branch).
- Transport implementation: MCP Streamable HTTP, stateless JSON responses; supports JSON responses and protocol-version negotiation.
- Authentication: personal Bearer token created in Settings; token hash only is stored in D1.
- Token lifecycle: create, list metadata, revoke. The raw token is shown once.
- Account isolation: token resolves to one user ID; every read/write uses that ID.
- Writes: update the existing `user_data` snapshot using revision compare-and-swap. Other collections and `__syncDeleted` tombstones are preserved.
- No external AI API is called by the MCP server.

## Available tools

| Tool | Operation |
|---|---|
| `get_planner_overview` | Counts of posts, ideas, paintings, services, offers and campaigns |
| `list_posts` | Read posts; filter by status, platform and date range |
| `create_post` | Create a draft or calendar entry; attach up to three validated HTTPS image references or uploaded raster images |
| `update_post` | Update supported fields and image references on an existing post |
| `list_ideas` | Read the Idea Bank |
| `create_idea` | Save an idea |
| `list_paintings` | Read portfolio paintings |
| `list_services` | Read configured artist services |
| `list_campaigns` | Read campaigns; optionally filter by status |
| `upload_image` | Upload and attach a small PNG/JPEG/WebP/GIF image directly to an existing post or idea |

A post created with a date is assigned the `scheduled` status unless another allowed status is supplied. No date creates an unscheduled draft. Calendar entries are the same records as posts; there is no second calendar store.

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
2. Tool discovery returns the ten tools listed above.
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
| ChatGPT | Custom MCP setup exists for eligible workspaces | Not available on the current Free plan; OAuth is not implemented |

## Connect Manus

Manus officially documents adding a custom remote MCP server by URL or importing a JSON configuration. Its public setup guide does not document custom HTTP headers for this custom MCP flow. Therefore URL support alone does not establish that this Bearer-protected server can authenticate from Manus.

1. In Art Content Planner, open Settings → AI-подключения (MCP).
2. Create a separate token named `Manus` and copy it once.
3. In Manus, open Connectors → Create → Add MCP by URL (or Custom MCP → Import MCP by JSON).
4. Use this server URL: `https://art-content-planner-api.plantcare-tami.workers.dev/mcp`.
5. Configure the token as an HTTP `Authorization: Bearer <token>` header if the current Manus custom MCP configuration exposes custom request headers. Do not put the token in the URL or share it in a prompt.
6. Verify that Manus discovers all ten planner tools and can call `get_planner_overview` before using write tools.

**Verification status:** Manus URL configuration is documented, but secure Bearer-header configuration is not confirmed. Do not paste the token into the URL, a prompt, or an ordinary API-key field unless Manus explicitly documents that field as an HTTP Authorization header for custom MCP requests. Do not mark Manus as connected until a secure supported auth path and real read/write calls are verified.

Official Manus setup: https://manus.im/features/connectors and https://manus.im/docs/integrations/mcp-connectors.

## ChatGPT availability

The MCP endpoint is designed for standard MCP clients. OpenAI's current documentation lists custom MCP connections for ChatGPT Business and Enterprise/Edu workspaces; Free is not listed as supported. The current account is on Free, so ChatGPT connection is not available under the present plan. The server currently uses static Bearer tokens and does not implement the OAuth authorization-server metadata, authorization-code + PKCE, token exchange, refresh tokens, or dynamic client registration needed for an OAuth-based ChatGPT connection. Do not claim ChatGPT compatibility until those endpoints are implemented and tested on an eligible workspace.

## Deploy and migrate

From the repository root, after reviewing the migration:

```bash
npx wrangler d1 migrations apply art-content-planner-db --remote --config worker/wrangler.toml
npx wrangler deploy --config worker/wrangler.toml
```

Apply the migration before deploying code that queries `mcp_tokens`. These commands require the repository owner's authenticated Cloudflare Wrangler session. No deployment was performed by the code changes in this branch.

## Current limitations

- MCP accepts up to three public HTTPS image URLs per post/idea. The editor displays these URLs as image previews.
- Binary file upload from a chat/device is not implemented. A client must provide a public HTTPS URL; a private ChatGPT attachment or temporary sandbox link is not automatically transferred.
- Instagram publishing is not implemented. MCP creates and edits planner records only.
- OAuth authorization-server support for ChatGPT is not implemented; current Free plan is not eligible for custom MCP connections according to OpenAI's current plan requirements.
- Manus supports custom remote MCP URLs; Bearer-header configuration and end-to-end connection still require verification.
- Tool writes can return a revision conflict if the app or another client updates the snapshot concurrently. Refresh and retry; never overwrite the newer snapshot. Idempotency keys make retries of create operations safe after uncertain responses.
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

# Art Content Planner MCP

## Status

- MCP endpoint: `POST https://art-content-planner-api.plantcare-tami.workers.dev/mcp`.
- Transport: MCP Streamable HTTP, stateless JSON responses.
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
| `create_post` | Create a draft or calendar entry; optionally attach up to three public HTTPS image URLs |
| `update_post` | Update supported fields and image URLs on an existing post |
| `list_ideas` | Read the Idea Bank |
| `create_idea` | Save an idea |

A post created with a date is assigned the `scheduled` status unless another allowed status is supplied. No date creates an unscheduled draft. Calendar entries are the same records as posts; there is no second calendar store.

## Connect Gemini CLI

1. Open Settings → AI-подключения (MCP) in Art Content Planner.
2. Create a token with a clear name and copy it immediately.
3. In a terminal, run:

```bash
gemini mcp add --transport http art-content-planner https://art-content-planner-api.plantcare-tami.workers.dev/mcp --header "Authorization: Bearer YOUR_TOKEN"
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

## Connect Manus

Manus officially supports custom remote MCP servers added by URL or imported from an MCP JSON configuration. The Art Content Planner endpoint uses MCP Streamable HTTP, so it is compatible at the transport/protocol level.

1. In Art Content Planner, open Settings → AI-подключения (MCP).
2. Create a separate token named `Manus` and copy it once.
3. In Manus, open Connectors → Create → Add MCP by URL (or Custom MCP → Import MCP by JSON).
4. Use this server URL: `https://art-content-planner-api.plantcare-tami.workers.dev/mcp`.
5. Configure the token as an HTTP `Authorization: Bearer <token>` header if the current Manus custom MCP configuration exposes custom request headers. Do not put the token in the URL or share it in a prompt.
6. Verify that Manus discovers all six planner tools and can call `get_planner_overview` before using write tools.

**Verification status:** Manus documents custom remote MCP URL support, but its public setup guide does not specify the exact custom-header authentication controls. Because this server currently requires a Bearer header, the end-to-end Manus authentication handshake remains unverified. Do not mark Manus as fully connected until the header can be configured and a read/write test succeeds.

Official Manus setup: https://manus.im/features/connectors and https://manus.im/docs/integrations/mcp-connectors.

## ChatGPT availability

The MCP endpoint is designed for standard MCP clients. OpenAI's current custom MCP connection documentation lists Business and Enterprise/Edu availability; the user's Free plan does not currently provide a supported way to add this remote custom MCP server directly in ChatGPT. The server currently uses static Bearer tokens; a ChatGPT-compatible OAuth 2.1 authorization flow is a separate planned stage. Do not describe ChatGPT as connected until OAuth and account-plan access have both been verified.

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
- OAuth for ChatGPT is not implemented.\n- Manus supports custom remote MCP URLs; Bearer-header configuration and end-to-end connection still require verification.
- Tool writes can return a revision conflict if the app or another client updates the snapshot concurrently. Refresh and retry; never overwrite the newer snapshot.
- The server does not expose delete tools.

## Security

- Use a separate token per client and revoke unused/lost tokens.
- Tokens are 256-bit random secrets; only SHA-256 hashes are stored.
- Maximum 10 active tokens per account.
- Maximum 60 requests per minute per token; excess requests receive HTTP 429.
- Origin is checked when present. Add additional trusted browser origins only through the Worker `MCP_ALLOWED_ORIGINS` variable.
- The MCP endpoint is not a public anonymous API.

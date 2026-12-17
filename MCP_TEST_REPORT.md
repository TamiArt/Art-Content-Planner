# MCP hardening — test report

**Branch:** `chore/architecture-audit-baseline`  
**Verified commit:** `d0d1b54e55f53f52c187598d3ef04ab94f80ec58`  
**CI:** GitHub Actions Quality checks — PASS  
**Runtime:** Node.js 22

## Automated checks passed

The GitHub Actions workflow completed both `npm test` and `npm run build`.

The MCP regression suite now covers:

- MCP initialization and protocol-version negotiation.
- Discovery of all six tools and JSON-RPC tool calls.
- Post creation and update; Idea Bank creation.
- Account isolation: a token for account B cannot read or update account A records.
- Token ownership during revocation.
- Origin rejection and Streamable HTTP Accept requirements.
- Malformed JSON, invalid JSON-RPC requests, missing/unsupported protocol-version headers, unsupported methods and unknown tools.
- Server-side validation of date, limit, HTTPS media URLs and update arguments.
- Compare-and-swap revision conflict: a concurrent revision is not overwritten.
- Preservation of unrelated collections and `__syncDeleted` tombstones.
- Per-token rate limiting.
- Static migration invariants: idempotent DDL, foreign key, indexes and database-level cap of ten active tokens per account.

The existing data compatibility and sync-conflict regression suites also pass.

The `npm ci` output also reports 11 dependency advisories (1 low, 3 moderate, 5 high, 2 critical). Package-level impact has not yet been triaged; dependency security review remains an open item and this report does not claim a clean dependency audit.

## Security changes

- Bearer scheme parsing is case-insensitive; malformed/oversized token values are rejected before hashing.
- Request bodies are bounded and decoded as strict UTF-8.
- Content-Type and Accept are checked.
- Subsequent MCP requests must carry a supported `MCP-Protocol-Version` header.
- Tool limits and input validation are enforced by the server, not only described in JSON Schema.
- D1 enforces the maximum active-token count atomically, including concurrent token creation attempts.
- Snapshot writes retain revision compare-and-swap semantics.

## Not verified / external blockers

These are deliberately **not** marked as complete:

1. **Remote D1 migration:** `0002_mcp_tokens.sql` has been reviewed and tested statically, but has not been applied to the Cloudflare D1 database. Cloudflare access is required.
2. **Production Worker:** deployment and live endpoint health are not verified.
3. **Gemini CLI and Claude Code:** official configuration syntax is documented, but actual installation, tool discovery, read/write smoke tests and token-revocation checks must be performed in the user's client environments.
4. **Manus:** custom remote MCP URL setup is documented; the public guide does not confirm a secure custom HTTP Authorization header for that custom MCP flow. Do not send a Bearer token through an unverified field.
5. **ChatGPT:** current OpenAI documentation lists Business and Enterprise/Edu workspaces for custom MCP connections. The current Free plan is not eligible. This server does not yet implement OAuth authorization-server metadata, authorization code + PKCE, refresh tokens or dynamic client registration.
6. **TypeScript typecheck:** the current CI compiles through the Vite/esbuild build, but does not run a separate `tsc --noEmit` check.

## Release decision

**MCP code hardening and repository CI: PASS.**  
**Stage 0 as a production-ready deployment: NOT COMPLETE** until the D1 migration is applied and verified against the real database and the Worker is deployed.  
**Stage 1 client integrations: PARTIAL** until real client read/write tests are recorded; Manus and ChatGPT have the authentication/plan blockers above.

No claim of a live external connection or production deployment is made by this report.

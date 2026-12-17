# MCP hardening — test report

**Branch:** `chore/architecture-audit-baseline`  
**Latest implementation commits:** `745adbeb55a75651834a60ba185405a3d8bb4c03`, `95a9d50f87012174576a21c9a26905511ca96460`  
**CI:** Earlier baseline — PASS; new TypeScript gate exposed type errors and fixes are committed, but a post-fix green run is not yet recorded  
**Runtime:** Node.js 22

## Automated checks passed

The previous baseline workflow completed `npm test` and `npm run build`. A separate `tsc --noEmit` gate was added; its first run found existing Recharts typing mismatches and an incorrect ID-based merge for `SEOCluster`. Fixes were committed, but the fixed revision still needs a fresh CI run.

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

1. **Remote D1 migration:** applied and verified on `art-content-planner-db` (`841f3c34-3c3e-4dab-87b8-adb1f4e88983`) only. The `mcp_tokens` table, two indexes, token-limit trigger and migration history entries for `0001_initial.sql` and `0002_mcp_tokens.sql` were confirmed. User row counts remain 2 users, 2 sessions and 2 user_data snapshots; mcp_tokens is empty. No PlantCare database was targeted.
2. **Production Worker:** deployment and live endpoint health are not verified.
3. **Gemini CLI and Claude Code:** official configuration syntax is documented, but actual installation, tool discovery, read/write smoke tests and token-revocation checks must be performed in the user's client environments.
4. **Manus:** custom remote MCP URL setup is documented; the public guide does not confirm a secure custom HTTP Authorization header for that custom MCP flow. Do not send a Bearer token through an unverified field.
5. **ChatGPT:** current OpenAI documentation lists Business and Enterprise/Edu workspaces for custom MCP connections. The current Free plan is not eligible. This server does not yet implement OAuth authorization-server metadata, authorization code + PKCE, refresh tokens or dynamic client registration.
6. **TypeScript typecheck:** a dedicated `tsc --noEmit` gate now exists. Its first run exposed six errors in the Recharts tooltip/legend typings and SEOCluster merge. Fixes were committed; a green post-fix run remains unverified.

## Release decision

**MCP protocol/unit hardening: PASS on the baseline revision; typecheck fixes are committed but awaiting CI confirmation.**  
**Stage 0 as a production-ready deployment: NOT COMPLETE** until post-fix CI, dependency audit triage, Worker deployment, live protocol/read/write checks, and production account-isolation/revocation tests pass.  
**Stage 1 client integrations: PARTIAL** until real client read/write tests are recorded; Manus and ChatGPT have the authentication/plan blockers above.

No claim of a live external connection or production deployment is made by this report.

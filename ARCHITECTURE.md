# Architecture and Engineering Baseline

> Reviewed against `main` at commit `5c2016da5e16673ffa17bab173dbf7717a49daa6` on 2026-12-17. This document describes the repository state observed during the audit; it is not a claim that production has been independently exercised.

## Product scope

Art Content Planner is a personal content operations workspace for an artist. It combines monthly content planning, calendar and post editing, an idea bank, catalogs (paintings, services, offers), campaigns, hook/story libraries, and manual publication analytics.

## Shared content model and workspace invariants

All product areas operate on the same account snapshot and the existing Worker/D1 sync path. There must be one canonical publication record (stable ID) regardless of whether it is displayed in the Dashboard Kanban, monthly/weekly calendar, content plan, post editor, or through MCP. A board card or calendar event is a view of that record, not a second persisted copy.

- Moving a Kanban card changes the canonical publication/task status and persists through the existing sync/revision mechanism.
- Moving a calendar item changes the canonical record's date/time.
- Text, media references, platform, date/time, and preparation status are shared fields, not view-specific copies.
- The platform set must be consistent across domain types, validation, editor, filters, calendar, Kanban, and MCP: Instagram, TikTok, VK, LinkedIn.
- Main workflow must remain usable without mandatory paid subscriptions or paid API dependencies.

## Shared validation and MCP capabilities (stages 3–4)

- `src/types/postStatus.ts`, platform registry and `src/utils/recordPolicy.ts` define shared statuses, platform/format and schedule invariants, stable IDs and media limits. Import checks unique IDs; `worker/snapshot-policy.ts` enforces changed record fields and canonical references on web CAS, while preserving unchanged legacy data.
- `src/utils/ideaConversion.ts` creates a stable linked publication atomically with its idea, shared by UI and MCP. Repeating conversion schedules or opens the same ID; a deleted linked post cannot be resurrected.
- `src/utils/rasterMedia.ts` verifies raster container structure, geometry, canonical Base64 and quotas; shared editor checks actual browser decode. HTTPS references are never fetched by the Worker. New attachments are limited to three per record, 180 KiB each, 512 KiB inline/account.
- `worker/mcp-schema.ts` validates advertised input schemas. `worker/mcp-idempotency.ts` stores compact fingerprint/ID receipts in the existing account snapshot. Only the server owns the ledger; CAS protects concurrent writes, no silent eviction, fail closed at quota. No duplicate copy of publication content or images, no schema migration.
- `syncReconcile.ts` protects server ledger and resolves coupled status/schedule and platform/format fields together; canonical references and tombstones are preserved.

## Implemented product areas (stages 5–6, feature branch)

- **Dashboard / Kanban:** a full route-level workspace with draggable task/publication cards, workflow columns, status persistence, and accessible keyboard alternatives.
- **Content plan / Calendar:** monthly and weekly views, monthly plan creation, publication cards with text/media/platform/date/time/preparation status, and rescheduling by updating the same record.
- AI-generated plans are optional assistance. The user must retain a manual/free workflow; agents write through the same backend and canonical records.

## Planner implementation

- `src/components/planner/` shares cards, platform badges, scheduling and media editing. `KanbanDashboard` and `CalendarView` are route-level views; both use the same AppContext.
- `src/types/platforms.ts` defines supported formats. `src/utils/planner.ts` owns dates/status transitions and atomic month approval, reused by UI and Worker. Slots are date + local clock time; occupied slots are skipped. No separate calendar table or schema migration.
- `src/utils/syncReconcile.ts` merges baseline/local/remote by ID and field; conflicting fields require explicit choice. Account-scoped `pendingSync.ts` preserves uncommitted changes. All writes use revision CAS; existing tombstones and server MCP metadata survive reconciliation.
- Browser regression runs the production build and real Worker using synthetic accounts and an in-memory SQLite database, not live D1. Production deployment follows a successful main-push quality gate after owner-approved merge, with exact ART identity verified before and after deploy.

## Runtime architecture

- **Frontend:** React 18 + TypeScript + Vite, deployed as a static frontend on Vercel.
- **Routing/UI:** React Router; page-level features live in `src/pages`; shared layout and dialogs live in `src/components`; reusable primitives are in `src/app/components/ui`.
- **Application state:** `src/context/AppContext.tsx` exposes app data, CRUD operations, authentication, import/export, and sync state.
- **Local persistence:** `src/utils/storage.ts` stores the browser snapshot in localStorage. `storageSchema.ts` validates imported/loaded data and delegates version upgrades to `src/data/migrations/`.
- **Remote API:** `worker/index.ts` is a Cloudflare Worker. It provides account registration/login/logout, session validation, snapshot synchronization, MCP credential management, and the MCP HTTP route.
- **MCP server:** `worker/mcp.ts` implements stateless Streamable HTTP, OAuth 2.1 or Bearer-token authentication, per-user tool access, and snapshot compare-and-swap writes. The D1 token table stores only SHA-256 hashes. Tools include profile, overview, post/idea reads and writes, catalog reads, image upload and atomic monthly plan creation. Up to three HTTPS references or bounded raster uploads per post.
- **Database:** Cloudflare D1, bound as `DB`; schema migrations are in `worker/migrations/`.
- **Frontend/API routing:** the frontend calls same-origin `/api/*`; Vercel rewrites those requests to the Worker. Vite proxies `/api` to the configured API target during local development.
- **Quality pipeline:** GitHub Actions installs dependencies, runs `npm test`, and runs the Vite production build.

## Main data flow

1. The app loads a local snapshot and checks the current account session.
2. For an authenticated user, it loads the remote snapshot and its optimistic-concurrency revision.
3. UI changes are persisted locally and debounced before a remote `PUT /api/sync`.
4. A revision conflict triggers a remote reload, merge of the pending local snapshot, application of deletion metadata, and a retry.
5. A periodic refresh checks for a newer remote revision when the user has no unsynced local changes.
6. JSON import is parsed and validated before the user chooses merge or replace. JSON export remains an independent backup path.

Deletion metadata (`__syncDeleted`) is currently carried with the sync snapshot and also cached locally. It prevents deleted entities in the supported collections from being reintroduced by a stale snapshot. The current implementation has no tombstone compaction/retention policy; this needs an explicit design before long-lived accounts accumulate substantial deletion history.

## Source boundaries

| Area | Responsibility |
| --- | --- |
| `src/pages/` | Route-level screens and feature composition |
| `src/components/` | Shared application components |
| `src/context/` | Application state and cross-feature orchestration |
| `src/types/` | Shared domain types |
| `src/utils/contentGenerator.ts` | Content-plan generation rules |
| `src/utils/contentWorkflows.ts` | Content workflow transformations |
| `src/utils/promptBuilder.ts` | AI prompt assembly |
| `src/utils/storageSchema.ts` | Runtime validation and schema compatibility |
| `src/utils/sync*.ts` | API client, conflict resolution, deletion metadata |
| `worker/` | Authentication, remote snapshot API, MCP endpoint and token lifecycle |
| `worker/migrations/` | D1 schema evolution |
| `scripts/` | Node-based regression checks |

Keep business rules in domain utilities rather than embedding them in page components. Keep network and persistence details behind their existing utility boundaries. Do not introduce a second backend or a second source of truth.

## Engineering constraints

- Never commit application changes directly to `main`; work on a dedicated branch and propose changes through a PR.
- Keep source files below 1,500 lines; prefer smaller single-responsibility modules.
- Reuse existing domain types, UI primitives, parsing, storage, and sync helpers.
- Do not add paid APIs or services as required runtime dependencies.
- Update this document and/or the relevant feature documentation when behavior or architecture changes.
- Preserve user data during migrations, import, sync, and account transitions.
- Validate changes with focused regression tests, `npm test`, and `npm run build`. Add a TypeScript check to CI before treating the pipeline as a complete static-quality gate.

## Audit findings and follow-up

### Fixed on the audit branch

- `src/pages/Settings.tsx` referenced import-preview, merge, and replace functions without taking them from `useAppContext()`. It also referenced an undeclared preview type, helper, and two Lucide icons. The import preview would fail when invoked, and the preview UI could fail when rendered. The audit branch wires the existing context methods and shared conflict counter, and defines the small presentation helpers locally.
- The Settings description incorrectly called the remote database SQLite. It now identifies the actual Cloudflare Worker + D1 backend.

### Remaining engineering risks

1. **No TypeScript CI gate:** `npm test` bundles selected modules with esbuild, which transpiles TypeScript but does not type-check the full application. The Vite build also transpiles TS without a full `tsc --noEmit` check. Add a supported TypeScript compiler/configuration and run it in CI.
2. **Orchestration concentration:** `AppContext.tsx` owns local persistence, auth lifecycle, sync scheduling, conflict recovery, tombstones, import/export, and many CRUD methods. It is below the file-size ceiling but has multiple reasons to change. Split by responsibility only with regression coverage around account lifecycle and sync.
3. **Sync polling:** authenticated sessions poll the API every 15 seconds, in addition to focus/online refreshes. Measure whether this is needed and consider visibility-aware/backoff behavior to reduce unnecessary requests and battery/network use.
4. **Tombstone lifecycle:** deletion metadata is merged by set union and has no pruning/compaction. Any future cleanup must preserve cross-device deletion correctness and must not silently resurrect records.
5. **Test coverage:** current scripts cover data migration/import merging and selected sync conflict/tombstone scenarios. They do not exercise Worker routes against D1, auth/security edge cases, React screen interactions, or end-to-end multi-device behavior.
6. **Security hardening to review:** the Worker currently accepts mutating requests with no `Origin` header, and authentication endpoints have no visible rate limiting. Review the threat model, cookie/SameSite behavior, deployment proxy headers, and abuse controls before broad public use.
7. **Project metadata:** `package.json` still uses the generated package name `@figma/my-make-file` and version `0.0.1`. Normalize these deliberately when package identity/versioning policy is decided.
8. **Offline/PWA scope:** manifest and icons exist, but the service-worker registration helper is intentionally a placeholder. Do not describe the application as offline-capable until offline reads/writes and reconciliation are implemented and tested.

## Verification status

The audit was based on repository source and configuration inspection. The GitHub connector used for this pass can read and write repository files but does not provide a local checkout/runtime for executing the project's test and build commands. Therefore no test or build result is claimed here. CI results should be checked after pushing the branch.


## MCP integration (historical audit branch; superseded by current implementation)

- Endpoint: `POST /mcp`; transport: Streamable HTTP; JSON response mode; protocol version negotiation currently targets the 2025 MCP protocol versions.
- Credentials are generated in Settings, scoped to the authenticated user, shown once, revocable, and stored as SHA-256 hashes in `mcp_tokens`.
- MCP writes update the existing `user_data` snapshot using a revision compare-and-swap. The rest of the snapshot and `__syncDeleted` metadata are preserved. Conflicts are returned as tool errors; the server does not overwrite a newer revision.
- Current tools: `get_planner_overview`, `list_posts`, `create_post`, `update_post`, `list_ideas`, `create_idea`.
- `MCP_CONNECTOR.md` contains client setup and limitations. Gemini CLI and Claude Code support Bearer headers. ChatGPT custom MCP currently requires an eligible workspace plan; the user's Free plan is not eligible under current OpenAI documentation. OAuth is not implemented.
- Image transfer and Instagram publishing are not implemented. No production migration or deployment has been performed by this branch change.

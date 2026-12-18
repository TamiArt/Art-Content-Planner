# Database Safety Rules

These rules are mandatory for every development, maintenance, migration, deployment, diagnostic, and recovery task involving databases.

## 1. Verify the target identity before every database operation

Before **each** database operation, explicitly verify the exact target database ID and its project/worker ownership. This applies to read and write operations alike, including:

- listing or inspecting tables and columns;
- reading rows, counts, migration history, or metadata;
- running SQL or schema inspection;
- applying, retrying, or rolling back migrations;
- backups, restores, imports, exports, and data repair;
- changing bindings or deployment configuration.

Do not rely only on a database name, a remembered ID, a Wrangler alias, or a previously checked target. Re-check the ID at the point of operation and ensure it matches the intended project.

## 2. ART CONTENT PLANNER deployment gate

Before deploying ART CONTENT PLANNER:

1. Verify the exact Worker name is `art-content-planner-api`.
2. Verify the target D1 database ID is exactly `841f3c34-3c3e-4dab-87b8-adb1f4e88983`.
3. Verify the Worker D1 binding `DB` points to that exact database ID and to `art-content-planner-db`.
4. Stop if any value is missing, ambiguous, or mismatched. Do not deploy until resolved.
5. Automated CI must verify the account secret, local configuration, live Worker binding and exact database metadata immediately before deploy and recheck the live binding after deployment. Fail closed; never try a different account or database.
6. Apply only the migration(s) explicitly intended for ART CONTENT PLANNER, after verifying the target database ID again immediately before the migration.

## 3. Strict project isolation

- **Never open, inspect, read, query, modify, or use resources belonging to any other project.** This includes account-wide resource listings and diagnostics. Use exact project-scoped endpoints only.

- Never run an ART CONTENT PLANNER migration, SQL statement, restore, or deployment operation against PlantCare databases or any other project's databases/resources.
- Never modify, delete, rename, recreate, or rebind another project's database or Worker as part of ART CONTENT PLANNER work.
- Never use broad account-wide migration/deletion commands when a project-specific target is available.
- If a command could affect more than the verified target, do not run it.

## 4. Safe execution and evidence

- Prefer read-only inspection before any write.
- For destructive or data-changing work, verify the target ID immediately before execution and inspect the exact SQL/operation.
- Preserve existing tables, rows, migrations, bindings, and secrets unless a change is explicitly required, reviewed, and authorized.
- Record the verified database name, ID, owning Worker, operation, and outcome in the deployment or migration report. Never record credentials or raw tokens.
- If the target cannot be proven, stop and ask; do not guess.

## 5. ART CONTENT PLANNER known target

| Resource | Expected identity |
|---|---|
| Worker | `art-content-planner-api` |
| D1 binding | `DB` |
| D1 database | `art-content-planner-db` |
| D1 database ID | `841f3c34-3c3e-4dab-87b8-adb1f4e88983` |

This table is a reference, not a substitute for re-verifying the live ID before every operation.

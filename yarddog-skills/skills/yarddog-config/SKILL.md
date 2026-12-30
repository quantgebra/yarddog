---
name: yarddog-config
description: >-
  Author, edit, refactor, and validate YardDog configuration repositories and files
  (*.target.json, *.package-repository.json, *.process.json, *.environment.json,
  *.pipeline.json, *.project.json), deploy scripts, Compose steps, and run the
  YardDog config-tool CLI. Use whenever the user asks to create, change, rename,
  or check YardDog deployment configuration.
---

# YardDog Configuration Authoring (`yarddog-config`)

YardDog reads its deployment configuration from one or more **configuration repositories** (directories or Git checkouts). Both `yarddog-server` and `config-tool` validate files with the exact same reader (`@quantgebra/yarddog-config` + `@quantgebra/yarddog-plugins`), so anything `config-tool validate` accepts, the server accepts.

## Core Invariants (Never Violate These)

1. **Filename determines kind (`<name>.<kind>.json`)**:
   - Valid `<kind>` values: `target`, `package-repository`, `process`, `environment`, `pipeline`, `project`.
   - Folder layout is completely free-form (by kind, by team, or project-colocated). YardDog walks every directory except dot-directories (`.git`, etc.) and `node_modules`.
   - Plain JSON files with no `<kind>` suffix (e.g., `package.json`, `config-repositories.json` outside the config root) are ignored, **except** any `<name>.<unknown-word>.json` file is rejected as a configuration error to catch typos.
   - All schemas use Zod **strict objects** (`z.strictObject`), except package entries inside `project.packages`. Unknown JSON keys fail validation.

2. **Identity: immutable `id` (UUID) vs. human-readable `name`**:
   - Every config entity has `"id"` (a UUID) and `"name"` (unique within its kind across all config repositories).
   - Database history, API URLs, and grants bind to `id`. Cross-file references in JSON configs **always use `name`** (never `id`).
   - **Never invent, alter, or duplicate UUIDs by hand**:
     - For new files, omit `"id"` (or set `"id": ""`) and run `config-tool assign-ids`.
     - If you copied an existing file as a template, run `config-tool regenerate-id <copied-file>` immediately so it does not collide with the original's `id`.
     - To rename a `target`, `package-repository`, `process`, `environment`, or `pipeline`, run `config-tool rename <kind> <old-name> <new-name>` so every referencing file updates atomically.

3. **Zero secrets in configuration files**:
   - Config files and step scripts are stored permanently in release snapshots. **Never put passwords, API tokens, or private SSH keys in JSON files or scripts.**
   - Environment and target `variables` hold either a literal string (`"warn"`) or a named server secret (`{ "secret": "prod-db-password" }`). Secret names match `^[a-z0-9][a-z0-9-]{0,62}$`.
   - Package repositories and SSH targets reference server-held credentials by name (`"credential": "packrat"`, `"credential": "payroll"`), matching `^[a-z0-9][a-z0-9-]*$`.
   - Legacy `{ "env": "..." }`, `usernameEnv`, and `passwordEnv` fields are **rejected**.

4. **Keep step files and entity READMEs relative and inside the config repository root**:
   - Step paths (`scriptPath`, `composePath`) **must be relative paths** resolved **relative to the directory containing the `.process.json` file**, and must stay inside the owning config repository root (absolute paths, `..` traversal escaping the config repository root, and symbolic links are rejected).
   - Place scripts and `compose.yaml` inside the config repository's configured `path` so release snapshots capture and pin them (max 1 MB per file, 8 MB total snapshot).
   - Every configuration entity (`target`, `package-repository`, `action-repository`, `action`, `process`, `environment`, `pipeline`, `project`) optionally attaches a Markdown runbook/README (`<= 256 KB` UTF-8) either automatically via a sidecar `<stem>.<kind>.md` file beside `<stem>.<kind>.json` (for example `billing.project.md` or `prod.environment.md`) or via an explicit relative `"readme": "docs/runbook.md"` property inside the JSON file (confined inside the owning config repository root). Entity `.md` files stay live (displayed in Web UI `Overview` | `README` tabs and returned on `/api/*` and `/mcp`) and are **not** included in pinned release snapshot hashes, so updating documentation never invalidates release hashes.

---

## Using `config-tool`

Run `config-tool` from your local YardDog checkout against the target configuration directory (or a `config-repositories.json` list file):

```bash
# From inside the YardDog workspace:
pnpm run config-tool -- validate <config-dir>
pnpm run config-tool -- assign-ids <config-dir>
pnpm run config-tool -- assign-ids <config-dir> --check
pnpm run config-tool -- regenerate-id <file>...
pnpm run config-tool -- rename <kind> <old-name> <new-name> [<config-dir>]

# From any other working directory, point pnpm --dir at your local YardDog checkout:
pnpm --dir /path/to/yarddog run config-tool -- validate .
pnpm --dir /path/to/yarddog run config-tool -- assign-ids .
```

*(Or run directly from npm without a checkout via `npx @quantgebra/yarddog-config-tool validate .`, or container fallback: `docker run --rm -v "$PWD:/config" ghcr.io/quantgebra/yarddog-server:latest /app/node_modules/.bin/tsx /app/yarddog-config-tool/src/ConfigTool.ts validate /config`.)*

### Standard Authoring Workflow

1. **Draft or edit** the `<name>.<kind>.json` files and any step scripts / `compose.yaml` files. Leave `"id"` out of brand-new JSON files.
2. **Assign missing UUIDs** in place (preserves formatting, adds only `"id"`):
   `pnpm --dir <yarddog-dir> run config-tool -- assign-ids <config-dir>`
3. **Validate the entire configuration** (reports *all* errors at once; exits `0` valid, `1` config errors, `2` CLI misuse):
   `pnpm --dir <yarddog-dir> run config-tool -- validate <config-dir>`
4. Fix any reported errors and re-run `validate` until it exits `0` before committing.

> **Note on existing releases**: Releases pin a snapshot of the project file, its processes, and step files when the release is created. Editing a process or script affects **new** releases (or re-deploying an existing release with `"shouldUseCurrentConfig": true` and a `note`). Changes to targets, environments, pipelines, and package repositories take effect immediately once synced to the server.

---

## Quick Map of the Six Config File Kinds

| Kind | Filename Suffix | Purpose & Cross-References |
| :--- | :--- | :--- |
| **Target** | `.target.json` | SSH machine (`"type": "ssh"`), `workDirectory`, `tags`, optional `variables`. |
| **Package Repository** | `.package-repository.json` | Artifact/image source (`plugin` + `instance`, e.g., OCI registry, Maven, NuGet v3 / PackRat, or server directory). |
| **Process** | `.process.json` | Ordered `steps`, each with `name`, optional tag filter `targets` (`allOf`/`anyOf`/`noneOf`), `plugin`, and `instance`. |
| **Environment** | `.environment.json` | Deployment destination listing target **names** in `targets` and optional `variables` (literals or `{ "secret": "..." }`). |
| **Pipeline** | `.pipeline.json` | Promotion DAG of `stages` (`[{ "stage": "dev" }, { "stage": "prod", "after": ["dev"] }]`). |
| **Project** | `.project.json` | Ties everything together by **name**: logical `packages`, `processes` (role `"deploy"` required), `pipeline`, and 1-to-1 `stages` -> environment mapping. |

---

## Progressive References (Read When Authoring Specific Files)

- **[File Schemas & Multi-Repo Layout](./references/file-schemas.md)** — Exact required/optional fields, Zod constraints, cross-reference rules, and complete JSON examples for all 6 file kinds plus `config-repositories.json`.
- **[Shipped Plugins & Step Execution](./references/plugins-and-steps.md)** — Exact `plugin` identifiers and `instance` schemas for all 9 built-in package-repository and step plugins, runtime environment variables (`$YARDDOG_WORK_DIR`, `$YARDDOG_TARGET_DIR`, `$DEPLOYMENT_IMAGE`), and important SSH script execution details.

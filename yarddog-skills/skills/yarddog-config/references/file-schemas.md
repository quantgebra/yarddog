# YardDog Configuration File Schemas

Every JSON schema below (except individual entries under `project.packages`) uses `z.strictObject(...)`: extra or misspelled keys cause validation failure. All required string fields are trimmed and must be non-empty.

### Attached Entity `README` Markdown (`<stem>.<kind>.md` or `"readme"`)

Every configuration entity below (`target`, `package-repository`, `action-repository`, `action`, `process`, `environment`, `pipeline`, `project`) supports an optional Markdown README (`<= 256 KB` valid UTF-8) rendered in the YardDog Web UI (`Overview` | `README` tabs) and returned by `/api/*` and `/mcp`:
- **Default sidecar convention (zero JSON changes)**: Place `<stem>.<kind>.md` in the same directory as `<stem>.<kind>.json` (e.g. `prod.environment.md` beside `prod.environment.json`, or `packrat.project.md` beside `packrat.project.json`).
- **Explicit override (`"readme"`)**: Set `"readme": "<relative-path>.md"` in the entity's JSON object. The path resolves relative to the directory containing the JSON file, must end in `.md`, and must stay inside the owning config repository root (no absolute paths, external `..` traversal, or symbolic links escaping the repository root).
- **Live documentation**: `.md` files are excluded from pinned release `ConfigSnapshot` hashes so runbook edits take effect immediately without marking existing releases as having changed configuration files.

---

## 1. Target (`<name>.target.json`)

Defines an SSH machine where steps run. Targets are global and do **not** declare which environments use them.

### Fields
- `id` *(UUID, required)*: Immutable identifier (`config-tool assign-ids` fills this in).
- `name` *(string, required)*: Unique across all targets. Referenced in `<env>.environment.json` -> `targets`.
- `type` *(`"ssh"`, required)*: Built-in target executor type (targets are not plugins).
- `instance` *(object, required for `"ssh"`, `z.strictObject`)*:
  - `user` *(string, required)*: Remote SSH login username.
  - `host` *(string, required)*: Hostname or IP address.
  - `port` *(integer 1–65535, optional, default `22`)*: SSH port.
  - `credential` *(string matching `^[a-z0-9][a-z0-9-]*$`, optional)*: Name of the SSH key managed on the server's `/admin/ssh` page. When omitted, defaults to `"default"`.
- `workDirectory` *(string, required)*: Base folder for deployment runs (`<workDirectory>/<run-id>/`). Relative paths resolve from the SSH user's home directory.
- `tags` *(string[], optional, default `[]`)*: Case-insensitive labels (normalized to lowercase and deduplicated), matched by step `targets` filters.
- `variables` *(Record<string, string | `{ "secret": "<name>" }`>, optional)*: Environment variables passed to steps on this target, overriding same-named environment variables. Secret names must match `^[a-z0-9][a-z0-9-]{0,62}$`.

### Example

```json
{
  "id": "0d1fd8aa-6b6d-4a45-b7ab-3f9cc2d0a6a5",
  "name": "web-prod-1",
  "type": "ssh",
  "instance": {
    "user": "deploy",
    "host": "web-1.internal.example",
    "port": 22,
    "credential": "payroll"
  },
  "workDirectory": "/srv/yarddog-work",
  "tags": ["unix", "web", "docker"],
  "variables": {
    "NODE_IP": "10.0.1.12",
    "NODE_TOKEN": { "secret": "web-1-node-token" }
  }
}
```

---

## 2. Package Repository (`<name>.package-repository.json`)

Defines where project packages/images live and how versions are listed.

### Fields
- `id` *(UUID, required)*
- `name` *(string, required)*: Unique across all package repositories. Referenced by `project.packages.<alias>.packageRepository`.
- `plugin` *(string, required)*: Fully qualified package-repository plugin class name (see [plugins-and-steps.md](./plugins-and-steps.md)).
- `instance` *(object, plugin-specific)*: Validated against the chosen plugin's `configSchema`.

### Example (OCI / GHCR)

```json
{
  "id": "0a5c7c4e-3a11-4b5f-9d53-0f6bd6e1d0a1",
  "name": "ghcr",
  "plugin": "quantgebra.package-repository.oci.OciPackageRepositoryPlugin",
  "instance": {
    "url": "https://ghcr.io",
    "tagPattern": "^v?[0-9]+\\.[0-9]+\\.[0-9]+$",
    "credential": "ghcr-reader"
  }
}
```

---

## 3. Process (`<name>.process.json`)

Defines an ordered sequence of steps. Processes are global: a process may be shared across multiple projects, used by one project, or stand alone.

### Fields
- `id` *(UUID, required)*
- `name` *(string, required)*: Unique across all processes. Referenced in `project.processes.<role>`.
- `steps` *(Step[], required)*: Executed sequentially; the first failing step aborts the run. Each step (`z.strictObject`):
  - `name` *(string, required)*: Human-readable step label (also used in step run logs).
  - `targets` *(object, optional)*: Tag filter selecting which targets from the deployment's environment run this step. When omitted, the step runs on **every** target in the environment. (`z.strictObject`):
    - `allOf` *(string[], optional, default `[]`)*: Target must have **all** of these tags.
    - `anyOf` *(string[], optional, default `[]`)*: Target must have **at least one** of these tags (ignored when empty).
    - `noneOf` *(string[], optional, default `[]`)*: Target must have **none** of these tags.
    - *Important*: If any step in a deployment's process matches **zero** targets in the chosen environment, the entire deployment is refused before starting.
  - `plugin` *(string, required)*: Fully qualified step plugin class name (see [plugins-and-steps.md](./plugins-and-steps.md)).
  - `instance` *(object, optional/required per plugin)*: Validated against the step plugin's `configSchema`.

### Example

```json
{
  "id": "c1c2c3c4-0000-4000-8000-000000000001",
  "name": "Deploy PackRat",
  "steps": [
    {
      "name": "Deploy Compose stack",
      "targets": { "allOf": ["docker", "web"], "noneOf": ["windows"] },
      "plugin": "quantgebra.step.oci-compose.OciComposeStepPlugin",
      "instance": {
        "package": "app",
        "composePath": "steps/compose/compose.yaml",
        "projectName": "packrat"
      }
    },
    {
      "name": "Verify health endpoint",
      "targets": { "allOf": ["web"] },
      "plugin": "quantgebra.step.script.ScriptStepPlugin",
      "instance": {
        "scriptPath": "steps/verify/step.sh"
      }
    }
  ]
}
```

---

## 4. Environment (`<name>.environment.json`)

Defines a deployment target pool and environment-scoped variables. Ordering between environments is defined by pipelines, not here.

### Fields
- `id` *(UUID, required)*
- `name` *(string, required)*: Unique across all environments. Referenced in `project.stages.<stage>`.
- `variables` *(Record<string, string | `{ "secret": "<name>" }`>, optional)*: Passed as environment variables to every step (target variables with the same key override environment variables). Secret names match `^[a-z0-9][a-z0-9-]{0,62}$`.
- `targets` *(string[], optional, default `[]`)*: Target **names** belonging to this environment (deduplicated preserving order; every named target must exist). Steps execute across matching targets in the order listed here.

### Example

```json
{
  "id": "7c2f6d0e-52a4-4d38-9a38-f7e0f2f8d6b1",
  "name": "Prod",
  "variables": {
    "LOG_LEVEL": "warn",
    "DATABASE_PASSWORD": { "secret": "prod-db-password" }
  },
  "targets": ["db-prod-1", "web-prod-1"]
}
```

---

## 5. Pipeline (`<name>.pipeline.json`)

Defines the directed acyclic graph (DAG) of promotion stages. Projects can share a pipeline while mapping its stage names to different environments.

### Fields
- `id` *(UUID, required)*
- `name` *(string, required)*: Unique across all pipelines. Referenced by `project.pipeline`.
- `stages` *(Stage[], required, at least 1)*: Each stage (`z.strictObject`):
  - `stage` *(string, required)*: Stage name, unique within this pipeline (stages have no `id`).
  - `after` *(string[], optional, default `[]`)*: Stage names that come directly before this stage.
  - **DAG rules**:
    - Stages with empty/omitted `after` are **entry stages** (any release can deploy to them immediately).
    - A later stage opens once the release has **at least one complete path of successful deployments** from an entry stage to at least one stage listed in `after`. (Example: if `prod` has `"after": ["dev", "canary"]` and `canary` has `"after": ["dev"]`, `prod` opens after `dev` succeeds! If you want `canary` to be mandatory before `prod`, set `prod`'s `after` to `["canary"]` only.)
    - Unknown stage names in `after`, self-references, duplicate stages, and cycles are validation errors.

### Example

```json
{
  "id": "0f0a5a58-7e4f-4a58-9d3c-4a6b6c1b1f20",
  "name": "standard-with-canary",
  "stages": [
    { "stage": "dev" },
    { "stage": "canary", "after": ["dev"] },
    { "stage": "prod", "after": ["canary"] }
  ]
}
```

---

## 6. Project (`<name>.project.json`)

Binds packages, processes, a pipeline, and concrete environments per stage into a deployable unit.

### Fields
- `id` *(UUID, required)*
- `name` *(string, required)*: Unique across all projects.
- `packages` *(Record<alias, `{ "name": string, "packageRepository": string }`>, required, at least 1)*:
  - Keys are logical aliases (e.g. `"app"`, `"database"`) used by steps (`"instance": { "package": "app" }`).
  - The **first** declared package's version becomes the default release version label when `version` is omitted during release creation.
  - `name` is the artifact/image name inside the package repository (e.g. `"quantgebra/packrat"`).
  - `packageRepository` is the `name` of a `.package-repository.json`.
  - Every package alias referenced by any step of any process named in `processes` **must** exist in `packages`.
- `processes` *(Record<role, processName>, required)*:
  - Maps role names to `.process.json` `name`s.
  - Role **`"deploy"` is mandatory** (`"processes": { "deploy": "Deploy PackRat" }`).
- `pipeline` *(string, required)*: `name` of a `.pipeline.json`.
- `stages` *(Record<stageName, environmentName>, required)*:
  - Must map **every** stage in `pipeline` to an existing `.environment.json` `name`.
  - Extra stages not in the pipeline, missing pipeline stages, and mapping **two stages of the same project to the same environment** are validation errors (two *different* projects may use the same environment, or have dedicated environments sharing the same targets).

### Example

```json
{
  "id": "b8919a67-0b21-4004-a347-a200bac78064",
  "name": "PackRat",
  "packages": {
    "app": {
      "name": "quantgebra/packrat",
      "packageRepository": "ghcr"
    }
  },
  "processes": {
    "deploy": "Deploy PackRat"
  },
  "pipeline": "standard-with-canary",
  "stages": {
    "dev": "Dev",
    "canary": "Canary",
    "prod": "Prod"
  }
}
```

---

## 7. Multi-Repository List File (`config-repositories.json`)

When a configuration spans multiple folders (for example, `shared-config` for targets/environments/pipelines and `team-a-config` for projects/processes), you can validate, assign IDs, or rename across all of them together by passing a repositories list file to `config-tool`:

```json
{
  "repositories": [
    { "name": "shared", "type": "directory", "path": "shared-config" },
    { "name": "team-a", "type": "directory", "path": "../team-a-config" }
  ]
}
```

- Relative `path` entries resolve from the folder containing the list JSON file.
- Keep this list file **outside** the config folders themselves.
- Repository `name`s must be unique, and all entity `id`s and `name`s (within each kind) must be unique across the combined repositories.

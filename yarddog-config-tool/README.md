# `@quantgebra/yarddog-config-tool`

Standalone offline CLI (`yarddog-config`) for validating [YardDog](https://github.com/quantgebra/yarddog) configuration repositories, assigning or regenerating immutable UUIDs, and renaming configuration entities and their cross-file references in place — with zero database and zero web-server dependencies.

It uses [`@quantgebra/yarddog-config`](../yarddog-config/README.md) and [`@quantgebra/yarddog-plugins`](../yarddog-plugins/README.md) directly, so what `yarddog-config validate` accepts offline in CI is identical to what `yarddog-server` accepts on reload.

## Package Concept Map

`@quantgebra/yarddog-config-tool` separates its top-level CLI entry point (`src/ConfigTool.ts`) from two strictly downward internal layers (`utils` &rarr; `commands`):

```mermaid
flowchart TD
    subgraph Entry["src/ — CLI Entry Point"]
        Cli["ConfigTool (main / run: validate, assign-ids, regenerate-id, rename)"]
    end

    subgraph Commands["commands/ — Format-Preserving Config File Editors"]
        Assigner["IdAssigner (assignMissing / regenerate / withId)"]
        Renamer["Renamer (rename across target, package-repo, action-repo, action, process, environment, pipeline)"]
    end

    subgraph Utils["utils/ — Lexical JSON String Locator"]
        JsonStr["JsonStrings (findExactStringPlaces without reformatting JSON)"]
    end

    subgraph Deps["Workspace & External Dependencies"]
        YdCfg["@quantgebra/yarddog-config (Configuration.check, ConfigDirectory, ConfigRepositories)"]
        YdPlug["@quantgebra/yarddog-plugins (PLUGINS_DIRECTORY)"]
        WdVal["@quantgebra/workdog-plugins (RemoteActionSchemaValidator for --fetch-actions)"]
    end

    Cli --> Assigner
    Cli --> Renamer
    Cli --> YdCfg
    Cli --> YdPlug
    Cli --> WdVal

    Renamer --> JsonStr
    Renamer --> YdCfg
    Assigner --> YdCfg
```

## Core Lifecycles

### 1. Offline Repository Validation (`validate [--fetch-actions]`)

When a developer or CI pipeline runs `yarddog-config validate`, `ConfigTool` resolves either a single configuration folder or a multi-repository manifest JSON file, optionally wires `RemoteActionSchemaValidator` when `--fetch-actions` is supplied, and runs `Configuration.check(...)` to report every schema, identity, path-confinement, or cross-reference problem in one pass:

```mermaid
sequenceDiagram
    autonumber
    participant User as Developer / CI Runner
    participant Tool as ConfigTool
    participant Repos as ConfigRepositories
    participant ExtVal as RemoteActionSchemaValidator
    participant Cfg as Configuration (@quantgebra/yarddog-config)

    User->>Tool: run(["validate", directoryOrListFile, "--fetch-actions"?])
    Tool->>Repos: resolve single directory or multi-repository JSON list
    opt "--fetch-actions" flag supplied
        Tool->>ExtVal: new RemoteActionSchemaValidator()
    end
    Tool->>Cfg: Configuration.check(PLUGINS_DIRECTORY, repositories, externalValidator)
    Cfg-->>Tool: ConfigurationReport (entity counts + problems[])
    alt problems.length === 0
        Tool-->>User: print entity summary & exit 0
    else validation problems found
        Tool-->>User: print every problem & exit 1
    end
```

### 2. Format-Preserving UUID Assignment & Cross-File Entity Renaming (`assign-ids` / `rename`)

Because YardDog never mutates Git checkouts on the server, authors manage UUIDs and renames in Git via `IdAssigner` and `Renamer`. Both editors locate exact byte offsets in raw JSON text (`JsonStrings`) so comments-by-convention, key order, and whitespace outside the edited string remain untouched:

```mermaid
sequenceDiagram
    autonumber
    participant User as Developer
    participant Tool as ConfigTool
    participant Dir as ConfigDirectory
    participant Assigner as IdAssigner
    participant Renamer as Renamer
    participant Lexer as JsonStrings

    alt command === "assign-ids" (or "regenerate-id")
        User->>Tool: run(["assign-ids", configDir, "--check"?])
        Tool->>Dir: scan configuration files
        Tool->>Assigner: inspect IdAssigner.stateOf(rawText) for missing / empty top-level "id"
        opt not "--check"
            Assigner->>Assigner: IdAssigner.withId(rawText, crypto.randomUUID()) & write in place
        end
        Assigner-->>Tool: touched / missing file paths
        Tool-->>User: exit 0 (or exit 1 when --check found missing IDs)
    else command === "rename"
        User->>Tool: run(["rename", kind, oldName, newName, configDir])
        Tool->>Dir: scan all configuration files
        Tool->>Renamer: rename(repositories, files, kind, oldName, newName)
        Renamer->>Lexer: locate exact JSON string spans in target definition & all referencing files
        Lexer-->>Renamer: byte spans (validated against collision & JSON.parse)
        Renamer->>Renamer: write all updated files atomically after preflight passes
        Renamer-->>Tool: updated file count
        Tool-->>User: exit 0
    end
```

## CLI Usage

```bash
pnpm run config-tool -- validate [<config directory or repositories.json>] [--fetch-actions]
pnpm run config-tool -- assign-ids [<config directory>] [--check]
pnpm run config-tool -- regenerate-id <file>...
pnpm run config-tool -- rename <kind> <old name> <new name> [<config directory>]
```

- **`validate`** — Checks all targets, package repositories, action repositories, local actions, processes, environments, pipelines, and projects (plus external npm/Git action input schemas when `--fetch-actions` is set). Exits `0` when valid, `1` on validation errors, and `2` on CLI misuse.
- **`assign-ids`** — Inserts a fresh UUID v4 into every configuration file whose top-level `id` is missing or empty, preserving all surrounding formatting. Pass `--check` in CI to fail (`1`) without modifying files if any entity lacks an `id`.
- **`regenerate-id`** — Replaces the top-level `id` of one or more copied configuration files so `validate` never sees duplicate UUIDs.
- **`rename`** — Renames a `target`, `package-repository`, `action-repository`, `action`, `process`, `environment`, or `pipeline` and updates every cross-file reference to it by name in a single format-preserving pass.

## License

Apache-2.0 — see [`LICENSE`](../LICENSE).

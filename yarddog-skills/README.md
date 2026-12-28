# `@quantgebra/yarddog-skills`

Official version-matched LLM Agent Skills (`yarddog-config` and `yarddog-server`) and standalone installer CLI (`yarddog-skills`) for [YardDog](https://github.com/quantgebra/yarddog).

- **`yarddog-config`** ([`skills/yarddog-config/SKILL.md`](./skills/yarddog-config/SKILL.md)) — authoring, refactoring, and validating YardDog deployment configuration repositories (`*.target.json`, `*.package-repository.json`, `*.action-repository.json`, `*.action.json`, `*.process.json`, `*.environment.json`, `*.pipeline.json`, `*.project.json`), plugins, and the `yarddog-config` CLI.
- **`yarddog-server`** ([`skills/yarddog-server/SKILL.md`](./skills/yarddog-server/SKILL.md)) — deploying, configuring, securing, troubleshooting, and automating a YardDog server (Docker Compose, `YARDDOG_*` environment variables, OIDC & RBAC roles, `yd_…` API keys, `wd_…` outbound worker tokens, SSH keys, credentials, Git config webhooks, REST API, and Streamable HTTP `/mcp`).

## Package Concept Map

`@quantgebra/yarddog-skills` separates its standalone CLI entry point (`src/SkillsTool.ts`) from its zero-dependency catalog layer (`src/catalog/skillsDirectory.ts`) and the Markdown skill directories shipped under `skills/`:

```mermaid
flowchart TD
    subgraph Entry["src/ — Standalone CLI Entry Point"]
        Cli["SkillsTool (main / run: install, list, path, help)"]
    end

    subgraph Catalog["catalog/ — Bundled Skill Root Locator"]
        Dir["skillsDirectory.ts (SKILLS_DIRECTORY)"]
    end

    subgraph Assets["skills/ — Shipped Agent Skill Bundles"]
        CfgSkill["yarddog-config/ (SKILL.md & references/)"]
        SrvSkill["yarddog-server/ (SKILL.md & references/)"]
    end

    Cli --> Dir
    Dir --> CfgSkill
    Dir --> SrvSkill
```

## Core Lifecycles

### 1. Offline CLI Skill Discovery & Local Installation (`yarddog-skills`)

When invoked via `npx @quantgebra/yarddog-skills install` (or `list` / `path`), `SkillsTool` enumerates valid skill folders inside `SKILLS_DIRECTORY` (requiring a `SKILL.md` manifest in each directory) and copies them cleanly into `~/.agents/skills` or a caller-specified destination directory:

```mermaid
sequenceDiagram
    autonumber
    participant User as Developer / Coding Agent
    participant Tool as SkillsTool
    participant Cat as skillsDirectory (SKILLS_DIRECTORY)
    participant Dest as Destination Folder (~/.agents/skills)

    User->>Tool: run(["install", customDestination?])
    Tool->>Cat: read SKILLS_DIRECTORY
    Tool->>Tool: discoverSkillNames() (filter subdirectories containing SKILL.md)
    loop Each discovered skill ("yarddog-config", "yarddog-server")
        Tool->>Dest: remove prior target directory & copy skill tree recursively
    end
    Tool-->>User: print installed skill summary & exit 0
```

### 2. Server-Hosted Agent Skills Discovery `0.2.0` (`/.well-known/agent-skills/index.json`)

Every running [`@quantgebra/yarddog-server`](../yarddog-server/README.md) imports `SKILLS_DIRECTORY` from `@quantgebra/yarddog-skills/catalog/skillsDirectory.js`, pre-builds deterministic `.tar.gz` archives and SHA-256 digests in `SkillsArchive`, and serves them publicly through `WellKnownSkillsEndpoint` so `npx skills add` always installs skills matching the exact server version:

```mermaid
sequenceDiagram
    autonumber
    participant Client as npx skills CLI
    participant Endpoint as WellKnownSkillsEndpoint (@quantgebra/yarddog-server)
    participant Archive as SkillsArchive (@quantgebra/yarddog-server)
    participant Cat as skillsDirectory (@quantgebra/yarddog-skills)

    Client->>Endpoint: GET /.well-known/agent-skills/index.json
    Endpoint->>Archive: discoveryIndex("/.well-known/agent-skills")
    Archive->>Cat: read skills from SKILLS_DIRECTORY (cached at startup with sha256 digests)
    Cat-->>Archive: SKILL.md + references/* trees
    Archive-->>Endpoint: Agent Skills Discovery 0.2.0 JSON (skills + sha256 digests)
    Endpoint-->>Client: 200 application/json
    Client->>Endpoint: GET /.well-known/agent-skills/yarddog-server.tar.gz
    Endpoint->>Archive: skillArchiveBytes("yarddog-server")
    Archive-->>Endpoint: deterministic .tar.gz Buffer
    Endpoint-->>Client: 200 application/gzip (verified against index sha256)
```

## Installing the Skills

### Option 1: From a Running YardDog Server (`npx skills`)

```bash
npx skills add https://yarddog.example.com -g
```

### Option 2: Offline from `npmjs.org` (`@quantgebra/yarddog-skills`)

```bash
npx @quantgebra/yarddog-skills install
# or into a custom skills folder:
npx @quantgebra/yarddog-skills install ~/.claude/skills
```

## License

Apache-2.0 — see [`LICENSE`](../LICENSE).

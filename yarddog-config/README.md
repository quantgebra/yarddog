# `@quantgebra/yarddog-config`

Declarative deployment configuration models, Zod v4 schemas, broken-file isolation readers, content-addressed release snapshot hashing, and package-repository plugin contracts for [YardDog](https://github.com/quantgebra/yarddog).

Both [`@quantgebra/yarddog-server`](../yarddog-server/README.md) and the offline [`@quantgebra/yarddog-config-tool`](../yarddog-config-tool/README.md) CLI load configuration repositories through this package — with zero database and zero HTTP-framework dependencies — while built-in plugins in [`@quantgebra/yarddog-plugins`](../yarddog-plugins/README.md) implement its contracts.

## Package Concept Map

`@quantgebra/yarddog-config` is organized into five strictly downward layers (`loading` &rarr; `packages` &rarr; `environments` &rarr; `pipelines` &rarr; `projects`), building atop `@quantgebra/workdog-config` for targets, reusable actions, and processes:

```mermaid
flowchart TD
    subgraph Projects["projects/ — Whole-Repository Assembly & Project Binding"]
        Cfg["Configuration (load / tryLoad / check / loadAvailable)"]
        ProjReg["ProjectRegistry & BrokenProject"]
        Proj["Project (*.project.json)"]
    end

    subgraph Pipelines["pipelines/ — Stage Promotion DAGs"]
        PipeReg["PipelineRegistry & BrokenPipeline"]
        Pipe["Pipeline (*.pipeline.json — stage / after DAG)"]
    end

    subgraph Environments["environments/ — Target Groups & Secret References"]
        EnvReg["EnvironmentRegistry"]
        EnvReader["EnvironmentReader & BrokenEnvironment"]
        Env["Environment (*.environment.json)"]
        StepSec["StepSecrets (collect referenced secret names)"]
    end

    subgraph Packages["packages/ — Artifact Sources & Release Subject"]
        PkgRepoReg["PackageRepositoryRegistry & BrokenPackageRepository"]
        PkgRepoPlug["PackageRepositoryPlugin"]
        PkgRepo["PackageRepository (*.package-repository.json)"]
        Pkg["Package (alias -> repository + package name)"]
        RelSubj["ReleaseSubject & ReleasePackage"]
        GetArtStep["PackageRepositoryGetArtifactsStep"]
    end

    subgraph Loading["loading/ — Config Repositories, File Discovery & Snapshots"]
        CfgRepos["ConfigRepositories & ConfigRepository"]
        CfgDir["ConfigDirectory (8 *.kind.json kinds)"]
        CfgSnap["ConfigSnapshot (SHA-256 content-addressed files)"]
    end

    subgraph WorkDog["@quantgebra/workdog-config — Targets, Actions & Processes"]
        WdAuto["ProcessRegistry, Process, StepPlugin, AutomationContext"]
        WdAct["ActionRegistry, ActionRepositoryRegistry, validateProcessActionSteps"]
        WdTgt["TargetRegistry, Target (ssh | worker)"]
    end

    Cfg --> ProjReg
    Cfg --> PipeReg
    Cfg --> EnvReader
    Cfg --> PkgRepoReg
    Cfg --> CfgDir
    Cfg --> CfgRepos
    Cfg --> WdAuto
    Cfg --> WdAct
    Cfg --> WdTgt

    ProjReg --> Proj
    Proj --> Pkg
    Proj --> Pipe
    Proj --> Env
    Proj --> WdAuto

    PipeReg --> Pipe
    EnvReader --> EnvReg
    EnvReg --> Env
    Env --> WdTgt
    StepSec --> Env

    PkgRepoReg --> PkgRepoPlug
    PkgRepoPlug --> PkgRepo
    Pkg --> PkgRepo
    RelSubj --> PkgRepo
    GetArtStep --> WdAuto
    CfgSnap --> CfgRepos
```

## Core Lifecycles

### 1. Whole-Repository Configuration Loading & Graceful Broken-File Isolation

At server startup, Git reload, or offline CLI validation, `Configuration` discovers all eight `*.<kind>.json` file kinds across every configured `ConfigRepository`, loads step and package-repository plugins, validates cross-file references (`Environment` &rarr; `Target`, `Process` &rarr; `Action` / `ActionRepository`, `Project` &rarr; `PackageRepository` + `Process` + `Pipeline` + `Environment`), and isolates any broken or transitively affected definitions into `BrokenConfiguration` so healthy projects remain deployable:

```mermaid
sequenceDiagram
    autonumber
    participant Caller as DeployServer / ConfigTool
    participant Cfg as Configuration
    participant Dir as ConfigDirectory
    participant Plug as PluginRegistry
    participant Regs as Target, PackageRepo, Action & Process Registries
    participant EnvPipe as EnvironmentReader & PipelineRegistry
    participant ProjReg as ProjectRegistry

    Caller->>Cfg: Configuration.loadAvailable(pluginsDirectory, repositories, externalActionValidator)
    Cfg->>Dir: ConfigDirectory.scanAll(repositories)
    Dir-->>Cfg: ConfigFiles (targets, packageRepositories, actionRepositories, actions, processes, environments, pipelines, projects)

    Cfg->>Plug: PluginRegistry.load(pluginsDirectory, "step" & "package-repository")
    Plug-->>Cfg: StepPluginRegistry + PackageRepositoryPluginRegistry

    Cfg->>Regs: readAvailable(...) across targets, packageRepositories, actionRepositories, actions, processes
    Regs->>Regs: validateProcessActionSteps(...) for local & external action steps
    Regs-->>Cfg: valid registries + broken entries + problems

    Cfg->>EnvPipe: EnvironmentReader.readAvailable(...) & PipelineRegistry.readAvailable(...)
    EnvPipe-->>Cfg: EnvironmentRegistry + PipelineRegistry + broken entries

    Cfg->>ProjReg: ProjectRegistry.readAvailable(projectFiles, packageRepositories, processes, pipelines, environments)
    ProjReg-->>Cfg: ProjectRegistry + BrokenProject[]
    Cfg-->>Caller: AvailableConfigurationReading (configuration, broken, report)
```

### 2. Deterministic Release Configuration Snapshot Capture (`ConfigSnapshot`)

When a release is created (or an operator explicitly requests current-config execution), `ConfigSnapshot` collects the project's JSON file, its referenced `Process` JSON files, every step-referenced file (`scriptPath`, `composePath`, and sibling helper files in dedicated step subfolders), and any referenced local `*.action.json` bundle directories into a canonical SHA-256 content-addressed manifest:

```mermaid
sequenceDiagram
    autonumber
    participant Caller as ReleaseConfiguration (Runtime)
    participant Snap as ConfigSnapshot
    participant Proj as Project
    participant Proc as Process & Step
    participant ActReg as ActionRegistry
    participant Repos as ConfigRepositories

    Caller->>Snap: ConfigSnapshot.capture(project, repositories, localActions)
    Snap->>Proj: inspect project source file & referenced processes
    loop Each Process and Step on Project
        Snap->>Proc: step.files() & inspectable local action references
        opt Step invokes a local Action
            Snap->>ActReg: getByName(actionName) (collect action JSON + script directory)
        end
        Snap->>Repos: verify repo confinement (no ".." escape or external symlinks) & read bytes
    end
    Snap->>Snap: sort entries by repository/path & compute SHA-256 blob + snapshot hashes
    Snap-->>Caller: ConfigSnapshot (hash, deduplicated files, total byte size)
```

## Key Subpaths

- `@quantgebra/yarddog-config/loading/*` — `ConfigDirectory` (`target`, `package-repository`, `action-repository`, `action`, `process`, `environment`, `pipeline`, `project`), `ConfigRepository`, `ConfigRepositories`, and `ConfigSnapshot`.
- `@quantgebra/yarddog-config/packages/*` — `PackageRepository`, `PackageRepositoryPlugin`, `PackageRepositoryRegistry`, `Package`, `ReleaseSubject`, and `PackageRepositoryGetArtifactsStep`.
- `@quantgebra/yarddog-config/environments/*` — `Environment`, `EnvironmentRegistry`, `EnvironmentReader`, and `StepSecrets`.
- `@quantgebra/yarddog-config/pipelines/*` — `Pipeline` (acyclic stage promotion graph) and `PipelineRegistry`.
- `@quantgebra/yarddog-config/projects/*` — `Project`, `ProjectRegistry`, and `Configuration` (`load`, `tryLoad`, `check`, `loadAvailable`).

## Config Files

A configuration folder (usually a dedicated Git repository) holds declarative JSON files whose entity kind is encoded in the filename suffix `<name>.<kind>.json`, where `<kind>` is one of `target`, `package-repository`, `action-repository`, `action`, `process`, `environment`, `pipeline`, or `project`:

```text
deploy-config/
  targets/prod-app-01.target.json
  targets/private-subnet-worker.target.json
  package-repositories/ghcr.package-repository.json
  action-repositories/internal-npm.action-repository.json
  actions/notify-rollout/notify-rollout.action.json
  environments/staging.environment.json
  environments/production.environment.json
  pipelines/standard.pipeline.json
  projects/billing-api/
    billing-api.project.json
    processes/deploy.process.json
    processes/steps/compose/compose.yaml
```

Folder hierarchy inside a config repository is completely flexible: `ConfigDirectory` walks every non-dot directory (skipping `.git` and `node_modules`). Plain JSON files without a kind suffix (such as `package.json`) are ignored, while an unknown `<name>.<word>.json` suffix is reported as a validation error so typos never silently drop entities. Every step path (`scriptPath`, `composePath`) must remain confined within its owning config repository without escaping via `..` or symlinks.

### Identity: `id` and `name`

Every top-level configuration entity carries two identity fields:

- **`id`** — an immutable UUID v4 assigned once by the author (or `yarddog-config assign-ids`). Deployment records, release history, RBAC grants, and REST API routes reference `id`, so renaming an entity never orphans its audit trail.
- **`name`** — the human-readable identifier used for cross-file references inside JSON configs (unique per entity kind across all mounted config repositories). Use `yarddog-config rename <kind> <old> <new>` to rename an entity and update every referencing file in place.

### Projects, Package Repositories, Processes, Environments, Pipelines & Targets

- **Projects (`*.project.json`):** Bind logical package aliases (`packages.<alias>` &rarr; `{ name, packageRepository }`), a required `processes.deploy` process name, a `pipeline` name, and a 1:1 `stages` map assigning a unique `Environment` to every stage in that pipeline.
- **Package repositories (`*.package-repository.json`):** Declared via `{ id, name, plugin, instance }`. Credentials live on the server (`"credential": "<name>"`) rather than in Git.
- **Environments (`*.environment.json`):** Group target names with environment-level `variables` (literal strings or `{ "secret": "<name>" }` server credential references).
- **Pipelines (`*.pipeline.json`):** Directed acyclic graphs of stages (`{ "stage": "prod", "after": ["staging"] }`). Downstream stages open once at least one complete path of successful deployments for that release leads from an initial stage to an immediate predecessor (unless `isOutOfOrderAllowed` is explicitly requested with an audit note).
- **Targets (`*.target.json`):** Either `"type": "ssh"` (agentless OpenSSH using server-managed keys and `known_hosts` with `-F /dev/null`, `BatchMode=yes`, and `StrictHostKeyChecking=yes`) or `"type": "worker"` (an outbound `@quantgebra/workdog-worker` connected with a scoped `wd_…` token), carrying `workDirectory`, capability `tags`, and optional target `variables` layered over environment variables.

## License

Apache-2.0 — see [`LICENSE`](../LICENSE).

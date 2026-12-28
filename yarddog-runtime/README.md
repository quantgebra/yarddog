# `@quantgebra/yarddog-runtime`

Release snapshot engine, DAG pipeline promotion service, package catalog, RBAC permission model, and MikroORM persistence schemas for [YardDog](https://github.com/quantgebra/yarddog).

`@quantgebra/yarddog-runtime` layers YardDog's release and deployment domain on top of `@quantgebra/workdog-runtime` (process execution, SSH and outbound worker executors, reusable action resolution, credentials, Git sync, and background work queues) and [`@quantgebra/yarddog-config`](../yarddog-config/README.md), without coupling to Express, HTML views, or OIDC login flows (which live in [`@quantgebra/yarddog-server`](../yarddog-server/README.md)).

## Package Concept Map

`@quantgebra/yarddog-runtime` is organized into four strictly downward layers (`utils` &rarr; `authorization` &rarr; `records` &rarr; `deploy`):

```mermaid
flowchart TD
    subgraph Deploy["deploy/ — Releases, Snapshots, Readiness & Pipeline Promotion"]
        DepHandler["DeploymentRunHandler (WorkItemHandler for deployment.run)"]
        DepSvc["DeploymentService (requestDeployment, planRun, launch)"]
        DepReq["DeploymentRequest"]
        RelSvc["ReleaseService (resolveMissingDigests, createRelease)"]
        RelCfg["ReleaseConfiguration (snapshotOf, deployProcessOf, deployProcessWith)"]
        PkgCat["PackageCatalog"]
        Rel["Release (AutomationSubject implementation)"]
        Readiness["TargetReadiness, PackageRepositoryReadiness & SecretReadiness"]
    end

    subgraph Records["records/ — MikroORM Entities & Schemas (SQLite / PostgreSQL)"]
        Schemas["RUNTIME_SCHEMAS (RuntimeSchemas.ts)"]
        DepRec["DeploymentRecord"]
        RelRec["ReleaseRecord & ReleasePackageRecord"]
        SnapRec["ConfigSnapshotRecord & ConfigBlobRecord"]
    end

    subgraph Authorization["authorization/ — Scoped RBAC Vocabulary"]
        Act["Actor (can / grants)"]
        Grant["Grant"]
        AuthTgt["AuthorizationTarget (project / environment / config-repository)"]
        Perm["Permission & PERMISSION_DEFINITIONS (view, deploy, deploy-to, sync-config, admin)"]
    end

    subgraph Utils["utils/ — Domain Error Types"]
        Err["DeployError (not_found, invalid_request, forbidden, conflict, refused)"]
    end

    subgraph WorkDog["@quantgebra/workdog-runtime & @quantgebra/yarddog-config"]
        WdRun["ProcessRunner, ActionResolver, WorkItemRecord, WORKDOG_RUNTIME_SCHEMAS"]
        YdCfg["Project, Environment, Pipeline, PackageRepository, ConfigSnapshot"]
    end

    DepHandler --> DepSvc
    DepSvc --> DepReq
    DepSvc --> RelCfg
    DepSvc --> PkgCat
    DepSvc --> Readiness
    DepSvc --> Rel
    DepSvc --> DepRec
    DepSvc --> RelRec
    DepSvc --> Act
    DepSvc --> Err
    DepSvc --> WdRun

    RelSvc --> RelCfg
    RelSvc --> Readiness
    RelSvc --> RelRec
    RelSvc --> Act
    RelSvc --> Err

    RelCfg --> SnapRec
    RelCfg --> YdCfg
    PkgCat --> YdCfg

    Schemas --> DepRec
    Schemas --> RelRec
    Schemas --> SnapRec
    Schemas --> WdRun

    Act --> Grant
    Grant --> AuthTgt
    Grant --> Perm
```

## Core Lifecycles

### 1. Release Registration, Digest Pinning & Content-Addressed Config Snapshotting (`ReleaseService`)

Creating a release runs in two phases so network calls to external artifact registries never hold a database transaction open: `resolveMissingDigests(...)` first queries OCI/Maven repositories for immutable `sha256:…` digests outside any transaction, and `createRelease(...)` then verifies permissions, deduplicates the project's `ConfigSnapshot` blobs in `ConfigBlobRecord` / `ConfigSnapshotRecord`, and persists the immutable `ReleaseRecord`:

```mermaid
sequenceDiagram
    autonumber
    participant Caller as DeployServer / API / MCP
    participant RelSvc as ReleaseService
    participant Repo as PackageRepository (OCI / Maven / NuGet / Directory)
    participant RelCfg as ReleaseConfiguration
    participant Snap as ConfigSnapshot (@quantgebra/yarddog-config)
    participant DB as MikroORM EntityManager (ReleaseRecord & ConfigSnapshotRecord)

    Caller->>RelSvc: resolveMissingDigests(actor, input)
    RelSvc->>RelSvc: verify actor.can("deploy", project) & PackageRepositoryReadiness
    par Each package alias without an explicit digest
        RelSvc->>Repo: resolvePackageDigest(packageName, version)
        Repo-->>RelSvc: sha256 digest or null
    end
    RelSvc-->>Caller: ReleaseParameters (normalized versions + resolved packageDigests)

    Caller->>RelSvc: createRelease(entityManager, actor, resolvedParameters)
    RelSvc->>RelCfg: snapshotOf(entityManager, project)
    RelCfg->>Snap: ConfigSnapshot.capture(project, repositories, localActions)
    Snap-->>RelCfg: ConfigSnapshot (hash + file blobs)
    RelCfg->>DB: store missing ConfigBlobRecord & ConfigSnapshotRecord rows
    RelSvc->>DB: ReleaseRecord.create(version, packages + digests, configHash, origins)
    DB-->>RelSvc: ReleaseRecord
    RelSvc-->>Caller: ReleaseRecord
```

### 2. Deployment Queueing, DAG Stage Gate Enforcement & Background Execution (`DeploymentService`)

Requesting a deployment validates RBAC (`deploy` on the project and `deploy-to` on the environment), target/credential/package readiness, and pipeline DAG stage prerequisites in one short transaction that writes a `queued` `DeploymentRecord` and a `WorkItemRecord`. The background `Worker` then invokes `DeploymentRunHandler.perform(...)`, which materializes the pinned `ConfigSnapshot` on disk, resolves external reusable actions, verifies package availability, and runs `ProcessRunner`:

```mermaid
sequenceDiagram
    autonumber
    participant Caller as DeployServer / API / MCP
    participant DepSvc as DeploymentService
    participant RelCfg as ReleaseConfiguration
    participant DB as MikroORM EntityManager (DeploymentRecord & WorkItemRecord)
    participant Worker as Background Worker (@quantgebra/workdog-runtime)
    participant Handler as DeploymentRunHandler
    participant ActRes as ActionResolver & PackageCatalog
    participant Runner as ProcessRunner (@quantgebra/workdog-runtime)

    Caller->>DepSvc: requestDeployment(entityManager, parameters)
    DepSvc->>DepSvc: verify RBAC, readiness (SSH/worker, secrets, repos) & pipeline stage DAG
    DepSvc->>RelCfg: deployProcessOf(entityManager, project, releaseRecord, shouldUseCurrentConfig)
    RelCfg-->>DepSvc: ResolvedProcess (pinned process, local actions, configHash)
    DepSvc->>DB: DeploymentRecord.create("queued") + WorkItemRecord.create("deployment.run", lockScopes)
    DepSvc-->>Caller: queued DeploymentRecord

    Worker->>Handler: perform(entityManager, workItem)
    Handler->>DepSvc: planRun(innerEm, deploymentId)
    DepSvc->>RelCfg: verify environmentHash unchanged & materialize snapshot folder on disk
    DepSvc-->>Handler: DeploymentRequest
    Handler->>DepSvc: launch(request)
    DepSvc->>ActRes: resolve external npm/Git actions & verify package versions exist
    DepSvc->>Runner: start(ProcessRunRequest with Release subject & YARDDOG_* env vars)
    Runner-->>DepSvc: ProcessRunResponse (live completion promise)
    Handler->>Handler: await completion (updates DeploymentRecord to "running" -> "success" / "failure")
```

## Key Subpaths

- `@quantgebra/yarddog-runtime/utils/DeployError.js` — `DeployError` and `DeployErrorCode` (`not_found`, `invalid_request`, `forbidden`, `conflict`, `refused`).
- `@quantgebra/yarddog-runtime/authorization/*` — `Permission` (`view`, `deploy`, `deploy-to`, `sync-config`, `admin`), `AuthorizationTarget`, `Grant`, and `Actor`.
- `@quantgebra/yarddog-runtime/records/*` — `ReleaseRecord`, `ReleasePackageRecord`, `DeploymentRecord`, `ConfigSnapshotRecord`, `ConfigBlobRecord`, and `RUNTIME_SCHEMAS`.
- `@quantgebra/yarddog-runtime/deploy/*` — `Release`, `ReleaseConfiguration`, `ReleaseService`, `DeploymentRequest`, `DeploymentService`, `DeploymentRunHandler`, `PackageCatalog`, `TargetReadiness`, `PackageRepositoryReadiness`, and `SecretReadiness`.

## Tests

`yarddog-runtime/tests/` contains behavior suites exercising release progression, snapshot persistence, pipeline DAG gates, SSH target execution, and background worker recovery against `tests/support/MemoryDatabase.ts` (SQLite in-memory or PostgreSQL via `TEST_DATABASE_URL`). Full end-to-end suites combining shipped plugins and HTTP endpoints live in `yarddog-server/tests/`.

## License

Apache-2.0 — see [`LICENSE`](../LICENSE).

# `@quantgebra/yarddog-server`

Self-hosted deployment automation and release progression server for [YardDog](https://github.com/quantgebra/yarddog): Express 5 HTTP daemon, server-rendered Mustache Web UI, JSON REST API, outbound `wd_…` worker hub, Streamable HTTP `/mcp` server, Agent Skills Discovery `0.2.0` endpoint, BarnOwl local/OIDC authentication & scoped RBAC, and `yarddog-auth` account-recovery CLI.

`@quantgebra/yarddog-server` builds on [`@quantgebra/yarddog-runtime`](../yarddog-runtime/README.md), [`@quantgebra/yarddog-config`](../yarddog-config/README.md), and [`@quantgebra/yarddog-skills`](../yarddog-skills/README.md), and discovers built-in plugins dynamically from [`@quantgebra/yarddog-plugins`](../yarddog-plugins/README.md) without importing plugin classes directly.

## Package Concept Map

`@quantgebra/yarddog-server` places its two executable entry points (`Main.ts` and `AuthToolMain.ts`) above eleven strictly downward layers (`permissions` &rarr; `credentials` &rarr; `ssh` &rarr; `configuration` &rarr; `workers` &rarr; `server` &rarr; `api` &rarr; `mcp` &rarr; `ui` &rarr; `pages` &rarr; `http`):

```mermaid
flowchart TD
    subgraph Entries["src/ — Executable Daemon & Auth Recovery Entry Points"]
        Main["Main.ts (yarddog-server daemon)"]
        AuthMain["AuthToolMain.ts (yarddog-auth CLI)"]
    end

    subgraph HttpLayer["http/ — Express App, Security Gates & Route Mounting"]
        HttpSrv["HttpServer & HttpServerConfig (CSP, LoginSessionGate, ApiKeyGate, workerApiRouter)"]
    end

    subgraph WebUi["pages/ & ui/ — Server-Rendered Mustache Views & View Helpers"]
        Pages["pages/*Page.ts & pages/auth/* (Board, Projects, Releases, Deployments, Workers, Admin, Auth)"]
        Ui["ui/ (PageResource, PageRenderer, PageFormat, Pagination, ReleaseProgress, RunViews)"]
    end

    subgraph ApiMcp["mcp/ & api/ — Streamable HTTP MCP, REST Resources & Webhooks"]
        Mcp["mcp/ (McpEndpoint & McpTools)"]
        Api["api/*Resource.ts, ApiResource, WellKnownSkillsEndpoint, SkillsArchive, ConfigSyncWaiter"]
    end

    subgraph CoreServer["server/ — Assembled Application & Database"]
        DepSrv["DeployServer, DeployServerConfig, Database, ServerVersion"]
    end

    subgraph DomainServices["workers/, configuration/, ssh/, credentials/, permissions/ — Admin & RBAC Services"]
        WkSvc["workers/WorkerTokenService (wd_... registration tokens)"]
        CfgSvc["configuration/ (ConfigRepositoryService, ConfigRepositoryChangeHandler, LiveConfiguration)"]
        SshSvc["ssh/SshService (managed Ed25519 keys & explicit known_hosts trust)"]
        CredSvc["credentials/CredentialService & CredentialError"]
        Perms["permissions/ (Permissions, RuleService, GeneratedRoles, GrantRuleRecord, PermissionRecord)"]
    end

    Main --> HttpSrv
    Main --> DepSrv
    AuthMain --> DepSrv
    AuthMain --> Perms

    HttpSrv --> Pages
    HttpSrv --> Ui
    HttpSrv --> Mcp
    HttpSrv --> Api
    HttpSrv --> DepSrv
    HttpSrv --> Perms

    Pages --> Ui
    Pages --> Api
    Pages --> DepSrv
    Pages --> WkSvc
    Pages --> CfgSvc
    Pages --> SshSvc
    Pages --> CredSvc
    Pages --> Perms

    Mcp --> Api
    Mcp --> DepSrv
    Api --> DepSrv
    Api --> WkSvc
    Api --> CfgSvc
    Api --> Perms

    DepSrv --> WkSvc
    DepSrv --> CfgSvc
    DepSrv --> SshSvc
    DepSrv --> CredSvc
    DepSrv --> Perms
```

## Core Lifecycles

### 1. Authenticated Browser, REST API & Streamable HTTP `/mcp` Request Dispatch

`HttpServer` forks a per-request MikroORM `EntityManager`, applies strict security headers (`Content-Security-Policy`, CSRF/Origin validation on browser mutations), authenticates browser requests through `LoginSessionGate` and `/api/*` + `/mcp` requests through `ApiKeyGate` (`Bearer yd_…`), resolves the caller's effective `Actor` grants via `Permissions`, and dispatches to `PageResource`, `ApiResource`, or `McpEndpoint`:

```mermaid
sequenceDiagram
    autonumber
    participant Client as Browser / CI Script / MCP Assistant
    participant Http as HttpServer
    participant Gate as LoginSessionGate or ApiKeyGate (@quantgebra/barnowl-http)
    participant Perms as Permissions (RoleService + RuleService + GeneratedRoles)
    participant Handler as PageResource / ApiResource / McpEndpoint
    participant Srv as DeployServer (ReleaseService, DeploymentService, PackageCatalog)

    Client->>Http: HTTPS request (session cookie or Authorization: Bearer yd_...)
    Http->>Gate: authenticate session cookie or yd_... API key hash
    Gate->>Perms: actorForLogin(...) or actorForApiKey(...)
    Perms-->>Gate: Actor (effective RBAC grants, capped by key ceiling)
    Gate-->>Http: authenticated request + forked EntityManager

    alt Web UI route (/board, /projects/:id, /deployments/:id, ...)
        Http->>Handler: PageResource router (render Mustache view via PageRenderer)
        Handler->>Srv: read domain records & configuration in transaction
        Handler-->>Client: 200 text/html
    else REST API route (/api/*) or MCP route (POST /mcp)
        Http->>Handler: ApiResource route or McpEndpoint JSON-RPC 2.0 dispatch (McpTools)
        Handler->>Srv: inspect inventory / logs or invoke ReleaseService / DeploymentService
        Handler-->>Client: JSON response (all secrets scrubbed by SecretMasker)
    end
```

### 2. Outbound Worker `wd_…` Step Lease & Sequenced Log Streaming

Targets configured with `"type": "worker"` require zero inbound firewall ports: a remote `@quantgebra/workdog-worker` daemon dials outbound HTTPS to `/api/worker/*` using a `wd_…` registration token minted by `WorkerTokenService`, long-polls `WorkerHub` for matching target step leases, streams sequenced stdout/stderr chunks through `SecretMasker`, and reports final `STEP_OUTPUT` / `STEP_SUMMARY` outcomes:

```mermaid
sequenceDiagram
    autonumber
    participant Admin as Administrator (/admin/worker-tokens)
    participant TokSvc as WorkerTokenService
    participant Daemon as Outbound Worker (@quantgebra/workdog-worker)
    participant Router as /api/worker/* Router (mounted by HttpServer)
    participant Hub as WorkerHub (@quantgebra/workdog-runtime)

    Admin->>TokSvc: issueToken(entityManager, actor, { name, targetName?, expiresInDays? })
    TokSvc-->>Admin: one-time wd_... registration token (SHA-256 hash stored)

    Daemon->>Router: POST /api/worker/lease (Authorization: Bearer wd_...)
    Router->>Hub: authenticate token & pollForLease({ target, freeSlotCount, hostInfo })
    Hub-->>Daemon: 200 WorkerStepLease (command, uploads, raw leaseToken)

    loop Step execution & heartbeats
        Daemon->>Router: POST /api/worker/steps/:stepRunId/logs (leaseToken, sequence, chunks)
        Router->>Hub: appendStepLogs(...) (mask secrets & flush to disk)
        Hub-->>Daemon: { isAccepted: true, nextSequence }
    end

    Daemon->>Router: POST /api/worker/steps/:stepRunId/complete (leaseToken, status, outputs, summary)
    Router->>Hub: completeStep(...)
    Hub-->>Daemon: 200 OK
```

### 3. Git Config Webhook & Coalesced Live Configuration Reload

When GitHub (or a CI workflow) posts to `POST /api/webhooks/config-repositories/:id`, `ConfigRepositoryWebhooksResource` verifies the repository's `whsec_…` HMAC-SHA256 signature (or `Bearer` secret) in constant time, queues or awaits a `config-repository.change` work item via `ConfigSyncWaiter`, fetches and validates the candidate commit through `ConfigRepositorySync`, swaps `LiveConfiguration` atomically, and refreshes `GeneratedRoles`:

```mermaid
sequenceDiagram
    autonumber
    participant Git as GitHub Webhook / sync-config Action
    participant Hook as ConfigRepositoryWebhooksResource
    participant Waiter as ConfigSyncWaiter & Background Worker
    participant Handler as ConfigRepositoryChangeHandler
    participant Sync as ConfigRepositorySync (@quantgebra/workdog-runtime)
    participant Live as LiveConfiguration & GeneratedRoles

    Git->>Hook: POST /api/webhooks/config-repositories/:id (X-Hub-Signature-256 or Bearer whsec_...)
    Hook->>Hook: constant-time HMAC / token check against ConfigRepositoryService
    Hook->>Waiter: enqueue or coalesce "config-repository.change" WorkItemRecord

    Waiter->>Handler: perform(entityManager, workItem)
    Handler->>Sync: read(repositoryRecord, allRepositories)
    Sync->>Live: loadAvailable(candidateRepositories, candidateOrigins)
    Live->>Live: Configuration.loadAvailable(...) -> swap active & broken registries
    Handler->>Live: GeneratedRoles.sync(...) (repository:*, project:*, environment:*)
    Waiter-->>Hook: sync outcome (commit SHA + any isolated config problems)
    Hook-->>Git: 200 JSON sync report
```

## Web UI

Every page is server-rendered with [Mustache](https://mustache.github.io) templates (`yarddog-server/ui/views/`) inside `layout.html` and progressively enhanced with static `/live.js` and `/style.css` (`script-src 'self'` CSP):

| Route | Purpose |
| :--- | :--- |
| `/board` | Streamlined Release board showing latest release, last successful deployment, latest activity, attention-first sorting, triage pills, and readiness banners |
| `/projects`, `/projects/{id}` | Projects inventory and per-project workspace (environment rollout cards, release progression table, external registry links `↗`, one-click `Deploy`) |
| `/deployments`, `/deployments/{id}` | Paginated deployment history and per-deployment diagnostics (`stdout`, `stderr`, `STEP_OUTPUT`, and masked `Command & environment` metadata) |
| `/releases`, `/releases/new`, `/releases/{id}` | Paginated release history, new release form, and immutable release snapshot / stage gate view |
| `/process-runs`, `/process-runs/{id}` | Paginated process run history and per-step target logs |
| `/package-repositories`, `/package-repositories/{id}` | Configured OCI, Maven, NuGet, and directory artifact sources and live version listings |
| `/pipelines`, `/environments`, `/targets`, `/processes`, `/config` | Server-rendered pipeline stage DAGs, environments, SSH & worker targets, processes, and Git/directory config repositories |
| `/workers`, `/workers/install`, `/admin/worker-tokens` | Connected outbound pull workers, version-drift alerts, SHA-256-verified server-direct `workdog.mjs` bootstrap snippets, and `wd_…` worker registration token management |
| `/llm-tools`, `/account`, `/account/keys` | Agent Skills + `/mcp` client setup snippets, password management, and personal/service-account `yd_…` API keys |
| `/admin/auth`, `/admin/roles`, `/admin/users`, `/admin/ssh`, `/admin/credentials` | Local & OIDC authentication providers, RBAC grant rules & SSO group mappings, user invites, Ed25519 SSH keys & `known_hosts` trust, and encrypted/owner-only credentials |

## Authentication, API Keys, Worker Tokens & Scoped RBAC

- **Local accounts & OIDC + PKCE:** Administrators configure local Argon2id login and/or multiple OIDC providers (Authentik, Keycloak, Entra ID, Auth0, Google) on `/admin/auth`. On first boot with an empty database, YardDog creates `admin` in `administrators` and logs a one-time password-setup invite path (`yarddog-auth reset-link <user>` provides CLI account recovery). See [`docs/authentik-oidc.md`](../docs/authentik-oidc.md) for Authentik setup.
- **API keys (`yd_…`):** Minted on `/account/keys` for personal users or headless service accounts, with optional expiration and optional permission ceilings (for example, `view`-only keys for read-only MCP diagnostics). Accepted on `/api/*` and `/mcp`.
- **Worker registration tokens (`wd_…`):** Minted on `/admin/worker-tokens` (pinned 1:1 to a single worker target or scoped to allowed target tags) and accepted exclusively on `/api/worker/*` (including `GET /api/worker/bundle/workdog.mjs` for zero-registry host bootstrap) so worker hosts never hold general `/api` or RBAC credentials.
- **Permissions:**
  - `view` — read projects, releases, deployments, pipelines, targets, workers, and secret-masked step logs.
  - `deploy` — register releases and request deployments for a project (scoped globally, per config repository, or per project).
  - `deploy-to` — deploy into an environment (scoped globally, per config repository, or per environment; deploying requires both `deploy` and `deploy-to`).
  - `sync-config` — trigger synchronous config repository reloads (scoped globally or per config repository).
  - `admin` — full administrative control over authentication, roles, users, SSH keys, worker tokens, credentials, and config repositories.

## Daemon & Environment Variables

```bash
pnpm run daemon
```

| Variable | Default | Meaning |
| :--- | :--- | :--- |
| `YARDDOG_HOST` | `127.0.0.1` | Bind address (`0.0.0.0` inside Docker) |
| `YARDDOG_PORT` | `8420` | TCP listen port (`0` selects an ephemeral port) |
| `YARDDOG_PUBLIC_URL` | *(unset)* | Optional canonical external HTTP(S) URL shown in worker and MCP setup commands |
| `YARDDOG_TRUST_PROXY` | `false` | Express `trust proxy` setting (`1`, `loopback`, CIDR, or `true`) behind TLS reverse proxies |
| `YARDDOG_ALLOW_INSECURE_HTTP` | `false` | Set `true` only for local plain-HTTP evaluation without HTTPS so session cookies omit `Secure` |
| `YARDDOG_DATA` | `yarddog-data` | Persistent data folder (`yarddog.sqlite`, `config-snapshots/`, `logs/`, `ssh/`, `git/`, `credentials/`, `action-cache/`) |
| `DATABASE_URL` / `YARDDOG_DATABASE_URL` | *(unset &rarr; SQLite)* | Optional `postgres://` or `postgresql://` connection URL (`YARDDOG_DATABASE_URL` takes precedence) |

## Agent Skills & Streamable HTTP MCP (`/mcp`)

- **Agent Skills Discovery `0.2.0`:** Publicly served at `GET /.well-known/agent-skills/index.json` (and `/.well-known/skills/index.json`) so `npx skills add https://yarddog.example.com -g` installs the exact `yarddog-config` and `yarddog-server` skills shipped with the running server.
- **Stateless Streamable HTTP MCP:** Mounted at `POST /mcp` (and `POST /api/mcp`), authenticated by `Authorization: Bearer yd_…` API keys and enforcing the key owner's exact RBAC grants across read tools and `create_release`, `deploy_release`, and `sync_config_repository`.

## License

Apache-2.0 — see [`LICENSE`](../LICENSE).

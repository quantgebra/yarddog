<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/images/yarddog-wordmark-dark.svg">
    <img src="./docs/images/yarddog-wordmark-light.svg" alt="YardDog" width="280">
  </picture>
</p>

<h3 align="center">Self-hosted release progression and deployment automation server for SSH hosts, outbound workers, and Docker Compose infrastructure</h3>

<p align="center">
  Immutable Release Snapshots · DAG Pipeline Promotion · OpenSSH &amp; Outbound Workers · OIDC &amp; Scoped RBAC · Streamable HTTP MCP
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@quantgebra/yarddog-server">
    <img src="https://img.shields.io/npm/v/@quantgebra/yarddog-server?label=npm&logo=npm&logoColor=white" alt="npm version">
  </a>
  <a href="https://github.com/quantgebra/yarddog/actions/workflows/ci.yaml">
    <img src="https://img.shields.io/github/actions/workflow/status/quantgebra/yarddog/ci.yaml?branch=main&label=CI&logo=githubactions&logoColor=white" alt="CI Status">
  </a>
  <a href="./LICENSE">
    <img src="https://img.shields.io/badge/license-Apache--2.0-blue?logo=apache&logoColor=white" alt="Apache-2.0 License">
  </a>
  <img src="https://img.shields.io/badge/TypeScript-6.x-3178C6?logo=typescript&logoColor=white" alt="TypeScript 6.x">
  <img src="https://img.shields.io/badge/Node.js-22.13%2B-5FA04E?logo=nodedotjs&logoColor=white" alt="Node.js 22.13+">
  <img src="https://img.shields.io/badge/HTTP-Express%205-000000?logo=express&logoColor=white" alt="Express 5">
  <img src="https://img.shields.io/badge/database-SQLite%20%7C%20PostgreSQL-4169E1?logo=postgresql&logoColor=white" alt="SQLite or PostgreSQL">
  <img src="https://img.shields.io/badge/AI-MCP%20%2B%20Skills-7C3AED" alt="MCP and Agent Skills">
  <img src="https://img.shields.io/badge/self--hosted-Docker-2496ED?logo=docker&logoColor=white" alt="Self-hosted Docker">
</p>

<p align="center">
  <a href="#about-yarddog"><strong>About YardDog</strong></a>
  ·
  <a href="#who-yarddog-is-for"><strong>Who YardDog is for</strong></a>
  ·
  <a href="#why-yarddog"><strong>Why YardDog</strong></a>
  ·
  <a href="#concepts"><strong>Concepts</strong></a>
  ·
  <a href="#features"><strong>Features</strong></a>
  ·
  <a href="#view-more-screenshots"><strong>View more screenshots</strong></a>
  ·
  <a href="#ai-and-mcp-integration"><strong>AI and MCP integration</strong></a>
  ·
  <a href="#quick-start"><strong>Quick Start</strong></a>
  ·
  <a href="#configuration"><strong>Configuration</strong></a>
  ·
  <a href="#repository-structure"><strong>Repository Structure</strong></a>
  ·
  <a href="#technology-stack"><strong>Technology Stack</strong></a>
  ·
  <a href="#local-development"><strong>Local Development</strong></a>
  ·
  <a href="#building-docker-images"><strong>Building Docker Images</strong></a>
  ·
  <a href="#versioning"><strong>Versioning</strong></a>
  ·
  <a href="#project-status"><strong>Project Status</strong></a>
  ·
  <a href="#roadmap"><strong>Roadmap</strong></a>
  ·
  <a href="#contributing"><strong>Contributing</strong></a>
  ·
  <a href="#licensing"><strong>Licensing</strong></a>
  ·
  <a href="#security"><strong>Security</strong></a>
  ·
  <a href="#links"><strong>Links</strong></a>
</p>

<p align="center">
  <img src="./docs/images/release-board-overview.png" alt="YardDog — Release board rollout status across projects and environments" width="1440" style="max-width: 100%;">
</p>

<p align="center">
  YardDog turns declarative Git-backed JSON definitions into immutable, digest-pinned release snapshots and promotes them across ordered environment pipelines over agentless OpenSSH or outbound pull workers. Every release, configuration snapshot, step command, masked environment variable, and terminal output stream is recorded in a single lightweight TypeScript server backed by SQLite or PostgreSQL, with no Kubernetes control plane, external message broker, or Vault cluster.
</p>

---

## About YardDog

YardDog gives engineering teams structured release snapshots, multi-stage environment promotion, and auditable deployment logs for Linux servers, private subnets, and Docker Compose stacks — without adopting Kubernetes control planes, in-cluster CRD operators, external message brokers, HashiCorp Vault/Consul clusters, or mandatory target-side agents.

YardDog cleanly separates control-plane state from target machines and workstations:

- **On the YardDog server:** A single unprivileged Node.js process (`yarddog-server`) stores release records, content-addressed configuration snapshots, deployment logs, generated SSH keys, explicit `known_hosts` fingerprints, worker registration tokens, owner-only package & environment credentials, cached reusable actions, and RBAC rules inside one `/data` directory (SQLite by default, or PostgreSQL via `DATABASE_URL`).
- **On target hosts:** Use **agentless OpenSSH targets** (`"type": "ssh"` — nothing installed beyond `sshd` and your runtime such as `docker compose` or `bash`) or **outbound worker targets** (`"type": "worker"` — lightweight WorkDog agents bootstrapped directly from `GET /api/worker/bundle/workdog.mjs` with SHA-256 verification and `wd_…` tokens, dialing outbound HTTPS from private NATs or firewalled subnets with zero inbound ports or external registry credentials).
- **On developer workstations and CI runners:** The zero-database `@quantgebra/yarddog-config-tool` CLI validates configuration repositories offline before commit, composite GitHub Actions register releases and trigger Git config syncs, and AI coding assistants connect directly to `/mcp` and `/.well-known/agent-skills/index.json`.

Your servers. Immutable releases. Agentless SSH or outbound workers.

---

## Who YardDog is for

- **Teams deploying Docker Compose and Linux services** across VMs, bare-metal machines, and private clouds who want structured release progression without running Kubernetes.
- **Platform and DevOps engineers** replacing fragile CI-only SSH push scripts with auditable release snapshots, DAG promotion gates (`staging` &rarr; `production`), one-click rollbacks, and per-environment RBAC.
- **Hybrid and firewalled topologies** combining direct SSH hosts on local networks with outbound pull workers behind NATs or isolated VPCs.
- **Self-hosted polyglot shops** shipping OCI container images alongside Maven or NuGet archives from registries such as GHCR, PackRat, Maven Central, and NuGet.org.
- **AI-assisted engineering workflows** where coding agents inspect deployment failures, masked step commands, and configuration schemas safely through permission-scoped MCP tools.

**Design sweet spot:** Dozens of services and environments deployed across SSH-reachable or worker-connected hosts where operational simplicity (one server container, one `/data` volume) matters more than elastic thousand-node cluster scheduling.

---

## Why YardDog

- **Immutable release snapshots, not mutable branch pushes:** Creating a release captures exact package versions, optional `sha256:…` OCI manifest digests, and the SHA-256 content-addressed snapshot of the project's process, local actions, and script files at that moment — so promoting or rolling back weeks later runs the exact logic that was tested.
- **Explicit host trust and secret isolation:** SSH host keys are verified against YardDog's managed `known_hosts` store (`StrictHostKeyChecking=yes`, never TOFU), worker targets authenticate with scoped `wd_…` tokens, secrets live on the server rather than in Git, and every secret value is automatically scrubbed (`***`) from stdout, stderr, step outputs, and recorded command metadata.
- **Graceful partial configuration loading:** A broken JSON file or renamed entity disables only the affected project or target in the UI while healthy projects continue releasing and deploying uninterrupted.

| Approach | Correctness &amp; operational gaps | Performance vs. YardDog |
| :--- | :--- | :--- |
| **Ad-hoc CI SSH scripts** (`appleboy/ssh-action`, shell scripts) | No release history, no promotion gates between staging and production, mutable scripts coupled to `HEAD`, and rollbacks require re-running old CI pipelines that may rebuild different artifacts. | Re-runs full CI workflows (`1–5 min` runner spin-up) just to promote or roll back; YardDog promotes an existing release snapshot immediately in seconds. |
| **Kubernetes GitOps** (Argo CD, Flux) | Requires a Kubernetes cluster, CRD controllers, and containerizing every workload into Pods/Helm charts — heavy operational overhead for straightforward VM and Docker Compose fleets. | Continuous cluster reconciliation loops and multi-GB control-plane RAM vs. YardDog's single ~100 MB Node + SQLite process that wakes only on release/deploy events. |
| **Ansible / AWX** | Mutable playbook inventory model rather than immutable versioned release entities; AWX requires PostgreSQL, Redis, receptor mesh, and task runner containers. | Python module bootstrapping over SSH adds multiple round-trips per task (`O(steps × hosts)` module wrappers); YardDog copies confined step files once and executes one SSH session (or worker lease) per step. |
| **Enterprise CD platforms** (Octopus Deploy, Spinnaker) | Proprietary licensing or heavyweight multi-service JVM/microservice topologies plus mandatory tentacles on every target host (no agentless SSH option). | Heavy JVM/tentacle memory footprint on both server and targets vs. optional zero-agent SSH and sub-10 ms local SQLite release board queries. |

### Why YardDog is fast

- **Zero-build server-rendered UI:** Pages render directly from pre-indexed SQLite/PostgreSQL queries and Mustache templates with progressive enhancement (`live.js`) — no multi-megabyte SPA bundle downloads or client waterfall fetches.
- **Fast release registration (`O(1)` metadata snapshot):** Release creation hashes only the project's referenced config, action, and script blobs (deduplicated in content-addressed storage) and optionally resolves OCI `Docker-Content-Digest` via a single `HEAD` request — never downloading multi-hundred-megabyte artifacts onto the control plane during release creation.
- **Per-target scoped mutexes:** Independent environments and targets deploy concurrently while conflicting runs against the same target queue deterministically in fixed lock order without deadlocks.

YardDog trades dynamic thousand-node cluster orchestration for deterministic, single-server operational clarity that one engineer can deploy, back up, and upgrade in minutes.

### What YardDog is not

- **Not a CI build farm:** Build and test your code in GitHub Actions (or any CI system), publish artifacts to your OCI/Maven/NuGet registry, and hand the resulting version and digest to YardDog to release and deploy.
- **Not a container scheduler or service mesh:** YardDog orchestrates deployments onto your hosts (for example via `docker compose up -d`); it does not schedule Pods, manage overlay networks, or route ingress traffic.
- **Not a cron / batch data pipeline runner:** YardDog models software *projects*, *releases*, and *environment promotions*, not recurring ETL batch schedules.

---

## Concepts

| Concept | What it is |
| :--- | :--- |
| **Config repository** | A Git repository (synced via webhook or polling) or mounted directory containing declarative `*.<kind>.json` files, reusable actions, and confined step scripts. |
| **Target** (`*.target.json`) | A deployment destination — either `"type": "ssh"` (agentless `user@host:port` over OpenSSH) or `"type": "worker"` (an outbound `@quantgebra/workdog-worker` connected via `wd_…` token) — with remote `workDirectory`, capability `tags`, and target variables/secrets. |
| **Package repository** (`*.package-repository.json`) | An artifact source (`oci`, `maven`, `nuget`, or `directory`) from which YardDog lists available package versions, resolves manifest digests, and links out to external registry UIs (PackRat, GHCR, Maven Central, NuGet.org). |
| **Action &amp; Action repository** (`*.action.json`, `*.action-repository.json`) | Typed, parameterized reusable step bundles loaded either locally from the config repository (and pinned in release snapshots) or from external `npm` (including PackRat), `git`, or `directory` action repositories. |
| **Process &amp; Step** (`*.process.json`) | An ordered list of steps (`script`, polyglot `run`, reusable `action`, `http`, `oci-compose`, `maven-get-repo-artifacts`, `nuget-get-repo-artifacts`, `directory-get-package`) selecting targets via tag filters (`allOf`, `anyOf`, `noneOf`) and passing `STEP_OUTPUT` values downstream. |
| **Environment** (`*.environment.json`) | A deployment destination (such as `Stage.Cluster` or `Prod.Cluster`) grouping one or more targets with environment-level variables and `{ "secret": "<name>" }` references. |
| **Pipeline** (`*.pipeline.json`) | A directed acyclic graph of stage names (`after` dependencies) defining the required promotion order before a release reaches downstream stages. |
| **Project** (`*.project.json`) | Binds named package aliases, a deployment process, and a pipeline whose stages map to concrete environments. |
| **Release** | An immutable record pinning a version label, exact package versions (and optional `sha256:…` OCI digests), and the content-addressed snapshot of the project's configuration, local actions, and scripts. |
| **Deployment** | One execution of a release's captured deployment process against an environment's targets, recording per-step status, outputs, masked `Command & environment` metadata, stdout, and stderr. |
| **Credential** | A server-held secret stored outside Git under `/data/credentials` — either a `login` (`userName` + `password`/token for package/action repositories) or a secret `value` injected into target, environment, or step inputs. |

---

## Features

### Release &amp; Pipeline Engine
- **Content-addressed config snapshots:** Captures every `*.project.json`, `*.process.json`, local `*.action.json`, and step script file at release creation time; explicitly warns and requires a reason if an operator overrides a deployment to use current unpinned config files.
- **OCI digest pinning:** Resolves and pins immutable `sha256:…` manifest digests alongside human-readable image tags so `docker compose` pulls the exact image bytes tested in CI.
- **DAG promotion gates with audited overrides:** Enforces `after` stage prerequisites automatically while allowing authorized operators to perform out-of-order emergency rollouts when an explicit audit reason is supplied.

### Dual Target Execution, Polyglot Steps &amp; Reusable Actions
- **Agentless OpenSSH &amp; outbound pull workers:** Mix push-over-SSH Linux targets (`"type": "ssh"` with managed Ed25519 keys and verified `known_hosts`) with pull-based `"type": "worker"` targets (`wd_…` registration tokens on `/admin/worker-tokens`, zero-registry SHA-256-verified `workdog.mjs` bundle bootstrap on `/workers/install`, and live worker presence + version-drift alerts on `/workers` and `/board`) in the same YardDog server.
- **Polyglot steps, HTTP webhooks &amp; `STEP_OUTPUT`:** Run `bash`, `pwsh`, `python`, `uv`, `node`, or direct `exec` commands (`RunStepPlugin`), invoke outbound HTTP(S) webhooks or health checks (`HttpStepPlugin`), and pass structured `STEP_OUTPUT` variables and `STEP_SUMMARY` blocks between steps.
- **Reusable typed actions:** Package multi-file deployment logic as parameterized `*.action.json` definitions distributed internally via Git, npm, or PackRat (`ActionStepPlugin`).
- **Full `Command & environment` capture:** Every executed step records its target destination, working directory, copy-ready shell invocation, sorted environment variable table (with secrets masked as `***` and badged `secret`), and uploaded script previews alongside `stdout` and `stderr`.

### Git-Native Configuration &amp; Offline CLI Tooling
- **Strict Zod schemas &amp; cross-file validation:** Validates every entity file, action input contract, tag filter, script path confinement (rejecting symlinks and `..` traversal outside the repo), and cross-reference.
- **Graceful broken-config isolation:** Invalid or colliding config files appear in a disabled `config error` state in the Web UI without taking down healthy projects or erasing historical deployment names.
- **`yarddog-config` CLI:** Offline commands to `assign-ids`, `validate`, `regenerate-id`, and `rename` targets, environments, pipelines, processes, actions, action repositories, package repositories, or projects across every referencing JSON file.
- **Coalesced webhook &amp; polling sync:** `POST /api/webhooks/config-repositories/:id` verifies GitHub `X-Hub-Signature-256` (`whsec_…`) or `Authorization: Bearer` secrets in constant time and coalesces burst pushes into clean background reloads.

### Identity, SSO &amp; Fine-Grained RBAC
- **Powered by [BarnOwl](https://github.com/quantgebra/barnowl-ts):** Local Argon2id accounts with one-time invite links, multiple OIDC + PKCE providers (Authentik, Keycloak, Microsoft Entra ID, Auth0, custom), and automatic OIDC group-to-role mapping.
- **Scoped permissions:** `view`, `deploy` (make releases &amp; deploy a project), `deploy-to` (deploy into an environment), `sync-config`, and `admin` — scoped globally, per config repository, per project, or per environment.
- **Personal &amp; service-account API keys (`yd_…`):** Create read-only (`view`-capped) or role-scoped bearer keys with optional expiration for CI pipelines and MCP assistants.

### Operational Web UI, REST API &amp; GitHub Actions
- **Streamlined Release board (`/board`) &amp; Project workspace (`/projects/:id`):** At-a-glance rollout table (`Project`, `Latest release`, `Last successful deployment`, `Latest activity`) with attention-first sorting, triage filter pills (`Behind latest`, `Failed or running`, `Up to date`), instant search, and an exception-only system readiness strip — paired with per-project workspaces for release progression, one-click `Deploy` actions, and external registry deep links (`↗`) to PackRat, GHCR, Maven Central, and NuGet.org.
- **Paginated operational history:** Server-side pagination and project-scoped filtering across Deployments (`/deployments`), Releases (`/releases`), and Process runs (`/process-runs`).
- **Complete JSON REST API (`/api/*`):** Query inventory, register releases, trigger deployments, manage worker registration tokens, inspect step logs/execution metadata, and sync config repositories programmatically.
- **Composite GitHub Actions:** Drop-in `.github/actions/create-release` and `.github/actions/sync-config` actions for CI/CD workflows.

---

## View more screenshots

Explore the full high-DPI product walkthrough in [docs/screenshots.md](docs/screenshots.md):

- [Release board rollout overview](docs/screenshots.md#release-board) — latest releases, last successful deployment per environment, latest activity, attention-first sorting, and triage filter pills.
- [Project deployment state and release progression](docs/screenshots.md#project-overview) — per-environment deployment state, release pipeline progress, next-stage `Deploy` actions, and external registry deep links (`↗`).
- [Deployment execution and secret-masked step diagnostics](docs/screenshots.md#deployment-execution) — live remote SSH `stdout` alongside the `Command & environment` tab with `***`-masked secrets and `YARDDOG_*` release variables.
- [Immutable release snapshot and stage promotion gates](docs/screenshots.md#release-snapshot) — ordered stage gates, `sha256:…` OCI manifest digests, and captured configuration snapshots.
- [Declarative pipeline stage DAGs](docs/screenshots.md#pipelines-dag) — server-rendered SVG graphs for linear and branching canary promotion pipelines.
- [Managed SSH keys and explicit host fingerprint trust](docs/screenshots.md#ssh-trust) — Ed25519 key management and verified `known_hosts` target fingerprints.
- [Scoped RBAC roles and OIDC group mappings](docs/screenshots.md#rbac-roles) — custom and auto-generated roles, environment-scoped permissions, and SSO group mappings.
- [Built-in Agent Skills discovery and Streamable HTTP MCP server](docs/screenshots.md#ai-mcp-tools) — `/.well-known/agent-skills/index.json` (`npx skills add`) and `/mcp` client setup.

---

## AI and MCP integration

Every YardDog server hosts a stateless **Streamable HTTP** Model Context Protocol endpoint at `/mcp` alongside an **Agent Skills Discovery `0.2.0`** index at `/.well-known/agent-skills/index.json` (and `/.well-known/skills/index.json`).

All MCP tool calls enforce the exact RBAC permissions of the authenticating `yd_…` API key:
- **Read-only tools (`view` permission):** Inspect projects, pipelines, environments, targets, connected workers, package versions, releases, deployments, process runs, and secret-masked step stdout/stderr/command metadata.
- **Write tools:** `create_release` (`deploy` on project), `deploy_release` (`deploy` on project + `deploy-to` on environment), and `sync_config_repository` (`sync-config` on config repository). Use a `view`-ceiling API key whenever you want an AI assistant to diagnose deployments strictly read-only.

### Connecting an MCP client

Create a `yd_…` API key on **`/account/keys`** in the YardDog UI (open **`/llm-tools`** on your running server for pre-filled snippets matching your server's URL), then add YardDog to your MCP client configuration (`.mcp.json`, `~/.claude.json`, or `~/.gemini/config/mcp_config.json`):

```json
{
  "mcpServers": {
    "yarddog": {
      "type": "http",
      "url": "https://yarddog.example.com/mcp",
      "headers": {
        "Authorization": "Bearer yd_your_api_key_here"
      }
    }
  }
}
```

Or register it with Claude Code in one command using an owner-only `~/.config/yarddog/credentials.env` file:

```bash
mkdir -p ~/.config/yarddog && chmod 700 ~/.config/yarddog
printf 'YARDDOG_API_KEY=yd_your_api_key_here\n' > ~/.config/yarddog/credentials.env
chmod 600 ~/.config/yarddog/credentials.env

(
  . ~/.config/yarddog/credentials.env
  claude mcp add --transport http yarddog https://yarddog.example.com/mcp \
    --header "Authorization: Bearer ${YARDDOG_API_KEY}"
)
```

| Header / Variable | Required | Description |
| :--- | :--- | :--- |
| `Authorization: Bearer yd_…` | Yes (when auth enabled) | Personal or service-account API key minted on `/account/keys`. |
| `YARDDOG_API_KEY` | Recommended | Environment variable referenced by CLI helpers and clients supporting `bearerTokenEnvVar` (such as Kimi Code). |

### Installing bundled agent skills

YardDog ships two official agent skills (`yarddog-config` for authoring/validating config repositories and `yarddog-server` for operating/automating the server). Install them directly from your running YardDog server so the schemas match its exact version:

```bash
# Discover, verify SHA-256 digests, and install globally for your detected coding agents:
npx skills add https://yarddog.example.com -g

# Or install into the current repository (pins digests in skills-lock.json):
npx skills add https://yarddog.example.com

# Refresh installed skills after upgrading YardDog:
npx skills update -g
```

You can also install the published skills offline from npm without a running server:

```bash
npx @quantgebra/yarddog-skills install
```

---

## Quick Start

### 1. Start the YardDog server with Docker Compose

```bash
git clone https://github.com/quantgebra/yarddog.git
cd yarddog/docker

# On Linux, create the persistent data directory owned by default UID:GID 10001:10001:
sudo install -d -o 10001 -g 10001 -m 750 data

YARDDOG_IMAGE=ghcr.io/quantgebra/yarddog-server:latest docker compose pull
YARDDOG_IMAGE=ghcr.io/quantgebra/yarddog-server:latest docker compose up -d
```

> **First-administrator bootstrap:** On initial startup with an empty database, YardDog creates the `admin` account and prints a one-time invitation path in `docker compose logs yarddog`. Open that link in your browser to set the administrator password. (For local plain-HTTP evaluation without a TLS reverse proxy, add `YARDDOG_ALLOW_INSECURE_HTTP=true` to `docker/.env` before starting.)

### 2. Author and validate a deployment configuration repository

Create a Git repository containing your targets, package repository, environment, pipeline, process, and project definitions, then assign stable UUIDs and validate offline with `@quantgebra/yarddog-config-tool`:

```bash
npx @quantgebra/yarddog-config-tool assign-ids ./deploy-config
npx @quantgebra/yarddog-config-tool validate ./deploy-config
```

### 3. Connect configuration, target trust, and credentials

1. Log in to the YardDog Web UI (`http://localhost:8420` or your HTTPS reverse-proxy URL).
2. For `"type": "ssh"` targets, open **SSH** (`/admin/ssh`) to generate an Ed25519 key (add its public key to `authorized_keys` on target hosts) and scan/trust each target host's fingerprint. For `"type": "worker"` targets, open **Worker tokens** (`/admin/worker-tokens`) to issue a `wd_…` registration token and **Install worker** (`/workers/install`) to pull the SHA-256-verified `workdog.mjs` bundle directly from `/api/worker/bundle/workdog.mjs`.
3. Open **Credentials** (`/admin/credentials`) to add any referenced package-repository logins or environment secrets.
4. Open **Config repositories** (`/config`) and add your Git configuration repository (copying the generated webhook URL and `whsec_…` secret into your Git hosting webhook settings).

### 4. Register a release and deploy from CI (or the Web UI)

Create a service account and `yd_…` API key on **API keys** (`/account/keys`), then register digest-pinned releases and optionally trigger immediate deployment from GitHub Actions:

```yaml
- name: Register release in YardDog
  uses: quantgebra/yarddog/.github/actions/create-release@main
  with:
    yarddog-url: ${{ secrets.YARDDOG_URL }}
    api-key: ${{ secrets.YARDDOG_API_KEY }}
    project: Billing API
    packages: app=${{ steps.meta.outputs.version }}
    digests: app=${{ steps.build.outputs.digest }}
    deploy-to: Stage.Cluster
```

Open **Release board** (`/board`) to inspect rollout state across projects and promote verified releases to production.

---

## Configuration

### Server configuration

`yarddog-server` reads operational settings from environment variables (or `docker/.env` when using Docker Compose) and stores all dynamic configuration (config repositories, OIDC providers, RBAC rules, worker tokens, SSH keys, and credentials) inside `YARDDOG_DATA`.

Minimal `docker/.env` example behind an HTTPS reverse proxy:

```dotenv
YARDDOG_IMAGE=ghcr.io/quantgebra/yarddog-server:latest
YARDDOG_HOST_PORT=8420
YARDDOG_UID=10001
YARDDOG_GID=10001
YARDDOG_TRUST_PROXY=1
YARDDOG_PUBLIC_URL=https://yarddog.example.com
# Optional: use PostgreSQL instead of /data/yarddog.sqlite
# DATABASE_URL=postgresql://yarddog:secret@postgres.example.com:5432/yarddog
```

| Variable | Required | Description |
| :--- | :--- | :--- |
| `YARDDOG_DATA` | No | Root directory for all persistent server state (`yarddog.sqlite`, `config-snapshots/`, `logs/`, `ssh/`, `git/`, `credentials/`, `action-cache/`). Defaults to `./yarddog-data` (`/data` in Docker). |
| `DATABASE_URL` / `YARDDOG_DATABASE_URL` | No | Optional `postgres://` or `postgresql://` connection URL (`YARDDOG_DATABASE_URL` takes precedence when both are set). When unset, YardDog uses SQLite at `<YARDDOG_DATA>/yarddog.sqlite`. |
| `YARDDOG_HOST` | No | Bind address for the HTTP server. Defaults to `127.0.0.1` (`0.0.0.0` inside the Docker image). |
| `YARDDOG_PORT` | No | TCP port for the HTTP server (`0`–`65535`). Defaults to `8420`. |
| `YARDDOG_PUBLIC_URL` | No | Optional canonical external HTTP(S) URL (without embedded credentials) shown in outbound worker installation commands. |
| `YARDDOG_TRUST_PROXY` | No | Express reverse-proxy trust setting for `X-Forwarded-For` / `X-Forwarded-Proto` (`false` by default; set `"1"`, `"loopback"`, or proxy CIDR ranges behind Nginx/Caddy/Traefik). |
| `YARDDOG_ALLOW_INSECURE_HTTP` | No | Set `"true"` only for local plain-HTTP evaluation so session cookies omit the `Secure` attribute. Defaults to `false`. |
| `YARDDOG_UID` / `YARDDOG_GID` | No (Docker) | Host `UID` and `GID` used by `docker/compose.yaml` to run the unprivileged container (defaults to `10001` / `10001`). |
| `YARDDOG_HOST_PORT` | No (Docker) | Host loopback port published by `docker/compose.yaml` (`127.0.0.1:${YARDDOG_HOST_PORT}:8420`, defaults to `8420`). |

### Client configuration

CLI tools (`yarddog-config`, `yarddog-skills`), outbound workers, MCP clients, and CI actions run independently of the server database:

| Variable / File | Component | Description |
| :--- | :--- | :--- |
| `~/.config/yarddog/credentials.env` | Workstation CLI &amp; MCP | Conventional `0600` file holding `YARDDOG_API_KEY=yd_…` so commands never expose tokens in shell history. |
| `wd_…` registration token | Outbound worker (`workdog.mjs` / `@quantgebra/workdog-worker`) | Scoped registration token minted on `/admin/worker-tokens` allowing a `"type": "worker"` target to bootstrap `/api/worker/bundle/workdog.mjs`, poll leases, and stream step logs over HTTPS. |
| `yarddog-url` / `api-key` | `.github/actions/create-release` | Base server URL (`https://yarddog.example.com`) and `yd_…` API key with `deploy` (and `deploy-to` when auto-deploying). |
| `yarddog-url` / `repository` / `webhook-secret` | `.github/actions/sync-config` | Triggers a synchronous Git config reload using either the repository's `whsec_…` webhook secret or an `api-key` with `sync-config`. |

---

## Repository Structure

```text
yarddog/
├── yarddog-config/         # Layered config model (loading, packages, environments, pipelines, projects)
├── yarddog-plugins/        # Built-in OCI, Maven, NuGet & directory plugins + target scripts (`scripts/*.sh`)
├── yarddog-config-tool/    # Offline CLI (`yarddog-config`) to validate configs, assign UUIDs, and rename entities
├── yarddog-runtime/        # Release snapshots, deployment progression, RBAC vocabulary, MikroORM records
├── yarddog-skills/         # Official LLM agent skills (`yarddog-config`, `yarddog-server`) and installer CLI
├── yarddog-server/         # Layered Express HTTP server, Web UI, REST API, worker hub, `/mcp`, and `yarddog-auth`
├── tools/                  # Architectural downward-layer, DAG, barrel, and subfolder verifier (`check:layers`)
├── docker/                 # Hardened non-root Dockerfile (`libnss-wrapper`), entrypoint, healthcheck, compose.yaml
├── scripts/                # Dist ESM relative-import rewriter for workspace package builds
├── docs/                   # Release management architecture, OIDC setup guide, and documentation screenshots
└── .github/
    ├── actions/            # Composite GitHub Actions (`create-release` and `sync-config`)
    └── workflows/          # Automated SQLite + PostgreSQL 16 verification, npm provenance, and GHCR builds
```

### Main packages

All six workspace packages are published to [npmjs.org](https://www.npmjs.com/) under `@quantgebra/*` with strictly downward internal concept layers and one-way package dependencies enforced in CI by [`tools/check-layers.ts`](./tools/check-layers.ts) (`pnpm run check:layers`) and [`.dependency-cruiser.cjs`](./.dependency-cruiser.cjs):

| Directory | Published Package | CLI Binaries | Purpose |
| :--- | :--- | :--- | :--- |
| [`yarddog-config/`](./yarddog-config/README.md) | `@quantgebra/yarddog-config` | — | Declarative deployment configuration model, Zod v4 schemas, broken-file isolation, and plugin contracts. |
| [`yarddog-plugins/`](./yarddog-plugins/README.md) | `@quantgebra/yarddog-plugins` | — | Built-in package repository (`oci`, `maven`, `nuget`, `directory`) and deployment step plugins. |
| [`yarddog-config-tool/`](./yarddog-config-tool/README.md) | `@quantgebra/yarddog-config-tool` | `yarddog-config` | Standalone CLI for validating config directories, assigning/regenerating UUIDs, and safe entity renames. |
| [`yarddog-runtime/`](./yarddog-runtime/README.md) | `@quantgebra/yarddog-runtime` | — | Release snapshotter, deployment progression service, package catalog, and SQLite/PostgreSQL records. |
| [`yarddog-skills/`](./yarddog-skills/README.md) | `@quantgebra/yarddog-skills` | `yarddog-skills` | Version-matched `SKILL.md` runbooks and reference guides plus an offline installer CLI. |
| [`yarddog-server/`](./yarddog-server/README.md) | `@quantgebra/yarddog-server` | `yarddog-server`, `yarddog-auth` | HTTP server, Web UI, REST API, worker token hub, Streamable HTTP `/mcp` server, and account recovery CLI. |

---

## Technology Stack

- **Language &amp; Runtime:** TypeScript 6 (`strict` mode, native ESM) on Node.js `>= 22.13.0` (Node 24 LTS in Docker and CI), executed in containers via `tsx`.
- **Schema Validation:** [Zod v4](https://zod.dev/) for strict configuration file parsing, action input contracts, API payload validation, and MCP tool input schemas.
- **Persistence:** [MikroORM v7](https://mikro-orm.io/) supporting both embedded **SQLite** (zero-config single-file default) and **PostgreSQL 16+**.
- **Automation &amp; Worker Engine:** `@quantgebra/workdog-*` providing process execution, OpenSSH and outbound worker target executors, reusable `*.action.json` resolution, polyglot `run` / `http` steps, and `STEP_OUTPUT` propagation.
- **Authentication &amp; RBAC:** [`@quantgebra/barnowl-*`](https://github.com/quantgebra/barnowl-ts) providing Argon2id local credentials, OpenID Connect + PKCE (`openid-client`), `yd_…` API keys, CSRF protection, and hierarchical grant rules.
- **HTTP &amp; Web UI:** Express 5 with strict Content-Security-Policy (`script-src 'self'`), server-rendered Mustache views, and zero-build progressive enhancement.
- **Remote Execution &amp; Git:** System `openssh-client` (`ssh`, `scp`, `ssh-keygen`, `ssh-keyscan`) and `git` invoked without shell interpolation, outbound HTTPS worker lease polling, and `async-mutex` for deadlock-free per-target lock ordering.
- **Container Hardening:** Debian Bookworm Slim with `tini`, `libnss-wrapper` for arbitrary deployment-time non-root `UID:GID` mapping, dropped Linux capabilities (`cap_drop: ALL`), and read-only root filesystem support.
- **Architecture &amp; Testing:** [Vitest](https://vitest.dev/) behavior suites and [dependency-cruiser](https://github.com/sverweij/dependency-cruiser) boundary enforcement.

---

## Local Development

Prerequisites: **Node.js `>= 22.13.0`**, **pnpm `10.x`** (via Corepack), **Git**, and **OpenSSH client**.

```bash
git clone https://github.com/quantgebra/yarddog.git
cd yarddog
corepack enable
pnpm install
```

Run static checks, behavior tests, builds, and local CLIs from the repository root:

```bash
# Downward concept-layer check, TypeScript strict typecheck, and dependency-cruiser verification:
pnpm run check:layers
pnpm run check

# Run all Vitest behavior suites against in-memory SQLite:
pnpm test

# Run the full behavior suite against PostgreSQL (optional):
TEST_DATABASE_URL=postgresql://yarddog:password@127.0.0.1:5432/yarddog_test pnpm test

# Compile dist/ JavaScript and .d.ts declarations for all 6 packages:
pnpm run build

# Run workspace CLIs directly from TypeScript source:
pnpm run config-tool -- validate yarddog-config/tests/fixtures/config
pnpm run skills-tool -- list
pnpm run auth-tool -- help

# Start a local development server on http://127.0.0.1:8420:
YARDDOG_ALLOW_INSECURE_HTTP=true pnpm run daemon
```

To generate an interactive HTML module dependency graph (requires Graphviz `dot`, e.g. `brew install graphviz`):

```bash
mkdir -p reports
pnpm exec depcruise \
  yarddog-config-tool/src yarddog-config/src yarddog-plugins/src yarddog-runtime/src yarddog-skills/src yarddog-server/src \
  --include-only "^(yarddog-config-tool|yarddog-config|yarddog-plugins|yarddog-runtime|yarddog-skills|yarddog-server)/src" \
  --prefix "file://$PWD/" \
  --collapse "^yarddog-(config|config-tool|runtime|skills|server)/src/[^/]+/|^yarddog-plugins/src/[^/]+/[^/]+/[^/]+" \
  --output-type archi \
  | dot -T svg | pnpm exec depcruise-wrap-stream-in-html > reports/deps-modules.html
```

---

## Building Docker Images

Build the production image from the repository root (the build context includes all six workspace packages):

```bash
docker build -f docker/Dockerfile -t yarddog-server:local .
docker images yarddog-server:local
```

Run the image directly with an arbitrary host `UID:GID`, read-only root filesystem, and dropped capabilities (or use [`docker/compose.yaml`](./docker/compose.yaml)):

```bash
mkdir -p ./yarddog-data

docker run -d \
  --name yarddog \
  --user "$(id -u):$(id -g)" \
  --read-only \
  --tmpfs /tmp:rw,noexec,nosuid,size=64m \
  --cap-drop ALL \
  --security-opt no-new-privileges:true \
  -p 127.0.0.1:8420:8420 \
  -e YARDDOG_ALLOW_INSECURE_HTTP=true \
  -v "$PWD/yarddog-data:/data" \
  yarddog-server:local
```

Verify container health:

```bash
curl -fsS http://127.0.0.1:8420/api/health
```

See [`docker/README.md`](./docker/README.md) for reverse-proxy setup, Linux volume ownership, and operational maintenance.

---

## Versioning

All six `@quantgebra/yarddog-*` npm packages and the `ghcr.io/quantgebra/yarddog-server` container image share a single synchronized [Semantic Versioning](https://semver.org/) version number stamped across the monorepo:

- **Main branch builds:** Every push to `main` passing SQLite and PostgreSQL CI stages once into PackRat transactions (`<major>.<minor>.<patch>` npm packages and OCI image) with sealed GitHub build provenance and exact lockfile dependency graphs.
- **Public releases (`promote.yaml`):** Promoting a vetted version dispatches `promote.yaml`, which downloads the exact SHA-512-verified `.tgz` archives from PackRat, publishes them to `npmjs.org` via GitHub Actions OIDC Trusted Publishing (`--provenance`), copies the exact OCI manifest to `ghcr.io`, and cuts Git tag `v<version>` + GitHub Release notes. Local workstation publishing is disabled by policy. See [`docs/release-management.md`](./docs/release-management.md) for the multi-stage PackRat staging and OIDC promotion architecture.

---

## Project Status

YardDog is in **active development (`0.2.x`)** and runs production self-hosted deployments.

- While on `0.2.x`, minor releases may refine configuration schemas or internal APIs; review release notes before upgrading.
- Database schema updates apply automatically at server startup for both SQLite and PostgreSQL. Always back up your `YARDDOG_DATA` (`/data`) directory — which holds `yarddog.sqlite`, `credentials/`, `ssh/`, `git/`, `config-snapshots/`, `logs/`, and `action-cache/` — before upgrading.

---

## Roadmap

* [x] Declarative JSON configuration model (`target`, `package-repository`, `action`, `action-repository`, `process`, `environment`, `pipeline`, `project`) and `yarddog-config` CLI
* [x] Content-addressed release snapshots and `sha256:…` OCI manifest digest pinning
* [x] OpenSSH target execution with managed keys, explicit `known_hosts` trust, and secret-masked logs + `Command & environment` capture
* [x] Outbound pull-based worker targets (`wd_…` registration tokens), polyglot `run` / `http` steps, reusable actions, and `STEP_OUTPUT` propagation
* [x] Built-in OCI Docker Compose, Maven, NuGet (PackRat &amp; NuGet.org), directory, and confined script plugins with external registry deep links
* [x] Local Argon2id auth, OIDC + PKCE SSO, group-to-role mapping, `yd_…` API keys, and scoped RBAC via BarnOwl
* [x] Operational Release board, paginated history, REST API, Streamable HTTP `/mcp` server, and `/.well-known/agent-skills/index.json` discovery
* [x] Hardened rootless Docker image with deployment-time `YARDDOG_UID` / `YARDDOG_GID` (`libnss-wrapper`) support
* [ ] Stage-scoped outbound lifecycle event webhooks for PackRat / GitHub promotion triggers and alerting integrations
* [ ] Scheduled log and unused snapshot retention policies

---

## Contributing

YardDog follows an **open-source, not open-contribution** model:

- The full source code is freely available under the [Apache License 2.0](./LICENSE), while all code changes are authored and maintained in-house (no external pull requests and no CLA overhead).
- Community feedback is warmly encouraged through **[GitHub Issues](https://github.com/quantgebra/yarddog/issues)** — including bug reports (with YardDog version, OS/database backend, and minimal reproduction steps), edge cases, operational feedback, and feature requests describing the deployment workflow or problem you are solving.
- Please note that external pull requests are not accepted, so please open an issue to discuss ideas or bugs rather than spending time preparing unsolicited code changes. See [`CONTRIBUTING.md`](./CONTRIBUTING.md) for details on filing effective bug reports and workflow requests.

---

## Licensing

YardDog is licensed under the **Apache License, Version 2.0**. You may freely use, modify, and distribute this software, including in commercial and internal production environments, subject to the terms of the license. See [`LICENSE`](./LICENSE) for the full text.

---

## Security

**Please do not report security vulnerabilities in public GitHub issues.** Report suspected vulnerabilities privately through [GitHub Private Vulnerability Reporting](https://github.com/quantgebra/yarddog/security/advisories/new) as detailed in [`SECURITY.md`](./SECURITY.md).

Production hardening checklist:

- **Terminate TLS (`https://`)** at a reverse proxy in front of YardDog, leave `YARDDOG_ALLOW_INSECURE_HTTP` unset (`false`), and set `YARDDOG_TRUST_PROXY` to your proxy hop count or CIDR range.
- **Run unprivileged:** Keep the container non-root (`YARDDOG_UID` / `YARDDOG_GID`, read-only rootfs, `cap_drop: ALL`, `no-new-privileges`) with `0750` permissions on `/data`.
- **Verify target identity:** Verify SSH target fingerprints out-of-band before trusting hosts in `/admin/ssh`, and scope outbound worker registration tokens (`wd_…`) per worker target on `/admin/worker-tokens`.
- **Scope automation tokens:** Mint dedicated service accounts with `view`-only keys for read-only MCP troubleshooting, role-scoped `yd_…` keys for CI release registration, and per-repository `whsec_…` secrets for Git webhooks rather than sharing administrator keys.
- **Back up `/data` encrypted at rest:** `/data` contains your database, generated SSH private keys, Git tokens, and package/environment credentials.

---

## Links

- **Repository &amp; Issues:** [github.com/quantgebra/yarddog](https://github.com/quantgebra/yarddog)
- **npm Packages:** [`@quantgebra/yarddog-server`](https://www.npmjs.com/package/@quantgebra/yarddog-server) · [`@quantgebra/yarddog-config-tool`](https://www.npmjs.com/package/@quantgebra/yarddog-config-tool) · [`@quantgebra/yarddog-skills`](https://www.npmjs.com/package/@quantgebra/yarddog-skills) · [`@quantgebra/yarddog-config`](https://www.npmjs.com/package/@quantgebra/yarddog-config) · [`@quantgebra/yarddog-plugins`](https://www.npmjs.com/package/@quantgebra/yarddog-plugins) · [`@quantgebra/yarddog-runtime`](https://www.npmjs.com/package/@quantgebra/yarddog-runtime)
- **Container Image:** [`ghcr.io/quantgebra/yarddog-server`](https://github.com/quantgebra/yarddog/pkgs/container/yarddog-server)
- **Documentation:** [Screenshot Gallery](docs/screenshots.md) · [Docker Deployment Guide](./docker/README.md) · [Release Management Architecture](./docs/release-management.md) · [Authentik OIDC Guide](./docs/authentik-oidc.md) · [Create Release GitHub Action](./.github/actions/create-release/README.md) · [Sync Config GitHub Action](./.github/actions/sync-config/README.md)
- **Related Projects:** [PackRat](https://github.com/quantgebra/packrat) (self-hosted Maven, npm, NuGet, PyPI, OCI &amp; generic artifact repository) · [BearPond](https://github.com/quantgebra/bearpond) (self-hosted transactional data lake &amp; sync client) · [BarnOwl (`barnowl-ts`)](https://github.com/quantgebra/barnowl-ts) (authentication, OIDC, API keys &amp; RBAC toolkit)

---

Copyright &copy; 2026 Quantgebra. Licensed under Apache-2.0.

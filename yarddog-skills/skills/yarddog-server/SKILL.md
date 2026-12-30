---
name: yarddog-server
description: >-
  Deploy, configure, administer, troubleshoot, and automate the YardDog deployment
  server: Docker Compose and daemon setup, YARDDOG_* environment variables, auth-tool
  account recovery, OIDC providers and RBAC roles, yd_... API keys, SSH keys and
  known_hosts trust, outbound wd_... WorkDog pull workers and server-direct workdog.mjs
  bundle bootstrap, credentials, config repository syncing, release snapshots, REST API,
  and MCP server setup. Use whenever the user asks about running, operating, securing,
  debugging, or automating a YardDog server.
---

# YardDog Server Administration & Operations (`yarddog-server`)

YardDog (`@quantgebra/yarddog-server`) is a deployment automation server with a server-rendered Mustache web UI, a JSON REST API (`/api/*`), and a Streamable HTTP MCP endpoint (`/mcp`). Step logs, snapshots, Git checkouts, credentials, and SSH keys live under `YARDDOG_DATA` (`/data` in Docker), records live in SQLite (`<data>/yarddog.sqlite` by default) or PostgreSQL (`DATABASE_URL` / `YARDDOG_DATABASE_URL`), and deployment definitions come from read-only **config repositories** (local folders or Git repositories).

*(For authoring or validating `*.target.json`, `*.project.json`, `*.process.json`, etc., use the `yarddog-config` skill.)*

---

## 1. Running the Server & Environment Variables

### Local Daemon (from the YardDog repository root)

```bash
pnpm install
pnpm run daemon
```

Reads environment variables or `yarddog-server/.env`:

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `YARDDOG_HOST` | `127.0.0.1` | Bind address (`0.0.0.0` in Docker; put an HTTPS reverse proxy in front before exposing off-host). |
| `YARDDOG_PORT` | `8420` | HTTP listen port (`0` lets the OS pick an ephemeral port). |
| `YARDDOG_PUBLIC_URL` | *(unset)* | Optional canonical external `http://` or `https://` URL (without embedded credentials) shown in outbound worker (`/workers/install`) and MCP setup snippets. |
| `YARDDOG_TRUST_PROXY` | `false` | Reverse-proxy trust for `X-Forwarded-*` client IP, host, and scheme resolution (`1` behind one Nginx/Caddy/Traefik hop, `loopback`, or subnet CIDR). |
| `YARDDOG_ALLOW_INSECURE_HTTP` | `false` | Omit the `Secure` cookie flag on `yarddog_session` for local plain-HTTP development without TLS. |
| `YARDDOG_DATA` | `yarddog-data` | Base directory holding `config-snapshots/`, `logs/`, `git/`, `credentials/`, `ssh/`, `action-cache/`, and (when PostgreSQL is not configured) `yarddog.sqlite`. |
| `DATABASE_URL` / `YARDDOG_DATABASE_URL` | *(unset -> SQLite)* | Optional `postgres://...` or `postgresql://...` connection URL for PostgreSQL (supports `?schema=<name>`; `YARDDOG_DATABASE_URL` takes precedence if both are set). |

### Docker / Docker Compose (`docker/`)

- Runs unprivileged (never `root`) with read-only rootfs, `no-new-privileges`, capabilities dropped, and `/data` as the single persistent volume. Defaults to **uid `10001`, gid `10001`**, and supports any deployment-time host `UID:GID` via `YARDDOG_UID` and `YARDDOG_GID` (`user: "${YARDDOG_UID:-10001}:${YARDDOG_GID:-10001}"` in `compose.yaml`, backed by `libnss_wrapper` in `/app/entrypoint.sh` so OpenSSH and Git user lookups succeed for arbitrary UIDs).
- On Linux hosts, create `/data` owned by your chosen `YARDDOG_UID:YARDDOG_GID` (`sudo install -d -o 10001 -g 10001 -m 750 data`, or a host `yarddog` system user matching `YARDDOG_UID`/`YARDDOG_GID`) before `docker compose up -d`.
- Never put credentials, variable secrets, or OIDC client secrets in `.env` — enter them in the web UI (`/admin/credentials`, `/admin/ssh`, `/admin/auth`).

### First Boot & Account Lockout Recovery (`auth-tool`)

- **First boot**: When the database has zero accounts, YardDog creates local user `admin` in role `administrators` and prints a **one-time password setup link** to server stdout (`docker compose logs yarddog`).
- **CLI recovery** (runs on the server host against the same `YARDDOG_DATA` or `DATABASE_URL`):
  ```bash
  # Generate a one-time password reset link for an existing local account (e.g. admin):
  pnpm run auth-tool -- reset-link <username>

  # Create a new local user invite link (assign roles afterward on /admin/users):
  pnpm run auth-tool -- create-invite <username> [--name "<Display Name>"]
  ```
  *(In Docker: `docker compose exec yarddog /app/node_modules/.bin/tsx /app/yarddog-server/src/AuthToolMain.ts reset-link admin`.)*

---

## 2. Core Operational Mental Model

1. **Config Repositories (`/config`) — Atomic Validation & Never Modified by Server**:
   - Admins register local directories or Git repositories (with optional relative configuration `path` and optional polling interval in minutes).
   - Every config change or Git fetch is **validated across all repositories together** before going live. If a new commit is invalid, YardDog **keeps the last valid configuration running** and displays every error on `/config`.

2. **Releases Pin Config Snapshots; Environments & Targets Stay Live**:
   - Creating a release pins package versions **plus** a content-addressed snapshot of the `.project.json`, its `.process.json` files, and their step scripts / `compose.yaml` files (limits: 1 MB per file, 8 MB per snapshot).
   - Targets, environments, pipelines, package repositories, and RBAC grants are **not** pinned — deployments always use current infrastructure and secrets.
   - **Fixed a broken deploy script?** Existing releases still run their pinned snapshot unless you either cut a **new release** or deploy with **"Use current files"** (`"shouldUseCurrentConfig": true` + required `note`).

3. **Pipeline DAG Gating & Out-of-Order Deploys**:
   - Entry stages (`after: []`) are always open. Downstream stages open once a release has at least one path of **successful** deployments from an entry stage to an immediate predecessor stage.
   - Bypassing stage gating requires `"isOutOfOrderAllowed": true` and a `note`, and records `isOutOfOrder: true` permanently on the deployment.

4. **Upfront Readiness Checks, Isolated SSH & Outbound Pull Workers**:
   - YardDog supports both push-over-OpenSSH targets (`"type": "ssh"`) and outbound pull-worker targets (`"type": "worker"`).
   - For `"type": "ssh"` targets, YardDog ignores the host OS's `~/.ssh/config`, `~/.ssh/known_hosts`, `~/.ssh/id_*`, and `process.env` secrets (`-F /dev/null`, `BatchMode=yes`, `StrictHostKeyChecking=yes`, `IdentitiesOnly=yes`).
   - For `"type": "worker"` targets, admins mint 1:1 target-bound or tag-pool `wd_...` registration tokens on `/admin/worker-tokens` and bootstrap target hosts directly from the YardDog server (`GET /api/worker/bundle/workdog.mjs` authenticated with `Authorization: Bearer wd_...` and verified via SHA-256 on `/workers/install` — zero npm/PackRat registry credentials needed on target hosts). `/workers` and the `/board` readiness strip automatically flag offline workers and server/worker `workdog` version drift.
   - Before queueing a release or deployment, YardDog verifies every required **package-repository credential**, **variable secret** (`/admin/credentials`), **SSH key** and **trusted host fingerprint** (`/admin/ssh`), and **online worker presence** (`/workers`). Missing items fail immediately (`422`) with an actionable message naming what must be fixed.

5. **RBAC Permissions, API Keys & Token Domain Isolation**:
   - Five permissions: `view` (implicit in any grant), `deploy` (create releases & deploy a project or config repo), `deploy-to` (deploy to an environment or config repo — deploying requires **both** `deploy` and `deploy-to`), `sync-config` (trigger a reload of one or all config repositories via REST/MCP), and `admin` (full control; built-in role `administrators`).
   - Auto-generated roles stay synced with config: `project:<name>`, `environment:<name>`, `repository:<name>` (lowercase).
   - **API keys (`yd_...`) vs Worker tokens (`wd_...`)**: `yd_...` keys (created on `/account/keys` for yourself or for a **service account**) are valid **only** on `/api/*` and `/mcp` (`Authorization: Bearer yd_...`), whereas `wd_...` tokens (minted on `/admin/worker-tokens`) are valid **exclusively** on `/api/worker/*` (bundle download, lease polling, and step log/completion callbacks). Personal `yd_...` keys act with your directly assigned roles plus the mapped roles of the OIDC groups from your latest login (disable a departed OIDC user on `/admin/users` to revoke personal keys immediately). Use service accounts for CI and least-privilege automation.

---

## 3. Installing Server-Matched Skills & Connecting MCP

Every running YardDog server publishes an Agent Skills Discovery `0.2.0` index at `/.well-known/agent-skills/index.json` (and `/.well-known/skills/index.json`) alongside its Streamable HTTP MCP endpoint (documented interactively in the web UI under **Integrate -> LLM tools** at `/llm-tools`):

```bash
# Install or update both skills (yarddog-config & yarddog-server) globally via npx skills:
npx skills add https://yarddog.example -g

# Or non-interactively for Claude Code, Antigravity CLI, and Kimi Code:
npx skills add https://yarddog.example -g --skill '*' -a claude-code -a antigravity-cli -a kimi-code-cli -y
```

- **MCP Endpoint**: `https://yarddog.example/mcp` (Streamable HTTP transport, authenticated with `Authorization: Bearer yd_...`, governed by the key owner's RBAC permissions).

---

## Progressive References (Read for Details)

- **[Administration & Troubleshooting Guide](./references/admin-and-troubleshooting.md)** — Detailed setup and failure diagnosis for reverse proxies, OIDC (Authentik, Auth0, claim paths), RBAC & provider group mappings, Credentials, SSH keys/`known_hosts` (exit code 255), outbound `wd_...` WorkDog pull workers (`workdog.mjs` bootstrap & version drift), Git config repositories, and snapshot troubleshooting.
- **[REST API & MCP Integration Reference](./references/api-and-mcp.md)** — Complete `/api/*` endpoint catalog, request/response shapes, HTTP status codes, and ready-to-paste `/mcp` configuration snippets for Claude Code, Antigravity, and Kimi Code.

# YardDog REST API & MCP Integration Reference

## 1. Authentication for `/api/*` and `/mcp`

- When communicating programmatically (scripts, CI, `curl`, or MCP clients), authenticate with an API key:
  ```http
  Authorization: Bearer yd_...
  ```
- Create keys on `/account/keys` in the web UI.
  - Store your workstation key in `~/.config/yarddog/credentials.env` (mode `600`) as `YARDDOG_API_KEY=yd_...` so `curl`, Claude Code CLI setup, and Kimi Code (`bearerTokenEnvVar`) can load it without pasting raw secrets into shell history.
  - Personal keys act with roles directly assigned to your user plus the mapped roles of the OIDC provider groups from your latest login, and can optionally be created with a **read-only (`view`) ceiling** on `/account/keys/new`.
  - For CI, shared automation, or least-privilege LLM/MCP access, have an administrator create a **service account** on `/admin/users/service-accounts/new`, assign least-privilege roles (e.g. `global-viewers` for read-only diagnostics, or `project:<name>` + `environment:dev` for dev deployments), and issue a key for it.
- **Token domain isolation (`yd_...` vs `wd_...`)**: `yd_...` API keys work only on `/api/*` (excluding `/api/worker/*`) and `/mcp`. Outbound pull workers authenticate exclusively on `/api/worker/*` with `Authorization: Bearer wd_...` tokens minted on `/admin/worker-tokens`.
- `/api/health` requires no authentication (`GET /api/health` -> `{"status":"ok","version":"0.2.0-…","commit":"…","builtAt":"…"}`, reporting `"0.2.0-dev"` in local source runs when `build-info.json` is absent).

---

## 2. Connecting MCP Clients (`/mcp`)

YardDog exposes a built-in **Streamable HTTP** MCP server at `/mcp`, authenticated with the same `Bearer yd_...` header as `/api/*`. Because it runs inside `yarddog-server`, its tools always match the server's exact version and RBAC rules.

### Claude Code (`~/.claude.json` or `.mcp.json`)

```json
{
  "mcpServers": {
    "yarddog": {
      "type": "http",
      "url": "https://yarddog.example/mcp",
      "headers": {
        "Authorization": "Bearer yd_..."
      }
    }
  }
}
```

*(Or via CLI reading `~/.config/yarddog/credentials.env`: `( . ~/.config/yarddog/credentials.env && claude mcp add --transport http yarddog https://yarddog.example/mcp --header "Authorization: Bearer ${YARDDOG_API_KEY:?Set YARDDOG_API_KEY in ~/.config/yarddog/credentials.env}" )`)*

### Antigravity (`~/.gemini/config/mcp_config.json`)

```json
{
  "mcpServers": {
    "yarddog": {
      "url": "https://yarddog.example/mcp",
      "headers": {
        "Authorization": "Bearer yd_..."
      }
    }
  }
}
```

### Kimi Code (`~/.kimi-code/mcp.json`)

Load `YARDDOG_API_KEY` from `~/.config/yarddog/credentials.env` (`set -a && . ~/.config/yarddog/credentials.env && set +a`) in the environment where Kimi Code runs, then reference that variable in the configuration:

```json
{
  "mcpServers": {
    "yarddog": {
      "url": "https://yarddog.example/mcp",
      "bearerTokenEnvVar": "YARDDOG_API_KEY"
    }
  }
}
```

Kimi Code discovers skills in `~/.agents/skills` directly. Use `/mcp` to check the server connection.

### Exposed MCP Tools

| Tool | Required Permission | Purpose |
| :--- | :--- | :--- |
| `list_projects` / `get_project` | `view` | List configured projects or inspect one project's packages, processes, pipeline stages, and stage-to-environment mappings. |
| `list_environments` | `view` | List environments and their member targets. |
| `list_targets` | `view` | List targets (`type`, `workDirectory`, `tags`, `origin`; SSH host/user secrets are never exposed). |
| `list_pipelines` | `view` | List promotion pipelines and their stage DAGs. |
| `list_processes` | `view` | List processes, ordered step names/target filters, and referencing projects. |
| `list_package_repositories` / `list_package_versions` | `view` | List package repositories and query available versions + `latest` tag for a package. |
| `list_releases` / `get_release` | `view` | List recent releases (filterable by `projectId`) or inspect a release's packages, snapshot files, `isChangedSince`, and deployment history. |
| `list_deployments` / `get_deployment` | `view` | List recent deployments (filterable by `projectId`, `environmentId`, `status`) or inspect one deployment (including `processRunId` and `errorMessage`). |
| `get_process_run` / `get_step_output` | `view` | Inspect a process run's per-target `steps` and read masked `stdout` / `stderr` logs for any step. |
| `create_release` | `deploy` (on project) | Create a new release (`projectId` or `project` name, `packageVersions` map `{ alias: version }` or `tag@sha256:...`, optional `packageDigests` `{ alias: "sha256:..." }`, optional `version` label, optional `note`). OCI digests are resolved automatically when omitted. |
| `deploy_release` | `deploy` + `deploy-to` | Queue a deployment (`releaseId`, `environmentId` or `environment` name / stage name, optional `note`, `isOutOfOrderAllowed`, `shouldUseCurrentConfig`). |
| `list_config_repositories` | `view` | List every configured config repository (`directory` or `git`) with its active commit and sync status. |
| `sync_config_repository` | `sync-config` (on config repo) | Trigger a coalesced reload (`git fetch` or directory re-read) of a config repository by name or UUID (`repository`, optional `shouldWait` defaulting to `true`). |

---

## 3. REST API Reference (`/api/*`)

All `/api/*` endpoints return JSON except step `stdout`/`stderr` (`text/plain`). List limits (`limit`) accept integers `1..200` (default `50`). Status filters (`status`) accept `queued`, `running`, `success`, or `failure`.

### Skills Discovery (`/.well-known` & `/api/skills`)
- `GET /.well-known/agent-skills/index.json` (and `GET /.well-known/skills/index.json`, public): Agent Skills Discovery `0.2.0` index listing `yarddog-config` and `yarddog-server` with `sha256:` digests and per-skill `.tar.gz` bundle URLs (`/.well-known/agent-skills/<skill>.tar.gz`) plus direct file access (`/.well-known/agent-skills/<skill>/<file>`):
  ```bash
  npx skills add https://yarddog.example -g
  ```
- `GET /api/skills` (authenticated): `{"skills":[{"name","description","files":[...]}]}`

### Configuration & Catalog
- `GET /api/config-repositories` -> `{"repositories":[{"name","type"}]}`
- `POST /api/config-repositories/{idOrName}/sync` (requires `sync-config` on that config repository, `repository:<name>`, or `admin`; optional `?wait=true` or `{"wait":true}`):
  - Without `wait=true`: returns `202 {"status":"queued","workItemId","wasAlreadyQueued","repository":{"id","name","type"}}` (bursts coalesce into an existing queued sync).
  - With `wait=true`: waits for the worker and returns `200 {"status":"synced","workItemId","wasAlreadyQueued","commit","repository":...}` or `422 {"status":"failed","error":"invalid_configuration","message","problems":[...],...}` (leaving the last valid configuration active).
- `POST /api/webhooks/config-repositories/{idOrName}` (public per-repository webhook for Git config repositories; no `yd_...` user API key needed):
  - Authenticates using the repository's dedicated `whsec_...` secret (shown & rotatable on `/config/{id}`) via **either** GitHub's `X-Hub-Signature-256: sha256=<hmac>` header **or** `Authorization: Bearer whsec_...`.
  - Handles GitHub `ping` (`200 {"status":"pong"}`), filters GitHub `push` events against the repository's configured `ref` (returning `200 {"status":"ignored","reason":"ref_mismatch"}` for other branches), coalesces duplicate queued syncs, and supports `?wait=true` (`200` on clean reload, `422` on validation failure) for GitHub Actions CI.
- `GET /api/targets` -> `{"targets":[{"id","name","origin","readme","type","workDirectory","tags"}]}`
- `GET /api/workers` -> `{"workers":[{"targetId","targetName","status","isOnline","lastSeenAt","hostInfo","freeSlotCount","maximumSlotCount","activeLeaseCount","configuredConcurrency","workDirectory","tags","origin"}],"totalCount","onlineCount","offlineCount","activeLeaseCount"}`
- `GET /api/worker-tokens` (requires `admin`; also mounted at `/api/admin/worker-tokens`) -> `{"workerTokens":[{"id","name","tokenPrefix","scopeKind","targetId","targetName","allowedTags","createdBy","createdAt","lastUsedAt","lastSeenTargetId","lastSeenTargetName","lastSeenHost","isRevoked"}]}`
- `POST /api/worker-tokens` (requires `admin`) -> `201 {"token":{...},"rawToken":"wd_..."}` (`{"name":"prod-worker-1","scopeKind":"target","targetName":"Prod.Worker"}` or `{"name":"pool","scopeKind":"tags","allowedTags":["linux","docker"]}`)
- `POST /api/worker-tokens/{tokenId}/revoke` (requires `admin`) -> `{"token":{...}}`
- `/api/worker/*` (outbound worker transport authenticated **exclusively** with `Authorization: Bearer wd_...`):
  - `GET /api/worker/bundle/workdog.mjs` -> serves the server's version-matched standalone `workdog.mjs` ESM bundle (`application/javascript`, `ETag`, `X-Content-Sha256`, `X-WorkDog-Version`, and `304 Not Modified` on matching `If-None-Match`) for zero-registry host bootstrap.
  - `POST /api/worker/lease`, `POST /api/worker/steps/{stepRunId}/logs`, `POST /api/worker/steps/{stepRunId}/complete` -> worker step lease long-polling, sequenced secret-masked log streaming, and `STEP_OUTPUT` / `STEP_SUMMARY` completion.
- `GET /api/environments`, `GET /api/environments/{environmentId}` -> `{"id","name","origin","readme","targets":[{"id","name"}]}` *(variables are omitted because values may reference secrets)*
- `GET /api/pipelines`, `GET /api/pipelines/{pipelineId}` -> `{"id","name","origin","readme","stages":[{"name","after"}]}`
- `GET /api/processes`, `GET /api/processes/{processId}` -> `{"id","name","origin","readme","steps":[{"name","targets":{"allOf","anyOf","noneOf"}}],"projects":[{"id","name","role"}]}`
- `GET /api/projects`, `GET /api/projects/{projectId}` -> `{"id","name","origin","readme","packages":[{"alias","name","packageRepository":{"id","name"}}],"processes":[{"role","id","name"}],"pipeline":{"id","name","stages":[{"name","after","environment":{"id","name"}}]}}`
- `GET /api/package-repositories`, `GET /api/package-repositories/{repositoryId}` -> `{"id","name","origin","readme","packages":[{"name","usedBy":[{"project":{"id","name"},"alias"}]}]}`
  *(On every configuration entity response above, `readme` is `{"markdown": "...", "origin": {"repositoryName", "file"} | null}` when a `<stem>.<kind>.md` sidecar or `"readme"` file is attached, or `null` when absent.)*
- `GET /api/package-repositories/{repositoryId}/packages/{packageName}/versions` -> `{"packageName","versions":[...],"latest"}` *(Note: URL-encode `packageName` when it contains slashes, e.g. `quantgebra%2Fpackrat`; returns `502 {"error":"versions_unavailable","message":...}` when upstream registry fails.)*

### Releases
- `GET /api/releases?project=<name-or-uuid>&limit=<1..200>` (or `projectId=<uuid>`) -> `{"releases":[...]}` (newest first)
- `GET /api/releases/{releaseId}` -> single release including `config.isChangedSince`, `config.files`, and `deployments`
- `POST /api/releases` (`201 Created` + `Location` header):
  ```json
  {
    "project": "PackRat to Docker",
    "version": "1.0.0-42-abc1234",
    "packageVersions": { "app": "1.0.0-42-abc1234" },
    "packageDigests": { "app": "sha256:4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945" },
    "note": "Published by GitHub Actions"
  }
  ```
  - Identify the project with either `"project"` (exact project name or UUID) or `"projectId"` (UUID).
  - `packageVersions` is required and must supply an exact version tag for every package alias declared by the project (shorthand `"1.0.0-42-abc1234@sha256:..."` is also accepted and split automatically).
  - `packageDigests` is optional (`{ alias: "sha256:<64 hex>" }`). For OCI packages, if `packageDigests` is omitted, YardDog automatically resolves the tag's current manifest digest from the OCI registry so deployments pull `registry/pkg:tag@sha256:...` while the UI shows the clean version tag.
  - Omitted `version` defaults to the project's primary (first) package's clean version tag.
  - Duplicate `(projectId, version)` returns `409 {"error":"conflict","message":...,"releaseId":"<existing-id>"}`.

### Deployments & Process Runs
- `GET /api/deployments?projectId=<uuid>&environmentId=<uuid>&status=<status>&limit=<1..200>` -> `{"deployments":[...]}` (newest first)
- `GET /api/deployments/{deploymentId}` -> single deployment including `status`, `stage`, `release`, `isOutOfOrder`, `config` (`hash`, `areCurrentFiles`, `origins`), `environmentHash`, `errorMessage`, and `processRunId`
- `POST /api/deployments` (`202 Accepted` + `Location` header; executes asynchronously in background worker):
  ```json
  {
    "releaseId": "3f4e5d6c-...",
    "environment": "Dev.Env",
    "note": "Deploying to Dev",
    "isOutOfOrderAllowed": false,
    "shouldUseCurrentConfig": false
  }
  ```
  - Identify the target environment with either `"environment"` (environment name, pipeline stage name such as `"development"`, or UUID) or `"environmentId"` (UUID).
  - Poll `GET /api/deployments/{id}` until `status` transitions from `queued` -> `running` -> `success` or `failure`.
  - Setting `isOutOfOrderAllowed: true` or `shouldUseCurrentConfig: true` **requires** a non-empty `note` (otherwise `400`/`422`).
- `GET /api/process-runs?processId=<uuid>&status=<status>&limit=<1..200>` -> `{"processRuns":[...]}`
- `GET /api/process-runs/{runId}` -> process run summary + ordered `steps` (`stepId`, `stepIndex`, `stepName`, `target`, `status`, `startedAt`, `endedAt`, `errorMessage`, plus optional `outputs`, `summaryMarkdown`, and `summaryHtml`)
- `GET /api/process-runs/{runId}/steps/{stepId}/stdout` (and `/stderr`) -> `text/plain` step output with secrets masked as `***`.
- `GET /api/process-runs/{runId}/steps/{stepId}/execution` -> recorded secret-masked command, environment variables, and uploaded files JSON.
- `GET /api/process-runs/{runId}/steps/{stepId}/outputs` -> `{"outputs":{...},"summaryMarkdown":...,"summaryHtml":...}` (captured `STEP_OUTPUT` key-value pairs and rendered XSS-safe `STEP_SUMMARY` HTML).

### Error Status Codes
- `400` `invalid_request` / `bad_request`: Malformed payload or query parameter.
- `401` `unauthorized`: Missing, invalid, expired, or revoked `yd_...` API key.
- `403` `forbidden`: Key owner lacks `view`, `deploy`, `deploy-to`, or `sync-config` permission.
- `404` `not_found`: Unknown resource ID or route.
- `409` `conflict`: Release version already exists (`releaseId` returned).
- `422` `refused`: Domain/readiness refusal (stage not yet open in pipeline, missing server credential/secret, missing SSH key or untrusted SSH host, offline `"type": "worker"` target, step matches zero targets, or snapshot limit exceeded).
- `502` `versions_unavailable`: Package repository query failed.

---

## 4. GitHub Actions CI Release Registration

After `docker/build-push-action@v6` publishes a tagged container image to GHCR, register a digest-pinned release (and optionally auto-deploy to a first stage) using YardDog's composite GitHub Action (`quantgebra/yarddog/.github/actions/create-release@main`):

```yaml
      - name: Build and publish the image
        id: build_push
        uses: docker/build-push-action@v6
        with:
          context: .
          file: ./docker/Dockerfile
          push: ${{ github.event_name != 'pull_request' }}
          tags: ${{ steps.metadata.outputs.tags }}

      - name: Register release in YardDog
        if: github.event_name != 'pull_request'
        uses: quantgebra/yarddog/.github/actions/create-release@main
        with:
          yarddog-url: ${{ secrets.YARDDOG_URL }}
          api-key: ${{ secrets.YARDDOG_API_KEY }}
          project: PackRat to Docker
          packages: app=${{ steps.version.outputs.version }}
          digests: ${{ steps.build_push.outputs.digest }}
          ignore-existing: "true"
          # Optional: immediately deploy to an environment or stage
          # deploy-to: development
```

---

## 5. Git Config Repository Webhooks & GitHub Actions Sync

Every Git-backed config repository automatically gets a dedicated `whsec_...` webhook secret (viewable and rotatable by administrators on `/config/{id}`).

- **Native GitHub Webhook**: Add `<yarddog-url>/api/webhooks/config-repositories/<id>` under **GitHub Repo -> Settings -> Webhooks** (`application/json`, secret `whsec_...`, **Just the push event**). YardDog verifies `X-Hub-Signature-256`, ignores pushes to other branches, and coalesces bursts.
- **GitHub Actions Sync (`?wait=true`, fails CI if config is invalid)**: Use `quantgebra/yarddog/.github/actions/sync-config@main` (or direct `curl -fsSL -X POST -H "Authorization: Bearer $YARDDOG_WEBHOOK_SECRET" "<yarddog-url>/api/webhooks/config-repositories/<name>?wait=true"`):
  ```yaml
        - name: Sync config repository in YardDog
          uses: quantgebra/yarddog/.github/actions/sync-config@main
          with:
            yarddog-url: https://yarddog.example.com
            repository: yarddog-deploy-config
            webhook-secret: ${{ secrets.YARDDOG_WEBHOOK_SECRET }}
  ```

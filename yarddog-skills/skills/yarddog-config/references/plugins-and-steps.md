# Shipped YardDog Plugins & Step Execution Reference

Plugins live under `yarddog-plugins/src/<vendor>/<kind>/<plugin>/` and are referenced in JSON files by their dot-joined path + exported class name (`"plugin": "quantgebra.<kind>.<folder>.<ClassName>"`). Every plugin validates its `"instance"` block with `z.strictObject(...)`.

---

## 1. Package Repository Plugins (`*.package-repository.json`)

### A. OCI Registry (`OciPackageRepositoryPlugin`)

Lists container image tags via Docker Registry HTTP API v2 (GHCR, Docker Hub/compatible v2 registries).

- **`plugin`**: `"quantgebra.package-repository.oci.OciPackageRepositoryPlugin"`
- **`instance`**:
  - `url` *(string, required)*: Registry HTTP(S) origin **without** a path (e.g., `"https://ghcr.io"`). Package names in `project.json` use lowercase nested repository names such as `"quantgebra/packrat"`.
  - `tagPattern` *(string, required)*: Valid JavaScript regular expression filtering which tags count as deployable versions. Use `"^v?[0-9]+\\.[0-9]+\\.[0-9]+(?:-[0-9A-Za-z._-]+)?$"` to surface clean semver and CI build tags (such as `1.0.0-42-abc1234` and `1.2.0`) while excluding mutable tags (`latest`, `main`, `1.2`) and bare `sha-...` tags. Matching tags are sorted naturally oldest-first, so the greatest sorted tag is treated as `latest`.
  - **Immutable digest pinning**: Releases store both the human-readable tag (`1.0.0-42-abc1234`) and an optional `sha256:...` manifest digest (supplied by CI via `packageDigests` or resolved automatically via `HEAD`/`GET /v2/<pkg>/manifests/<tag>` when a release is created). At deploy time, `OciComposeStepPlugin` sets `DEPLOYMENT_IMAGE` to `registry/pkg:tag@sha256:...` when a digest is recorded.
  - `credential` *(string matching `^[a-z0-9][a-z0-9-]*$`, optional)*: Name of a **login** credential (username + password/PAT; for GHCR, username + PAT with `read:packages`). When omitted, uses anonymous access (including anonymous Bearer token exchange for public images).
  - `webUi` *(`"auto" | "packrat" | "ghcr" | "none"`, optional, default `"auto"`)*: Browser UI layout used when rendering external package and version detail links in YardDog (`"auto"` detects `ghcr.io` and PackRat host/repository names automatically; set `"packrat"` explicitly if hosting PackRat on a generic hostname without `"packrat"` in the URL or name).

### B. Maven Repository (`MavenPackageRepositoryPlugin`)

Reads release versions from Maven metadata and addresses classified deployment archives, including PackRat Maven repositories.

- **`plugin`**: `"quantgebra.package-repository.maven.MavenPackageRepositoryPlugin"`
- **`instance`**:
  - `url` *(string, required)*: Maven repository base URL, including its mount path (e.g., `"https://packrat.example/maven/releases"`).
  - `credential` *(string matching `^[a-z0-9][a-z0-9-]*$`, optional)*: Name of a **login** credential on the server. When omitted, it defaults to the package repository's normalized `name`.
  - `classifier` *(string, optional, default `"bin"`)*: Deployment artifact classifier.
  - `extension` *(string, optional, default `"zip"`)*: Deployment artifact extension.
- Package names in `project.packages` use the Maven coordinate form `"groupId:artifactId"`, such as `"com.example:orders-service"`.

### C. NuGet v3 Repository (`NugetPackageRepositoryPlugin`)

Reads packages from a NuGet v3 feed, including PackRat NuGet repositories.

- **`plugin`**: `"quantgebra.package-repository.nuget.NugetPackageRepositoryPlugin"`
- **`instance`**:
  - `url` *(string, required)*: NuGet v3 index URL (e.g., `"https://packrat.example/nuget/main/v3/index.json"`).
  - `credential` *(string matching `^[a-z0-9][a-z0-9-]*$`, optional)*: Name of a **login** credential on the server. **Important difference from OCI**: when `credential` is omitted on a NuGet repository, it does *not* use anonymous access — it defaults to the package repository's `name` normalized to lowercase letters, digits, and dashes (e.g., `"Artifact Repo"` -> `"artifact-repo"`).

### D. Local Server Directory (`DirectoryPackageRepositoryPlugin`)

Reads packages from a directory on the YardDog server's filesystem laid out as `<path>/<package>/<version>/` (dot-prefixed files/folders are ignored so builds can stage into `.<version>` and rename atomically).

- **`plugin`**: `"quantgebra.package-repository.directory.DirectoryPackageRepositoryPlugin"`
- **`instance`**:
  - `path` *(string, required)*: **Absolute** path on the server machine (`~` is not expanded). Requires no credential.

---

## 2. Step Plugins (`*.process.json` -> `steps[]`)

### A. Bash Script Step (`ScriptStepPlugin`)

Runs a Bash script file on each selected target. Scripts are always external files, never inline JSON strings.

- **`plugin`**: `"quantgebra.step.script.ScriptStepPlugin"`
- **`instance`**:
  - `scriptPath` *(string, required)*: Relative path to the `.sh` file inside the config repository, resolved relative to the folder containing the `.process.json` file (absolute paths, `..` traversal escaping the config repository root, and symbolic links are rejected). Checked for existence as a regular file at config load/validation time!
  - `env` *(`Record<string, string>`, optional)*: Non-secret literal environment parameters passed to the script on top of `environment.variables` and `target.variables` (useful when sharing a generic script such as `../../../steps/prepare-host/prepare-host.sh` across multiple projects). Keys must be valid POSIX shell identifiers and cannot override reserved loader/runtime variables (`PATH`, `LD_PRELOAD`, `YARDDOG_WORK_DIR`, etc.). Never put secrets here — secrets belong on `environment.variables` or `target.variables` as `{ "secret": "..." }`.
- **Snapshot & SSH execution rules (crucial!)**:
  - **Recommended layout**: Put each script in its own subfolder beside the process file, e.g. `steps/migrate/step.sh`. When a script is in its own folder (not directly in the `.process.json` folder or at the repository root), release snapshots capture that folder.
  - **SSH target behavior**: `SshTargetExecutor` copies **only the single `scriptPath` file itself** (`scp` to `.yarddog/scripts/<basename>`) and runs it with `bash` inside `$YARDDOG_WORK_DIR`. It does **not** automatically upload sibling files next to `step.sh`! If a step on an SSH target needs auxiliary data files, deliver them through a package (`DirectoryGetPackageStepPlugin` / `MavenGetRepoArtifactsStepPlugin` / `NugetGetRepoArtifactsStepPlugin`), generate them inside `step.sh` (e.g. heredocs), or use `OciComposeStepPlugin` for `compose.yaml`.
  - Keep `scriptPath` as a relative path inside the config repository so release snapshots pin it.

### B. OCI Docker Compose Step (`OciComposeStepPlugin`)

Uploads a `compose.yaml` file and deploys the release's exact OCI image tag using `docker compose pull` + `docker compose up --detach --remove-orphans`. Works only with packages backed by `OciPackageRepositoryPlugin`.

- **`plugin`**: `"quantgebra.step.oci-compose.OciComposeStepPlugin"`
- **`instance`**:
  - `package` *(string, required)*: Logical package alias declared in `project.packages` (e.g., `"app"`).
  - `composePath` *(string, required)*: Relative path to the Compose file inside the config repository, resolved relative to the `.process.json` directory (absolute paths, `..` traversal escaping the config repository root, and symbolic links are rejected). Must exist as a regular file at validation time; uploaded as `compose.yaml` in `$YARDDOG_WORK_DIR` and pinned in release snapshots.
  - `projectName` *(string matching `^[a-z0-9][a-z0-9_-]*$`, required)*: Stable Docker Compose project name (`COMPOSE_PROJECT_NAME`), allowing subsequent deployments in new run directories to replace containers cleanly.
- **Writing the `compose.yaml` file**:
  - Reference the exact release image via required interpolation (never `:latest`):
    ```yaml
    services:
      app:
        image: ${DEPLOYMENT_IMAGE:?DEPLOYMENT_IMAGE is required}
        restart: unless-stopped
        volumes:
          - /srv/myapp/data:/data
    ```
  - **Persistent volumes**: Because every deployment runs in a fresh `$YARDDOG_WORK_DIR` (`<workDirectory>/<run-id>`), always use **absolute host paths** or **named Docker volumes** for persistent state — never relative `./data` bind mounts!
  - Target machines need `bash`, `docker` CLI with Compose v2 (`docker compose`), and Docker daemon access. If the OCI repository uses a `credential`, the step automatically logs into `$DEPLOYMENT_REGISTRY` using a temporary Docker config directory and masks `DEPLOYMENT_PASSWORD` in logs.

### C. Maven Artifact Download Step (`MavenGetRepoArtifactsStepPlugin`)

Downloads a classified Maven deployment archive and its `.sha256` file, verifies the checksum, and extracts the archive into `local-artifact/<package-alias>` inside `$YARDDOG_WORK_DIR`.

- **`plugin`**: `"quantgebra.step.maven-get-repo-artifacts.MavenGetRepoArtifactsStepPlugin"`
- **`instance`**:
  - `package` *(string, required)*: Logical package alias declared in `project.packages`.
- The package must use `MavenPackageRepositoryPlugin`. Subsequent `ScriptStepPlugin` steps can access the extracted files at `"$YARDDOG_WORK_DIR/local-artifact/<package-alias>"`.

### D. NuGet Artifact Download Step (`NugetGetRepoArtifactsStepPlugin`)

Downloads and extracts a release `.nupkg` package from a `NugetPackageRepositoryPlugin` repository onto the target at `local-artifact/<package-alias>` inside `$YARDDOG_WORK_DIR`.

- **`plugin`**: `"quantgebra.step.nuget-get-repo-artifacts.NugetGetRepoArtifactsStepPlugin"`
- **`instance`**:
  - `package` *(string, required)*: Logical package alias declared in `project.packages`.
- Subsequent `ScriptStepPlugin` steps in the same deployment run in the same `$YARDDOG_WORK_DIR` and can access extracted files at `"$YARDDOG_WORK_DIR/local-artifact/<package-alias>"`.

### E. Directory Package Upload Step (`DirectoryGetPackageStepPlugin`)

Uploads via `scp -r` (or bundles for outbound `workdog` workers) the release's `<path>/<package>/<version>/` folder from a `DirectoryPackageRepositoryPlugin` repository into `local-artifact/<package-alias>` inside `$YARDDOG_WORK_DIR` (replacing anything previously at that subpath).

- **`plugin`**: `"quantgebra.step.directory-get-package.DirectoryGetPackageStepPlugin"`
- **`instance`**:
  - `package` *(string, required)*: Logical package alias declared in `project.packages`.

### F. Polyglot Run Step (`RunStepPlugin`)

Executes a script file or direct executable across `bash`, `pwsh`, `python`, `uv`, `node`, or `exec` on SSH, local, or outbound `"type": "worker"` (`workdog`) targets, with typed literal or `{ "secret": "..." }` environment bindings and `STEP_OUTPUT` / `STEP_SUMMARY` support.

- **`plugin`**: `"quantgebra.step.run.RunStepPlugin"`
- **`instance`**:
  - `shell` *(`"bash" | "pwsh" | "python" | "uv" | "node" | "exec"`, optional, default `"bash"`)*: Interpreter mode.
  - `scriptPath` *(string, required unless `shell` is `"exec"`)*: Relative path to the script inside the config repository.
  - `executable` *(string, required when `shell` is `"exec"`)*: Direct binary executed without a shell.
  - `args` *(array of strings, optional)*: Positional arguments passed to the script or executable.
  - `env` *(`Record<string, string | { "secret": string }>`, optional)*: Step-level literal or server-secret environment bindings.

### G. Reusable Action Step (`ActionStepPlugin`)

Invokes a typed reusable `*.action.json` bundle either from the config repository (and pinned in the release snapshot) or from an external `*.action-repository.json` (`"npm"` / PackRat, `"git"`, or `"directory"`).

- **`plugin`**: `"quantgebra.step.action.ActionStepPlugin"`
- **`instance`**:
  - **Local config-repo action**: `{ "action": "<action-name>", "with": { ... } }`
  - **PackRat / npm package action**: `{ "repository": "<action-repo-name>", "package": "@scope/pkg", "version": "1.2.0", "action": "<optional-action-name>", "with": { ... } }`
  - **Git or directory repository action**: `{ "repository": "<action-repo-name>", "ref": "<optional-branch-tag-or-sha>", "action": "<action-name>", "with": { ... } }`
  - `with` values may be string/number/boolean literals, `{ "secret": "<credential-name>" }` (for `"type": "secret"` inputs), or `{ "variable": "<VAR_NAME>" }` binding any prior step's `STEP_OUTPUT` or YardDog release variable (`YARDDOG_RELEASE_VERSION`, `YARDDOG_PROJECT`, `YARDDOG_ENVIRONMENT`, `YARDDOG_PACKAGE_<UPPER_SNAKE_ALIAS>_NAME`, `YARDDOG_PACKAGE_<UPPER_SNAKE_ALIAS>_VERSION`, `YARDDOG_PACKAGE_<UPPER_SNAKE_ALIAS>_DIGEST`).

### H. Server-Side HTTP Webhook / Health Check Step (`HttpStepPlugin`)

Performs an HTTP(S) request with optional `{ "secret": "..." }` headers or `bearerSecret`, verifies expected status codes, and extracts JSON dot-path fields into `STEP_OUTPUT` for downstream steps.

- **`plugin`**: `"quantgebra.step.http.HttpStepPlugin"`
- **`instance`**:
  - `url` *(string, required)*: HTTP(S) URL.
  - `method` *(`"GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD"`, optional, default `"GET"`)*
  - `headers` *(`Record<string, string | { "secret": string }>`, optional)*
  - `bearerSecret` *(string, optional)*: Credential store secret sent as `Authorization: Bearer <secret>`.
  - `body` *(string or JSON object, optional)*
  - `expectedStatuses` *(array of HTTP status integers, optional, default `[200, 201, 202, 204]`)*
  - `timeoutSeconds` *(integer 1..300, optional, default `30`)*
  - `responseOutputs` *(`Record<string, string>`, optional)*: Maps output keys to JSON dot-paths in the response body.

---

## 3. Step Runtime Environment & Execution Model

Every step command executes with:
- **Working directory (`cwd`)**: `<target.workDirectory>/<run-id>`
- **Built-in environment variables**:
  - `YARDDOG_WORK_DIR`: Current deployment's isolated directory (`<workDirectory>/<run-id>`), shared across all steps of the same deployment on that target.
  - `YARDDOG_TARGET_DIR`: Base `workDirectory` of the target (use for state/caches that intentionally outlive a single deployment; old run directories are not auto-deleted).
  - `YARDDOG_SCRIPTS_DIR` *(SSH targets)*: `$YARDDOG_WORK_DIR/.yarddog/scripts`.
  - Plus all `environment.variables` overlaid with `target.variables` (target wins on key collision).
- **Secrets masking**: Any `{ "secret": "..." }` variable value (at least 4 characters long) and plugin-declared passwords (`DOWNLOAD_PASSWORD`, `DEPLOYMENT_PASSWORD`) are masked as `***` in stored `stdout`/`stderr` logs. Do not echo transformed forms (e.g., base64-encoded secrets), which literal masking cannot detect.
- **Concurrency, ordering, and timeouts**:
  - Steps run in array order. Each step completes across all matching targets (sequentially, in the order the environment lists its targets) before the next step begins.
  - Each step command has a **30-minute timeout**.
  - A deployment acquires a per-(project, target) lock across all targets its steps touch for the entire run, preventing concurrent deployments of the same project from colliding on a target.

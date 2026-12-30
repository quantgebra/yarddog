# Release Management: Transactional PackRat Staging, Sealed Dependency BOM & OIDC Public-Release Promotion

[← Back to YardDog README](../README.md)

This document defines the end-to-end release and promotion architecture across **YardDog**, **PackRat (`0.2.x`)**, and **GitHub Actions (`quantgebra/yarddog-workflows`)** — covering both deployable services and shared foundation libraries across TypeScript/npm, Python/PyPI, .NET/NuGet, Java/Maven, Generic Artifacts, and OCI container images.

---

## 1. Core Principles & System Responsibilities

Traditional Git-tag-triggered release pipelines (`git tag v0.2.0` &rarr; CI recompiles and publishes new binaries) conflict with environment promotion (`dev -> stage -> prod -> public-release`): rebuilding on tag means external users never receive the exact bytes validated in `dev`, `stage`, and `prod`, while publishing every intermediate `main` commit directly to `npmjs.org` or `pypi.org` permanently clutters public package histories.

### Architectural Invariant

> **CI compiles artifacts strictly once on `main` and stages them into an open PackRat transaction alongside build provenance and their exact lockfile-resolved runtime dependency BOM, sealing everything atomically on commit. Promoting a release through YardDog advances stage membership in PackRat (`dev -> stage -> prod -> public-release`). Crossing into `public-release` cascades monotonically across PackRat's SQL dependency graph (`artifact_dependencies`) and dispatches single-repo GitHub Actions workflows that copy those exact verified bytes to `npmjs.org`, `pypi.org`, `ghcr.io`, and GitHub Releases via OIDC Trusted Publishing.**

### Clear Three-Way Division of Labor

| System | Responsibility | Credentials Held |
| :--- | :--- | :--- |
| **YardDog** | **Environment & pipeline orchestrator:** Promotes immutable release snapshots across environments (`dev`, `stage`, `prod` canary waves, `public-release`), pulls packages/digests from PackRat's canonical read endpoints, and notifies PackRat (`POST /api/lifecycle/promote`) as releases advance stages. | PackRat `pr_…` read/promote key; SSH keys or outbound `wd_…` worker tokens for deployment targets. Zero npm/PyPI/GitHub publish keys. |
| **PackRat** | **Transactional artifact store, sealed dependency BOM & lifecycle engine:** Enforces transactional publishing across all 6 formats (`405` on bare pushes); stores immutable blobs, sealed provenance, and exact dependency edges (`ArtifactDependencyEntity` / `artifact_dependencies`) with **Dependencies** + **Used By** UI views and `/mcp` `find_dependents`; cascades stage promotions monotonically and dispatches `promote.yaml` on each public GitHub repo whose `public-release` head advances. | GitHub App (`actions: write` only, auto-minted short-lived tokens — zero 90-day rotating tokens). |
| **GitHub Actions** (`yarddog-workflows`) | **Build-once CI & single-repo OIDC public publisher:** Compiles on `main` into an atomic PackRat transaction; on `promote.yaml` dispatch, downloads the exact SHA-512/SHA-256-verified `.tgz` / `.whl` / OCI bytes from PackRat and publishes them byte-for-byte to `npmjs.org` / `pypi.org` / `ghcr.io` + cuts the GitHub Release. | PackRat `pr_…` upload key (CI) / read-only `pr_…` key (`promote.yaml`), short-lived GitHub `GITHUB_TOKEN`, and repo-scoped npm/PyPI OIDC Trusted Publishing. Zero cross-repo cascade PATs. |

To prevent circular CI loops, **build workflows trigger only on `push` to `main`, `pull_request`, and `workflow_dispatch` — never on `v*` tag pushes.**

---

## 2. Monotonic SemVer Patch Versioning (`<major>.<minor>.<patch>`)

Because `promote.yaml` publishes the exact `.tgz` or `.whl` archive originally built on `main` without modifying or repacking it, the `"version"` stamped inside `package.json` / `pyproject.toml` on `main` is the final release version string (`0.2.1`, never a `-dev.1` prerelease that SemVer `^0.2.0` ranges would reject).

### Deterministic `<major>.<minor>.<patch>` Calculation

1. **Auto-detected `<major>.<minor>` series anchor:** Keep `"<major>.<minor>.0"` (e.g. `"0.2.0"`) in the repository's designated manifest. CI locates the commit on `main` that introduced the current `<major>.<minor>.` series (`git log --first-parent --reverse -S'"version": "0.2.' --format=%H`), resetting `<patch>` back to `1` automatically whenever `<major>.<minor>` bumps.
2. **First-parent commit count (`--first-parent`):** `git rev-list --count --first-parent <series-anchor>..HEAD` counts merges/pushes onto `main` so merging a multi-commit feature branch increments `<patch>` cleanly by `+1`.
3. **Immutable registry floor check:** Query PackRat and public `npmjs.org` (or `pypi.org`) for the highest existing `<major>.<minor>.*` patch (`maxPublished`) across all workspace packages and use `max(firstParentCount, maxPublished + 1)`, making version collisions impossible.

### Zero PackRat URLs Committed in Public Git Repositories

Keeping PackRat private while building public open-source repositories requires **no `.npmrc` or `pip.conf` edits in Git or at promote time**:

- Neither `pnpm-lock.yaml` (which stores only version + `sha512-…` integrity when resolved via scoped registry configuration) nor `pyproject.toml` / `uv.lock` stores a private PackRat hostname.
- **Developer workstations** configure `@quantgebra:registry` / `UV_EXTRA_INDEX_URL` in personal `~/.npmrc` / `~/.config/uv/uv.toml` (outside Git), and **GitHub Actions CI** generates an isolated temporary `NPM_CONFIG_USERCONFIG` file (mounted into Docker BuildKit via `--mount=type=secret,id=npmrc`).
- **External open-source users** (with no `~/.npmrc`) automatically resolve dependencies from `npmjs.org` and `pypi.org`, matching the exact same `sha512-…` / `sha256:…` digests once promoted.

---

## 3. Strictly Transactional Publishing & In-Transaction Dependency Provenance

### All 6 PackRat Formats Stage Exclusively Through Transactions

In PackRat `0.2.0+`, canonical repository endpoints are **strictly read-only** (bare writes return `405 Method Not Allowed`), and post-commit metadata mutation (`PUT /api/provenance` / `packrat provenance set`) does not exist. Every publish opens a transaction (`POST /transactions`), stages artifacts into that transaction's isolated namespace, attaches provenance and dependencies while `open`, and seals everything atomically on `POST /transactions/:id/commit`:

| Format | Canonical Read Endpoint (`GET`/`HEAD` only) | Transactional Staging Endpoint (`open` transaction `:id`) |
| :--- | :--- | :--- |
| **Maven** | `/maven/<repo>/...` | `/transactions/:id/maven/<repo>/...` |
| **npm** | `/npm/main/...` | `/transactions/:id/npm/main/` (`npm publish --tag dev --registry .../transactions/:id/npm/main/`) |
| **NuGet** | `/nuget/main/v3/index.json` | `/transactions/:id/nuget/main/v3/index.json` &rarr; `PUT /transactions/:id/nuget/main/api/v2/package` |
| **PyPI** | `/pypi/main/simple/` | `POST /transactions/:id/pypi/main/` |
| **OCI** | `/v2/<oci-repo>/...` | `/v2/transactions/:id/<oci-repo>/...` (`docker push <oci-host>/transactions/<id>/<oci-repo>:<tag>`; `transactions` is a reserved top-level OCI namespace segment) |
| **Generic Artifacts** | `/artifacts/main/:package/:version/...` | `POST /transactions/:id/artifacts/main/:package/:version` |

If any build, upload, or metadata step fails before commit, CI cancels the open transaction (`POST /transactions/:id/cancel`), leaving zero partial packages or orphan tags visible to consumers.

### Exact Build-Time Dependency BOM (`ArtifactDependencyEntity` / `artifact_dependencies`)

Native package archives store loose version ranges (`"^0.2.1"` in npm `package.json`, `">=0.2.0"` in Python wheel `METADATA`, `"[0.2.0, )"` in NuGet `.nuspec`), while OCI container images expose no package dependency manifest at all. Traversing loose ranges at promote time risks promoting an untested newer library build that landed in PackRat after the application was built.

To replicate Maven's `flatten-maven-plugin` guarantee across every ecosystem, build provenance (`githubRepo`, `githubCommit`, `buildUrl`, `buildLabel`) and exact resolved `dependencies` (`StagedDependencyBundle[]`) are attached **inside the open transaction** (`POST /transactions` or `PATCH /transactions/:id/metadata`, or via CLI `packrat transaction start|update-metadata --github-env --dependencies-file <file>`) and sealed permanently into `artifact_dependencies` on `POST /transactions/:id/commit`:

- **TypeScript / Node.js (packages & OCI images):** `packrat-lockfiles.mjs` parses `pnpm-lock.yaml` or `package-lock.json` to extract each published package's (or container's) exact transitive runtime `(npm, packageName, resolvedVersion)` closure, substituting the newly stamped version for workspace siblings.
- **Python (wheels & OCI images):** `packrat-lockfiles.mjs` parses `uv.lock` to extract exact non-dev runtime `(pypi, packageName, resolvedVersion)` edges.
- **.NET / NuGet (packages & OCI images):** `packrat-lockfiles.mjs` parses `packages.lock.json` to extract exact runtime `(nuget, packageName, resolvedVersion)` edges.
- **Java / Maven:** Releases without an explicit dependency bundle automatically extract concrete non-test dependencies from their flattened `.pom` during `POST /transactions/:id/commit`.
- **OCI digest normalization:** OCI `StagedDependencyBundle` entries may identify their staged image by either a tag pushed in that transaction or its `sha256:…` manifest digest; PackRat normalizes the stored parent key to the immutable `sha256:…` digest at commit time.

PackRat surfaces these sealed edges in Level 3 **Dependencies** and **Used By** UI views as well as via the Streamable HTTP MCP tool `find_dependents` (`/mcp`).

---

## 4. End-to-End Pipeline & OIDC Public-Release Flow

### Separating `prod` Rollouts from `public-release`

Modeling **`public-release`** as a dedicated downstream stage in YardDog's pipeline DAG decouples production deploys (including hotfix bursts and progressive canary waves) from cutting public open-source releases:

```mermaid
flowchart LR
    Dev["dev"] --> Stage["stage"]
    Stage --> Canary["prod-canary (10%)"]
    Canary --> Wave["prod-wave (50%)"]
    Wave --> Prod["prod-full (100%)"]
    Prod --> Public["public-release"]
```

*(Private internal services use `dev -> stage -> prod` with no `public-release` stage; their promotions finish inside PackRat in milliseconds with zero external calls.)*

### Transactional Staging & Promotion Sequence

```mermaid
sequenceDiagram
    participant CI as GitHub Actions (ci.yaml)
    participant PR as Private PackRat Server
    participant YD as YardDog Server
    participant Promo as GitHub Actions (promote.yaml)
    participant Pub as npmjs.org / pypi.org / ghcr.io

    CI->>PR: 1a. POST /transactions (open txn with GitHub provenance)
    CI->>PR: 1b. Stage tarballs (/transactions/:id/npm/main/) or OCI (/v2/transactions/:id/...)
    CI->>PR: 1c. PATCH /transactions/:id/metadata (lockfile StagedDependencyBundle[]) + POST commit
    CI->>YD: 2. Optional POST /api/releases (pinned sha256:...) & auto-deploy to dev
    Note over YD,PR: Validated & promoted across stage and prod waves
    YD->>PR: 3. Promote to public-release via POST /api/lifecycle/promote (cascade=true)
    PR->>PR: 4. SQL traversal over artifact_dependencies: advance app@0.2.1 + barnowl@0.2.1 + siblings
    PR->>Promo: 5a. GitHub App workflow_dispatch: quantgebra/yarddog promote.yaml (0.2.1)
    PR->>Promo: 5b. GitHub App workflow_dispatch: quantgebra/barnowl-ts promote.yaml (0.2.1)
    Promo->>PR: 6. Download exact SHA-512/SHA-256-verified .tgz / .whl / OCI bytes (read-only pr_... key)
    Promo->>Pub: 7. OIDC Trusted Publish (--provenance) + crane copy to ghcr.io + GitHub Release v0.2.1
```

### Why PackRat Dispatches GitHub Actions Instead of Calling `npmjs.org` Directly

1. **No expiring 90-day publish tokens & future-proof against npm's bypass-2FA cutoff:** `npmjs.org` caps publish tokens at 90 days and phases out unattended bypass-2FA token publishing in favor of **OIDC Trusted Publishing** from hosted CI runners. Authenticating PackRat to GitHub via a **GitHub App** (`actions: write` only) means zero expiring publish tokens anywhere.
2. **Cryptographic Sigstore `--provenance` attestations:** Running `npm publish <tarball.tgz> --access public --provenance` (and PyPI OIDC Trusted Publishing) inside each repository's own GitHub Actions runner attaches verified Sigstore build attestations on `npmjs.com` and `pypi.org`.
3. **Zero cross-repo cascade secrets on GitHub:** Because PackRat traverses `artifact_dependencies` in SQL and dispatches `quantgebra/yarddog` and `quantgebra/barnowl-ts` independently, no GitHub repository ever needs a cross-repo PAT to trigger workflows on sibling repositories.
4. **Standalone libraries promote directly from PackRat too:** Promoting a standalone library (`barnowl-ts@0.2.1`) directly in PackRat's UI or CLI triggers the exact same GitHub OIDC public-release flow without requiring a deployment target in YardDog.

---

## 5. Monotonic Cascade Safeguards

When PackRat cascades `public-release` across `ArtifactDependencyEntity` (`artifact_dependencies`) edges:

1. **First-party runtime filter:** Only runtime dependencies hosted in PackRat cascade (`devDependencies` and third-party public packages like `express` or `fastapi` are ignored).
2. **Sibling monorepo expansion:** All packages committed together in the same PackRat transaction / `(githubRepo, githubCommit, version)` advance together so multi-package monorepos (`@quantgebra/yarddog-*`, `@quantgebra/workdog-*`, `@quantgebra/barnowl-*`) never drift onto mismatched public versions.
3. **Strict public monotonicity (`candidate > priorHighestAtPublicRelease`):**
   - If `yarddog@0.2.5` promoted `workdog@0.2.3` to `public-release` on Tuesday, and another service still built against `workdog@0.2.1` promotes to `public-release` on Wednesday, PackRat sees `0.2.1 <= 0.2.3` and **skips** dispatching `promote.yaml` for `0.2.1` — never clobbering public `latest` backwards.
4. **Self-contained public release notes:** Each dispatched `promote.yaml` generates GitHub Release notes purely from its own repository's commit/PR history (`generate_release_notes: true`), never leaking internal or private downstream service names into public library releases.

---

## 6. Reusable Workflows in `quantgebra/yarddog-workflows`

Reusable workflows and composite actions in **`quantgebra/yarddog-workflows@main`** stay tight and verification-free — handling PackRat registry setup, version stamping, transactional staging, lockfile dependency extraction, and byte-for-byte OIDC public promotion while leaving test matrices local to each repository:

1. **`.github/actions/setup-packrat-npm` (`scripts/setup-packrat-npm.mjs`):**
   - Writes an isolated temporary `.npmrc` under `$RUNNER_TEMP` routing `@quantgebra` (or custom `scope`) to `<PACKRAT_URL>/npm/main` and exports `NPM_CONFIG_USERCONFIG` without touching git-tracked files.
2. **`.github/workflows/publish-packages.yaml` (`scripts/packrat-publish-npm.mjs` + `scripts/packrat-lockfiles.mjs`):**
   - Computes monotonic `<major>.<minor>.<patch>` across git `--first-parent`, PackRat, and `npmjs.org`, stamps workspace `package.json` manifests (plus `gitHead` and optional `build-info.json`), rebuilds, and packs `.tgz` archives.
   - Extracts per-package runtime dependency closures from `pnpm-lock.yaml` / `package-lock.json` via `packrat-lockfiles.mjs`.
   - Opens a PackRat transaction (`POST /transactions`), stages every tarball via `npm publish --tag dev --registry .../transactions/:id/npm/main/`, attaches provenance + `dependencies` via `PATCH /transactions/:id/metadata`, and commits atomically (`POST /transactions/:id/commit`), cancelling the transaction on any failure.
3. **`.github/workflows/publish-oci.yaml` (`scripts/packrat-start-oci.mjs`, `scripts/packrat-post-oci.mjs`, `scripts/packrat-cancel-transaction.mjs`):**
   - Opens an OCI staging transaction (`packrat-start-oci.mjs`) and builds/pushes `${oci_registry}/transactions/${txn_id}/${oci_repository}:${version}` and `:main` via Docker Buildx (`secret-files: npmrc=...`).
   - Runs `packrat-post-oci.mjs` to extract runtime dependencies from `pnpm-lock.yaml`, `package-lock.json`, `uv.lock`, or `packages.lock.json`, attach them to the open transaction (`PATCH /transactions/:id/metadata` keyed by `IMAGE_DIGEST`), and commit (`POST /transactions/:id/commit`).
   - Only after the PackRat transaction commits, optionally registers the digest-pinned release in YardDog (`POST /api/releases`) and triggers an auto-deploy (`POST /api/deployments`) when `yarddog_project` is configured (omitted on `yarddog` itself). If Buildx or metadata attachment fails, `packrat-cancel-transaction.mjs` cancels the open transaction cleanly.
4. **`.github/workflows/promote-release.yaml` (`scripts/promote-npm-from-packrat.mjs`):**
   - Invoked by each repository's `.github/workflows/promote.yaml` (`on: workflow_dispatch`).
   - Downloads the exact SHA-512 & SHA-1 verified `.tgz` tarballs for `inputs.version` from PackRat `/npm/main` and publishes them byte-for-byte to `npmjs.org` with OIDC Trusted Publishing (`--access public --provenance --tag <dist_tag>`).
   - Copies OCI manifests/layers byte-for-byte from PackRat OCI to `ghcr.io` (`crane copy` for `:<version>` and `:latest` when `dist_tag == 'latest'`) without rebuilding, then creates Git tag `v<version>` and a GitHub Release via `GITHUB_TOKEN`.

> **npm OIDC reusable-workflow note:** npm Trusted Publishing validates the **caller** workflow filename in each package's repository (`.github/workflows/promote.yaml`), not the shared callee path in `quantgebra/yarddog-workflows`, and requires `permissions: id-token: write` on both the caller and callee workflows.

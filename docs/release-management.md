# Release Management: Build-Once PackRat Staging, Exact Provenance BOM & OIDC Public-Release Promotion

[← Back to YardDog README](../README.md)

This document defines the end-to-end release and promotion architecture across **YardDog**, **PackRat**, and **GitHub Actions (`quantgebra/yarddog-workflows`)** — covering both deployable services and shared foundation libraries across TypeScript/npm, Python/PyPI, .NET/NuGet, Java/Maven, and OCI container images.

---

## 1. Core Principles & System Responsibilities

Traditional Git-tag-triggered release pipelines (`git tag v0.1.0` &rarr; CI recompiles and publishes new binaries) conflict with environment promotion (`dev -> test -> prod -> public-release`): rebuilding on tag means external users never receive the exact bytes validated in `dev`, `test`, and `prod`, while publishing every intermediate `main` commit directly to `npmjs.org` or `pypi.org` permanently clutters public package histories.

### Architectural Invariant

> **CI compiles artifacts strictly once on `main` and publishes them into a private PackRat server (`dev` lifecycle stage) alongside their exact resolved build-time dependency BOM. Promoting a release through YardDog advances stage membership in PackRat (`dev -> stage -> prod -> public-release`). Crossing into `public-release` cascades monotonically across PackRat's SQL dependency graph and dispatches single-repo GitHub Actions workflows that copy those exact verified bytes to `npmjs.org`, `pypi.org`, `ghcr.io`, and GitHub Releases via OIDC Trusted Publishing.**

### Clear Three-Way Division of Labor

| System | Responsibility | Credentials Held |
| :--- | :--- | :--- |
| **YardDog** | **Environment & pipeline orchestrator:** Promotes immutable release snapshots across environments (`dev`, `test`, `prod` canary waves, `public-release`) and notifies PackRat (`POST /api/lifecycle/promote`) as releases advance stages. | PackRat `pr_…` promote key; SSH keys for deployment targets. Zero npm/PyPI/GitHub publish keys. |
| **PackRat** | **Artifact store, exact dependency BOM & lifecycle engine:** Stores immutable blobs, exact build-time dependency edges (`BuildDependencyEntity`), and `stage--<tag>` visibility; cascades stage promotions monotonically across first-party dependencies; dispatches `promote.yaml` on each public GitHub repo whose `public-release` head advances. | GitHub App (`actions: write` only, auto-minted short-lived tokens — zero 90-day rotating tokens). |
| **GitHub Actions** (`yarddog-workflows`) | **Build-once CI & single-repo OIDC public publisher:** Compiles on `main` into PackRat; on `promote.yaml` dispatch, pulls the exact verified `.tgz` / `.whl` / OCI bytes from PackRat and publishes them byte-for-byte to `npmjs.org` / `pypi.org` / `ghcr.io` + cuts the GitHub Release. | Read-only PackRat `pr_…` key (for `promote.yaml`), short-lived GitHub `GITHUB_TOKEN`, and repo-scoped npm/PyPI OIDC Trusted Publishing. Zero cross-repo cascade PATs. |

To prevent circular CI loops, **build workflows trigger only on `push` to `main` and `pull_request` — never on `v*` tag pushes.**

---

## 2. Monotonic SemVer Patch Versioning (`<major>.<minor>.<patch>`)

Because `promote.yaml` publishes the exact `.tgz` or `.whl` archive originally built on `main` without modifying or repacking it, the `"version"` stamped inside `package.json` / `pyproject.toml` on `main` is the final release version string (`0.1.33`, never a `-dev.33` prerelease that SemVer `^0.1.0` ranges would reject).

### Deterministic `<major>.<minor>.<patch>` Calculation

1. **Auto-detected `<major>.<minor>` series anchor:** Keep `"<major>.<minor>.0"` (e.g. `"0.1.0"` or `"0.2.0"`) in the repository's root manifest. CI locates the commit on `main` that introduced the current `<major>.<minor>` series (`git log -n 1 --first-parent -S '"version": "0.2.0"' --format=%H`), resetting `<patch>` back to `1` automatically whenever `<major>.<minor>` bumps.
2. **First-parent commit count (`--first-parent`):** `git rev-list --count --first-parent <series-anchor>..HEAD` counts merges/pushes onto `main` so merging a multi-commit feature branch increments `<patch>` cleanly by `+1`.
3. **Immutable registry floor check:** Query PackRat (and the public registry for open-source packages) for the highest existing `<major>.<minor>.*` patch (`maxPublished`) and use `max(firstParentCount, maxPublished + 1)`, making version collisions impossible.

### Zero PackRat URLs Committed in Public Git Repositories

Keeping PackRat private while building public open-source repositories requires **no `.npmrc` or `pip.conf` edits at promote time**:

- Neither `pnpm-lock.yaml` (which stores only version + `sha512-…` integrity) nor `pyproject.toml` / `uv` stores a PackRat hostname when configured via environment variables.
- **Developer workstations** configure `@quantgebra:registry` / `UV_EXTRA_INDEX_URL` in personal `~/.npmrc` / `~/.config/uv/uv.toml` (outside Git), and **GitHub Actions CI** injects PackRat registry env vars dynamically during the build job.
- **External open-source users** (with no `~/.npmrc`) automatically resolve dependencies from `npmjs.org` and `pypi.org`, matching the exact same `sha512-…` / `sha256:…` hashes once promoted.

---

## 3. Exact Build-Time Dependency Provenance ("Flatten-POM Everywhere")

Native package archives in most languages store loose version ranges (`"^0.1.0"` in npm `package.json`, `">=0.1.0"` in Python wheel `METADATA`, `"[0.1.0, )"` in NuGet `.nuspec`), while OCI container images expose no package dependency list at all. Traversing loose ranges at promote time risks promoting an untested newer library build that landed in PackRat after the app was built.

To replicate Maven's `flatten-maven-plugin` guarantee across every ecosystem, CI attaches the **exact resolved dependency closure** to PackRat's write-once provenance (`packrat provenance set` / `PUT /api/provenance`) immediately upon publishing to PackRat:

- **TypeScript / Node.js (packages & OCI images):** `--pnpm-lock ./pnpm-lock.yaml` (or `--npm-lock`) extracts exact runtime `(npm, packageName, version, sha512)` edges.
- **Python (wheels & OCI images):** `--uv-lock ./uv.lock` (or `--python-freeze`) extracts exact runtime `(pypi, packageName, version, sha256)` edges.
- **.NET / NuGet:** `--nuget-assets obj/project.assets.json` extracts exact runtime `(nuget, packageName, version)` edges.
- **Java / Maven:** Automatically extracted from flattened POMs on `Catalog.commit` (or via `--maven-pom` for JVM OCI container images).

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

### Promotion Sequence (Option A: PackRat Cascades & Dispatches GitHub OIDC)

```mermaid
sequenceDiagram
    participant CI as GitHub Actions (ci.yaml)
    participant PR as Private PackRat Server
    participant YD as YardDog Server
    participant Promo as GitHub Actions (promote.yaml)
    participant Pub as npmjs.org / pypi.org / ghcr.io

    CI->>PR: 1. Publish 0.1.33 (stage: dev) + exact lockfile provenance BOM
    CI->>YD: 2. Register Release 0.1.33 (sha256:...) & deploy to dev
    Note over YD,PR: Validated & promoted across stage -> prod waves (stage--stage, stage--prod)
    YD->>PR: 3. Promote to public-release -> POST /api/lifecycle/promote (cascade=true)
    PR->>PR: 4. SQL transaction: advance app@0.1.33 + barnowl@0.1.13 + monorepo siblings
    PR->>Promo: 5a. GitHub App workflow_dispatch: quantgebra/yarddog promote.yaml (0.1.33)
    PR->>Promo: 5b. GitHub App workflow_dispatch: quantgebra/barnowl-ts promote.yaml (0.1.13)
    Promo->>PR: 6. Download exact verified .tgz / .whl / OCI bytes (read-only pr_... key)
    Promo->>Pub: 7. OIDC Trusted Publish (--provenance) + GHCR :latest + GitHub Release v...
```

### Why PackRat Dispatches GitHub Actions Instead of Calling `npmjs.org` Directly

1. **No expiring 90-day publish tokens & future-proof against npm's bypass-2FA cutoff:** `npmjs.org` caps publish tokens at 90 days and phases out unattended bypass-2FA token publishing (February 28, 2027) in favor of **OIDC Trusted Publishing** from hosted CI runners. Authenticating PackRat to GitHub via a **GitHub App** (`actions: write` only) means zero expiring publish tokens anywhere.
2. **Cryptographic Sigstore `--provenance` attestations:** Running `npm publish <tarball.tgz> --access public --provenance` (and PyPI OIDC Trusted Publishing) inside each repository's own GitHub Actions runner attaches verified Sigstore build attestations on `npmjs.com` and `pypi.org`.
3. **Zero cross-repo cascade secrets on GitHub:** Because PackRat traverses the SQL dependency graph and dispatches `quantgebra/yarddog` and `quantgebra/barnowl-ts` independently, no GitHub repository ever needs a cross-repo PAT to trigger workflows on sibling repositories.
4. **Standalone libraries promote directly from PackRat too:** Promoting a standalone library (`barnowl-ts@0.1.13`) directly in PackRat's UI or via `packrat lifecycle promote` triggers the exact same GitHub OIDC public-release flow without requiring a dummy deployment target in YardDog.

---

## 5. Monotonic Cascade Safeguards

When PackRat cascades `public-release` across `BuildDependencyEntity` edges:

1. **First-party runtime filter:** Only `"runtime"` dependencies hosted in PackRat cascade (`devDependencies` and third-party packages like `express` or `fastapi` are ignored).
2. **Sibling monorepo expansion:** All packages in PackRat sharing the same `(githubRepo, githubCommit, version)` advance together so multi-package monorepos (`@quantgebra/yarddog-*`, `@quantgebra/barnowl-*`, `barnowl-*`) never drift onto mismatched public versions.
3. **Strict public monotonicity (`candidate > priorHighestAtPublicRelease`):**
   - If `yarddog@0.1.33` promoted `barnowl-ts@0.1.13` to `public-release` on Tuesday, and `packrat@0.1.19` (still built against `barnowl-ts@0.1.10`) promotes to `public-release` on Wednesday, PackRat sees `0.1.10 <= 0.1.13` and **skips** dispatching `promote.yaml` for `0.1.10` — never clobbering public `latest` backwards.
4. **Self-contained public release notes:** Each dispatched `promote.yaml` generates GitHub Release notes purely from its own repository's commit/PR history (`generate_release_notes: true`), never leaking internal or private downstream service names into public library releases.

---

## 6. Tight, Verification-Free Workflows in `quantgebra/yarddog-workflows`

Reusable workflows in **`quantgebra/yarddog-workflows`** (pinned via `@v1` across both public and private GitHub organizations) stay small and focused strictly on stamping, PackRat publishing, and OIDC public promotion — **never** bundling project-specific lint/test verification:

1. **Each repository keeps its own `verify` job locally** (SQLite, PostgreSQL, Python `uv`, browser checks, etc.).
2. **`publish-packages.yaml` (`on: workflow_call`, runs after `needs: [verify]` on `main`):**
   - Computes `<major>.<minor>.<patch>`.
   - Builds and publishes `.tgz` / `.whl` / OCI image to the configured target registry (private PackRat `dev` stage by default).
   - Runs `packrat provenance set` with `--github-env` and `--pnpm-lock` / `--uv-lock` to seal exact build dependencies.
   - Optionally registers the digest-pinned release in YardDog (`create-release`).
3. **`promote-release.yaml` (`on: workflow_call`, invoked by `.github/workflows/promote.yaml` on `workflow_dispatch`):**
   - Downloads the exact SHA-256-verified `.tgz` / `.whl` / OCI artifacts for `inputs.version` from PackRat using a read-only `pr_…` key.
   - Publishes those exact bytes to the configured public registries (`npmjs.org` via OIDC `--provenance`, `pypi.org` via OIDC, `ghcr.io` `:latest`) and creates Git tag `v<version>` + GitHub Release notes via `GITHUB_TOKEN`.

> **npm OIDC reusable-workflow note:** npm Trusted Publishing validates the **caller** workflow filename in each package's repository (`.github/workflows/promote.yaml`), not the shared callee path in `quantgebra/yarddog-workflows`, and requires `permissions: id-token: write` on both the caller and callee workflows.

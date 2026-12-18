# YardDog

YardDog is an open-source deployment automation server written in TypeScript. It deploys immutable release snapshots of
projects across pipeline stages and environments by running processes on local or SSH targets, and records every
release, deployment, step, and masked log output.

## Highlights

- **Git-native configuration:** Declarative JSON configuration (`*.target.json`, `*.package-repository.json`,
  `*.process.json`, `*.environment.json`, `*.pipeline.json`, `*.project.json`) validated upfront by schema, cross-file
  referential checks, and the standalone `yarddog-config` CLI.
- **Immutable release snapshots:** Creating a release pins exact package versions, optional `sha256:…` OCI container
  manifest digests, and a snapshot of the project's deployment processes and step files so rollbacks and promotions run
  what was tested.
- **Pipeline progression & targets:** Enforces stage ordering across environments, filters targets by tag expressions
  (`allOf`, `anyOf`, `noneOf`), and executes script, Docker Compose (OCI), Maven, NuGet (PackRat), and directory steps over
  OpenSSH or locally with automatic secret masking.
- **Authentication & scoped RBAC:** Powered by [BarnOwl](https://github.com/quantgebra/barnowl)
  (`@quantgebra/barnowl-*`) — local argon2id accounts, OIDC + PKCE providers with group-to-role mapping, `yd_…` API
  keys, service accounts, and fine-grained `view`, `deploy`, `deploy-to`, `sync-config`, and `admin` permissions.
- **Web UI, REST API, MCP & GitHub Actions:** Zero-build server-rendered Web UI, JSON REST API, built-in Streamable
  HTTP Model Context Protocol (`/mcp`) endpoint, downloadable LLM agent skills (`/api/skills.tar.gz`), and composite
  GitHub Actions for registering releases and syncing Git config repositories via HMAC/Bearer webhooks.

## Packages

All six workspace packages are published to [npmjs.org](https://www.npmjs.com/) under `@quantgebra/*`:

| Package | Directory | CLI Binaries | Purpose |
| :--- | :--- | :--- | :--- |
| `@quantgebra/yarddog-config` | [`yarddog-config/`](yarddog-config/README.md) | — | Configuration model, Zod schemas, cross-file readers/validators, and plugin contracts. |
| `@quantgebra/yarddog-plugins` | [`yarddog-plugins/`](yarddog-plugins/README.md) | — | Built-in step, target (`local`, `ssh`), and package repository (`oci`, `maven`, `nuget`, `directory`) plugins. |
| `@quantgebra/yarddog-config-tool` | [`yarddog-config-tool/`](yarddog-config-tool/README.md) | `yarddog-config` | CLI for validating configuration directories, assigning/checking UUIDs, and renaming entities across references. |
| `@quantgebra/yarddog-runtime` | [`yarddog-runtime/`](yarddog-runtime/README.md) | — | Deployment and process execution engine, release snapshotter, and SQLite / PostgreSQL MikroORM persistence. |
| `@quantgebra/yarddog-skills` | [`yarddog-skills/`](yarddog-skills/README.md) | `yarddog-skills` | Official LLM agent skills (`yarddog-config` and `yarddog-server`) plus a standalone installer CLI. |
| `@quantgebra/yarddog-server` | [`yarddog-server/`](yarddog-server/README.md) | `yarddog-server`, `yarddog-auth` | HTTP server, Web UI, REST API, `/mcp` endpoint, credentials & SSH key management, Git config repository sync, and account recovery CLI. |

Additional components in this repository:

- [`docker/`](docker/README.md): Hardened container image (`ghcr.io/quantgebra/yarddog-server`) and Docker Compose setup.
- [`.github/actions/create-release/`](.github/actions/create-release/README.md): Composite GitHub Action (`quantgebra/yarddog/.github/actions/create-release@main`) to register digest-pinned releases and trigger deployments from CI.
- [`.github/actions/sync-config/`](.github/actions/sync-config/README.md): Composite GitHub Action (`quantgebra/yarddog/.github/actions/sync-config@main`) to trigger a coalesced Git config reload and fail CI on validation errors.

## Quickstart

### Validate configuration from the CLI

Run the configuration CLI directly from npm (requires Node.js `>= 22.13.0`):

```bash
npx @quantgebra/yarddog-config-tool assign-ids ./my-config
npx @quantgebra/yarddog-config-tool validate ./my-config

# Install the official YardDog LLM agent skills into ~/.agents/skills:
npx @quantgebra/yarddog-skills install
```

### Run the server with Docker Compose

See [`docker/README.md`](docker/README.md) for production setup, volume ownership (`10001:10001`), and reverse-proxy
settings:

```bash
cd docker
YARDDOG_IMAGE=ghcr.io/quantgebra/yarddog-server:latest docker compose up -d
docker compose logs yarddog   # prints the one-time bootstrap invite link for the initial admin account
```

### Run the server via npm

```bash
npm install -g @quantgebra/yarddog-server
YARDDOG_DATA=./yarddog-data YARDDOG_PORT=8420 yarddog-server
```

For local account recovery against the server's data directory:

```bash
YARDDOG_DATA=./yarddog-data yarddog-auth help
```

## Workspace Development

Install all workspace dependencies from the repository root (requires Node.js `>= 22.13.0` and `pnpm` via Corepack):

```bash
corepack enable
pnpm install
```

Common workspace commands:

```bash
pnpm run check          # TypeScript typecheck (tsc --noEmit) + dependency-cruiser layer & cycle rules
pnpm test               # Run all Vitest behavior suites (SQLite in-memory; set TEST_DATABASE_URL for PostgreSQL)
pnpm run build          # Compile dist/ JavaScript and .d.ts declarations for all 6 packages
pnpm run config-tool -- validate yarddog-config/tests/fixtures/config
pnpm run auth-tool -- help
pnpm run skills-tool -- list
```

## Code Layout

The workspace separates the **engine** from the **product**:

- **Engine:** `yarddog-config` (the model of what is configured), `yarddog-plugins` (the shipped implementations of its
  contracts), and `yarddog-runtime` (what runs a configuration and keeps the records).
- **Product:** `yarddog-server` (authentication via `@quantgebra/barnowl-*`, RBAC, credentials, SSH keys, config
  repositories, Web UI, REST API, and MCP) and `yarddog-config-tool` (authoring and validation CLI).

Dependencies point strictly one way (enforced in CI by [`.dependency-cruiser.cjs`](.dependency-cruiser.cjs)):
`yarddog-plugins` and `yarddog-runtime` depend on `yarddog-config` and not on each other; `yarddog-server` depends on
`yarddog-runtime` and `yarddog-config` (and discovers plugins by directory at runtime); `yarddog-config-tool` depends on
`yarddog-config` and `yarddog-plugins`. Nothing in the engine imports from the product.

```text
yarddog-config/        shared configuration model, schemas, and plugin contracts
yarddog-plugins/       built-in step, target, and package-repository plugins
yarddog-runtime/       deployment & process execution engine and persistence
yarddog-skills/        official LLM agent skills (yarddog-config, yarddog-server) and installer CLI
yarddog-server/        HTTP server, Web UI, REST API, MCP server, and auth CLI
yarddog-config-tool/   CLI for validating config repositories and managing entity IDs
docker/                container image (Dockerfile) and Docker Compose templates
.github/actions/       reusable GitHub Actions for release creation and config syncing
```

Each package keeps its behavior suites, fixtures (`tests/fixtures`), and helpers (`tests/support`) in a `tests/`
directory alongside `src/`. A test lives in the lowest package that can see everything it exercises.

## Dependency Metrics & Architecture Graphs

Dependency rules and coupling reports use [dependency-cruiser](https://github.com/sverweij/dependency-cruiser) (rendering
SVG graphs also requires Graphviz, e.g. `brew install graphviz`). Output goes to `reports/` (git-ignored):

```bash
mkdir -p reports

# Check architectural boundaries and circular dependencies:
pnpm exec depcruise \
  yarddog-config/src yarddog-plugins/src yarddog-config-tool/src yarddog-runtime/src yarddog-skills/src yarddog-server/src

# Module-level dependency graph:
pnpm exec depcruise \
  yarddog-config-tool/src yarddog-config/src yarddog-plugins/src yarddog-runtime/src yarddog-skills/src yarddog-server/src \
  --include-only "^(yarddog-config-tool|yarddog-config|yarddog-plugins|yarddog-runtime|yarddog-skills|yarddog-server)/src" \
  --prefix "file://$PWD/" \
  --collapse "^yarddog-(config|runtime|server)/src/(automation|deploy|authorization|plugins|utils|http)|^yarddog-plugins/src/[^/]+/[^/]+/[^/]+" \
  --output-type archi \
  | dot -T svg | pnpm exec depcruise-wrap-stream-in-html > reports/deps-modules.html
```

## CI Publishing

Packages and container images are published **exclusively by GitHub Actions** — local workstation publishing is blocked:

- **npm (`https://registry.npmjs.org/`):** [`.github/workflows/ci-and-publish.yaml`](.github/workflows/ci-and-publish.yaml)
  runs `pnpm run check`, `pnpm test`, and `pnpm run build`, then invokes
  [`scripts/ci-publish-npm.mjs`](scripts/ci-publish-npm.mjs) with npm `--provenance` attestations:
  - Pushes to `main` publish `${version}-dev.${revCount}.g${shortSha}` under `--tag dev`.
  - Prerelease git tags (`vX.Y.Z-beta.1`, `vX.Y.Z-rc.1`) publish under the matching dist-tag (`beta`, `rc`).
  - Release git tags (`vX.Y.Z`) publish under `--tag latest`.
- **GHCR (`ghcr.io/quantgebra/yarddog-server`):** [`.github/workflows/container.yaml`](.github/workflows/container.yaml)
  builds and pushes the hardened server container image with stamped build metadata.

## Contributing & Security

- Contribution guidelines and code conventions: [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md).
- Vulnerability reporting: [SECURITY.md](SECURITY.md).

## License

Apache-2.0 — see [LICENSE](LICENSE).

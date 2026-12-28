# `@quantgebra/yarddog-plugins`

Built-in package-repository and deployment step plugins for [YardDog](https://github.com/quantgebra/yarddog), implemented against the contracts in [`@quantgebra/yarddog-config`](../yarddog-config/README.md) and `@quantgebra/workdog-config` with standalone target-side Bash scripts packaged under `yarddog-plugins/scripts/`.

## Package Concept Map

`@quantgebra/yarddog-plugins` exposes `PLUGINS_DIRECTORY` at its root (`src/pluginsDirectory.ts`), dynamic plugin discovery trees under `src/quantgebra/<kind>/<plugin>/` (encoding the dotted plugin IDs loaded by `PluginRegistry`), and syntax-checked shell scripts on disk under `scripts/`:

```mermaid
flowchart TD
    subgraph Root["src/ — Discovery Entry Point"]
        PlugDir["pluginsDirectory.ts (PLUGINS_DIRECTORY)"]
    end

    subgraph Steps["src/quantgebra/step/ — Deployment Step Plugins"]
        OciStep["oci-compose/ (OciComposeStepPlugin & OciComposeStep)"]
        MavenStep["maven-get-repo-artifacts/ (MavenGetRepoArtifactsStepPlugin & Step)"]
        NugetStep["nuget-get-repo-artifacts/ (NugetGetRepoArtifactsStepPlugin & Step)"]
        DirStep["directory-get-package/ (DirectoryGetPackageStepPlugin & Step)"]
    end

    subgraph PackageRepos["src/quantgebra/package-repository/ — Artifact Registry Plugins"]
        OciRepo["oci/ (OciPackageRepositoryPlugin & OciPackageRepository)"]
        MavenRepo["maven/ (MavenPackageRepositoryPlugin & MavenPackageRepository)"]
        NugetRepo["nuget/ (NugetPackageRepositoryPlugin & NugetPackageRepository)"]
        DirRepo["directory/ (DirectoryPackageRepositoryPlugin & DirectoryPackageRepository)"]
    end

    subgraph Scripts["scripts/ — Target-Side Bash Execution Scripts"]
        OciSh["oci-compose-deploy.sh"]
        MavenSh["maven-get-repo-artifacts.sh"]
        NugetSh["nuget-get-repo-artifacts.sh"]
        DirSh["directory-report-package.sh"]
    end

    subgraph Contracts["@quantgebra/yarddog-config & @quantgebra/workdog-config"]
        StepBase["StepPlugin, Step, PackageRepositoryGetArtifactsStep, Command"]
        RepoBase["PackageRepositoryPlugin, PackageRepository, ReleaseSubject"]
    end

    OciStep --> OciRepo
    OciStep --> OciSh
    OciStep --> StepBase

    MavenStep --> MavenRepo
    MavenStep --> MavenSh
    MavenStep --> StepBase

    NugetStep --> NugetRepo
    NugetStep --> NugetSh
    NugetStep --> StepBase

    DirStep --> DirRepo
    DirStep --> DirSh
    DirStep --> StepBase

    OciRepo --> RepoBase
    MavenRepo --> RepoBase
    NugetRepo --> RepoBase
    DirRepo --> RepoBase
```

## Core Lifecycles

### 1. Dynamic Plugin Discovery & Dotted Identifier Registration

At configuration load time, `Configuration` passes `PLUGINS_DIRECTORY` to `PluginRegistry.load(...)` separately for `step` and `package-repository` plugins (alongside the built-in `ScriptStepPlugin`, `RunStepPlugin`, `HttpStepPlugin`, and `ActionStepPlugin` from `@quantgebra/workdog-plugins`). Each plugin's fully qualified config identifier is derived directly from its `<vendor>/<kind>/<plugin>/<ExportedClass>` path:

```mermaid
sequenceDiagram
    autonumber
    participant Cfg as Configuration (@quantgebra/yarddog-config)
    participant Reg as PluginRegistry (@quantgebra/workdog-config)
    participant FS as yarddog-plugins/src/quantgebra/*
    participant Plugin as StepPlugin / PackageRepositoryPlugin Subclass

    Cfg->>Reg: PluginRegistry.load(PLUGINS_DIRECTORY, "package-repository", PackageRepositoryPlugin)
    Reg->>FS: scan quantgebra/package-repository/{oci,maven,nuget,directory}/*
    loop Each discovered module export extending PackageRepositoryPlugin
        Reg->>Plugin: new PluginClass() (zero-arg constructor + configSchema)
        Plugin-->>Reg: instance registered under "quantgebra.package-repository.{plugin}.{Class}"
    end
    Reg-->>Cfg: PackageRepositoryPluginRegistry

    Cfg->>Reg: PluginRegistry.load(PLUGINS_DIRECTORY, "step", StepPlugin)
    Reg->>FS: scan quantgebra/step/{oci-compose,maven-get-repo-artifacts,nuget-get-repo-artifacts,directory-get-package}/*
    loop Each discovered module export extending StepPlugin
        Reg->>Plugin: new PluginClass() (zero-arg constructor + configSchema)
        Plugin-->>Reg: instance registered under "quantgebra.step.{plugin}.{Class}"
    end
    Reg-->>Cfg: StepPluginRegistry
```

### 2. Deployment Step `Command` Construction & Script Staging

At runtime, when `ProcessRunner` executes a deployment step against a `ReleaseSubject`, the step looks up the release's pinned package version (and optional `sha256:…` digest), reads credentials through the paired `PackageRepository`, marks password environment variables for `SecretMasker` redaction, and returns a `Command` referencing the real script under `yarddog-plugins/scripts/` plus any required file uploads:

```mermaid
sequenceDiagram
    autonumber
    participant Runner as ProcessRunner (@quantgebra/workdog-runtime)
    participant Step as OciComposeStep / *GetRepoArtifactsStep
    participant Rel as ReleaseSubject
    participant Repo as Paired PackageRepository (OCI / Maven / NuGet / Directory)
    participant Exec as TargetExecutor (SSH / Worker)

    Runner->>Step: command(releaseSubject)
    Step->>Rel: packageFor(packageAlias)
    Rel-->>Step: ReleasePackage (name, version, digest, packageRepository)
    Step->>Repo: resolve imageReference / download URLs & credentials()
    Repo-->>Step: endpoint metadata + optional BasicCredentials
    Step-->>Runner: Command("bash", [".../yarddog-plugins/scripts/{plugin}.sh"], env, secretEnvNames, uploads)
    Runner->>Exec: stage uploads + script & execute with SecretMasker redaction
```

## Shipped Plugins

In addition to the universal `@quantgebra/workdog-plugins` step plugins (`quantgebra.step.script.ScriptStepPlugin`, `quantgebra.step.run.RunStepPlugin`, `quantgebra.step.http.HttpStepPlugin`, and `quantgebra.step.action.ActionStepPlugin`), `@quantgebra/yarddog-plugins` ships:

| Fully Qualified `plugin` Name | Kind | Backing Script (`yarddog-plugins/scripts/`) |
| :--- | :--- | :--- |
| `quantgebra.package-repository.oci.OciPackageRepositoryPlugin` | `package-repository` | — |
| `quantgebra.package-repository.maven.MavenPackageRepositoryPlugin` | `package-repository` | — |
| `quantgebra.package-repository.nuget.NugetPackageRepositoryPlugin` | `package-repository` | — |
| `quantgebra.package-repository.directory.DirectoryPackageRepositoryPlugin` | `package-repository` | — |
| `quantgebra.step.oci-compose.OciComposeStepPlugin` | `step` | `scripts/oci-compose-deploy.sh` |
| `quantgebra.step.maven-get-repo-artifacts.MavenGetRepoArtifactsStepPlugin` | `step` | `scripts/maven-get-repo-artifacts.sh` |
| `quantgebra.step.nuget-get-repo-artifacts.NugetGetRepoArtifactsStepPlugin` | `step` | `scripts/nuget-get-repo-artifacts.sh` |
| `quantgebra.step.directory-get-package.DirectoryGetPackageStepPlugin` | `step` | `scripts/directory-report-package.sh` |

Lateral imports between sibling plugin directories are forbidden except from each artifact-deploying `step/<kind>` plugin to its matching `package-repository/<kind>` class, enforced by both `pnpm run check:layers` and `pnpm exec depcruise`.

### OCI Package Repository & Compose Step

- **`OciPackageRepositoryPlugin`:** Queries Docker Registry HTTP API v2 tag lists (GHCR, PackRat, registry v2) using anonymous or Basic/Bearer credential exchange, filters tags against `tagPattern` (excluding mutable tags like `latest`), sorts naturally, resolves immutable `sha256:…` manifest digests, and formats deep links to external registry UIs.
- **`OciComposeStepPlugin`:** Uploads the confined `composePath` as `compose.yaml`, sets `DEPLOYMENT_IMAGE` (pinned by digest when present), logs in via an isolated temporary `DOCKER_CONFIG` with `--password-stdin` when credentials are configured, and runs `docker compose pull` followed by `docker compose up --detach --remove-orphans` under a stable `COMPOSE_PROJECT_NAME`.

### Maven, NuGet & Directory Plugins

- **`MavenPackageRepositoryPlugin` & `MavenGetRepoArtifactsStepPlugin`:** Lists versions from `maven-metadata.xml`, verifies `.sha256` checksums when available, and downloads the selected Maven coordinate artifact onto the target host.
- **`NugetPackageRepositoryPlugin` & `NugetGetRepoArtifactsStepPlugin`:** Reads NuGet v3 service indexes (`PackageBaseAddress/3.0.0`, PackRat, NuGet.org), lists normalized versions, and downloads/extracts `.nupkg` archives on the target.
- **`DirectoryPackageRepositoryPlugin` & `DirectoryGetPackageStepPlugin`:** Enumerates `<path>/<package>/<version>/` folders on the server host and stages the selected version directory to `local-artifact/<package>` on the target before running `scripts/directory-report-package.sh`.

## License

Apache-2.0 — see [`LICENSE`](../LICENSE).

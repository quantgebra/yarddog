# yarddog-plugins

The plugins shipped with the server, written against the contracts in `yarddog-config` (see
[`yarddog-config/`](../yarddog-config/README.md)). They never import the server. A plugin is named in a configuration file
by its `plugin` field, and its own settings are the file's `instance`.

## How plugins are found

Plugins live in `yarddog-plugins/src/<vendor>/<kind>/<plugin>/`, where `<kind>` is `step` or
`package-repository`, and each plugin directory holds its classes and any supporting files it needs (the shipped ones
are under `yarddog-plugins/src/quantgebra/`). Each kind has its own `PluginRegistry`, filled by
`PluginRegistry.load(pluginsDirectory, kindDirectory, baseClass)`, which reads only the `<kind>` directories it was
given: it imports every module file inside every plugin directory of that kind and registers each exported class that
extends that kind's base class. A class of another kind is not registered, so a package repository plugin under `step/` is never
found, and a config file that names it as its `plugin` is refused as unknown.

| base class | contributes | lives in |
|---|---|---|
| `StepPlugin` | a kind of step | `yarddog-config/src/automation/config` |
| `PackageRepositoryPlugin` | a kind of package repository | `yarddog-config/src/deploy/config` |

A plugin is named by its fully qualified class name, which is what config files put in `plugin`: the vendor, the kind
directory, the plugin directories down to the module file, and the name the class is exported under, joined with dots
(`quantgebra.step.script.ScriptStepPlugin`). The loader works the name out from where the class is, so a plugin does not
declare one, it cannot be mistyped, and two plugins cannot share one unless they sit at the same place under the same
name. Folder names and export names may only contain letters, digits, `_` and `-`, so that a dot always separates
parts. A plugin class declares a zod `configSchema` for its `instance` and a `create` method. Plugin classes need a
constructor with no arguments. Other exports are ignored. A plugin that cannot be imported, a folder or export name
that cannot be part of a plugin name, or a plugin name registered twice within one kind, stops the server from starting.

Shipped plugins, all under `yarddog-plugins/src/quantgebra/`:

| plugin name (what `plugin` says in config) | kind |
|---|---|
| `quantgebra.step.script.ScriptStepPlugin` | step |
| `quantgebra.step.nuget-get-repo-artifacts.NugetGetRepoArtifactsStepPlugin` | step |
| `quantgebra.step.maven-get-repo-artifacts.MavenGetRepoArtifactsStepPlugin` | step |
| `quantgebra.step.directory-get-package.DirectoryGetPackageStepPlugin` | step |
| `quantgebra.step.oci-compose.OciComposeStepPlugin` | step |
| `quantgebra.package-repository.nuget.NugetPackageRepositoryPlugin` | package repository |
| `quantgebra.package-repository.maven.MavenPackageRepositoryPlugin` | package repository |
| `quantgebra.package-repository.directory.DirectoryPackageRepositoryPlugin` | package repository |
| `quantgebra.package-repository.oci.OciPackageRepositoryPlugin` | package repository |

Plugin directories do not import each other. The exceptions are `step/nuget-get-repo-artifacts`, which works on
NuGet package repositories and so uses `package-repository/nuget`, `step/maven-get-repo-artifacts`, which works on
Maven package repositories and so uses `package-repository/maven`, `step/directory-get-package`, which works on
directory package repositories and so uses `package-repository/directory`, and `step/oci-compose`, which deploys OCI
package repositories and so uses `package-repository/oci`; `pnpm exec depcruise` enforces these rules.

## The script step

A `script` step runs a script file, named by its `scriptPath`: a relative path inside the config repository, taken from
the folder that holds the process file (`steps/<name>/step.sh` beside it is the usual place). Absolute paths, `..`
traversal escaping the config repository root, and symbolic links are refused. Scripts are always files and never
written inline in the JSON, because a JSON string cannot hold a multi-line script. A script file that does not exist is
reported when the config is loaded, before anything runs.

## The directory package repository

A `directory` package repository is a folder of the server's machine, laid out as `<folder>/<package>/<version>/`. Each
version is a folder that holds whatever files make up that version, put there by whoever builds the package. Nothing
logs in to it, so it names no credential:

```json
{
  "id": "…",
  "name": "local-packages",
  "plugin": "quantgebra.package-repository.directory.DirectoryPackageRepositoryPlugin",
  "instance": { "path": "/Users/me/yarddog-packages" }
}
```

- `path` is required and absolute (`~` is not expanded).
- The versions of a package are the names of the folders in `<path>/<package>/`, sorted with numbers compared as
  numbers (`0.10.0` after `0.9.0`). Files and folders whose names start with a dot are not versions, so a build can
  write `.<version>` and rename it when it is complete. A package with no folder has no versions.
- The repository can be used when its folder is there and can be read.
- Do not change a version's folder once a release uses it: a release records only the version's name, and a
  deployment takes whatever is in the folder when it runs. Nothing guards against that but the builder refusing to
  write a version that exists.

The step that fetches a package from it is `quantgebra.step.directory-get-package.DirectoryGetPackageStepPlugin`,
configured like the NuGet and Maven ones with the logical name of the package (`"instance": { "package": "server" }`). It finds
the folder of the release's version when the step starts, and has the executor of the target put a copy of that folder
at `local-artifact/<package>` in the run's folder before its script runs (`scp -r` over SSH). What was there before is
replaced. The script only lists what came; unpacking an archive in
it is for the steps that follow. A version that is not there fails the step, naming the package and the version.

## The OCI package repository

An `oci` package repository lists image tags through the Docker Registry HTTP API v2. It works with GHCR and other
registries that implement the standard tag-list and authentication endpoints:

```json
{
  "id": "…",
  "name": "ghcr",
  "plugin": "quantgebra.package-repository.oci.OciPackageRepositoryPlugin",
  "instance": {
    "url": "https://ghcr.io",
    "tagPattern": "^sha-[0-9a-f]{7,40}$"
  }
}
```

- `url` is the registry's HTTP(S) origin, without a path. Package names are nested, lower-case OCI names such as
  `quantgebra/packrat`.
- `tagPattern` is a required JavaScript regular expression that says which tags are releases. It deliberately excludes
  moving aliases such as `latest` and branch tags. Use `^v?[0-9]+\.[0-9]+\.[0-9]+$` for simple semantic releases, or
  the SHA pattern above for the current PackRat SHA tags.
- Matching tags are deduplicated and sorted naturally, oldest first (`0.10.0` after `0.9.0`). Registries do not provide
  portable tag creation times, so the last version is the greatest sorted tag, not necessarily the most recently pushed.
- `credential` is optional. Without it the repository first tries anonymous access, including an anonymous Bearer token
  exchange. With it, the named login credential is used for Basic authentication or to obtain a Bearer token. For GHCR,
  the user name and a PAT with `read:packages` allow private-image access. Public images need no credential.
- Tag pagination is followed only on the registry's own origin. Responses, challenges and token payloads are validated;
  HTTP failures and timeouts are reported as repository errors.

## The OCI Compose step

`quantgebra.step.oci-compose.OciComposeStepPlugin` deploys the exact selected tag of an OCI package with Docker Compose:

```json
{
  "name": "Deploy application",
  "targets": { "allOf": ["packrat"] },
  "plugin": "quantgebra.step.oci-compose.OciComposeStepPlugin",
  "instance": {
    "package": "app",
    "composePath": "steps/compose/compose.yaml",
    "projectName": "packrat"
  }
}
```

- `package` is the logical package alias from the project. The selected release supplies both the package name and its
  exact version; the step never substitutes `latest`.
- `composePath` must be a relative path inside the config repository, resolved from the folder that holds the process
  file (absolute paths, `..` traversal escaping the config repository root, and symbolic links are refused). The file is
  checked when configuration loads, included in the release snapshot, and uploaded as `compose.yaml` in the run
  directory. Its image should use required interpolation:
  `image: ${DEPLOYMENT_IMAGE:?DEPLOYMENT_IMAGE is required}`.
- `projectName` is a stable Compose project name made of lower-case letters, digits, `_` and `-`, starting with a letter
  or digit. It lets a later release replace the earlier containers even though every run has a new working directory.
- The bundled script runs `docker compose pull` followed by `up --detach --remove-orphans`. If the repository has a
  credential, it first logs in with the password on standard input. That login uses a temporary Docker configuration,
  and the password is masked in step logs. Anonymous deployments skip login.
- The target needs Bash, Docker CLI with Compose v2, and access to the Docker daemon. Daemon access is root-equivalent:
  use a dedicated deployment SSH identity, not the application's runtime account. Persistent application data must use
  absolute host paths or named volumes, not paths relative to the run directory.

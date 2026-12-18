# yarddog-config

The configuration model that the server and the tools share: how a configuration is read and checked, with no database
and no web framework. The server (see [`yarddog-server/`](../yarddog-server/README.md)) and the config tool (see
[`yarddog-config-tool/`](../yarddog-config-tool/README.md)) read a configuration with this code, so what one accepts the
other accepts. Plugins (see [`yarddog-plugins/`](../yarddog-plugins/README.md)) are written against the contracts
defined here.

## What is in it

`yarddog-config/src` holds what it takes to read and check a configuration, with no database and no web framework:
- `plugins/`: the `PluginRegistry` that each kind of plugin is found through.
- `utils/`: the helpers for reading a file of configuration (`parseConfig`, `readJsonFile`, `checkIdentities`,
  `ConfigSources`, `requiredString`).
- `automation/config/`: `Process`, `Step`, `StepPlugin`, `Target` (with `LocalTarget` and `SshTarget`, and `TargetType`
  and `TargetTypes` for reading them), `TargetFilter`, `TargetRegistry` and
  `ProcessRegistry` (every process of the configuration). The JSON schema of a file format sits in the file of the class
  that it builds (`ProcessJsonSchema` in `Process.ts`). `AutomationContext` holds the step plugins and the types of target;
  `Process.read` reads a process file and creates its steps, and `TargetRegistry.read` reads the target files and
  creates each target through the type its `type` field names. A target here is only what its file says: the runtime
  has an executor for each type, which runs the commands.
- `deploy/config/`: `Project`, `Package`, `PackageRepository`, `Environment`, `EnvironmentReader`,
  `EnvironmentRegistry`, `Pipeline`, `PipelineRegistry`, `ProjectRegistry`, `ConfigDirectory` (which finds the
  configuration files of one folder by the kind their names tell), `ConfigRepository` and `ConfigRepositories` (the
  folders whose files are one configuration, and which of them a file is in), `Configuration` (reads and checks a whole
  configuration, which is how both the server and the config tool read it), and `ReleaseSubject`, which is what the
  steps that deploy a package need to know about a release.

## Config files

A config folder (the `resources/` folder here, usually a git repository of its own, see Config repositories below)
holds JSON files, and **what a file defines is told by its name**, `<name>.<kind>.json`, where the kind is one of
`target`, `package-repository`, `process`, `environment`, `pipeline` and `project`:

```text
resources/
  targets/local-development.target.json
  package-repositories/artifact-repo-packrat.package-repository.json
  environments/development.environment.json
  pipelines/development.pipeline.json
  projects/project-packrat-to-local/
    project-packrat-to-local.project.json
    processes/deploy.process.json
    processes/steps/say-hello/step.sh
```

The folders are up to you. Keep the processes of a project beside its project file, as above, or all the targets
together, or one folder per team: the server and the tools find the files by walking the whole config folder, except the
folders whose names start with a dot (such as `.git`) and `node_modules`. A JSON file with no kind in its name, such as
`package.json`, is not configuration and is left alone. A file named `<name>.<word>.json` whose word is **not** a kind
is an error, because it is most likely a typo that would leave a thing out of the configuration. Paths inside a file,
such as a step's `scriptPath`, are relative to the file.

The configuration is read when the server starts and again when a config repository is added, changed, removed or read
again (see below), and is kept in between, so a running daemon does not see changes to files until then. A configuration
that is not valid is never put in use: the one in use stays. No config worker or Redis service is required.

### Config repositories

The configuration can come from several **config repositories**, for instance one with the targets, environments and
pipelines that everybody shares and one for each team with its projects and processes. A config repository is a
**directory** on the machine of the server, or a **git repository** (on GitHub or anywhere else) that the server
fetches. A running server keeps its config repositories in its database, and administrators add, change, remove and
read them again on its Config page (see the server's README, "Config repositories"). The config tool takes either a
folder or a list file such as this one:

```json
{
  "repositories": [
    { "name": "shared", "type": "directory", "path": "shared-config" },
    { "name": "team-a", "type": "directory", "path": "/srv/team-a-config" }
  ]
}
```

A `path` in this startup list that is not absolute starts at the folder of the list.

For a repository managed on the running server's Config page, `location` identifies the folder or Git repository, and the
optional `path` selects the configuration folder relative to it. An empty or omitted `path` uses the root. This lets the
same source hold a README, documentation and unrelated files outside the configuration. Files that steps use, such as
scripts and Compose files, belong inside the selected `path` so release snapshots include them. A `path` must be relative
and cannot leave the selected folder or Git checkout.

The repositories together are **one configuration**: a
project in one can name an environment, a pipeline or a package repository from another, names and ids are unique
across all of them, and a thing that two repositories both define is an error naming both files. Each thing remembers
the repository and file it came from, which the api shows as its `origin`. Names of config repositories must be
unique.

### Identity: `id` and `name`

Projects, pipelines, package repositories, processes, environments and targets are each identified the same way in
their JSON files:

- `id` is a UUID that is **never changed**. It is what the records, the api and the UI refer to, so renaming a thing
  never loses its history. Missing or malformed ids are errors, and no two things of one kind may share an id. If an
  id is changed anyway, it is a different thing: what was recorded under the old id stays with the old id.
- `name` is what people call it, and it is what other config files use to refer to it: an environment lists its targets
  by name, a project names its package repository, its processes, its pipeline and the environment of each of its stages
  by name. Names are unique within a kind, and a
  reference is looked up when the file that holds it is read, so a name that nothing has is a problem of reading that
  file. A name may be changed freely, together with the places that use it (`config-tool rename` does that).

A thing's id is written into its file by the author, not by the server, so that the server never modifies the config
checkout it reads.

## Project configs

A project file (`my-project.project.json`) names the project's packages and the processes that act on it:

### Config layout: `plugin` and `instance`

Everything that can be extended by a plugin (steps and package repositories) is written the same way: `plugin`
names the plugin, and `instance` holds that plugin's own settings. Identity fields such as `id` and `name` stay
beside them. `instance` can be left out when the plugin has nothing to configure.

```json
{
  "id": "b8919a67-0b21-4004-a347-a200bac78064",
  "name": "My Project",
  "packages": {
    "app": { "name": "my-package", "packageRepository": "artifact-repo-packrat" },
    "database": { "name": "my-package-schema", "packageRepository": "artifact-repo-packrat" }
  },
  "processes": { "deploy": "Deploy my project" }
}
```

A project has one or more **packages**, each under a logical name (`app` and `database` above). A step that works with a
package says which one by that name, for example `"instance": { "package": "database" }` for the step that downloads a
package, so a process can be shared by projects whose packages are named differently. Reading the project fails when a
step uses a name that the project does not declare. The `packageRepository` of a package is the **name** of a
package repository, which is defined once, in a file of its own (`artifact-repo-packrat.package-repository.json`), so
that several projects can take their packages from the same place. A package repository file has an `id` and a `name`
like the other things, and the plugin that knows the kind of package repository:

```json
{
  "id": "0a5c7c4e-3a11-4b5f-9d53-0f6bd6e1d0a1",
  "name": "artifact-repo-packrat",
  "plugin": "quantgebra.package-repository.nuget.NugetPackageRepositoryPlugin",
  "instance": {
    "url": "https://packrat.example/nuget/main/v3/index.json",
    "credential": "packrat"
  }
}
```

The package repository does not hold its secrets. `credential` names the **credential** (a user name and a password)
that it logs in with, which the server keeps and an administrator adds on its Credentials page. For a NuGet or Maven repository,
when it is left out, the credential has the name of the package repository, written with lower case letters, digits and
dashes (`Artifact Repo` uses `artifact-repo`). An OCI repository instead uses anonymous access when it is left out. A
release or deployment that uses a package repository whose configured credential has not been added is refused, saying so.

`processes` names the process that the project uses for each of its **roles**. The role `deploy` is required, and its
process is what a deployment runs. The names are the `name` of process files, which are unique in the whole
configuration, so a process can sit anywhere, and a process that no project names (or that several projects name) is
fine: the automation server can run any process, with or without a project. A project does not list environments,
targets or package repositories: those are global. It names the `pipeline` its releases follow and the
environment of each stage (see Pipelines below).

A process file (`deploy-my-project.process.json`) lists the steps the same way (the plugins named in it are described
in [`yarddog-plugins/`](../yarddog-plugins/README.md)):

```json
{
  "id": "c1c2c3c4-0000-4000-8000-000000000001",
  "name": "Deploy my project",
  "steps": [
    {
      "name": "Get artifact",
      "plugin": "quantgebra.step.nuget-get-repo-artifacts.NugetGetRepoArtifactsStepPlugin",
      "instance": { "package": "app" }
    },
    {
      "name": "Run migration",
      "targets": { "allOf": ["db"] },
      "plugin": "quantgebra.step.script.ScriptStepPlugin",
      "instance": { "scriptPath": "steps/migrate/step.sh" }
    },
    {
      "name": "Say hello",
      "plugin": "quantgebra.step.script.ScriptStepPlugin",
      "instance": { "scriptPath": "steps/say-hello/step.sh" }
    }
  ]
}
```

The config is validated with zod when it is read, and an unknown `plugin` or a bad `instance` is reported with the
field that is wrong.

## Environments

An environment is a place projects are deployed to, such as `dev` or `prod`. Environments are global: one JSON file
one `<name>.environment.json` file each.

```json
{
  "id": "7c2f6d0e-52a4-4d38-9a38-f7e0f2f8d6b1",
  "name": "Prod",
  "variables": { "LEVEL": "warn", "TOKEN": { "secret": "prod-token" } },
  "targets": ["web-1", "db-1"]
}
```

- `id` and `name` identify the environment (see Identity above); a deployment names the environment by its `id`.
- `variables` are passed to every step as environment variables. A value is a literal string, which is configuration
  like the rest of the file (it is versioned, reviewed and part of the release's snapshot), or `{ "secret": "name" }`,
  the **secret value** that an administrator added under that name on the server's Credentials page. A secret is never
  in a configuration file: it is looked up when a step is about to run, so a changed secret is used at once, a
  deployment that needs one that has not been added is refused before it is queued, and a step never shows one in its
  log (see the server's README, "Credentials"). The names are lower case letters, digits and dashes, and each
  environment names the secret it wants (`dev-db-password`, `prod-db-password`), so which value a deployment uses can be
  read from the files. `{ "env": ... }`, which read the server's own process environment, is no longer accepted.
- `targets` lists, by name, the targets in the environment. A target can be in several environments. A name that no
  target file defines is refused when the server starts. The targets do not know which environments they are in.

Environments have no order of their own: the order is the business of the pipelines (see below).

## Pipelines

A pipeline (`<name>.pipeline.json`) is the path that releases take through **stages**, and a project names its pipeline
with `"pipeline": "<name>"`. A stage is only a name in the pipeline, such as `dev` or `prod`; the project says which of
its environments is each stage, so several projects can share one pipeline while deploying to different environments.

```json
{
  "id": "0f0a5a58-7e4f-4a58-9d3c-4a6b6c1b1f20",
  "name": "standard",
  "stages": [
    { "stage": "dev" },
    { "stage": "canary", "after": ["dev"] },
    { "stage": "prod", "after": ["dev", "canary"] }
  ]
}
```

and in the project file:

```json
"pipeline": "standard",
"stages": { "dev": "Dev", "canary": "Canary", "prod": "Prod" }
```

- `id` and `name` identify the pipeline (see Identity above). Stage names are unique within their pipeline and have no
  id.
- `stages` are the nodes of a directed acyclic graph: each names a stage and, in `after`, the stages that come directly
  before it. A repeated stage, an `after` that is not in the pipeline or is the stage itself, and a circle are errors
  that name the file.
- A project's `stages` map gives the environment (by name) of **every** stage of its pipeline. A stage that the pipeline
  lacks, a stage without an environment, an unknown environment and one environment for two stages are errors of
  reading the project. A project can only be deployed to the environments of its stages.
- A stage with no `after` is a first stage. A release can always be deployed to one.
- Any other stage can be deployed to when **at least one path** of successful deployments of that release leads from a
  first stage up to one of the stages directly before it (so `prod` above opens when the release succeeded in `dev`, or
  in `canary` after `dev`). A success counts only if such a path leads to it: a release deployed to `canary` without
  `dev` has not opened `prod`.
- Every deployment records its stage as well as its environment, so changing a project's `stages` later does not change
  what past deployments counted for.
- A deployment request for a stage that is not open is refused with a message naming the stages directly before it. A
  request with `isOutOfOrderAllowed` goes ahead anyway, and the deployment is recorded with `isOutOfOrder` set, so that it is
  visible afterwards.

## Targets

The machines (or folders) that processes run on are configured globally too, as one JSON file per target
(`<name>.target.json`):

```json
{
  "id": "0d1fd8aa-6b6d-4a45-b7ab-3f9cc2d0a6a5",
  "name": "web-1",
  "type": "ssh",
  "instance": { "user": "deploy", "host": "web-1.example" },
  "workDirectory": "/srv/automation",
  "tags": ["unix", "web"]
}
```

- `id` and `name` identify the target (see Identity above); the name is how environments list it.
- `type` is the kind of target, `local` or `ssh`, and `instance` is the settings of that kind (a `local` target has
  none). Targets are not plugins: both kinds are built in, and the runtime has the executor of each. A type that is
  not one of them is refused, listing the ones there are. The `ssh` settings are described below.
- `workDirectory` is the base folder on the machine for the work of deployments, and it is required. Each deployment
  works in a folder of its own inside it, named after the deployment's id (`/srv/automation/<deployment id>/`), and
  every step of the deployment runs there. A relative path starts where the target logs in (the home directory over
  SSH) or where the server runs (for a `local` target); `yarddog-work/<target name>` is a good choice. Steps see
  the deployment's folder as `$YARDDOG_WORK_DIR` and the base folder as `$YARDDOG_TARGET_DIR`, for anything that
  has to outlive one deployment. Folders of old deployments are not cleaned up. A step can have files or folders of
  the server's machine put into the deployment's folder before it runs (the `uploads` of its `Command`): a `local`
  target copies them, an `ssh` target sends them with `scp -r`, and whatever was at that place is replaced.
- `tags` are optional labels such as `unix`, `db` or `windows`. They are compared without regard to case, so a target
  keeps them lower-cased and without duplicates.
- `variables` are optional and work as those of an environment (literals, or `{ "secret": "name" }`). A step that runs
  on the target gets the variables of its environment with the target's own laid over them, so a target's value wins.

### The ssh target

An `ssh` target (`"type": "ssh"`) is described completely by its own file, and uses **none of the ssh settings of the machine the server
runs on** (`~/.ssh/config`, the user's keys, the user's `known_hosts`, the system config):

```json
"instance": { "user": "deploy", "host": "web-1.example", "port": 22, "credential": "payroll" }
```

- `user` and `host` are required. `port` is 22 when it is left out.
- `credential` is the **name** of the key to log in with. The key itself is not in the configuration: the server makes
  it (an administrator does that on its SSH page) and keeps it in its ssh directory. A target that names no credential
  uses the key named `default`. Only the name is configuration, the same way a secret in the environment is named by
  `...Env` fields, so a configuration is valid, and can be checked with the config tool, on a machine that has no keys.
- Which machines are trusted is not in the configuration either: the server trusts only the hosts that an administrator
  trusted on the SSH page, recorded in the `known_hosts` of its ssh directory.

Every `ssh` and `scp` call is made with `-F /dev/null` (no ssh configuration file at all, not even the system's),
`BatchMode=yes` (nothing is asked, so a password or passphrase prompt fails at once), `StrictHostKeyChecking=yes` with
only the server's `known_hosts`, `ConnectTimeout=30`, `-i <key>` with `IdentitiesOnly=yes`, and the port (`-p` for ssh,
`-P` for scp). Exit code 255 from ssh is reported as a failure to connect or log in. A key that does not exist is
refused before ssh runs, and a deployment is refused before it is queued while a target that its steps use has no key or
an untrusted machine (see the server's README, "SSH keys and trusted machines").

The machine that is deployed to needs the user, with the public key of the credential in its `authorized_keys` (or in
your directory, such as LDAP through `AuthorizedKeysCommand`).

### Which targets a deployment runs on

A deployment names a project and an environment. The run is given every target listed by that environment, and **each
step** of the project's deploy process selects the ones it runs on with a `targets` filter in the process file:

```json
"targets": { "anyOf": ["db", "unix"], "noneOf": ["windows"] }
```

A target is selected when it has every tag in `allOf`, at least one tag in `anyOf`, and none of the tags in `noneOf`.
A part that is left out or empty restricts nothing, and a step without a `targets` block runs on every target of the
environment. A step that selects no target refuses the whole deployment, with a message naming the step.

Steps run in order, and a step runs on all the targets it selects (one after another, in the order the environment
lists them) before the next step starts. The first failure ends the run. A run holds the lock of its project on every
target its steps use until it ends, so two deployments of one project never work on the same target at once.

# yarddog-runtime

The engine that runs processes and deployments, makes releases and keeps their records. It has no database setup, no
login, no ssh and no web server: those belong to the product built on it (see
[`yarddog-server/`](../yarddog-server/README.md)). It uses `yarddog-config` (see
[`yarddog-config/`](../yarddog-config/README.md)) for what is configured, and it does not use the plugins: a
configuration is given to it already read.

## What is in it

`yarddog-runtime/src`:
- `automation/`: the step plugins, the executors of the types of target and the runner, created by
  `AutomationServer.create`. It works on its own for a subject of any type. A target (in `yarddog-config`) is only what
  its file says; `TargetExecutors` finds the executor for its `type` (`LocalTargetExecutor`, `SshTargetExecutor`, in
  `automation/targets/`) which runs commands on it. `ProcessRunner` runs the steps of a process on the targets that they select, one
  at a time, holding a lock on each target; the runs (`ProcessRun`, which names its process and its target by id and by
  the name they had, and `StepRun`) are what the runner updates and also what is stored, with their table mappings
  (`ProcessRunSchema`, `StepRunSchema`). The `ProcessRunRecorder` is what the runner reports to, and `StepLogWriter`
  writes what a step prints, with the secrets that it was given hidden (`SecretMasker`).
- `deploy/`: the deploy domain on top of an `AutomationServer<Release>`: `Release`, `ReleaseService` (makes a release),
  `DeploymentRequest` and `DeploymentService` (deploys one), the records (`ReleaseRecord`, `DeploymentRecord`, the
  snapshots of configuration, and which config repositories and commits they were read from, `ConfigOrigin`) with their
  table mappings and repositories, `PackageCatalog` and the readiness interfaces
  (`TargetReadiness`, `PackageRepositoryReadiness`, `SecretReadiness`) through which the product says that something a
  release or deployment needs is not there yet.
- `ssh/`: what talking to machines over ssh needs: the ssh directory of the server (`SshDirectory`), the keys that targets
  log in with (`SshKeyStore`), the machines that are trusted (`SshHosts`, in a `known_hosts`), the options that every
  ssh and scp call is made with (`SshOptions`) and `RunProcess`. Which of it an administrator may change is the
  product's business.
- `configuration/`: the config repositories that the configuration is read from (`ConfigRepositoryRecord` and its
  store) and what it takes to read them: `GitClient` and `GitSupport` (fetching a commit of a git repository into a
  folder of its own, with a key of the server or an access token), and `ConfigRepositorySync`, which turns the
  definitions into the repositories and origins of a configuration, reads a repository again, and reads the git ones
  again on their interval, one change at a time. It asks a `ConfigurationReloader`, which the product provides, to put a
  configuration in use.
- `credentials/`: `CredentialStore`, the secrets that are not keys: logins for package repositories and secret values for
  variables, one file each in a folder that only the server can enter. It is the `CredentialSource` that the
  configuration asks, each time a secret is used.
- `authorization/`: who may do what, as the runtime enforces it: `Actor` (who is asking and what they may do), `Grant`
  and `Permission`. How an `Actor` is found (logging in, rules, groups) is the product's business.
- `RuntimeSchemas.ts`: the table mappings of every record of the runtime, which a database registers along with its own.
  The classes that read and write records take an `EntityManager` and never open a database themselves.

`automation` does not know the deploy domain: it runs a process against a subject of any type. The deploy configuration
classes in `yarddog-config` are generic over that subject in the same way (`Project<TSubject>`), and only the runtime
says that the subject is a `Release`. `pnpm exec depcruise` enforces these boundaries, and that the runtime knows
nothing of the product.

## Tests

`yarddog-runtime/tests` holds the tests that need only the runtime and the configuration model, with
`tests/support/MemoryDatabase.ts`, a database in memory with the tables of the runtime. Tests that also need the shipped
plugins or the assembled server are in `yarddog-server/tests/runtime/`.

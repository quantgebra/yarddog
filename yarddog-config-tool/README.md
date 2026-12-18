# yarddog-config-tool

`yarddog-config-tool/src` is a program, not a library: `ConfigTool` runs the commands described below, `IdAssigner`
edits the text of the files that need an id, and `Renamer` renames a thing and the references to it. It uses only `yarddog-config`
and the plugins, so it needs neither the database nor the web framework.

The configuration lives in a repository of its own (see [`yarddog-config/`](../yarddog-config/README.md) for the layout of
its files), and the config tool is for the people who edit it. It reads a configuration directory with the same code as
the server, so what it accepts is what the server accepts.

```bash
pnpm run config-tool -- validate <config directory>
pnpm run config-tool -- assign-ids <config directory> [--check]
pnpm run config-tool -- regenerate-id <file>...
pnpm run config-tool -- rename <kind> <old name> <new name> [<config directory>]
```

- `validate` checks the targets, the package repositories, the processes, the environments (against the targets they
  list), the pipelines and every project (against the package repository, the processes, the pipeline and the
  environments
  it names), with the plugins they use, and
  reports **every** problem it finds with the file it is in, not only the first. A file named like a configuration
  file but of no known kind is a problem too. It exits `0` when the configuration is valid, `1` when it is not, and `2`
  when the command was used incorrectly, so it can be a step of the configuration repository's CI. The secrets that
  package repositories need are looked up when they are used, so a configuration can be validated on a machine that
  does not have them.
- `assign-ids` gives every target, package repository, process, environment, pipeline and project that has no `id`
  (or an empty
  one) a new UUID. It edits the text of those files in place and changes nothing else in them, so the change to review
  is one line. With `--check` it writes nothing and only lists the files that lack an id, exiting `1` if there are any.
- `regenerate-id` gives a new id to a file that was copied from another with its id, which `validate` reports as a
  duplicate.
- `rename` renames a target, a package repository, a process, an environment or a pipeline (the kinds are `target`,
  `package-repository`, `process`, `environment` and `pipeline`), and changes every reference to it by name: the
  environments that list a target, and the projects that name a package repository, a process, an environment or a
  pipeline. Stage names are not renamed by the tool: they are written in a pipeline file and in the projects that use
  it. Nothing is written unless all the files can be edited, the new name must not
  be taken, and only the names change, not the rest of the text of the files.

The directory defaults to the current directory when it is left out. Apart from ids and renamed names, the tool never
changes anything, and the server never writes to the configuration at all.

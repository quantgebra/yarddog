# yarddog-server

The product built on `yarddog-runtime`: it makes the runtime usable by people. It adds who logs in, the secrets and keys
that deployments need, where the configuration comes from, the api and the user interface, and the daemon that serves
them. It uses `yarddog-runtime` (see [`yarddog-runtime/`](../yarddog-runtime/README.md)) to run processes and
deployments and to keep their records, and `yarddog-config` (see [`yarddog-config/`](../yarddog-config/README.md)) for
the configuration. It finds the plugins (see [`yarddog-plugins/`](../yarddog-plugins/README.md)) by their folder and
never imports them.

## What is in it

`yarddog-server/src`: the program and what assembles the parts are at its root, beside the folders of the features:
- `Main` (`Main.ts`): the program. It creates the deploy server, starts the http server in front of it and shuts both
  down on a signal; starting the file runs it (see Daemon below).
- `DeployServer` (`DeployServer.ts`): the runtime, the features below and the records database put together, created by
  `DeployServer.create`. `DeployServerConfig` names its plugins folder and the folders of everything it keeps, and
  `LiveConfiguration` holds the configuration in use, which is replaced when a new one has been read and found valid.
- `Database` (`Database.ts`): opens the SQLite database and registers the table mappings of every record: the runtime's
  (which `yarddog-runtime` lists) and those of the features below. It is at the root because it depends on all of them;
  the classes that keep records take an `EntityManager` and never see it.
- `http/`: the http face of a deploy server (`HttpServer`, built on Express), where it listens (`HttpServerConfig`), and
  the resources of the api (`ApiResource` and its subclasses) and the pages. It only translates requests into calls on
  the deploy server, and nothing else imports it.
- `permissions/`: what people may do. Who they are is the `auth` package's (see [`auth/`](../auth/README.md)):
  users, roles, logins, accounts of the server, OIDC providers, api keys and the settings of logging in, which this
  server opens on its own database. `Permissions` turns the `UserRecord` that the package recognizes into the `Actor`
  that the rest of the server asks, with the grants that the rules (`GrantRule`, whose vocabulary is in
  `yarddog-runtime/authorization`) and the roles that the server makes (`GeneratedRoles`, one for each config
  repository, project and environment) give its roles. Rbac's `RoleService.roleNamesOfLogin` works them out for a login,
  including mapped provider groups, and `RoleService.roleNamesOfUser` works them out for an api key from the user's
  assigned roles and latest provider groups. It is also the rbac package's policy: it says how many rules name each role.
  The people that have admin are
  administrators. `RuleService` is the rules as administrators change them, kept in the table
  `grant_rule`, and `PermissionRecord` keeps the permissions that the program has. `AuthToolMain.ts`, at the root,
  runs the package's auth tool on this server's database.

  The http side comes from `@quantgebra/barnowl-http`: `LoginSessionGate` recognizes the cookie on pages, `ApiKeyGate`
  recognizes only bearer keys on the api, and the provider login flow drives the redirects. `HttpServer` gives the gates
  what is YardDog's own: the actor that `Permissions` makes of someone, who may come in, the pages that need no login,
  and the page of a refusal. The
  pages are YardDog's, in `http/auth/`, `http/auth/local/`, `http/auth/oidc/` and `http/auth/apikey/`, and the
  cookie's name is in `http/auth/YardDogSessionCookie.ts`.
- `credentials/`: what administrators do about the secrets that are not keys (logins for package repositories and
  secret values for variables): `CredentialService` (permission, and where each is used). The secrets
  themselves are kept by `CredentialStore` in `yarddog-runtime/src/credentials`.
- `ssh/`: what administrators do about the keys that targets log in with and the machines that are trusted (`SshService`:
  permission); the keys, the known hosts and the options of ssh are in `yarddog-runtime/src/ssh`.
- `configuration/`: what administrators do about the config repositories that the configuration is read from
  (`ConfigRepositoryService`: permission, and what is entered for a repository). Reading them, git, and the
  records are in `yarddog-runtime/src/configuration`.

`yarddog-runtime` does not know any of these, and `automation` there does not know the deploy domain: it runs a process
against a subject of any type, and only the runtime says that the subject is a `Release`. `pnpm exec depcruise` enforces
these boundaries.

## User interface

The same server serves a user interface, **made on the server**: each page is a [Mustache](https://mustache.github.io)
template in `yarddog-server/ui/views/`, filled in by a page class in `yarddog-server/src/http/pages/` and put inside the
shell in `yarddog-server/ui/views/layout.html`. It shows deployments (with their steps and what each step printed),
process runs, releases, projects, pipelines, environments, targets, processes, and the config repositories with what
each defines. Two things are started from it: **making a release** and **deploying a release** (see "Releases and
deploying them" below). `/` leads to the deployments.

| path | page |
|---|---|
| `/deployments`, `/deployments/{id}` | the latest deployments, filterable; one deployment, with its steps and output |
| `/process-runs`, `/process-runs/{id}` | the latest runs, and one run with its steps |
| `/releases`, `/releases/new`, `/releases/{id}` | the releases; making one; one release with its deploy form |
| `/projects`, `/projects/{id}` | the projects; one with its processes, pipeline stages and latest deployments |
| `/package-repositories`, `/package-repositories/{id}` | where packages come from, and which ones projects take |
| `/package-repositories/{id}/packages/{name}` | the versions that the package repository has of one package |
| `/pipelines`, `/environments`, `/targets`, `/processes`, `/config` | what is configured, and where it is defined |
| `/llm-tools` | the shipped LLM skills (with `.tar.gz` download and symlink commands) and the `/mcp` server setup guide |

How it works:
- Each group of pages is a class that extends `PageResource` (`DeploymentsPage`, `ProjectsPage`, and so on), like the
  resources of the api extend `ApiResource`. It reads from the deploy server, builds a **view model** of plain data, and
  asks the `PageRenderer` for the template of that name. `HttpServer` mounts a list of them.
- Templates have no logic. What a template needs to decide on is a flag in the model (`open`, `first`, `selected`).
  A template can be used inside another, such as `steps.html`, which a deployment and a process run both show.
- Mustache escapes everything it is given, so a name, an error message or what a step printed is never taken for
  markup; the shell and the templates are the only html.
- The templates are read when the server starts, so changing one takes a restart. Files that are served as they are
  (`style.css` and `live.js`) are in `yarddog-server/ui/public/`.
- The pages work without JavaScript. `live.js` only shows times in the viewer's time zone (the server writes them in
  UTC), submits a filter when it is changed, and refreshes a page that shows something that is still running every few
  seconds, keeping open steps open.
- A page that is not there is an html page with the status 404; anything under `/api` stays a JSON answer.

### Releases and deploying them

A release is made on purpose, before anything is deployed: a **version label** plus **one version for every package**
of the project. The form (`/releases/new`) offers each package's versions from its package repository, newest first
with the latest chosen; a version that the repository does not have is refused, and so is a label the project has
already (the refusal links to that release, since a release is never changed). An empty label is the first package's
version.

A release also pins **the configuration it runs with**. When it is made, the server takes a snapshot of the project
file, the processes the project names, and the files that their steps use (for a `script` step: the script, and
everything in its folder when it sits in a folder of its own), and keeps it in the database. The release records the
snapshot's hash, which covers every path and every byte, so it is the same for the same configuration on any machine and
changes when any of it does. Files are stored once by their own hash, so releases of an unchanged configuration cost
nothing, and a changed script adds only itself. Targets, environments, pipelines and package repositories are not in the
snapshot: they change on their own, and a release is deployed to them as they are. A file over 1 MB, or a snapshot over
8 MB, refuses the release, and the files should hold no secrets, since they are kept (and listed on the release's page
and in `GET /api/releases/{id}` under `config`) for as long as the release is. A release made before snapshots were kept
has no hash.

**A deployment runs from the snapshot.** When a deployment is requested, the server writes the release's snapshot to a
folder named by its hash under `YARDDOG_SNAPSHOTS` (default `config-snapshots` in the data folder), reads the deploy
process from there, and runs it, so its steps use the scripts the release was made with, however the current files have
changed since. The project file in the snapshot says which process is the deploy process; the targets, environments and
pipeline are the current ones, as is who may deploy, and the stage mapping and gating of the project as it is now. The
folder is written once and checked against the stored hashes every time it is used, and is written again if anything in
it was changed, so what runs is always what was kept. The folders can be deleted at any time and are made again when
needed. A release whose snapshot is not stored, whose process cannot be read now (a step plugin was removed), whose
process uses a package the release has no version of, or that does not fit the project's current packages is refused
with the reason. A release from before snapshots were kept runs the current files.

**Running the current files instead.** Fixing a deploy script does not fix releases that already exist; make a new
release, or deploy the old one with the project's current files: the release page has a checkbox for it, and the api
takes `"shouldUseCurrentConfig": true`. A reason (`note`) is needed, as for going out of order. The server then takes a
snapshot of the files as they are at that moment, stores it like any other and runs from it, so what ran can be looked
at and run again. The deployment records the hash of the snapshot it ran (`config.hash`) and that the current files
were chosen (`config.areCurrentFiles`), and the release page says when the project's files have changed since the release
was made (`config.isChangedSince` in the api).

Every deployment also records `environmentHash`: the hash of the files that define its environment and the environment's
targets, as they were when it was requested. Environments and targets are not pinned, since they change on their own
(a host is replaced); the hash only says whether two deployments went to the same thing, and the files can be found in
the history of the config repository.

**Where the configuration came from.** A release and a deployment each record `config.origins`: the config repositories
that the configuration in use was read from when the release was made or the deployment was requested, with its
configuration path and, for a git repository, its address, its branch, tag or commit as chosen, and the **commit** that
was read; a folder has no commit
(its files are only as they were on disk then). So the exact files of a release, or the environment and targets that a
deployment went to, can be found in git even after the repository has moved on. The commit is the one in use, which is
the last one that made a valid configuration, not one that was fetched and refused. The release and deployment pages
show it, and a record made before this was kept says that it was not recorded (`null` in the api, which is not the same
as an empty list: a configuration with no config repository).

Step paths (`scriptPath`, `composePath`) must be relative paths inside the config repository (never absolute paths or
symbolic links escaping the repository), so every release snapshot pins the exact files it runs with.

A deployment is then started from the release's page, or `POST /api/deployments`, by choosing an environment. It is
recorded as `queued` at once, becomes `running` when it has its turn (a deployment waits for others that use the same
target), and ends `success` or `failure`; the request returns without waiting. Deploying out of order, which the
pipeline does not allow yet, needs a note saying why. Both records keep who asked (`requestedBy`) and the note. A
deployment or run that was waiting or going on when the server stopped is marked failed at the next start.

Who may do it: making a release needs the `deploy` permission for the project; a deployment needs `deploy` for its
project and `deploy-to` for its environment. The api needs a login and the secret of the session (`X-CSRF-Token`), as
the forms do, or, for a script, an api key (see **Api keys**).

## Authentication and authorization

Who is asking, and what they may do, is decided by the **auth settings**, which administrators change on the
**Authentication** page (`/admin/auth`); there is no file to edit. People can log in with an **account of this
server** (a user name and a password) and/or through any number of **OIDC providers**. OIDC (OpenID Connect) is the
standard way to log in with an identity provider such as Authentik, Auth0, Keycloak, Microsoft Entra or Google: it is
OAuth 2.0 with an added ID token that says who logged in. A provider can itself offer Google, Microsoft and other
logins (Authentik calls them *sources*), so the server needs only the one provider.

There is no setting for the address that people reach the server at: each request says it. Links, the redirects of
providers and the origin that a form must come from are made from the address of the request, as a reverse proxy in
front of the server gives it (`X-Forwarded-Proto` and `X-Forwarded-Host`) or else as the request has it, and the cookie
of a login is only sent over https when the request came over https. Behind nginx, pass the host on
(`proxy_set_header Host $host;` or `X-Forwarded-Host`); Caddy and Traefik do by default.

A login lasts 480 minutes (8 hours); there are no refresh tokens. The providers and the rules are kept in the
database and changed on the page, and a change takes effect at once. The people in the role `administrators` always
administer the server: the role is built in, cannot be removed or given a rule, and only who is in it changes. A new
server starts with no provider, and the rules that `global-viewers` view and `global-deployers` deploy. Nothing stops
an administrator from removing every way that an administrator can log in; whoever runs the server gets back in with
`pnpm run auth-tool -- reset-link <user name>`, a link to choose a new password for an account of the server that is
in `administrators`. The tool knows nothing of roles: an account that `create-invite` makes is in none. The page has:

- **OIDC providers:** each has a `name` (lower case; used in addresses and rules and never changed), a label for its
  login button, its `issuer`, its `clientId`, and its **client secret**, which is entered on the page and which the
  server keeps in its database with the provider, as it was entered, and never shows again (leave the field empty
  when changing a provider to keep it). The database file can only be read by the user that the server runs as, and
  a copy of it holds the secrets too. Everything else is optional: the scopes (`openid profile email`), more
  parameters for the provider's login page, the names of the claims, how logging out works, and whether the provider
  may be reached without https (only for one on the same machine). **Try it** fetches the provider's discovery document
  with the secret, which finds out that the address is right and the secret is there without logging anybody in.
- **Rules:** which role gets which permission (`view`, `deploy`, `admin`), and
  optionally only in an environment or for a project.

The server finds a provider through its discovery document (`<issuer>/.well-known/openid-configuration`) and uses the
authorization code flow with PKCE, a state and a nonce. The ID token is checked (signature, issuer, audience, expiry,
nonce), used once and thrown away.

### What differs between providers

| | field on the provider's form | default |
|---|---|---|
| where the groups are in the token | claim with the groups | `groups` |
| user name, full name, email | the claims with them | `preferred_username`, `name`, `email` |
| what logging out does at the provider | no, standard (its `end_session_endpoint`), or Auth0 | no |

A claim path is the name of a claim, which can be a long one such as `https://deploy.example.com/roles`, or, when there
is no claim by that name, names inside claims separated by dots (`realm_access.roles`). The groups that the claim holds
give nothing until they are mapped to roles of the server on the Roles page.

- **Authentik:** create an *OAuth2/OpenID Provider* and an *Application* for the server, with a confidential client, the
  redirect URI `<address>/auth/oidc/authentik/callback`, the scopes `openid profile email`, and the **groups** in the ID
  token (the default `profile` scope mapping includes `groups`). Who may enter is decided in Authentik: bind the
  application to the groups that may use it, and use its invitation and enrollment flows for new people. Add Google,
  Microsoft and others as *sources* in Authentik to offer them on its login page. See
  [OIDC configuration with Authentik](../docs/authentik-oidc.md) for the complete setup, including leaving Authentik's
  encryption key unset because YardDog does not configure JWE decryption.
- **Auth0:** create a *Regular Web Application*, with the callback `<address>/auth/oidc/auth0/callback`. Auth0 does not
  send groups, so add a *Login Action* that puts them in a claim with a name of your own, and name that claim as the
  claim with the groups:

  ```js
  exports.onExecutePostLogin = async (event, api) => {
      api.idToken.setCustomClaim("https://deploy.example.com/roles", event.authorization?.roles ?? []);
  };
  ```

  Auth0's logout is its own address, hence the Auth0 way of logging out; add `<address>/login` to the
  application's *Allowed Logout URLs*. Auth0 also needs the parameter `audience=<address of the server>`.
- Another provider works the same way: its issuer, a client, the redirect URI `<address>/auth/oidc/<name>/callback`,
  and the name of the claim that holds the groups.

### Accounts of this server

People with an account of the server log in with a user name and a password, so that the server can be used without
any other service. The login page shows the password form only while there is an account of the server that is not
disabled: a server whose people all log in through providers disables or removes its local accounts, and then shows
only the providers' buttons.

- **The first administrator** is made by the server itself when it starts and has no accounts at all: the account
  `admin`, in the role `administrators`, which has no password yet: the server prints a one-time link in its output,
  and whoever opens it chooses the password; the link is made again on every start until it is used. Once there are
  accounts nothing is made or changed. `auth-tool` still makes accounts and links, and administrators, from the
  command line (`pnpm run auth-tool -- help`), for when nobody can log in.
- **More people** are invited on the **Users** page (`/admin/users`, for administrators): a user name, a name, and
  roles (chosen from a list of the roles that there are), which makes a one-time link to give to the person. The same
  page puts people in roles (the list of each person has theirs selected), stops accounts from
  logging in, and makes a link to choose a new password. `auth-tool reset-link <user name>` does that last one from the
  command line, for when nobody can log in. No email is sent: a link is shown once, and only a hash of it is stored.
- Passwords are stored as argon2id hashes, must be at least 12 characters (and not the user name) and have no other
  rule. After five wrong passwords a user name is locked for 15 minutes (an address after thirty), and every failure
  says the same thing, so that a person cannot find out which names have accounts. People change their own password on
  `/account`, which ends their other logins.

### Api keys

A script or CI gets into the api with an api key instead of logging in: `curl -H "Authorization: Bearer yd_…"
https://yarddog.example/api/projects`.

- A key stands for a **user** and acts with the roles that an administrator gave that user plus the mapped roles of
  the groups that their provider sent at their latest login, worked out for each request, so a change of roles or role
  mappings changes what the key may do at once. When offboarding a user from an external provider, disable their user on
  the Users page so any personal keys stop working immediately. For CI and shared automation, make a **service account**
  and put it in the roles that it needs.
- A **service account** is a user for a program: it has no password, cannot log in and has no invitation or reset link.
  Administrators make them on **API keys** (`/account/keys`); they show on the Users page as service accounts, where
  they can be put in roles and disabled like anybody.
- Keys are made on `/account/keys`, which is linked from the account page: a person makes keys that act as themselves,
  and administrators also for anyone, see every key, and revoke any. A key has a name and, if wanted, a number of days
  until it stops working (none by default). Its secret, which starts with `yd_`, is shown once when it is made: only a
  hash is stored, so nobody, including the database, can show it again. The list shows the start of it, when it was
  made, when it expires and when it was last used (to within five minutes). Revoking is at once.
- A key works only on the api (`/api`), and a key that is revoked, expired or of a disabled user gets `401`. The pages
  never accept a key, so a key cannot make more keys. It needs no `X-CSRF-Token`, since nothing makes a browser send it.

### Who may do what

What a person may do comes from their **roles** and the **rules** in the auth settings, the same for every way of
logging in. A rule says what the members of a role may do:

| permission | allows |
|---|---|
| `view` | seeing everything. Any permission includes it, and a logged-in person with none sees nothing |
| `deploy` | making releases of a project and deploying it, for every project, for one project, or for everything a config repository holds |
| `deploy-to` | deploying to an environment, for every environment, for one environment, or for every environment a config repository holds |
| `admin` | everything everywhere, including the Users page |

A deployment needs both `deploy` for its project and `deploy-to` for its environment, which are given separately, so
who may deploy a project is not tied to who may deploy to an environment. A grant names one subject, by its kind and its
id: a project or a config repository for `deploy`, an environment or a config repository for `deploy-to`. A grant for a
config repository covers everything that it holds, so the check looks at the grants for the project, or the
environment, and then at those for the config repository that the file of it is in; there is no deeper hierarchy. To keep project A out of project B's Prod, give them environments of their own, one for each project, which
can list the same targets. The permissions are also in the database (`auth_permission`, with what each is about), which
the program fills in at start, so the grants there can be read without the code.

Without `rules` the roles `global-viewers`, `global-deployers` and `administrators` give `view`, `deploy` plus `deploy-to` (for
everything), and `admin`. A person's roles are the roles that the groups their provider sent with the **latest login**
are mapped to (so a person taken out of a group at the provider loses what it gave) plus the ones an administrator gave
them on the Users page.

The server makes a role for each config repository, project and environment (`repository:<name>`,
`project:<name>`, `environment:<name>`, in lower case) and keeps them up to date each time that the configuration is
replaced, so that nobody has to make them. What such a role is given is not in the rules: it follows from what it was
made for (deploying the project; deploying to the environment; both, for everything in the config repository), so they
cannot be named in a rule, and those names cannot be used for roles made by hand. They are listed apart on the Roles
page; put people in them or map provider groups to them like any other. A role follows its thing when it is renamed,
and is removed when the thing is gone and nobody is in the role.

Roles are the server's own, and are records, kept on the **Roles** page (`/admin/roles`, for administrators). A rule,
or a user, can only name a role that is there, so a typo is an error and not a rule that never matches. The roles that
the rules start with are made when the server starts, and a role that people are in, that a rule names or that
something is mapped to cannot be removed.

What a provider calls a group is a **provider group**, and it is **mapped** to roles of the server on the same page:
the people that the provider says are in `eng-leads` are in `global-deployers`. So what a role may do is set once, in its
rules, whichever way the person logged in; several provider groups can be mapped to one role, and one provider group to
several. The groups that a provider sends are recorded as people log in with them, so that they can be picked, and a
provider group can be mapped before it has been seen. A provider group that is not mapped gives its people nothing. The
mappings are used at each request, so changing one takes effect at once, and the settings cannot be changed to leave
nobody who could administer the server: a provider is only counted when one of its groups is mapped to a role that has
a rule that grants `admin`.

A person is known by who vouches for them and what that one calls them (the issuer and the subject), **never by their
email address**, so two logins are two users, and nobody can become somebody else by using their email. The server's own
id for the person is what records of who did something will refer to.

### How it is protected

- A login is an opaque random secret in a cookie that is `HttpOnly`, `SameSite=Lax`, and `Secure` when the login
  was made over https. The database holds only its hash, so it cannot be used to log in.
- Everything except the pages for logging in, invitations and the style files needs a login: the pages send people to
  `/login`, the api answers `401`, and a person who is logged in but in no role is refused with `403`.
- Anything that changes something must come from the server's own pages: an `Origin` that is not the address that the
  request was made to is refused, and so is a form without the secret of the login. A login only leads on to a path of
  this server.
- Tokens from a provider are checked and thrown away; what the server keeps is who the person is and their roles.

Not here yet: keys that may do less than their user, two-factor authentication, linking one person's logins at different
providers, and checking `deploy` (there is nothing to deploy from the user interface yet).

## Credentials

The configuration never holds a secret; it **names** what it needs, and an administrator adds it on the **Credentials**
page (`/admin/credentials`), as keys are made on the SSH page. A credential is one of two kinds:

- a **login**, a user name and a password, which a package repository logs in with: its file in the configuration names
  the credential, `"credential": "packrat"` in its `instance`. A NuGet or Maven repository that leaves it out uses the name of the
  package repository, written with lower case letters, digits and dashes (`Artifact Repo` uses `artifact-repo`); an OCI
  repository that leaves it out is anonymous;
- a **secret value**, one value that steps are given as a variable: the `variables` of an environment and of a target
  can be `{ "secret": "prod-db-password" }`. The server gives the step the value as an environment variable, the
  environment's variables first and the target's laid over them. Each environment names the secret it wants, so what a
  deployment uses can be read from the files; literal variables belong in the files, since they are versioned, reviewed
  and kept in the snapshot of a release, and a secret never is. The kind of a credential never changes: delete it and
  add it again.

How they are kept and used:

- Each credential is a file in the `credentials` folder of the data folder (`YARDDOG_CREDENTIALS_DIRECTORY`) that only
  the server can read. The password or the value is never in the database and never shown again; change a credential with the password or value left empty to keep it. It is looked up each time it is used, so
  a changed secret is used at once and nothing needs to be restarted.
- The page lists the credentials with what uses each, and **what needs them**: the package repositories that log in
  and the environments and targets whose variables name a secret, whether each has been added (and as the right kind),
  and **Try it** for a package repository, which asks its index with the credential and says whether it was accepted.
- A credential that something in the configuration names cannot be deleted.
- A **release** that uses a package repository whose credential has not been added, and a **deployment** to an
  environment whose package repositories, variables, or the variables of the targets that its steps use need something
  that has not been added, are refused before they begin, saying what an administrator must add, and not left to fail
  when a package is fetched or a step starts.
- **Secrets are hidden in logs.** What a step prints is stored with every secret that it was given (the secret values of
  its variables, and the passwords that a step itself says are secret, such as the download password of the NuGet or Maven step)
  replaced by `***`, even when the output cuts one in two. Only the secrets as they are given are hidden, not something
  made of them (a base64 copy of a password, say), and a secret shorter than four characters is not, since it would
  hide everything else. The step still runs with the real value, which anyone who can read the environment of that
  process on the target can see.
- What is done is recorded: `credential.add`, `credential.update`, `credential.remove` and `credential.check`, with who
  did it and the user name (or the kind, for a value), never the secret.

A file that still gives `usernameEnv` and `passwordEnv`, or `{ "env": ... }` as a variable, is refused: the server's own
process environment is no longer read for secrets. Other kinds of credential (tokens that something logs in with, for
instance) can be added as another kind.

## SSH keys and trusted machines

Targets that are reached over ssh need a key to log in with and a list of the machines they trust. The administrator
manages both on the **SSH** page (`/admin/ssh`), which only administrators see, so nothing needs a shell on the server.
Everything is kept in the **ssh directory**, `YARDDOG_SSH_DIRECTORY` (default `ssh` in the data folder, so a container's
volume keeps it):

```text
ssh/
  known_hosts      the machines that were trusted here, and the only ones that ssh trusts
  keys/<name>      private keys that the server made, each with <name>.pub beside it
```

The server uses **nothing of the ssh settings of the machine it runs on**: not `~/.ssh/config`, not the user's keys or
`known_hosts`, not the system config. What a target needs is in its own file (user, host, port, and the *name* of a key)
and in this directory. The configuration holds no key and no fingerprint, so it is valid wherever it is checked, and the
keys and trust belong to the installation.

- **Keys.** Make a key by naming it (`server`, or one for each application, such as `payroll`). The server makes it with
  `ssh-keygen` (ed25519, no passphrase, since nobody is there to type one) and shows only the **public** key, which goes
  in the `authorized_keys` of the user that a target logs in as, or in your directory. The private key file is readable
  by the server's user only and is never shown. A key cannot be replaced, and cannot be deleted while a target logs in
  with it.
- **Importing a key you already have.** Instead of making a key, import one: paste its private key, or choose the file
  (the browser reads it, and the text is what is sent), and optionally its public key. Any kind that ssh reads works
  (OpenSSH or PEM; ed25519, ecdsa, rsa), but **not one with a passphrase**, since nobody is there to type it: remove it
  first with `ssh-keygen -p -N "" -f <key file>`. The public key is worked out from the private key by `ssh-keygen`, and
  a public key that is given must be the same one. The private key is written as a file that only the server can read
  and is never shown again, not even when the import is refused; what is recorded is the name and the fingerprint. The
  key must be on the machines that it logs in to already, or you put its public key there.
- **Targets use a key by name:** `"instance": { "user": "deploy", "host": "web-1.example", "credential": "payroll" }`
  makes every ssh and scp call to it use that key and no other (`-i`, with `IdentitiesOnly=yes`). A target that names no
  credential uses the key named **`default`**, so most setups make one key, `default`, and name none. A target whose key
  is not there fails with a message that says so.
- **Deployments are checked first.** When a deployment is requested, the server checks the ssh targets that its steps
  will run on, without contacting them: each needs its key and a trusted machine. A deployment to an environment where
  one does not is refused before it is queued, naming the target and what an administrator must do, so it does not fail
  halfway through a step.
- **Trusted machines.** ssh is told never to trust a machine on first sight (`StrictHostKeyChecking=yes`). On the page,
  "Check the host key" asks the machine for its keys and shows their fingerprints, and the administrator compares them
  with a source they trust (the console of the cloud it runs in, or `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`
  on the machine) before choosing to trust them. The server asks the machine again when the button is pressed, and
  writes only keys whose fingerprint is one that was shown, so a key that changed in between is not trusted by mistake.
  A machine that presents a different key than the one trusted is shown as **changed**, and replacing the old key needs
  a separate confirmation. Only this directory's `known_hosts` is used: machines trusted by hand in `~/.ssh/known_hosts`
  are not trusted by the server until they are trusted here.
- **Try a login** runs `ssh <target> true` without asking anything, and shows what ssh said.
- **Every action is recorded** (who, when, what and the fingerprint), and the latest are listed on the page.

The server needs the programs `ssh`, `scp`, `ssh-keygen` and `ssh-keyscan` (the OpenSSH client).

## Config repositories

The configuration is read from **config repositories**, which administrators manage on the **Config** page (`/config`)
and not in a file. A repository is either:

- a **directory**: a folder on the machine of the server (in a container, a mounted one). "Read again" reads its files
  again.
- a **git repository**, on GitHub or anywhere else. The server fetches only the one **branch, tag or commit** that you
  choose (the default branch of the repository when you choose none), at depth one, and writes the files of that commit
  to a folder of its own, `git/checkouts/<repository>/<commit>` in the data folder. A folder is never changed once it is
  written, so a configuration that is in use is never changed under it. Submodules and git LFS are not followed, and
  attributes such as `export-ignore` are ignored: what is written is the files of the commit.

For either kind, the optional **configuration path** selects a relative folder inside the location or Git checkout. Empty
uses its root. A repository can therefore have a README, documentation and unrelated supporting files outside the
configuration. Paths that are absolute or leave the source are refused. Files used by steps belong inside the selected
path so that release snapshots include them.

**Only valid configurations are used.** All the repositories together make one configuration, so every change on the
page is first tried: the configuration that it would make is read, and the change is only made when that configuration
is valid. Otherwise nothing changes, and every problem is shown. The same holds when a git repository is read again: a
new commit whose files do not make a valid configuration is fetched but **not used**; the last good commit stays in use,
and the repository shows what is wrong with the new one. The page also shows the problems of the configuration that was
read last. A server that starts with a configuration that is not valid (a file on disk was changed) does not refuse to
start: it starts with nothing configured, shows the problems on this page, and a git repository comes back at its last
good commit.

**Fetching from git.** Git is run with none of the settings of the machine, never asks anything, and speaks only https,
ssh and local files. The credential depends on the address:

- an **https** address of a public repository needs nothing; a private one takes an **access token** (for GitHub, a
  fine-grained token with read access to the contents of the repository). It is entered in a field that never shows it
  again, kept in a file that only the server can read (`git/tokens/` in the data folder), and handed to git through a
  password program, so it is on no command line and in no address;
- an **ssh** address such as `git@github.com:team/config.git` is fetched with one of the **keys of the server** (make
  one on the SSH page; on GitHub it is a *deploy key* of the repository, which can be read only). The machine must be
  trusted first, by its fingerprint, as for the machines of targets: the add form has "Check the host key" for an
  address, and a repository with an ssh address has it on its page. For GitHub, compare with the fingerprints that it
  publishes;
- a **file on this machine** (a path or `file://`) needs nothing.

**Reading again.** "Read again" fetches and tries the new commit. A repository can also be set to be read again by
itself every so many minutes (0 for only when asked); the server checks which are due once a minute, and records what
changed or went wrong, as done by "Config repository poller". A webhook of the host is not needed for this.

**Keep in mind.** Files of a config repository are kept in snapshots with the releases made from them, so they hold no
secrets. The server never writes to a config repository: the configuration is changed in git.

## Records

Everything the server writes is under one **data folder**, `YARDDOG_DATA` (default `yarddog-data` in the folder the
server runs in, git-ignored), so that one volume is all a container needs to keep. What happened is kept in a SQLite
database, `yarddog.sqlite` in it, created on first use:

- a **release** is a version label of a project with a version of each of its packages (`release_package`), recorded the
  first time it is deployed and then reused. A release is never changed: asking for the same label with other package
  versions is refused. The label is the version of the first package unless the request gives one;
- a **deployment** is one request to deploy a release to an environment, with how it ended;
- a **process run** is one run of a process, and a **step run** is one step of it on one of the targets that the step
  selects. A deployment names its process run (`processRunId`). Their output stays in
  `logs/deployments/<runId>/` in the data folder, and the records hold the file paths.

A release's configuration snapshot is a `config_snapshot` row (the list of paths with the hash of each file) and one
`config_blob` row for each distinct file content, both written once and never changed.

`ReleaseRecord.findLatestSuccessful` tells which release last deployed successfully to an environment.

The record classes are plain TypeScript classes in `yarddog-runtime` (`automation` and `deploy`), and in the features of
the server. They name the project, environment and target by id instead of holding them, so they stay readable after the
configuration changes. How each maps to a table is declared below the class, in its own file (`ReleaseRecordSchema`
after `ReleaseRecord` in `ReleaseRecord.ts`, and so on), with [MikroORM](https://mikro-orm.io), and `Database` registers
them all. Each record class also finds, makes and changes its own records, with static methods such as
`ReleaseRecord.findById` and `ReleaseRecord.create` and instance methods such as `deployment.succeed(at)`, in the
transaction that the caller hands it. Each service operation runs in one transaction (`transactional`), which stores
what it made and changed when it commits, and transactions are not nested. A page or api handler reads what it needs in
one transaction and answers after it commits. Each request has an entity manager of its own, a fork of the server's,
that the gate and the handler open their transactions on (`entityManagerOf(response)`, from `@quantgebra/barnowl-http`),
so the user whom the gate recognized is the same object in the handler's transaction. A deployment is started
outside any transaction. A run or a deployment that goes on for minutes is followed in memory (`ProcessRun.live`,
`DeploymentRecord.live`), and its record is changed in a transaction of its own at each thing that happens to it.
Tables are created or updated when the database opens; there are no migration files yet. By default the database is a
SQLite file (`<data>/yarddog.sqlite`, opened in WAL mode with `0600` permissions); setting `DATABASE_URL` or
`YARDDOG_DATABASE_URL` to a `postgres://` or `postgresql://` connection URL stores all records in PostgreSQL instead.

## Daemon

```bash
pnpm run daemon
```

This creates the deploy server (plugins, targets, environments, the records database) and listens for http requests
until it gets SIGINT or SIGTERM (Ctrl-C), when it stops listening and closes the database. It is configured from the
environment, or from `yarddog-server/.env` (see `yarddog-server/.env.example`):

| setting | default | meaning |
|---|---|---|
| `YARDDOG_HOST` | `127.0.0.1` | address to listen on; the default is reachable from this machine only |
| `YARDDOG_PORT` | `8420` | port to listen on; `0` lets the system choose and the chosen port is printed |
| `YARDDOG_TRUST_PROXY` | `false` | how Express trusts `X-Forwarded-*` headers from a reverse proxy (`1` for one proxy hop, `loopback`, a subnet CIDR, or `true`) |
| `YARDDOG_ALLOW_INSECURE_HTTP` | `false` | omit the `Secure` attribute on login session cookies for local plain-HTTP development without HTTPS |
| `YARDDOG_DATA` | `yarddog-data` | the folder that holds the SQLite database (when PostgreSQL is not configured), the snapshots and the logs of steps |
| `DATABASE_URL` / `YARDDOG_DATABASE_URL` | *(unset -> SQLite)* | optional `postgres://` or `postgresql://` URL to keep the records database in PostgreSQL (`YARDDOG_DATABASE_URL` takes precedence when both are set) |
| `YARDDOG_DATABASE` | `<data>/yarddog.sqlite` | override the SQLite database path (or supply a `postgres://` URL) |
| `YARDDOG_GIT_DIRECTORY` | `<data>/git` | what is fetched for git config repositories, and their tokens |
| `YARDDOG_CREDENTIALS_DIRECTORY` | `<data>/credentials` | where the credentials of package repositories are kept |
| `YARDDOG_SSH_DIRECTORY` | `<data>/ssh` | the known hosts and keys for ssh (see SSH keys and trusted machines) |
| `YARDDOG_SNAPSHOTS` | `<data>/config-snapshots` | where releases' snapshot files are written to run, when elsewhere |

### REST API

| request | answer |
|---|---|
| `GET /api/health` | `{"status":"ok"}` |
| `GET /api/skills` | `{"skills":[{"name","description","files":[...]}, ...]}`, the LLM skills shipped with this server |
| `GET /api/skills.tar.gz` | `.tar.gz` archive of `yarddog-config` and `yarddog-server` skills (`application/gzip`) |
| `GET /api/package-repositories` | `{"packageRepositories":[{"id","name","origin","packages":[...]}, ...]}` |
| `GET /api/package-repositories/{id}` | one package repository as above, or `404 {"error":"not_found"}` |
| `GET /api/package-repositories/{id}/packages/{name}/versions` | `{"package","versions","latest"}`, or `404`/`502` |
| `GET /api/config-repositories` | `{"repositories":[{"name","type"}, ...]}`, the repositories in use |
| `GET /api/releases`, `GET /api/releases/{id}` | the releases (`projectId`, `limit`); one, with its deployments |
| `POST /api/releases` | makes a release from `{"projectId","version"?,"packageVersions"?,"note"?}`; `201` |
| `POST /api/deployments` | deploys `{"releaseId","environmentId","note"?,"isOutOfOrderAllowed"?}`; `202` |
| `GET /api/deployments` | `{"deployments":[{...}, ...]}`, the latest first (see below) |
| `GET /api/deployments/{id}` | one deployment as above, or `404 {"error":"not_found"}` for an id none has |
| `GET /api/process-runs` | `{"processRuns":[{...}, ...]}`, the latest first (see below) |
| `GET /api/process-runs/{runId}` | one process run with its `steps`, or `404 {"error":"not_found"}` |
| `GET /api/process-runs/{runId}/steps/{stepId}/stdout` | its output as plain text (also `stderr`), or `404` |
| `GET /api/environments` | `{"environments":[{"id","name","targets":[...]}, ...]}`, sorted by name |
| `GET /api/environments/{id}` | one environment as above, or `404 {"error":"not_found"}` for an id none has |
| `GET /api/pipelines` | `{"pipelines":[{"id","name","stages":[{"name","after":[...]}]}, ...]}`, sorted by name |
| `GET /api/pipelines/{id}` | one pipeline as above, or `404 {"error":"not_found"}` for an id none has |
| `GET /api/processes` | `{"processes":[{"id","name","steps","projects"}, ...]}`, sorted by name (see below) |
| `GET /api/processes/{id}` | one process as above, or `404 {"error":"not_found"}` for an id none has |
| `GET /api/projects` | `{"projects":[{"id","name","packages","processes","pipeline"}, ...]}` (see below) |
| `GET /api/projects/{id}` | one project as above, or `404 {"error":"not_found"}` for an id no project has |
| `GET /api/targets` | `{"targets":[{"id","name","type","workDirectory","tags"}, ...]}`, every target sorted by name |
| anything else | `404` with `{"error":"not_found"}`; an unexpected failure is `500` with `{"error":"internal_error"}` |

A project's `packages` are `{"alias", "name", "packageRepository": {"id", "name"}}`: the logical name that the project
uses for the package, and a reference to the package repository by id and name. Its `processes` are
`{"role", "id", "name"}`, one for each role the project names a process for. Its
`pipeline` is `{"id", "name", "stages": [{"name", "after": [...], "environment": {"id", "name"}}]}`, the stages in an
order where each comes after the ones it follows, with the environment the project has for each.
A process's `steps` are `{"name", "targets": {"allOf","anyOf","noneOf"}}` in the order they run, the tags being those
that select the targets a step runs on, and its `projects` are `{"id","name","role"}` for each project that names it
(none for a standalone process). What the steps run, and the files they use, are not part of the api.
Targets, environments, pipelines, processes and projects also have an `origin`, `{"repository","file"}`: the config
repository and the path inside it of the file that defines them.
The variables that an environment gives to the steps are never part of the api, since a value may be a secret.

`GET /api/deployments` and `GET /api/process-runs` list the most recent first. `limit` (1 to 200, 50 when left out)
limits the list, `status` (`running`, `success` or `failure`) narrows it, and so do `projectId` and `environmentId`
for deployments and `processId` for process runs; a query that is not valid is `400` with
`{"error":"bad_request","message":...}`. A deployment is `{"id","status","project":{"id","name"},"environment":
{"id","name"},"stage","release":{"id","version","packages":[{"alias","name","version"}]},"source","isOutOfOrder",
"requestedAt",
"startedAt","endedAt","errorMessage","processRunId"}`. Its project and environment keep the id they were recorded under,
and have a `name` only while the configuration still has them (otherwise `null`). A process run is `{"runId",
"processId","processName","status","source","requestedAt","startedAt","endedAt","errorMessage","labels"}` and, shown on
its own, `steps`: `{"stepId","stepIndex","stepName","target":{"id","name"},"status","startedAt","endedAt",
"errorMessage"}` for each step on each target. Where the log files are on the machine is not part of it: the output of a
step is under the run, at `/steps/{stepId}/stdout` and `/stderr`.

The answers are JSON. Each resource of the api is a class that extends `ApiResource` (`TargetsResource`,
`EnvironmentsResource`, `PipelinesResource`, `ProcessesResource`, `ProjectsResource`,
`ConfigRepositoriesResource`, `DeploymentsResource` and `ProcessRunsResource`): it names the path it is mounted at,
registers its routes, and declares the types of the answers it gives, and `HttpServer` mounts a list of them, so a new
resource is one class and one entry in that list. A shape names its fields on purpose, so nothing about how to reach a
machine (the host and user of an ssh target, for example) leaves the server.

Every call of the api needs a login or an api key (see
[Authentication and authorization](#authentication-and-authorization)). Before setting `YARDDOG_HOST` to an address
that other machines can reach, put a reverse proxy with https in front of the server, so that logins and keys do not
cross the network in the clear.

### Agent skills and MCP (`/mcp`)

The server distributes the two Agent Skills from [`yarddog-skills/`](../yarddog-skills/README.md) (`yarddog-config` for
authoring configuration files and running `config-tool`, and `yarddog-server` for deploying, administering and
troubleshooting the server), so that the skills always match the version of the server that is running. Install or
update them into `~/.agents/skills` (or install directly from npm via `npx @quantgebra/yarddog-skills install`):

```bash
# ~/.config/yarddog/credentials.env (mode 600): YARDDOG_API_KEY=yd_…
mkdir -p ~/.agents/skills
(
  . ~/.config/yarddog/credentials.env
  curl -fsSL -H "Authorization: Bearer ${YARDDOG_API_KEY:?Set YARDDOG_API_KEY in ~/.config/yarddog/credentials.env}" \
    https://yarddog.example/api/skills.tar.gz
) | tar -xz -C ~/.agents/skills
```

Logged-in users can open **LLM tools** (`/llm-tools`) from the sidebar for installation instructions, MCP client
configuration snippets, the full MCP tools catalog, and a direct browser download (`/llm-tools/skills.tar.gz`).

The server also exposes a stateless **Streamable HTTP** Model Context Protocol endpoint at `POST /mcp` (and
`POST /api/mcp`), gated by the same `Authorization: Bearer yd_…` api keys and RBAC permissions as `/api/*`. Connect
Claude Code, Antigravity, Kimi Code or any MCP client to `https://yarddog.example/mcp` with a `Bearer yd_…` header to
inspect projects, environments, targets, pipelines, processes, package versions, releases, deployments and masked step
logs, or—when the key's user holds `deploy` and `deploy-to`—to create releases and queue deployments.

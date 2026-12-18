# YardDog Server Administration & Troubleshooting Guide

## 1. Reverse Proxy & Origin Protection

YardDog has no `PUBLIC_URL` configuration setting. It derives links, OIDC callback URLs, cookie `Secure` flags, and CSRF `Origin` checks directly from each incoming HTTP request (`X-Forwarded-Proto` and `X-Forwarded-Host`, falling back to `Host`).

- **Nginx**: Pass the host and scheme explicitly:
  ```nginx
  proxy_set_header Host $host;
  proxy_set_header X-Forwarded-Host $host;
  proxy_set_header X-Forwarded-Proto $scheme;
  ```
- **Caddy / Traefik**: Set these headers automatically by default.
- **`YARDDOG_TRUST_PROXY`**: Set `YARDDOG_TRUST_PROXY=1` (or trusted proxy subnet CIDR such as `172.16.0.0/12`) when running behind a single reverse proxy so `request.ip` resolves the real client IP from `X-Forwarded-For` for login lockout and request throttling instead of sharing one bucket across all users via the proxy IP. Leave it unset (`false`) when clients reach YardDog directly.
- **Symptom — `403` on form POSTs or OIDC redirect URI mismatch**: Your reverse proxy is stripping or rewriting `Host` / `X-Forwarded-Proto`. Ensure `X-Forwarded-Proto: https` and `X-Forwarded-Host` match the external browser origin.

---

## 2. Authentication & OIDC Providers (`/admin/auth`)

Local accounts and any number of OIDC providers can coexist. If all local accounts are disabled or removed, the login page hides the password form and displays only OIDC provider buttons.

- **Sessions**: 8 hours (480 minutes), opaque random cookie (`HttpOnly`, `SameSite=Lax`, `Secure` over HTTPS), only SHA-256 hash stored in the database (SQLite or PostgreSQL). No refresh tokens; ID tokens are verified once (PKCE + state + nonce) and discarded.
- **Identity matching**: Users are identified strictly by `(issuer, subject)` — **never by email address**. Two providers with the same email represent two distinct YardDog users.
- **Local password rules**: Minimum 12 characters, must not equal username, stored with Argon2id. Lockout after 5 failed attempts for a username (30 attempts for an IP address) for 15 minutes.

### OIDC Provider Setup Notes

- **Callback URL**: `<external-origin>/auth/oidc/<provider-name>/callback` (where `<provider-name>` is lowercase and immutable).
- **Group claims**:
  - Default claim path: `groups`.
  - Supports literal claim names containing dots/slashes (e.g., `https://deploy.example.com/roles`) or dot-separated nested object paths (`realm_access.roles`).
  - **Authentik**: Create an OAuth2/OpenID confidential provider + application; default `openid profile email` scopes include `groups`. **Leave Authentik's JWE encryption key unset** (YardDog verifies signed JWTs, not encrypted JWEs).
  - **Auth0**: Create a Regular Web Application, add parameter `audience=<server-address>`, use the `Auth0` logout mode (with `<external-origin>/login` in Allowed Logout URLs), and add a Post-Login Action setting a custom array claim on `api.idToken` for roles/groups.
- **Provider groups grant nothing until mapped**: Map provider group names to YardDog roles on `/admin/roles`. Group memberships are evaluated from the user's **latest login** (removing a user from an IdP group revokes its mapped roles on next login).
- **Lockout guard**: YardDog refuses auth/role edits that would leave zero ways for anyone to administer the server (an OIDC provider only counts toward admin coverage when at least one of its groups is mapped to a role with an `admin` rule).

---

## 3. RBAC Roles & Grant Rules (`/admin/roles` and `/admin/auth`)

### Default Roles
- `administrators`: Built-in, cannot be deleted or edited via rules; always grants `admin` everywhere.
- `global-viewers`: Seeded on a new database with `view`.
- `global-deployers`: Seeded on a new database with `deploy` (all projects) and `deploy-to` (all environments).

### Auto-Generated Scoped Roles
Whenever configuration loads, YardDog maintains lowercase generated roles (listed separately on `/admin/roles`):
- `project:<project-name>` -> grants `deploy` (and `view`) for that project.
- `environment:<environment-name>` -> grants `deploy-to` (and `view`) for that environment.
- `repository:<repo-name>` -> grants `deploy`, `deploy-to`, and `sync-config` (and `view`) for that config repository and every project/environment defined in it.

Generated roles follow renames automatically (via immutable entity `id`s) and cannot be referenced in custom grant rules.

### Custom Grant Rules
- Combine a custom role with `view`, `deploy`, `deploy-to`, `sync-config`, or `admin`.
- `deploy` can be global, scoped to one project, or scoped to one config repository.
- `deploy-to` can be global, scoped to one environment, or scoped to one config repository.
- **To deploy release X of Project A to Environment Prod**, the actor needs **both** `deploy` covering Project A **and** `deploy-to` covering Environment Prod.
- **Isolating Project A from Project B's Prod**: Give each project its own environment definition (e.g., `Prod-A` and `Prod-B`); both environments can still reference the same targets!

---

## 4. Credentials (`/admin/credentials`)

Two credential types (stored as mode-restricted files under `YARDDOG_CREDENTIALS_DIRECTORY`, never in the database or config git repos):

1. **Login** (username + password/token): Used by package repositories (`"credential": "<name>"`).
   - Note: `MavenPackageRepositoryPlugin` and `NugetPackageRepositoryPlugin` default an omitted `credential` to the slugified package repository name, whereas `OciPackageRepositoryPlugin` treats an omitted `credential` as anonymous!
   - Use **Try it** on `/admin/credentials` to test registry/repository connectivity and credentials immediately.
2. **Secret value** (single string): Injected into step environment variables via `{ "secret": "<name>" }` on environments or targets.

- Updating a credential takes effect on the very next step/catalog call with no server restart.
- Leaving the password/secret field blank while editing preserves the existing secret; a credential's kind (`login` vs `secret value`) cannot change without deleting and recreating it.
- Credentials currently referenced by the active configuration cannot be deleted.

---

## 5. SSH Keys & Host Trust (`/admin/ssh`)

YardDog runs `ssh`, `scp`, `ssh-keygen`, and `ssh-keyscan` strictly against `YARDDOG_SSH_DIRECTORY`:
- `ssh -F /dev/null -o BatchMode=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile=<data>/ssh/known_hosts -o IdentitiesOnly=yes -i <data>/ssh/keys/<credential>`

### Common SSH Issues & Fixes

| Symptom / Error | Cause | Fix |
| :--- | :--- | :--- |
| Deployment refused before queueing: *missing key* | SSH target uses `"credential": "<name>"` (or `"default"` when omitted) and `<data>/ssh/keys/<name>` does not exist. | Generate or import an **unencrypted** (no passphrase) key under that name on `/admin/ssh`, and add its `.pub` key to the target user's `~/.ssh/authorized_keys`. |
| Deployment refused before queueing: *host not trusted* | Target host/port is not in YardDog's `<data>/ssh/known_hosts` (`~/.ssh/known_hosts` on the host OS is ignored). | On `/admin/ssh` (or `/config` for Git SSH repos), click **Check the host key**, verify the fingerprint, and trust it. |
| Step fails with `ssh could not connect or log in (exit code 255)` | Network unreachable, wrong `port`/`user`, public key missing or wrong permissions on target `~/.ssh/authorized_keys`, or host key changed since trusted. | Use **Try a login** on `/admin/ssh` and inspect stderr. If the machine was rebuilt and its host key rotated, `/admin/ssh` flags it as **changed** for explicit replacement. |
| Key import rejected | Private key has a passphrase, or pasted public key doesn't match private key. | Strip passphrase first on a secure workstation (`ssh-keygen -p -N "" -f <keyfile>`) and re-import. |

---

## 6. Config Repositories (`/config`) & Snapshot Troubleshooting

- **Git over HTTPS**: Public repos need no token; private repos take a fine-grained read-only Personal Access Token (stored in `<data>/git/tokens/` and fed via `GIT_ASKPASS`, never embedded in URLs or CLI args).
- **Git over SSH** (`git@github.com:org/config.git`): Uses one of YardDog's SSH keys from `/admin/ssh` (add its public key as a read-only GitHub Deploy Key) **and** requires trusting `github.com`'s host key fingerprint on `/config` or `/admin/ssh`.
- **Submodules & Git LFS**: Not followed. Keep all config JSONs, scripts, and Compose files as normal files inside the selected relative `path` of the repository.
- **"Why didn't my script fix apply when I re-deployed release 1.2.3?"**:
  - Release `1.2.3` runs from the snapshot hash recorded when `1.2.3` was created.
  - Check `GET /api/releases/{id}` -> `config.isChangedSince` (or the release page banner).
  - Either create a new release (`1.2.4`) after syncing `/config`, or deploy `1.2.3` with `"shouldUseCurrentConfig": true` and a `note`.

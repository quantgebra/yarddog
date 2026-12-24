# Running YardDog in Docker

This folder holds the container image of the server and how to run it:

- `Dockerfile`: the image, built from the root of the repository, since it takes the sources of every package;
- `Dockerfile.dockerignore`: what the build leaves out of what it reads (keys, data and tests);
- `healthcheck.mjs`: the health check of the image, which calls `/api/health`;
- `compose.yaml`: runs the image with the mounts, settings and hardening described below.

## Starting it with Docker Compose

`compose.yaml` holds everything that `docker run` would otherwise need on its command line: which image to build and
from where, the port, the mounts, the settings and the hardening. All the commands below are run from this folder.

### Before the first start

The container never runs as `root`. By default it runs with uid and gid **10001** (`YARDDOG_UID=10001`,
`YARDDOG_GID=10001`), and you can set `YARDDOG_UID` and `YARDDOG_GID` in `.env` (or `user: "<uid>:<gid>"` in
`compose.yaml`) at deployment time to run as any host system account without rebuilding the image.

On Linux, create the data folder owned by your chosen `UID:GID` before starting the container — either let the host OS
allocate a `yarddog` system user and pass its IDs in `.env`:

```bash
sudo useradd --system --no-create-home --shell /usr/sbin/nologin yarddog
sudo install -d -o yarddog -g yarddog -m 750 data
printf 'YARDDOG_UID=%s\nYARDDOG_GID=%s\n' "$(id -u yarddog)" "$(id -g yarddog)" >> .env
```

or use the default `10001:10001` directly:

```bash
sudo install -d -o 10001 -g 10001 -m 750 data
```

When changing an existing deployment to a different `YARDDOG_UID` and `YARDDOG_GID`, stop the container and update the
ownership of `data` to match:

```bash
sudo chown -R <uid>:<gid> data
```

Settings that are only yours can go in a file named `.env` next to `compose.yaml` (git-ignored; compose reads it by
itself). By default compose uses the locally built `yarddog-server:local` and port 8420. To use the image published by
GitHub Actions instead:

```bash
YARDDOG_IMAGE=ghcr.io/quantgebra/yarddog-server:latest
YARDDOG_HOST_PORT=8420
# Optional: override the runtime UID/GID (defaults to 10001:10001)
# YARDDOG_UID=10001
# YARDDOG_GID=10001
# Optional: keep records in PostgreSQL instead of /data/yarddog.sqlite
# DATABASE_URL=postgres://yarddog:password@postgres.example.com:5432/yarddog
```

Secrets do not go here: credentials, secret values and the client secrets of OIDC providers are entered in the web
interface. If the GitHub package is private, log in with `docker login ghcr.io` and an account that can read it; do not
put its token in this file.

### The first start

```bash
docker compose up --build -d
```

builds the image `yarddog-server:local` from the root of the repository (`--build`; without it, an image that was
built before is used), makes the folder `data` next to `compose.yaml` if it is not there, and starts the container in
the background (`-d`). To use the published image configured above, run `docker compose pull` followed by `docker
compose up -d` instead. Then:

1. Read the link for the first administrator in the output of the server:

   ```bash
   docker compose logs yarddog
   ```

   Open it, and choose the password of the account `admin`. The link is printed again on every start until it is used.
2. Open `http://localhost:8420` (or the address of your reverse proxy) and log in as `admin`.
3. On the **Config** page, add your config repository (a git repository, or a folder that you mount into the
   container).

### Every day

```bash
docker compose ps                  # whether it runs, and whether its health check passes
docker compose logs -f yarddog     # follow the output of the server
docker compose stop                # stop it; docker compose start starts it again
docker compose up --build -d       # after a git pull: build the new image and replace the container with it
docker compose down                # stop and remove the container
```

The container can be replaced or removed at any time: everything the server keeps is in `data`, which compose never
deletes. Back up that folder.

### Without compose

The image alone is built from the root of the repository with:

```bash
docker build -f docker/Dockerfile -t yarddog-server .
```

Whoever runs it some other way must give it what `compose.yaml` gives: a writable `/data`, the port 8420, and the
settings and hardening described below.

## The image and what it needs

The image holds the program (Node, the OpenSSH client, Git, `libnss-wrapper`, and the sources, which run with `tsx`)
and **nothing of yours**: no keys, no configuration and no data. Every process runs unprivileged — as `10001:10001` by
default, or as whatever deployment-time `UID:GID` is passed via `YARDDOG_UID`/`YARDDOG_GID` (`docker run --user`),
including `tini` (never `root`). When a custom `UID` or `GID` is not in `/etc/passwd` or `/etc/group`, `/app/entrypoint.sh`
maps it into `/tmp` via `libnss_wrapper` so OpenSSH and Git user lookups continue to work cleanly. The image expects one
mount:

- **`/data`** holds everything the server writes: the database, the config snapshots, the logs of steps, and the ssh
  directory with its keys and trusted machines. The compose file mounts the folder `data` next to it, so that you can
  back it up from outside the container, and you **keep it**. On Linux, the folder must belong to the configured
  `YARDDOG_UID:YARDDOG_GID` (`10001:10001` by default) and be writable by them. Docker Desktop (Mac, Windows) handles
  ownership of bind-mounted folders itself.

## How the pieces of a container fit

- **Address.** The container listens on every address (`YARDDOG_HOST=0.0.0.0`), and compose publishes the port on this
  machine only. Put a reverse proxy with https in front of it for anyone else. Links, the origin check and the cookies
  go by the address that the proxy says a request was made to, so it must pass the host on (see
  [Authentication](../yarddog-server/README.md#authentication-and-authorization)).
- **First administrator.** The first start makes one (see
  [Accounts of this server](../yarddog-server/README.md#accounts-of-this-server)): read the link that chooses its
  password in `docker compose logs yarddog`.
- **SSH.** Nothing is baked in. After logging in, open **SSH** (`/admin/ssh`): make a key (its public key goes on the
  machines the targets log in to), name it as the `credential` of the ssh targets, and trust each machine by its
  fingerprint. All of it lands in `/data/ssh`, so it survives the container being replaced.
- **Configuration.** Add your config repository on the Config page: a **git repository** (the image has `git`; what it
  fetches is in `/data/git`, so the volume keeps it) or a mounted folder.
- **Logins.** A new server has accounts of its own, and no provider. Add OIDC providers and change the rules on the
  **Authentication** page (`/admin/auth`); a client secret that you enter there is kept in the database, in `/data`.
- **Credentials** (logins of package repositories and secret values of variables) are entered on the **Credentials**
  page (`/admin/credentials`), and are kept in `/data/credentials`. Settings that are only yours go in a `.env` file
  beside `compose.yaml` (git-ignored), or your platform's secrets.
- **Hardening.** Every process runs as `yarddog` with all Linux capabilities dropped. The compose file adds a read-only
  root filesystem (the server writes only `/data` and `/tmp`) and `no-new-privileges`. `tini` is the first process, so
  signals reach the server and a stop shuts it down cleanly. The health check calls `/api/health`.
- A `local` target runs commands inside the container, in a folder relative to `/data`; for deploying anywhere else, use
  ssh targets.

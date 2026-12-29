# syntax=docker/dockerfile:1.7
# the YardDog server as a container. Build it from the root of the repository:
#
#     docker build -f docker/Dockerfile -t yarddog-server .
#
# The image holds the program and nothing of yours: no keys, no configuration, no data. At run time it expects
#   /data     a folder or volume for everything the server writes: its database, the config snapshots, the logs of
#             steps, and the ssh directory with the keys that it makes and the machines that it trusts
# See README.md and compose.yaml in this folder for the whole picture.

ARG NODE_VERSION=24

# the dependencies alone, so that a change of the source does not install them again
FROM node:${NODE_VERSION}-bookworm-slim AS dependencies
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY yarddog-config/package.json yarddog-config/
COPY yarddog-plugins/package.json yarddog-plugins/
COPY yarddog-runtime/package.json yarddog-runtime/
COPY yarddog-skills/package.json yarddog-skills/
COPY yarddog-server/package.json yarddog-server/
COPY yarddog-config-tool/package.json yarddog-config-tool/
# workspace sources import their peer dependencies through the application root
RUN --mount=type=cache,target=/root/.local/share/pnpm/store \
    --mount=type=secret,id=npmrc,target=/root/.npmrc,required=false \
    NPM_CONFIG_USERCONFIG=/root/.npmrc pnpm install --frozen-lockfile --prod --node-linker=hoisted

FROM node:${NODE_VERSION}-bookworm-slim AS runtime

# the OpenSSH client, which the server runs to reach its targets and to make its keys; git, which it fetches config
# repositories with; tini, which passes signals on and reaps the processes that the server starts; libnss-wrapper, so
# the container can run as any deployment-time UID:GID (via Docker `user:`) while keeping OpenSSH/Git user lookups
# working without root; and the default unprivileged account (10001:10001) used when no custom UID:GID is specified
RUN apt-get update \
    && apt-get install -y --no-install-recommends openssh-client git tini ca-certificates libnss-wrapper \
    && rm -rf /var/lib/apt/lists/* \
    && nss_so="$(echo /usr/lib/*-linux-gnu/libnss_wrapper.so)" \
    && test -f "$nss_so" \
    && ln -sf "$nss_so" /usr/local/lib/libnss_wrapper.so \
    && groupadd --gid 10001 yarddog \
    && useradd --uid 10001 --gid 10001 --create-home --shell /bin/bash yarddog \
    && mkdir -p /data \
    && chown yarddog:yarddog /data

WORKDIR /app
COPY --from=dependencies /app /app
COPY yarddog-config/src yarddog-config/src
COPY yarddog-plugins/src yarddog-plugins/src
COPY yarddog-plugins/scripts yarddog-plugins/scripts
COPY yarddog-runtime/src yarddog-runtime/src
COPY yarddog-config-tool/src yarddog-config-tool/src
COPY yarddog-skills/src yarddog-skills/src
COPY yarddog-skills/skills yarddog-skills/skills
COPY yarddog-server/src yarddog-server/src
COPY yarddog-server/ui yarddog-server/ui
COPY docker/healthcheck.mjs healthcheck.mjs
COPY docker/entrypoint.sh entrypoint.sh
ARG BUILD_VERSION=""
ARG BUILD_COMMIT=""
ARG BUILD_TIME=""
RUN chmod 0755 /app/entrypoint.sh \
    && chmod -R a+rX /app \
    && if [ -n "$BUILD_VERSION" ]; then \
        node -e 'const fs = require("node:fs"); fs.writeFileSync("yarddog-server/build-info.json", JSON.stringify({ version: process.env.BUILD_VERSION, commit: process.env.BUILD_COMMIT || null, builtAt: process.env.BUILD_TIME || null }, null, 2) + "\n");' \
        && chmod 0644 yarddog-server/build-info.json; \
    fi

# where the server listens (on every address, since the container has its own network), and where it writes
ENV NODE_ENV=production \
    HOME=/tmp \
    YARDDOG_HOST=0.0.0.0 \
    YARDDOG_PORT=8420 \
    YARDDOG_DATA=/data

# commands that run on the local target work in a folder that is relative to where the server runs
WORKDIR /data
VOLUME /data
EXPOSE 8420
USER yarddog:yarddog

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD ["node", "/app/healthcheck.mjs"]

ENTRYPOINT ["tini", "--", "/app/entrypoint.sh"]
CMD ["/app/node_modules/.bin/tsx", "/app/yarddog-server/src/Main.ts"]

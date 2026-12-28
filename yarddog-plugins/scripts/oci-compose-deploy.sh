#!/usr/bin/env bash
set -euo pipefail

: "${DEPLOYMENT_IMAGE:?DEPLOYMENT_IMAGE is required.}"
: "${DEPLOYMENT_REGISTRY:?DEPLOYMENT_REGISTRY is required.}"
: "${COMPOSE_PROJECT_NAME:?COMPOSE_PROJECT_NAME is required.}"

docker_config="$(mktemp -d)"
trap 'rm -rf "$docker_config"' EXIT
export DOCKER_CONFIG="$docker_config"

if [[ -n "${DEPLOYMENT_USERNAME:-}" ]]; then
    : "${DEPLOYMENT_PASSWORD:?DEPLOYMENT_PASSWORD is required when DEPLOYMENT_USERNAME is configured.}"
    printf '%s' "$DEPLOYMENT_PASSWORD" | docker login --username "$DEPLOYMENT_USERNAME" --password-stdin "$DEPLOYMENT_REGISTRY"
fi

docker compose --project-name "$COMPOSE_PROJECT_NAME" --file compose.yaml pull
docker compose --project-name "$COMPOSE_PROJECT_NAME" --file compose.yaml up --detach --remove-orphans

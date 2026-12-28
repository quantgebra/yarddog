#!/usr/bin/env bash
set -euo pipefail

# the package was put in place by the executor of the target before this script started; this only says what came
: "${ARTIFACT_OUTPUT_PATH:?ARTIFACT_OUTPUT_PATH is required.}"

echo "Package ${PACKAGE_ID} ${PACKAGE_VERSION} from ${ARTIFACT_REPOSITORY_ID} is in ${ARTIFACT_OUTPUT_PATH}:"
ls -lR "$ARTIFACT_OUTPUT_PATH"

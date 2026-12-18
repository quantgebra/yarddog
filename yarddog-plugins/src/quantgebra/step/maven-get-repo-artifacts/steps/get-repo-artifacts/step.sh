#!/usr/bin/env bash
set -euo pipefail

: "${PACKAGE_ARTIFACT_URL:?PACKAGE_ARTIFACT_URL is required.}"
: "${PACKAGE_CHECKSUM_URL:?PACKAGE_CHECKSUM_URL is required.}"
: "${ARTIFACT_OUTPUT_PATH:?ARTIFACT_OUTPUT_PATH is required.}"
: "${DOWNLOAD_USERNAME:?DOWNLOAD_USERNAME is required.}"
: "${DOWNLOAD_PASSWORD:?DOWNLOAD_PASSWORD is required.}"

if [[ "$ARTIFACT_OUTPUT_PATH" == "/" ]]; then
    echo "ERROR: ARTIFACT_OUTPUT_PATH resolved to '/', refusing to proceed." >&2
    exit 1
fi

rm -rf "$ARTIFACT_OUTPUT_PATH"
mkdir -p "$ARTIFACT_OUTPUT_PATH"

package_file="$ARTIFACT_OUTPUT_PATH/package.zip"
checksum_file="$ARTIFACT_OUTPUT_PATH/package.zip.sha256"

curl_args=(
    --fail
    --location
    --user "$DOWNLOAD_USERNAME:$DOWNLOAD_PASSWORD"
)

echo "Downloading $PACKAGE_ARTIFACT_URL to $package_file"
curl "${curl_args[@]}" --output "$package_file" "$PACKAGE_ARTIFACT_URL"

echo "Downloading $PACKAGE_CHECKSUM_URL to $checksum_file"
curl "${curl_args[@]}" --output "$checksum_file" "$PACKAGE_CHECKSUM_URL"

read -r expected_checksum _ < "$checksum_file"
expected_checksum="$(printf '%s' "$expected_checksum" | tr '[:upper:]' '[:lower:]')"
if [[ ! "$expected_checksum" =~ ^[0-9a-f]{64}$ ]]; then
    echo "ERROR: PackRat returned an invalid SHA-256 checksum." >&2
    exit 1
fi

if command -v shasum >/dev/null 2>&1; then
    actual_checksum="$(shasum -a 256 "$package_file" | awk '{print $1}')"
else
    actual_checksum="$(sha256sum "$package_file" | awk '{print $1}')"
fi

if [[ "$actual_checksum" != "$expected_checksum" ]]; then
    echo "ERROR: SHA-256 mismatch for $package_file." >&2
    exit 1
fi

echo "Verified SHA-256 $actual_checksum"
echo "Extracting $package_file to $ARTIFACT_OUTPUT_PATH"
unzip -q "$package_file" -d "$ARTIFACT_OUTPUT_PATH"

#!/usr/bin/env bash
set -euo pipefail

: "${PACKAGE_ARTIFACT_URL:?PACKAGE_ARTIFACT_URL is required.}"
: "${ARTIFACT_OUTPUT_PATH:?ARTIFACT_OUTPUT_PATH is required.}"
: "${DOWNLOAD_USERNAME:?DOWNLOAD_USERNAME is required.}"
: "${DOWNLOAD_PASSWORD:?DOWNLOAD_PASSWORD is required.}"

if [[ "$ARTIFACT_OUTPUT_PATH" == "/" ]]; then
    echo "ERROR: ARTIFACT_OUTPUT_PATH resolved to '/', refusing to proceed." >&2
    exit 1
fi

rm -rf "$ARTIFACT_OUTPUT_PATH"
mkdir -p "$ARTIFACT_OUTPUT_PATH"

package_file="$ARTIFACT_OUTPUT_PATH/package.nupkg"

curl_args=(
    --fail
    --location
    --output "$package_file"
    --user "$DOWNLOAD_USERNAME:$DOWNLOAD_PASSWORD"
)

echo "Downloading $PACKAGE_ARTIFACT_URL to $package_file"
curl "${curl_args[@]}" "$PACKAGE_ARTIFACT_URL"

archive_entries="$(unzip -Z -1 "$package_file")"
while IFS= read -r archive_entry; do
    if [[ "$archive_entry" == /* || "$archive_entry" == *\\* || "$archive_entry" == ".." || "$archive_entry" == ../* || "$archive_entry" == */.. || "$archive_entry" == */../* ]]; then
        echo "ERROR: Archive contains an unsafe path entry, refusing to extract." >&2
        exit 1
    fi
done <<< "$archive_entries"

archive_listing="$(unzip -Z -s "$package_file")"
while IFS= read -r listing_line; do
    if [[ "$listing_line" =~ ^l[-rwxstST]{9} ]]; then
        echo "ERROR: Archive contains a symbolic link entry, refusing to extract." >&2
        exit 1
    fi
done <<< "$archive_listing"

echo "Extracting $package_file to $ARTIFACT_OUTPUT_PATH"
unzip -q "$package_file" -d "$ARTIFACT_OUTPUT_PATH"

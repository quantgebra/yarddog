# Create YardDog Release — GitHub Action

Registers a new release in YardDog (pinning both the human-readable version tag and the immutable `sha256:…` container manifest digest) and optionally queues a deployment to an environment.

## Prerequisites in YardDog

1. In YardDog, go to **Users -> + New service account** (for example `github-actions-ci`) and grant it:
   - `global-viewers` + `project:<your-project>` (or a custom role with `deploy` on the project)
   - If using `deploy-to`, also grant `environment:<dev-env>` (or `deploy-to` on that environment).
2. Click **Issue key** for that service account and save the `yd_...` token as `YARDDOG_API_KEY` in your GitHub repository or organization secrets (alongside `YARDDOG_URL`, e.g. `https://yarddog.example.com`).

## Example Workflow (`container.yaml`)

```yaml
      - name: Build and publish the image
        id: build_push
        uses: docker/build-push-action@v6
        with:
          context: .
          file: ./docker/Dockerfile
          platforms: linux/amd64
          push: ${{ github.event_name != 'pull_request' }}
          tags: ${{ steps.metadata.outputs.tags }}
          labels: ${{ steps.metadata.outputs.labels }}

      - name: Create release in YardDog
        if: github.event_name != 'pull_request'
        uses: quantgebra/yarddog/.github/actions/create-release@main
        with:
          yarddog-url: ${{ secrets.YARDDOG_URL }}
          api-key: ${{ secrets.YARDDOG_API_KEY }}
          project: PackRat to Docker
          packages: app=${{ steps.version.outputs.version }}
          digests: ${{ steps.build_push.outputs.digest }}
          # Optional: automatically deploy to the first stage after creating the release
          # deploy-to: development
          ignore-existing: "true"
```

*(If cross-repo Actions sharing is restricted in your environment, you can also call `POST /api/releases` directly with `jq` + `curl`:)*

```yaml
      - name: Create release in YardDog (direct REST call)
        if: github.event_name != 'pull_request'
        env:
          YARDDOG_URL: ${{ secrets.YARDDOG_URL }}
          YARDDOG_API_KEY: ${{ secrets.YARDDOG_API_KEY }}
          RELEASE_VERSION: ${{ steps.version.outputs.version }}
          IMAGE_DIGEST: ${{ steps.build_push.outputs.digest }}
        run: |
          jq -n \
            --arg project "PackRat to Docker" \
            --arg version "$RELEASE_VERSION" \
            --arg digest "$IMAGE_DIGEST" \
            --arg note "GitHub Actions ${GITHUB_REPOSITORY}@${GITHUB_SHA:0:7}" \
            '{
              project: $project,
              version: $version,
              packageVersions: { app: $version },
              packageDigests: { app: $digest },
              note: $note
            }' | curl -fsSL -X POST "${YARDDOG_URL%/}/api/releases" \
              -H "Authorization: Bearer ${YARDDOG_API_KEY}" \
              -H "Content-Type: application/json" \
              -d @-
```

## Inputs

| Input | Required | Description |
| --- | --- | --- |
| `yarddog-url` | Yes | Base URL of your YardDog instance (e.g. `https://yarddog.example.com`). |
| `api-key` | Yes | YardDog API key (`yd_...`). |
| `project` | Yes | Exact project name (e.g. `PackRat to Docker`) or project UUID. |
| `packages` | Yes | `alias=version` pairs separated by newlines/commas (e.g. `app=1.0.0-42-abc1234`), or a JSON map. |
| `digests` | No | `alias=sha256:...` pairs, or a single `sha256:...` digest when `packages` has one alias. When omitted for an OCI package, YardDog resolves the tag's current manifest digest from the registry automatically. |
| `version` | No | Release version label (defaults to the primary package's clean version tag). |
| `note` | No | Release note (defaults to GitHub repository, short SHA, and workflow run URL). |
| `deploy-to` | No | Environment name (`Dev.Env`), pipeline stage name (`development`), or environment UUID to immediately deploy to. |
| `deploy-note` | No | Optional deployment note when `deploy-to` is set. |
| `ignore-existing` | No | Set `"true"` so re-running a GitHub Actions job reuses an existing release version (`409`) instead of failing. |

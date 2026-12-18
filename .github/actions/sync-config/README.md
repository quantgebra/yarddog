# Sync YardDog Config Repository GitHub Action

Triggers an immediate, coalesced reload of a Git-backed config repository in YardDog after configuration commits land on your branch, waiting by default (`wait: "true"`) so the workflow fails immediately with YardDog's exact validation diagnostics if the fetched files cannot be loaded.

## Authentication Options

1. **Per-repository webhook secret (`webhook-secret`, recommended)** — copy the `whsec_...` secret from `/config/<id>` in the YardDog Web UI and store it as `YARDDOG_WEBHOOK_SECRET` in your config repo's GitHub Actions secrets. Compromising this secret can *only* ask YardDog to re-fetch the repository's configured Git URL and branch; no user or `admin` API key is needed.
2. **Scoped API key (`api-key`)** — pass a `yd_...` API key belonging to a service account or user granted `sync-config` (or `repository:<name>`) on that config repository.

## Example Workflow (`.github/workflows/sync-yarddog.yaml`)

```yaml
name: Sync YardDog Config

on:
  push:
    branches:
      - main
  workflow_dispatch:

jobs:
  sync:
    runs-on: ubuntu-latest
    steps:
      - name: Sync config repository in YardDog
        uses: quantgebra/yarddog/.github/actions/sync-config@main
        with:
          yarddog-url: https://yarddog.example.com
          repository: yarddog-deploy-config
          webhook-secret: ${{ secrets.YARDDOG_WEBHOOK_SECRET }}
```

### Direct `curl` Alternative (for GitHub Free private repos)

```yaml
      - name: Sync config repository in YardDog
        env:
          YARDDOG_WEBHOOK_SECRET: ${{ secrets.YARDDOG_WEBHOOK_SECRET }}
        run: |
          curl -fsSL -X POST \
            -H "Authorization: Bearer ${YARDDOG_WEBHOOK_SECRET}" \
            "https://yarddog.example.com/api/webhooks/config-repositories/yarddog-deploy-config?wait=true"
```

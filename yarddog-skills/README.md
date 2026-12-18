# `@quantgebra/yarddog-skills`

Official LLM Agent Skills for [YardDog](https://github.com/quantgebra/yarddog):

- **`yarddog-config`** ([`skills/yarddog-config/SKILL.md`](skills/yarddog-config/SKILL.md)) — authoring, refactoring,
  and validating YardDog deployment configuration repositories (`*.target.json`, `*.package-repository.json`,
  `*.process.json`, `*.environment.json`, `*.pipeline.json`, `*.project.json`), plugins, and the `yarddog-config` CLI.
- **`yarddog-server`** ([`skills/yarddog-server/SKILL.md`](skills/yarddog-server/SKILL.md)) — deploying, configuring,
  securing, troubleshooting, and automating a YardDog server (Docker Compose, environment variables, OIDC & RBAC roles,
  `yd_…` API keys, SSH keys, credentials, Git config webhooks, REST API, and Streamable HTTP `/mcp`).

## Installing the Skills

### Option 1: From `npmjs.org` (`npx`)

Install both skills directly into `~/.agents/skills` (or pass a custom destination folder):

```bash
npx @quantgebra/yarddog-skills install
# or into a custom skills folder:
npx @quantgebra/yarddog-skills install ~/.claude/skills
```

### Option 2: From a Running YardDog Server

Every running `yarddog-server` embeds the exact version of `@quantgebra/yarddog-skills` it was built with, downloadable
from the **LLM tools** (`/llm-tools`) page in the Web UI or via the API:

```bash
mkdir -p ~/.agents/skills
(
  . ~/.config/yarddog/credentials.env
  curl -fsSL -H "Authorization: Bearer ${YARDDOG_API_KEY:?Set YARDDOG_API_KEY}" \
    https://yarddog.example.com/api/skills.tar.gz
) | tar -xz -C ~/.agents/skills
```

## License

Apache-2.0 — see [LICENSE](LICENSE).

# Contributing to YardDog

Thank you for your interest in YardDog!

## Open Source, Not Open Contribution

YardDog follows an **open-source, not open-contribution** model (similar to projects such as SQLite):

- **Apache-2.0 open source:** The complete source code is freely available under the [Apache License, Version 2.0](./LICENSE) for commercial, internal, and personal use, inspection, modification, and redistribution.
- **Maintained in-house:** All code changes in this repository are authored and maintained internally by [Quantgebra](https://www.quantgebra.com) so architectural boundaries, security invariants, and code conventions remain cohesive without contributor license agreement (CLA) overhead.
- **No external pull requests:** Because we do not merge external pull requests, please open an issue to report a bug or discuss a use case rather than spending time preparing unsolicited code changes.

## How to Help: GitHub Issues

Community feedback through **[GitHub Issues](https://github.com/quantgebra/yarddog/issues)** is warmly welcomed and directly informs what we fix and build next:

- **Bug reports:** Please include the YardDog version (or container digest), host OS, database backend (SQLite or PostgreSQL), relevant redacted step diagnostics (`Output` and `Command & environment`), and minimal steps or sample `*.<kind>.json` definitions to reproduce the problem.
- **Operational edge cases & documentation gaps:** Let us know if a configuration validation message, SSH/OIDC workflow, or documentation section was confusing or behaved unexpectedly.
- **Feature & workflow requests:** Describe the deployment topology or operational problem you are trying to solve rather than only a specific UI button or flag, so we can design a solution that fits the overall model cleanly.

## Security Vulnerabilities

Please **do not** report suspected security vulnerabilities in public GitHub issues. Report them privately via [GitHub Private Vulnerability Reporting](https://github.com/quantgebra/yarddog/security/advisories/new) as described in [`SECURITY.md`](./SECURITY.md).

## Building and Verifying From Source

If you are auditing the source, testing locally, or maintaining your own fork under the Apache-2.0 license:

- **Prerequisites:** Node.js `>= 22.13.0` (Node 24 LTS recommended), `pnpm` `10.x` (via `corepack enable`), `git`, and `openssh-client`.

```bash
git clone https://github.com/quantgebra/yarddog.git
cd yarddog
corepack enable
pnpm install

pnpm run check   # TypeScript typechecking + dependency-cruiser architecture rules
pnpm test        # All Vitest behavior suites across the 6 workspace packages
pnpm run build   # Compile dist/ JavaScript and .d.ts files for every package
```

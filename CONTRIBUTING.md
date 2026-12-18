# Contributing to YardDog

Thank you for your interest in contributing to YardDog!

## Development Prerequisites

- **Node.js** `>= 22.13.0` (Node 24 LTS recommended)
- **pnpm** `10.x` (enabled via `corepack enable`)
- **OpenSSH client** and **Git** (used by SSH target and Git config repository integration tests)

## Getting Started

```bash
git clone https://github.com/quantgebra/yarddog.git
cd yarddog
corepack enable
pnpm install
```

## Verification Before Opening a Pull Request

Every pull request runs the full verification pipeline in GitHub Actions. Run the same checks locally from the
repository root:

```bash
pnpm run check   # TypeScript typechecking + dependency-cruiser architecture rules
pnpm test        # All Vitest behavior suites across the 6 workspace packages
pnpm run build   # Compile dist/ JavaScript and .d.ts files for every publishable package
```

## Architectural & Style Conventions

- **One-way package layers:** Package boundaries and plugin isolation are enforced by
  [`.dependency-cruiser.cjs`](.dependency-cruiser.cjs). Never introduce circular imports or upward dependencies from the
  engine (`yarddog-config`, `yarddog-plugins`, `yarddog-runtime`) into the product (`yarddog-server`,
  `yarddog-config-tool`).
- **TypeScript style rules:** All TypeScript code in this repository follows the conventions documented in
  [`AGENTS.md`](AGENTS.md) (named exports only, no barrel files, explicit type annotations, single-return functions,
  declaration hats, and outside-transaction I/O).
- **Behavior-focused tests:** Place new tests in the `tests/` folder of the lowest package that owns the behavior being
  tested, using in-memory SQLite (`:memory:`) and temporary directories rather than mocking internal classes.
- **No local publishing:** Never publish `@quantgebra/yarddog-*` packages from a developer machine; releases are built
  and published exclusively by GitHub Actions with npm provenance attestations.

## License

By submitting a contribution, you agree that your contribution will be licensed under the
[Apache License, Version 2.0](LICENSE).

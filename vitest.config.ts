import * as vitest from "vitest/config";

// =====================================================================================================================
// the tests of the whole workspace: the tests/ folder of each package holds behavior tests, which vitest collects and
// runs side by side, one worker for each file. Vitest requires the configuration as the default export, the one
// exception to rule 2 of AGENTS.md. This file is the entry point of the tests, so it reads the environment (rule 45).
export default vitest.defineConfig({
    test: {
        // the behavior tests of every package; support/ and fixtures/ hold helpers and fixtures, not tests
        include: ["*/tests/**/*-behavior.ts"],
        // a test of auth or rbac on Postgres empties the one database that TEST_DATABASE_URL names when it starts, so
        // the files run one after another then, or each would drop the tables of the others; on SQLite each has a
        // database of its own, in memory
        fileParallelism: process.env.TEST_DATABASE_URL === undefined,
        // the tests run whole servers, which open databases, run deployments and wait for workers, so they get more
        // than the default of five seconds
        testTimeout: 120_000,
        hookTimeout: 120_000,
        // inline @quantgebra/workdog-* so PluginRegistry's dynamic import() runs inside Vite's module graph and shares
        // base-class constructor identity with workspace TypeScript plugins
        server: {
            deps: {
                inline: [/@quantgebra\/workdog-/],
            },
        },
    },
});

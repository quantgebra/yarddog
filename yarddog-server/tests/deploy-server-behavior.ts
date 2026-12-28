import { test } from "vitest";
import * as assert from "node:assert/strict";
import { ReleaseRecord } from "@quantgebra/yarddog-runtime/records/ReleaseRecord.ts";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { ConfigurationReport } from "@quantgebra/yarddog-config/projects/Configuration.ts";
import { ConfigRepositories } from "@quantgebra/yarddog-config/loading/ConfigRepositories.ts";
import { DeployServerConfig } from "@quantgebra/yarddog-server/server/DeployServerConfig.ts";
import { DeployServer } from "@quantgebra/yarddog-server/server/DeployServer.ts";
import { Database } from "@quantgebra/yarddog-server/server/Database.ts";
import * as pathsModule from "@quantgebra/yarddog-config/tests/support/Paths.ts";
import * as configRepositoryChangesModule from "@quantgebra/yarddog-server/tests/support/ConfigRepositoryChanges.ts";

const fixtures: string = pathsModule.FIXTURES_DIRECTORY;

// =====================================================================================================================
async function runScenarios(): Promise<void> {
    await deployServerOwnsItsDatabaseAndAutomationServer();
    await environmentListingAnUnknownTargetFailsTheStart();
    await databaseThatCannotBeOpenedFailsTheStart();
    await aServerCanStartWithNoConfigRepositories();
    await aConfigurationThatIsReadAgainReplacesTheOneInUseOnlyWhenItIsValid();
    await onlyTheServerCanReadItsDatabase();

    console.log("All deploy server scenarios passed.");
}

// =====================================================================================================================
function configFor(
    configFolder: string,
    databasePath: string,
): DeployServerConfig {
    return new DeployServerConfig(
        pathsModule.PLUGINS_DIRECTORY,
        ConfigRepositories.fromDirectory(path.join(fixtures, configFolder)),
        databasePath,
    );
}

// =====================================================================================================================
async function deployServerOwnsItsDatabaseAndAutomationServer(): Promise<void> {
    console.log("1. a deploy server opens its database, creates its automation server for releases, and closes both");

    const server: DeployServer = await DeployServer.create(configFor("config", ":memory:"));

    assert.deepEqual(server.automationServer.targets.all().map((target) => target.name), ["db-1", "web-1", "win-1"]);
    assert.deepEqual(server.automationServer.stepPlugins.pluginNames(), [
        "quantgebra.step.action.ActionStepPlugin",
        "quantgebra.step.directory-get-package.DirectoryGetPackageStepPlugin",
        "quantgebra.step.http.HttpStepPlugin",
        "quantgebra.step.maven-get-repo-artifacts.MavenGetRepoArtifactsStepPlugin",
        "quantgebra.step.nuget-get-repo-artifacts.NugetGetRepoArtifactsStepPlugin",
        "quantgebra.step.oci-compose.OciComposeStepPlugin",
        "quantgebra.step.run.RunStepPlugin",
        "quantgebra.step.script.ScriptStepPlugin",
    ]);
    assert.ok(server.deploymentService);
    assert.ok(server.projects);
    assert.equal(await ReleaseRecord.findByProjectAndVersion(server.entityManager.fork(), "project", "1.0.0"), null);
    await server.close();

    // the database is closed with the server, so asking it anything afterwards fails
    await assert.rejects(ReleaseRecord.findByProjectAndVersion(server.entityManager.fork(), "project", "1.0.0"));
    console.log("PASS\n");
}

// =====================================================================================================================
async function environmentListingAnUnknownTargetFailsTheStart(): Promise<void> {
    console.log("2. a configuration with a broken file loads valid objects and marks broken ones without stopping");

    const server: DeployServer = await DeployServer.create(configFor("config-unknown-target", ":memory:"));

    try {
        assert.ok(
            server.liveConfiguration.problems.some(
                (item) => /environment "Dev" lists unknown target "lost"/.test(item),
            ),
        );
        assert.equal(server.liveConfiguration.isPartial, true);
        assert.deepEqual(server.projects.all(), []);
        assert.deepEqual(server.automationServer.targets.all().map((target) => target.name), ["web-1"]);
        assert.deepEqual(server.liveConfiguration.broken.environments.map((env) => env.name), ["Dev"]);
        assert.equal(server.liveConfiguration.generation, 1);

        // the config repository is there to be put right, and the server reads it again when it is
        const names: string[] = (await configRepositoryChangesModule.list(server)).map((record) => record.name);

        assert.deepEqual(names, ["config-unknown-target"]);
    }
    finally {
        await server.close();
    }

    console.log("PASS\n");
}

// =====================================================================================================================
async function databaseThatCannotBeOpenedFailsTheStart(): Promise<void> {
    console.log("3. a database path that cannot be used fails the start, naming the problem");

    // a file cannot serve as the folder of the database file
    const underAFile: string = path.join(fixtures, "config", "targets", "web-1.target.json", "x.sqlite");

    await assert.rejects(DeployServer.create(configFor("config", underAFile)));
    console.log("PASS\n");
}

// =====================================================================================================================
async function aServerCanStartWithNoConfigRepositories(): Promise<void> {
    console.log("4. a server can start with no config repositories at all, and has nothing configured");

    const server: DeployServer = await DeployServer.create(new DeployServerConfig(
        pathsModule.PLUGINS_DIRECTORY,
        new ConfigRepositories([]),
        ":memory:",
    ));

    try {
        assert.deepEqual(server.repositories.all(), []);
        assert.deepEqual(server.projects.all(), []);
        assert.deepEqual(server.environments.all(), []);
        assert.deepEqual(server.automationServer.targets.all(), []);
        assert.deepEqual(server.liveConfiguration.problems, []);
    }
    finally {
        await server.close();
    }

    console.log("PASS\n");
}

// =====================================================================================================================
async function aConfigurationThatIsReadAgainReplacesTheOneInUseOnlyWhenItIsValid(): Promise<void> {
    console.log("5. a configuration read again replaces the one in use when it is valid, and else the old one stays");

    const server: DeployServer = await DeployServer.create(new DeployServerConfig(
        pathsModule.PLUGINS_DIRECTORY,
        new ConfigRepositories([]),
        ":memory:",
    ));

    try {
        // the fixture configuration is read in, and everything that asks the server now sees it: the pages and the
        // services
        const validConfigurationReport: ConfigurationReport = await server.liveConfiguration.reload(
            ConfigRepositories.fromDirectory(fixtures + "/config"),
        );

        const generation: number = server.liveConfiguration.generation;

        assert.deepEqual(validConfigurationReport.problems, []);
        assert.equal(generation > 1, true);
        assert.deepEqual(server.projects.all().map((project) => project.name), ["Fixture Project"]);
        assert.deepEqual(
            server.automationServer.targets.all().map((target) => target.name),
            ["db-1", "web-1", "win-1"],
        );
        assert.deepEqual(server.repositories.all().map((repository) => repository.name), ["config"]);

        // a configuration that is not valid is not used: the one in use stays, and what is wrong is reported
        const invalidConfigurationReport: ConfigurationReport = await server.liveConfiguration.reload(
            ConfigRepositories.fromDirectory(fixtures + "/config-unknown-target"),
        );

        const lostTargetRegExp: RegExp = /environment "Dev" lists unknown target "lost"/;

        assert.ok(invalidConfigurationReport.problems.some((problem) => lostTargetRegExp.test(problem)));
        assert.equal(server.liveConfiguration.generation, generation);
        assert.deepEqual(server.projects.all().map((project) => project.name), ["Fixture Project"]);

        // and an empty list of config repositories is a valid, empty configuration
        const emptyConfigurationReport: ConfigurationReport = await server.liveConfiguration.reload(
            new ConfigRepositories([]),
        );

        assert.deepEqual(emptyConfigurationReport.problems, []);
        assert.equal(server.liveConfiguration.generation, generation + 1);
        assert.deepEqual(server.projects.all(), []);
        console.log("PASS\n");
    }
    finally {
        await server.close();
    }
}

// =====================================================================================================================
async function onlyTheServerCanReadItsDatabase(): Promise<void> {
    console.log("6. only the user that the server runs as can read or write its database, which holds secrets");

    const folder: string = await fs.mkdtemp(path.join(os.tmpdir(), "database-test-"));
    const file: string = path.join(folder, "yarddog.sqlite");

    try {
        const database: Database = await Database.open(file);

        await database.close();
        assert.equal((await fs.stat(file)).mode & 0o077, 0);
    }
    finally {
        await fs.rm(folder, {
            recursive: true,
            force: true,
        });
    }

    console.log("PASS\n");
}

// the whole run of the package's behaviors is one test until its scenarios are split
// into tests of their own
test("all scenarios", async () => {
    await runScenarios();
});

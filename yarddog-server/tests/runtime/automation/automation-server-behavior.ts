import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as path from "node:path";
import { AutomationServer } from "@quantgebra/yarddog-runtime/automation/AutomationServer.ts";
import { Database } from "@quantgebra/yarddog-server/Database.ts";
import { filesOf } from "@quantgebra/yarddog-config/tests/support/FixtureFiles.ts";
import * as fixtureIdsModule from "@quantgebra/yarddog-config/tests/support/FixtureIds.ts";
import * as pathsModule from "@quantgebra/yarddog-config/tests/support/Paths.ts";

const pluginsDirectory: string = pathsModule.PLUGINS_DIRECTORY;

// =====================================================================================================================
async function runScenarios(): Promise<void> {
    const database: Database = await Database.open(":memory:");

    try {
        await automationServerStartsOnItsOwnForAnySubject(database);
        await missingTargetFileFailsTheStart(database);
        await noTargetOrProcessFilesHoldNoTargetsOrProcesses(database);
    }
    finally {
        await database.close();
    }

    console.log("All automation server scenarios passed.");
}

// =====================================================================================================================
async function automationServerStartsOnItsOwnForAnySubject(database: Database): Promise<void> {
    console.log("1. an automation server starts on its own, with a plain string as its subject");

    const server: AutomationServer<string> =
        await AutomationServer.create<string>(
            {
                pluginsDirectory,
                targetFiles: await filesOf(pathsModule.CONFIG_FIXTURES_DIRECTORY, "target"),
                processFiles: await filesOf(pathsModule.CONFIG_FIXTURES_DIRECTORY, "process"),
            },
            database.entityManager(),
        );

    assert.deepEqual(server.stepPlugins.pluginNames(), [
        "quantgebra.step.directory-get-package.DirectoryGetPackageStepPlugin",
        "quantgebra.step.maven-get-repo-artifacts.MavenGetRepoArtifactsStepPlugin",
        "quantgebra.step.mobula-get-repo-artifacts.MobulaGetRepoArtifactsStepPlugin",
        "quantgebra.step.oci-compose.OciComposeStepPlugin",
        "quantgebra.step.script.ScriptStepPlugin",
    ]);
    assert.deepEqual(server.targets.all().map((target) => target.name), ["db-1", "web-1", "win-1"]);
    assert.deepEqual(server.processes.all().map((process) => process.name), ["Fixture process", "Say hello"]);
    assert.equal(server.processes.getById(fixtureIdsModule.FIXTURE_PROCESS_ID).steps.length, 1);
    assert.ok(server.processRunner);
    console.log("PASS\n");
}

// =====================================================================================================================
async function missingTargetFileFailsTheStart(database: Database): Promise<void> {
    console.log("2. a target file that does not exist fails the start");

    await assert.rejects(
        AutomationServer.create<string>(
            {
                pluginsDirectory,
                targetFiles: [path.join(pathsModule.FIXTURES_DIRECTORY, "does-not-exist.target.json")],
                processFiles: [],
            },
            database.entityManager(),
        ),
        /ENOENT: no such file or directory.*does-not-exist\.target\.json/,
    );
    console.log("PASS\n");
}

// =====================================================================================================================
async function noTargetOrProcessFilesHoldNoTargetsOrProcesses(database: Database): Promise<void> {
    console.log("3. without target files or process files there are no targets or processes");

    const server: AutomationServer<string> =
        await AutomationServer.create<string>(
            {
                pluginsDirectory,
                targetFiles: [],
                processFiles: [],
            },
            database.entityManager(),
        );

    assert.deepEqual(server.targets.all(), []);
    assert.deepEqual(server.processes.all(), []);
    console.log("PASS\n");
}

// the whole run of the package's behaviors is one test until its scenarios are split
// into tests of their own
test("all scenarios", async () => {
    await runScenarios();
});

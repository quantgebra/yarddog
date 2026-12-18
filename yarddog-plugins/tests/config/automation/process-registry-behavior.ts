import { afterAll, beforeAll, test } from "vitest";
import * as assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { ProcessRegistry } from "@quantgebra/yarddog-config/automation/config/ProcessRegistry.ts";
import type { Process } from "@quantgebra/yarddog-config/automation/config/Process.ts";
import { filesOf } from "@quantgebra/yarddog-config/tests/support/FixtureFiles.ts";
import { ShippedPlugins } from "../../support/ShippedPlugins.ts";
import * as fixtureIdsModule from "@quantgebra/yarddog-config/tests/support/FixtureIds.ts";
import * as pathsModule from "@quantgebra/yarddog-config/tests/support/Paths.ts";

let plugins: ShippedPlugins;
let root: string = "";

beforeAll(async () => {
    plugins = await ShippedPlugins.load(pathsModule.PLUGINS_DIRECTORY);
    root = await fs.mkdtemp(path.join(os.tmpdir(), "process-registry-test-"));
});

afterAll(async () => {
    if (root !== "") {
        await fs.rm(root, {
            recursive: true,
            force: true,
        });
    }
});

test("processes are found by name and id", () => processesAreFoundByNameAndById(plugins));
test("an unknown name or id lists the processes", () => unknownNameOrIdIsRefusedListingTheProcesses(plugins));
test("no files hold no processes", () => noFilesHoldNoProcesses(plugins));
test("processes that share an id or name are refused", () => processesThatShareAnIdOrNameAreRefused(plugins, root));

// =====================================================================================================================
// every process of the complete fixture configuration: the one of the project, and the one of no project
async function readFixtureProcesses(plugins: ShippedPlugins): Promise<ProcessRegistry<unknown>> {
    return ProcessRegistry.read(
        plugins.automationContext,
        await filesOf(pathsModule.CONFIG_FIXTURES_DIRECTORY, "process"),
    );
}

// =====================================================================================================================
async function processesAreFoundByNameAndById(plugins: ShippedPlugins): Promise<void> {
    const registry: ProcessRegistry<unknown> = await readFixtureProcesses(plugins);
    const process: Process<unknown> = registry.getById(fixtureIdsModule.FIXTURE_PROCESS_ID);

    assert.deepEqual(registry.all().map((item) => item.name), ["Fixture process", "Say hello"]);
    assert.equal(registry.hasByName("Say hello"), true);
    assert.equal(registry.hasByName("nope"), false);
    assert.equal(registry.hasById(fixtureIdsModule.FIXTURE_PROCESS_ID), true);
    assert.equal(registry.hasById(fixtureIdsModule.UNKNOWN_PROCESS_ID), false);
    assert.equal(registry.getByName("Say hello"), process);
    assert.equal(process.id, fixtureIdsModule.FIXTURE_PROCESS_ID);
    assert.equal(process.steps.length, 1);
    assert.equal(
        process.path,
        path.join(pathsModule.CONFIG_FIXTURES_DIRECTORY, "processes", "hello.process.json"),
    );
    assert.equal(
        registry.getById(fixtureIdsModule.FIXTURE_PROJECT_DEPLOY_PROCESS_ID).name,
        "Fixture process",
    );
}

// =====================================================================================================================
async function unknownNameOrIdIsRefusedListingTheProcesses(plugins: ShippedPlugins): Promise<void> {
    const registry: ProcessRegistry<unknown> = await readFixtureProcesses(plugins);

    assert.throws(
        () => registry.getByName("nope"),
        /Unknown process "nope"\. Known processes: Fixture process, Say hello\./,
    );
    assert.throws(
        () => registry.getById(fixtureIdsModule.UNKNOWN_PROCESS_ID),
        new RegExp(
            `Unknown process id "${fixtureIdsModule.UNKNOWN_PROCESS_ID}"\\. Known processes: `
            + `Fixture process \\(${fixtureIdsModule.FIXTURE_PROJECT_DEPLOY_PROCESS_ID}\\), `
            + `Say hello \\(${fixtureIdsModule.FIXTURE_PROCESS_ID}\\)\\.`,
        ),
    );
}

// =====================================================================================================================
async function noFilesHoldNoProcesses(plugins: ShippedPlugins): Promise<void> {
    const registry: ProcessRegistry<unknown> = await ProcessRegistry.read(plugins.automationContext, []);

    assert.deepEqual(registry.all(), []);
    assert.throws(() => registry.getByName("Say hello"), /Known processes: none\./);
}

// =====================================================================================================================
async function processesThatShareAnIdOrNameAreRefused(plugins: ShippedPlugins, root: string): Promise<void> {
    const processes: string = path.join(root, "processes");

    await fs.cp(path.join(pathsModule.CONFIG_FIXTURES_DIRECTORY, "processes"), processes, { recursive: true });

    const hello: string = await fs.readFile(path.join(processes, "hello.process.json"), "utf8");
    const readAll: () => Promise<ProcessRegistry<unknown>> =
        async () => ProcessRegistry.read(plugins.automationContext, await filesOf(processes, "process"));

    await fs.writeFile(
        path.join(processes, "copy.process.json"),
        hello.replace("Say hello\",\n  \"steps", "Another name\",\n  \"steps"),
    );
    await assert.rejects(
        readAll(),
        new RegExp(
            `Process id ${fixtureIdsModule.FIXTURE_PROCESS_ID} is used by both `
            + ".*copy\\.process\\.json and .*hello\\.process\\.json\\.",
        ),
    );

    await fs.writeFile(
        path.join(processes, "copy.process.json"),
        hello.replace(fixtureIdsModule.FIXTURE_PROCESS_ID, "c0000000-0000-4000-8000-0000000000a2"),
    );
    await assert.rejects(
        readAll(),
        /Process name "Say hello" is used by both .*copy\.process\.json and .*hello\.process\.json\./,
    );
}

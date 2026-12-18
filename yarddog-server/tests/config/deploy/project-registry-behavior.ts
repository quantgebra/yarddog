import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as path from "node:path";
import * as fixtureIdsModule from "@quantgebra/yarddog-config/tests/support/FixtureIds.ts";
import type { Project } from "@quantgebra/yarddog-config/deploy/config/Project.ts";
import { ProjectRegistry } from "@quantgebra/yarddog-config/deploy/config/ProjectRegistry.ts";
import { filesOf } from "@quantgebra/yarddog-config/tests/support/FixtureFiles.ts";
import {
    readFixtureEnvironments,
    readFixturePipelines,
} from "@quantgebra/yarddog-plugins/tests/support/FixturePipelines.ts";
import {
    readFixturePackageRepositories,
} from "@quantgebra/yarddog-plugins/tests/support/FixturePackageRepositories.ts";
import { readFixtureProcesses } from "@quantgebra/yarddog-plugins/tests/support/FixtureProcesses.ts";
import type { Release } from "@quantgebra/yarddog-runtime/deploy/Release.ts";
import { ShippedPlugins } from "@quantgebra/yarddog-plugins/tests/support/ShippedPlugins.ts";
import * as pathsModule from "@quantgebra/yarddog-config/tests/support/Paths.ts";

const fixturesDirectory: string = pathsModule.FIXTURES_DIRECTORY;
const pluginsDirectory: string = pathsModule.PLUGINS_DIRECTORY;

// =====================================================================================================================
async function runScenarios(): Promise<void> {

    const plugins: ShippedPlugins = await ShippedPlugins.load(pluginsDirectory);

    await projectsAreFoundById(await registryOver(plugins, "config-projects"));
    await unknownIdIsRefusedListingTheProjects(await registryOver(plugins, "config-projects"));
    await projectsThatShareAnIdAreRefused(plugins);
    await noFilesHoldNoProjects(plugins);

    console.log("All project registry scenarios passed.");
}

// =====================================================================================================================
// a registry of the projects in one of the fixture configurations, whose project files name processes in the same
// folder
async function registryOver(
    plugins: ShippedPlugins,
    configFolder: string,
): Promise<ProjectRegistry<Release>> {
    const directory: string = path.join(fixturesDirectory, configFolder);

    return ProjectRegistry.read(
        await readFixtureProcesses(plugins, directory),
        await readFixturePackageRepositories(plugins),
        await readFixtureEnvironments(plugins),
        await readFixturePipelines(),
        await filesOf(directory, "project"),
    );
}

// =====================================================================================================================
async function projectsAreFoundById(
    registry: ProjectRegistry<Release>,
): Promise<void> {
    console.log("1. every project file is a project, wherever it is, found by its id, and the same one comes back");

    const firstProject: Project<Release> = registry.get(fixtureIdsModule.FIXTURE_PROJECT_ID);
    const secondProject: Project<Release> = registry.get(fixtureIdsModule.FIXTURE_PROJECT_ID);
    const otherProject: Project<Release> = registry.get(fixtureIdsModule.OTHER_PROJECT_ID);

    assert.equal(firstProject.name, "Fixture Project");
    assert.deepEqual(registry.all().map((project) => project.name), ["Fixture Project", "Other Project"]);
    assert.equal(registry.has(fixtureIdsModule.FIXTURE_PROJECT_ID), true);
    assert.equal(registry.has(fixtureIdsModule.UNKNOWN_PROJECT_ID), false);
    assert.equal(firstProject, secondProject);
    assert.equal(otherProject.name, "Other Project");
    assert.equal(
        otherProject.path,
        path.join(fixturesDirectory, "config-projects", "projects", "other-project", "other-project.project.json"),
    );
    console.log("PASS\n");
}

// =====================================================================================================================
async function unknownIdIsRefusedListingTheProjects(
    registry: ProjectRegistry<Release>,
): Promise<void> {
    console.log("2. an id that no project has is refused, listing the projects there are by name and id");

    assert.throws(
        () => registry.get(fixtureIdsModule.UNKNOWN_PROJECT_ID),
        new RegExp(
            `Unknown project "${fixtureIdsModule.UNKNOWN_PROJECT_ID}"\\. Known projects: `
            + `Fixture Project \\(${fixtureIdsModule.FIXTURE_PROJECT_ID}\\), `
            + `Other Project \\(${fixtureIdsModule.OTHER_PROJECT_ID}\\)\\.`,
        ),
    );
    console.log("PASS\n");
}

// =====================================================================================================================
async function projectsThatShareAnIdAreRefused(plugins: ShippedPlugins): Promise<void> {
    console.log("3. two projects with the same id are refused, naming both files");

    await assert.rejects(
        registryOver(plugins, "config-projects-duplicate"),
        /Project id b0000000-0000-4000-8000-000000000009 is used by both .*first\.project\.json and .*second\.proj/,
    );
    console.log("PASS\n");
}

// =====================================================================================================================
async function noFilesHoldNoProjects(plugins: ShippedPlugins): Promise<void> {
    console.log("4. a configuration without project files has no projects");

    const registry: ProjectRegistry<Release> = await ProjectRegistry.read(
        await readFixtureProcesses(plugins, path.join(fixturesDirectory, "targets-duplicate")),
        await readFixturePackageRepositories(plugins),
        await readFixtureEnvironments(plugins),
        await readFixturePipelines(),
        [],
    );

    assert.deepEqual(registry.all(), []);
    assert.throws(() => registry.get(fixtureIdsModule.FIXTURE_PROJECT_ID), /Known projects: none\./);
    console.log("PASS\n");
}

// the whole run of the package's behaviors is one test until its scenarios are split
// into tests of their own
test("all scenarios", async () => {
    await runScenarios();
});

import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { ConfigRepositories } from "@quantgebra/yarddog-config/deploy/config/ConfigRepositories.ts";
import { Configuration } from "@quantgebra/yarddog-config/deploy/config/Configuration.ts";
import type { ConfigurationReport } from "@quantgebra/yarddog-config/deploy/config/Configuration.ts";
import type { Project } from "@quantgebra/yarddog-config/deploy/config/Project.ts";
import * as fixtureIdsModule from "@quantgebra/yarddog-config/tests/support/FixtureIds.ts";
import * as pathsModule from "@quantgebra/yarddog-config/tests/support/Paths.ts";

// =====================================================================================================================
async function runScenarios(): Promise<void> {
    const root: string = await fs.mkdtemp(path.join(os.tmpdir(), "configuration-test-"));

    try {
        await validConfigurationIsLoadedWhole();
        await invalidConfigurationFailsWithEveryProblem();
        await checkKeepsGoingWhereWhatFollowsDoesNotDependOnWhatFailed(root);
        await pluginsThatCannotBeLoadedStopTheCheck();
        await filesThatLookLikeConfigurationButAreNotAreProblems(root);
        await missingDirectoryIsOneProblem(root);
    }
    finally {
        await fs.rm(root, { recursive: true, force: true });
    }

    console.log("All configuration scenarios passed.");
}

// =====================================================================================================================
function directoryOf(...parts: string[]): ConfigRepositories {
    return ConfigRepositories.fromDirectory(path.join(pathsModule.FIXTURES_DIRECTORY, ...parts));
}

// =====================================================================================================================
async function validConfigurationIsLoadedWhole(): Promise<void> {
    console.log("1. a valid configuration is loaded whole, from plugins to projects");

    const configuration: Configuration<unknown> =
        await Configuration.load<unknown>(pathsModule.PLUGINS_DIRECTORY, directoryOf("config"));

    assert.deepEqual(configuration.stepPlugins.pluginNames(), [
        "quantgebra.step.action.ActionStepPlugin",
        "quantgebra.step.directory-get-package.DirectoryGetPackageStepPlugin",
        "quantgebra.step.http.HttpStepPlugin",
        "quantgebra.step.maven-get-repo-artifacts.MavenGetRepoArtifactsStepPlugin",
        "quantgebra.step.nuget-get-repo-artifacts.NugetGetRepoArtifactsStepPlugin",
        "quantgebra.step.oci-compose.OciComposeStepPlugin",
        "quantgebra.step.run.RunStepPlugin",
        "quantgebra.step.script.ScriptStepPlugin",
    ]);
    assert.deepEqual(configuration.targets.all().map((target) => target.name), ["db-1", "web-1", "win-1"]);
    assert.deepEqual(
        configuration.environments.all().map((environment) => environment.name),
        ["Canary", "Dev", "Prod"],
    );
    assert.deepEqual(configuration.pipelines.all().map((pipeline) => pipeline.name), ["standard", "with canary"]);
    const project: Project<unknown> = configuration.projects.get(fixtureIdsModule.FIXTURE_PROJECT_ID);

    assert.equal(project.name, "Fixture Project");
    assert.deepEqual(
        configuration.processes.all().map((process) => process.name),
        ["Fixture process", "Say hello"],
    );
    assert.equal(project.deployProcess(), configuration.processes.getByName("Fixture process"));
    assert.equal(project.pipeline, configuration.pipelines.getByName("standard"));
    console.log("PASS\n");
}

// =====================================================================================================================
async function invalidConfigurationFailsWithEveryProblem(): Promise<void> {
    console.log("2. a configuration that is not valid fails to load, listing every problem and not only the first");

    await assert.rejects(
        Configuration.load<unknown>(
            pathsModule.PLUGINS_DIRECTORY,
            directoryOf("config-unknown-target"),
        ),
        new RegExp(
            "Invalid configuration in .*config-unknown-target:\\n"
            + "- processes: .*Unknown step plugin.*\\n"
            + "- projects: not checked, because the processes could not be read\\.\\n"
            + "- environments: .*lists unknown target \"lost\".*\\n"
            + "- projects: not checked, because the environments could not be read\\.",
        ),
    );
    console.log("PASS\n");
}

// =====================================================================================================================
async function checkKeepsGoingWhereWhatFollowsDoesNotDependOnWhatFailed(root: string): Promise<void> {
    console.log("3. checking goes on past a failure for what does not depend on it");

    const directory: string = path.join(root, "half-broken");

    await fs.cp(pathsModule.CONFIG_FIXTURES_DIRECTORY, directory, { recursive: true });
    await fs.rm(path.join(directory, "targets"), { recursive: true });
    await fs.cp(path.join(pathsModule.FIXTURES_DIRECTORY, "targets-duplicate"), path.join(directory, "targets"), {
        recursive: true,
    });

    const report: ConfigurationReport = await Configuration.check(
        pathsModule.PLUGINS_DIRECTORY,
        ConfigRepositories.fromDirectory(directory),
    );

    assert.equal(report.targetCount, 0);
    assert.equal(report.environmentCount, 0);
    assert.equal(report.pipelineCount, 2);
    assert.equal(report.projectCount, 0);
    assert.equal(report.processCount, 2);
    assert.equal(report.problems.length, 3);
    assert.match(report.problems[0] ?? "", /^targets: Target name "same" is used by both /);
    assert.equal(report.problems[1], "environments: not checked, because the targets could not be read.");
    assert.equal(report.problems[2], "projects: not checked, because the environments could not be read.");
    console.log("PASS\n");
}

// =====================================================================================================================
async function pluginsThatCannotBeLoadedStopTheCheck(): Promise<void> {
    console.log("4. plugins that cannot be loaded are one problem, and nothing else is read without them");

    const report: ConfigurationReport = await Configuration.check(
        path.join(
            pathsModule.REPOSITORY_ROOT,
            "yarddog-plugins",
            "tests",
            "config",
            "plugins",
            "fixtures",
            "plugins-broken",
        ),
        directoryOf("config"),
    );

    assert.equal(report.problems.length, 1);
    assert.match(report.problems[0] ?? "", /^plugins: Could not load plugin module .*BrokenModule\.ts/);
    assert.equal(
        report.targetCount + report.packageRepositoryCount + report.processCount + report.environmentCount
        + report.projectCount,
        0,
    );
    console.log("PASS\n");
}

// =====================================================================================================================
async function filesThatLookLikeConfigurationButAreNotAreProblems(root: string): Promise<void> {
    console.log("5. a file named like a configuration file of no known kind is a problem, and the rest is still read");

    const directory: string = path.join(root, "with-a-typo");

    await fs.cp(pathsModule.CONFIG_FIXTURES_DIRECTORY, directory, { recursive: true });
    await fs.copyFile(
        path.join(directory, "targets", "web-1.target.json"),
        path.join(directory, "targets", "web-2.targt.json"),
    );

    const report: ConfigurationReport = await Configuration.check(
        pathsModule.PLUGINS_DIRECTORY,
        ConfigRepositories.fromDirectory(directory),
    );

    assert.equal(report.problems.length, 1);
    assert.match(
        report.problems[0] ?? "",
        /^files: .*web-2\.targt\.json: "targt" is not a kind of configuration file \(the kinds are target, /,
    );
    assert.equal(report.targetCount, 3);
    assert.equal(report.projectCount, 1);
    console.log("PASS\n");
}

// =====================================================================================================================
async function missingDirectoryIsOneProblem(root: string): Promise<void> {
    console.log("6. a configuration directory that does not exist is one problem");

    const report: ConfigurationReport = await Configuration.check(
        pathsModule.PLUGINS_DIRECTORY,
        ConfigRepositories.fromDirectory(path.join(root, "no-such-directory")),
    );

    assert.equal(report.problems.length, 1);
    assert.match(
        report.problems[0] ?? "",
        /^files: Config repository "no-such-directory": Directory not found: .*no-such-directory/,
    );
    console.log("PASS\n");
}

// the whole run of the package's behaviors is one test until its scenarios are split
// into tests of their own
test("all scenarios", async () => {
    await runScenarios();
});

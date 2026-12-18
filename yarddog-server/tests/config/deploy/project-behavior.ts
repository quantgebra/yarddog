import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as os from "node:os";
import * as path from "node:path";
import * as fixtureIdsModule from "@quantgebra/yarddog-config/tests/support/FixtureIds.ts";
import type { PipelineRegistry } from "@quantgebra/yarddog-config/deploy/config/PipelineRegistry.ts";
import type { ProcessRegistry } from "@quantgebra/yarddog-config/automation/config/ProcessRegistry.ts";
import type { PackageRepositoryRegistry } from "@quantgebra/yarddog-config/deploy/config/PackageRepositoryRegistry.ts";
import {
    readFixturePackageRepositories,
} from "@quantgebra/yarddog-plugins/tests/support/FixturePackageRepositories.ts";
import type { EnvironmentRegistry } from "@quantgebra/yarddog-config/deploy/config/EnvironmentRegistry.ts";
import {
    readFixtureEnvironments,
    readFixturePipelines,
} from "@quantgebra/yarddog-plugins/tests/support/FixturePipelines.ts";
import { readFixtureProcesses } from "@quantgebra/yarddog-plugins/tests/support/FixtureProcesses.ts";
import { ShippedPlugins } from "@quantgebra/yarddog-plugins/tests/support/ShippedPlugins.ts";
import { Project } from "@quantgebra/yarddog-config/deploy/config/Project.ts";
import { Release } from "@quantgebra/yarddog-runtime/deploy/Release.ts";
import type { Step } from "@quantgebra/yarddog-config/automation/config/Step.ts";
import type { TargetFilter } from "@quantgebra/yarddog-config/automation/config/TargetFilter.ts";
import * as pathsModule from "@quantgebra/yarddog-config/tests/support/Paths.ts";

const fixturesDirectory: string = pathsModule.FIXTURES_DIRECTORY;
const pluginsDirectory: string = pathsModule.PLUGINS_DIRECTORY;

// =====================================================================================================================
// reads the project in a project file, with the processes in the folder of the file, the way the configuration reads
// each of its projects
type ProjectReading = (projectPath: string) => Promise<Project<Release>>;

// =====================================================================================================================
async function runScenarios(): Promise<void> {

    const plugins: ShippedPlugins = await ShippedPlugins.load(pluginsDirectory);
    const packageRepositories: PackageRepositoryRegistry = await readFixturePackageRepositories(plugins);
    const environments: EnvironmentRegistry = await readFixtureEnvironments(plugins);
    const pipelines: PipelineRegistry = await readFixturePipelines();
    const reader: ProjectReading = async (projectPath: string) => {
        const processes: ProcessRegistry<Release> = await readFixtureProcesses(plugins, path.dirname(projectPath));

        return Project.read(processes, packageRepositories, environments, pipelines, projectPath);
    };

    await projectAndProcessRememberTheirFiles(reader);
    await scriptPathIsResolvedFromTheProcessFolderNotTheWorkingDirectory(reader);
    await relativeProjectPathIsStoredAsAbsolute(reader);
    await stepsReadTheirTargetFilter(reader);
    await missingScriptFailsTheRead(reader);
    await processesAreFoundByNameForEachRole(reader);
    await projectWithoutDeployProcessFailsTheRead(reader);
    await projectNamingAnUnknownProcessFailsTheRead(reader);
    await projectNamingAnUnknownPipelineFailsTheRead(reader);
    await projectStagesAreMappedToEnvironments(reader);
    await projectStagesThatDoNotFitThePipelineFailTheRead(reader);
    await projectPackagesAreFoundByLogicalNameAndStepsMustUseDeclaredOnes(reader);

    console.log("All project scenarios passed.");
}

// =====================================================================================================================
async function projectAndProcessRememberTheirFiles(
    reader: ProjectReading,
): Promise<void> {
    console.log("1. a project and a process remember their files, and each step knows the process it belongs to");

    const projectPath: string = path.join(fixturesDirectory, "project", "project.project.json");
    const project: Project<Release> = await reader(projectPath);

    assert.equal(project.path, projectPath);
    assert.equal(
        project.deployProcess().path,
        path.join(fixturesDirectory, "project", "processes", "deploy.process.json"),
    );
    assert.equal(project.deployProcess().steps.length, 1);
    assert.equal(project.deployProcess().steps[0]?.owner, project.deployProcess());
    console.log("PASS\n");
}

// =====================================================================================================================
async function scriptPathIsResolvedFromTheProcessFolderNotTheWorkingDirectory(
    reader: ProjectReading,
): Promise<void> {
    console.log("2. a relative scriptPath is resolved from the folder of the process file, wherever the server runs");

    const originalDirectory: string = process.cwd();
    const projectPath: string = path.join(fixturesDirectory, "project", "project.project.json");

    try {
        process.chdir(os.tmpdir());

        const project: Project<Release> = await reader(projectPath);
        const release: Release = new Release(project, "1.0.0", new Map([["app", "1.0.0"]]));
        const command: string[] | undefined = project.deployProcess().steps[0]?.command(release).args;

        assert.deepEqual(command, [path.join(fixturesDirectory, "project", "processes", "steps", "hello", "step.sh")]);
    }
    finally {
        process.chdir(originalDirectory);
    }

    console.log("PASS\n");
}

// =====================================================================================================================
async function relativeProjectPathIsStoredAsAbsolute(
    reader: ProjectReading,
): Promise<void> {
    console.log("3. a project read through a relative path stores the absolute path");

    const absolutePath: string = path.join(fixturesDirectory, "project", "project.project.json");
    const project: Project<Release> = await reader(path.relative(process.cwd(), absolutePath));

    assert.equal(project.path, absolutePath);
    console.log("PASS\n");
}

// =====================================================================================================================
async function stepsReadTheirTargetFilter(
    reader: ProjectReading,
): Promise<void> {
    console.log("4. a step reads the target filter that selects its targets by tag");

    const project: Project<Release> = await reader(path.join(fixturesDirectory, "project", "project.project.json"));
    const step: Step<Release> = project.deployProcess().steps[0] ?? assert.fail("the process has no step");
    const filter: TargetFilter = step.targetFilter;

    assert.deepEqual(filter.anyOf, ["unix"]);
    assert.deepEqual(filter.noneOf, ["windows"]);
    assert.deepEqual(filter.allOf, []);
    assert.equal(filter.doesMatch(["Unix", "web"]), true);
    assert.equal(filter.doesMatch(["unix", "windows"]), false);
    console.log("PASS\n");
}

// =====================================================================================================================
async function missingScriptFailsTheRead(
    reader: ProjectReading,
): Promise<void> {
    console.log("5. a process that names a script that does not exist fails when the project is read");

    const projectPath: string =
        path.join(fixturesDirectory, "project-missing-script", "project-missing-script.project.json");

    await assert.rejects(
        reader(projectPath),
        /Step "Say hello": script file not found: .*not-there/,
    );
    console.log("PASS\n");
}

// =====================================================================================================================
async function processesAreFoundByNameForEachRole(
    reader: ProjectReading,
): Promise<void> {
    console.log("6. a project names the process it uses for each role, by the name of the process");

    const projectPath: string =
        path.join(fixturesDirectory, "project-two-processes", "project-two-processes.project.json");
    const project: Project<Release> = await reader(projectPath);

    assert.deepEqual([...project.processes.keys()], ["deploy", "restart"]);
    assert.equal(project.processes.get("restart")?.name, "Restart the service");
    assert.equal(project.deployProcess().name, "Fixture process");
    console.log("PASS\n");
}

// =====================================================================================================================
async function projectWithoutDeployProcessFailsTheRead(
    reader: ProjectReading,
): Promise<void> {
    console.log("7. a project that names no process for the deploy role fails when it is read");

    await assert.rejects(
        reader(path.join(fixturesDirectory, "project-no-deploy", "project-no-deploy.project.json")),
        /Project "Fixture Project" names no process for the role "deploy"/,
    );
    await assert.rejects(
        reader(path.join(fixturesDirectory, "project-no-processes", "project-no-processes.project.json")),
        /Project "Fixture Project" names no process for the role "deploy"/,
    );
    console.log("PASS\n");
}

// =====================================================================================================================
async function projectNamingAnUnknownProcessFailsTheRead(
    reader: ProjectReading,
): Promise<void> {
    console.log("8. a project that names a process that does not exist fails when it is read, listing the processes");

    await assert.rejects(
        reader(path.join(fixturesDirectory, "project-unknown-process", "project-unknown-process.project.json")),
        /Project "Fixture Project" names the process "No such process" for the role "deploy", but there is no such/,
    );
    console.log("PASS\n");
}

// =====================================================================================================================
async function projectNamingAnUnknownPipelineFailsTheRead(
    reader: ProjectReading,
): Promise<void> {
    console.log("9. a project that names a pipeline that does not exist fails when it is read, listing the pipelines");

    await assert.rejects(
        reader(path.join(fixturesDirectory, "project-unknown-pipeline", "project-unknown-pipeline.project.json")),
        /Project "Fixture Project" names the pipeline "no such pipeline", but there is no such pipeline\. Known pipel/,
    );
    console.log("PASS\n");
}

// =====================================================================================================================
async function projectStagesAreMappedToEnvironments(
    reader: ProjectReading,
): Promise<void> {
    console.log("10. a project has the environment of each stage of its pipeline, and the stage of an environment");

    const project: Project<Release> = await reader(path.join(fixturesDirectory, "project", "project.project.json"));

    assert.deepEqual(project.environments().map((environment) => environment.name), ["Dev", "Prod"]);
    assert.equal(project.environmentOf("prod").name, "Prod");
    assert.equal(project.stageOf(fixtureIdsModule.PROD_ENVIRONMENT_ID), "prod");
    assert.equal(project.hasEnvironment(fixtureIdsModule.DEV_ENVIRONMENT_ID), true);
    assert.equal(project.hasEnvironment(fixtureIdsModule.CANARY_ENVIRONMENT_ID), false);
    assert.throws(() => project.stageOf(fixtureIdsModule.CANARY_ENVIRONMENT_ID), /is not a stage of project/);
    assert.throws(() => project.environmentOf("canary"), /has no environment for the stage "canary"/);
    console.log("PASS\n");
}

// =====================================================================================================================
async function projectStagesThatDoNotFitThePipelineFailTheRead(
    reader: ProjectReading,
): Promise<void> {
    console.log("11. a stage the pipeline lacks or without an environment, an unknown or shared environment fail");

    const folder: string = path.join(fixturesDirectory, "project-stage-problems");

    await assert.rejects(
        reader(path.join(folder, "unknown-stage.project.json")),
        /maps the stage "nowhere", which the pipeline "standard" does not have\. Its stages are: dev, prod\./,
    );
    await assert.rejects(
        reader(path.join(folder, "unmapped-stage.project.json")),
        /names no environment for the stage "prod" of the pipeline "standard"/,
    );
    await assert.rejects(
        reader(path.join(folder, "unknown-environment.project.json")),
        /names the environment "No such environment" for the stage "prod", but there is no such environment/,
    );
    await assert.rejects(
        reader(path.join(folder, "shared-environment.project.json")),
        /names the environment "Dev" for both the stage "dev" and the stage "prod"/,
    );
    console.log("PASS\n");
}

// =====================================================================================================================
async function projectPackagesAreFoundByLogicalNameAndStepsMustUseDeclaredOnes(
    reader: ProjectReading,
): Promise<void> {
    console.log("12. a project has packages by logical name, at least one, and its steps may only use declared ones");

    const two: Project<Release> = await reader(
        path.join(fixturesDirectory, "project-two-packages", "project-two-packages.project.json"),
    );
    const folder: string = path.join(fixturesDirectory, "project-package-problems");

    assert.deepEqual([...two.packages.keys()], ["app", "database"]);
    assert.equal(two.primaryPackageAlias(), "app");
    assert.equal(two.packageOf("database").name, "fixture-schema");
    assert.equal(two.packageOf("database").packageRepository.name, "artifacts");
    assert.throws(
        () => two.packageOf("nope"),
        /Project "Two Package Project" has no package "nope"\. Its packages are: app, database\./,
    );
    assert.deepEqual(two.deployProcess().steps.map((step) => step.packageAliases()), [["database"], ["app"]]);
    await assert.rejects(
        reader(path.join(folder, "unknown-package.project.json")),
        new RegExp(
            "the step \"Get nothing\" of the process \"Unknown package process\" uses the package \"nope\", "
            + "which the project does not declare\\. Its packages are: app, database\\.",
        ),
    );
    await assert.rejects(
        reader(path.join(folder, "no-packages.project.json")),
        /packages: a project needs at least one package/,
    );
    console.log("PASS\n");
}

// the whole run of the package's behaviors is one test until its scenarios are split
// into tests of their own
test("all scenarios", async () => {
    await runScenarios();
});

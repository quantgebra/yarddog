import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as crypto from "node:crypto";
import * as path from "node:path";
import type { EntityManager } from "@mikro-orm/core";
import type { ProcessRegistry } from "@quantgebra/workdog-config/automation/process-registry.js";
import type { Step } from "@quantgebra/workdog-config/automation/step.js";
import type { Command } from "@quantgebra/workdog-config/execution/command.js";
import type { CredentialSource } from "@quantgebra/workdog-config/execution/credential-source.js";
import type { ResolvedVariables } from "@quantgebra/workdog-config/execution/variables.js";
import type { Target } from "@quantgebra/workdog-config/targets/target.js";
import { TargetRegistry } from "@quantgebra/workdog-config/targets/target-registry.js";
import { ProcessRunRecorder } from "@quantgebra/workdog-runtime/automation/process-run-recorder.js";
import type { ProcessRunRequest } from "@quantgebra/workdog-runtime/automation/process-run-request.js";
import { ProcessRunner } from "@quantgebra/workdog-runtime/automation/process-runner.js";
import type { ConfigOrigin } from "@quantgebra/workdog-runtime/git/config-origin.js";
import { ProcessRun } from "@quantgebra/workdog-runtime/records/process-run.js";
import { WorkItemRecord } from "@quantgebra/workdog-runtime/records/work-item-record.js";
import { Worker } from "@quantgebra/workdog-runtime/work/worker.js";
import * as fixtureIdsModule from "@quantgebra/yarddog-config/tests/support/FixtureIds.ts";
import { Database } from "@quantgebra/yarddog-server/server/Database.ts";
import { DeployError } from "@quantgebra/yarddog-runtime/utils/DeployError.ts";
import { DeploymentRecord } from "@quantgebra/yarddog-runtime/records/DeploymentRecord.ts";
import type { DeploymentRequest } from "@quantgebra/yarddog-runtime/deploy/DeploymentRequest.ts";
import { DeploymentService } from "@quantgebra/yarddog-runtime/deploy/DeploymentService.ts";
import { Environment } from "@quantgebra/yarddog-config/environments/Environment.ts";
import { EnvironmentReader } from "@quantgebra/yarddog-config/environments/EnvironmentReader.ts";
import { EnvironmentRegistry } from "@quantgebra/yarddog-config/environments/EnvironmentRegistry.ts";
import { Actor } from "@quantgebra/yarddog-runtime/authorization/Actor.ts";
import { Grant } from "@quantgebra/yarddog-runtime/authorization/Grant.ts";
import { PackageCatalog } from "@quantgebra/yarddog-runtime/deploy/PackageCatalog.ts";
import type { PackageVersions } from "@quantgebra/yarddog-runtime/deploy/PackageCatalog.ts";
import { ConfigRepositories } from "@quantgebra/yarddog-config/loading/ConfigRepositories.ts";
import type {
    PackageRepositoryReadiness,
} from "@quantgebra/yarddog-runtime/deploy/PackageRepositoryReadiness.ts";
import type { SecretReadiness } from "@quantgebra/yarddog-runtime/deploy/SecretReadiness.ts";
import type { TargetReadiness } from "@quantgebra/yarddog-runtime/deploy/TargetReadiness.ts";
import { ReleaseConfiguration } from "@quantgebra/yarddog-runtime/deploy/ReleaseConfiguration.ts";
import { ReleaseService } from "@quantgebra/yarddog-runtime/deploy/ReleaseService.ts";
import type { ReleaseParameters } from "@quantgebra/yarddog-runtime/deploy/ReleaseService.ts";
import type {
    DeploymentParameters,
    LaunchedDeployment,
} from "@quantgebra/yarddog-runtime/deploy/DeploymentService.ts";
import * as deploymentServiceModule from "@quantgebra/yarddog-runtime/deploy/DeploymentService.ts";
import { DeploymentRunHandler } from "@quantgebra/yarddog-runtime/deploy/DeploymentRunHandler.ts";
import type { PackageRepository } from "@quantgebra/yarddog-config/packages/PackageRepository.ts";
import type { PackageRepositoryRegistry } from "@quantgebra/yarddog-config/packages/PackageRepositoryRegistry.ts";
import type { PipelineRegistry } from "@quantgebra/yarddog-config/pipelines/PipelineRegistry.ts";
import { filesOf } from "@quantgebra/yarddog-config/tests/support/FixtureFiles.ts";
import { readFixturePipelines } from "@quantgebra/yarddog-plugins/tests/support/FixturePipelines.ts";
import { readFixtureProcesses } from "@quantgebra/yarddog-plugins/tests/support/FixtureProcesses.ts";
import {
    readFixturePackageRepositories,
} from "@quantgebra/yarddog-plugins/tests/support/FixturePackageRepositories.ts";
import { ShippedPlugins } from "@quantgebra/yarddog-plugins/tests/support/ShippedPlugins.ts";
import { Project } from "@quantgebra/yarddog-config/projects/Project.ts";
import { ProjectRegistry } from "@quantgebra/yarddog-config/projects/ProjectRegistry.ts";
import { Release } from "@quantgebra/yarddog-runtime/deploy/Release.ts";
import { ReleaseRecord } from "@quantgebra/yarddog-runtime/records/ReleaseRecord.ts";
import { RunnableTarget } from "@quantgebra/yarddog-runtime/tests/support/RunnableTarget.ts";
import * as pathsModule from "@quantgebra/yarddog-config/tests/support/Paths.ts";

const fixtures: string = pathsModule.FIXTURES_DIRECTORY;
// short names for the ids of the fixture configuration
const DEV_ID: string = fixtureIdsModule.DEV_ENVIRONMENT_ID;
const CANARY_ID: string = fixtureIdsModule.CANARY_ENVIRONMENT_ID;
const PROD_ID: string = fixtureIdsModule.PROD_ENVIRONMENT_ID;
const UNKNOWN_ID: string = fixtureIdsModule.UNKNOWN_ENVIRONMENT_ID;
const PROJECT_ID: string = fixtureIdsModule.FIXTURE_PROJECT_ID;
const pluginsDirectory: string = pathsModule.PLUGINS_DIRECTORY;

// =====================================================================================================================
// a project registry that hands out one project it was given, instead of looking projects up by id
class FixedProjectRegistry extends ProjectRegistry<Release> {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the project every lookup returns
    private readonly project: Project<Release>;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(project: Project<Release>) {
        super([project]);
        this.project = project;
    }

    // -----------------------------------------------------------------------------------------------------------------
    public override get(_projectId: string): Project<Release> {
        return this.project;
    }
}

// =====================================================================================================================
// a package catalog whose package repositories have the versions that the test says
class FixedCatalog extends PackageCatalog {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the versions that every package has
    public knownVersions: string[] = [];

    // -----------------------------------------------------------------------------------------------------------------
    public override async versionsOf(_repository: PackageRepository, _packageName: string): Promise<PackageVersions> {
        return {
            versions: [...this.knownVersions],
            latest: this.knownVersions[this.knownVersions.length - 1] ?? null,
            problem: null,
        };
    }
}

// =====================================================================================================================
// the person who asks in these tests, who may do everything
const ACTOR: Actor =
    new Actor("tester", "tester", "Tester", "local", ["administrators"], [new Grant("admin", null)]);

// =====================================================================================================================
// what a service was made for, so that a test can make the release it asks to deploy
type ServiceSetup = {
    fixtures: Fixtures;
    project: Project<Release>;
    database: Database;
};

// =====================================================================================================================
const setups: WeakMap<DeploymentService, ServiceSetup> = new WeakMap();

// =====================================================================================================================
// what a test asks to deploy: the environment, and the release by the version of each of its packages and its label,
// which are those of the fixture project's one package at 1.0.0 when they are left out. A release that has the label
// exists already is the one that is asked for.
type Ask = {
    environmentId: string;
    versions?: Record<string, string>;
    label?: string;
    isOutOfOrderAllowed?: boolean;
    note?: string;
};

// =====================================================================================================================
// the parameters of a deployment of what a test asks for, after making its release, unless it exists already
async function asked(deploymentService: DeploymentService, ask: Ask): Promise<DeploymentParameters> {
    const setup: ServiceSetup | undefined = setups.get(deploymentService);

    if (setup === undefined) {
        throw new Error("the service was not made by the test");
    }

    const records: EntityManager = setup.database.entityManager();
    let versions: Record<string, string> | undefined = ask.versions;

    if (versions === undefined) {
        versions = { app: "1.0.0" };
    }
    const firstVersion: string | undefined = Object.values(versions ?? {})[0];
    const label: string | undefined = ask.label ?? firstVersion;
    let record: ReleaseRecord | null = null;

    if (label !== undefined) {
        record = await ReleaseRecord.findByProjectAndVersion(records.fork(), setup.project.id, label);
    }

    if (record === null) {
        const releaseService: ReleaseService = await releaseServiceOf(
            setup.fixtures,
            new FixedProjectRegistry(setup.project),
        );

        record = await createRelease(
            setup.database,
            releaseService,
            ACTOR,
            {
                projectId: setup.project.id,
                version: ask.label,
                packageVersions: versions,
            },
        );
    }

    return {
        releaseId: record.id,
        environmentId: ask.environmentId,
        actor: ACTOR,
        source: "test",
        note: ask.note,
        isOutOfOrderAllowed: ask.isOutOfOrderAllowed,
    };
}

// =====================================================================================================================
// a target in the dev environment that succeeds or fails without running anything
class FakeTarget extends RunnableTarget {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // whether running a command on the target fails
    private readonly isFailing: boolean;
    // what running a command waits for before it ends, null for nothing
    private readonly gate: Promise<void> | null;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(name: string, isFailing: boolean, gate: Promise<void> | null = null) {
        super({
            id: crypto.randomUUID(),
            name,
            workDirectory: "unused",
            tags: ["unix"],
        });
        this.isFailing = isFailing;
        this.gate = gate;
    }

    // -----------------------------------------------------------------------------------------------------------------
    public resourceId(): string {
        return this.name;
    }

    // -----------------------------------------------------------------------------------------------------------------
    public async run(_command: Command): Promise<void> {
        await this.gate;

        if (this.isFailing) {
            throw new Error(`${this.name} failed`);
        }
    }
}

// =====================================================================================================================
// the request for the deployment, made as a handler makes it: in a transaction of its own, on the database of the
// service
async function requested(
    deploymentService: DeploymentService,
    parameters: DeploymentParameters,
): Promise<DeploymentRequest> {
    const setup: ServiceSetup | undefined = setups.get(deploymentService);

    if (setup === undefined) {
        throw new Error("the service was not made by the test");
    }

    const result: DeploymentRequest = await setup.database.entityManager().transactional(
        (entityManager: EntityManager) => deploymentService.createRequest(entityManager, parameters),
    );

    return result;
}

// =====================================================================================================================
// starts the deployment of the request after making its record, as asking for it and the worker do
async function launched(
    deploymentService: DeploymentService,
    request: DeploymentRequest,
): Promise<LaunchedDeployment> {
    const setup: ServiceSetup | undefined = setups.get(deploymentService);

    if (setup === undefined) {
        throw new Error("the service was not made by the test");
    }

    await setup.database.entityManager().transactional(async (entityManager: EntityManager): Promise<void> => {
        DeploymentRecord.create(entityManager, request.recordInput());
    });

    const result: LaunchedDeployment = await deploymentService.launch(request);

    return result;
}

// =====================================================================================================================
// carries out the deployment of the request and waits for it to end; a failed deployment is recorded as failed before
// the error is thrown
async function deployed(deploymentService: DeploymentService, request: DeploymentRequest): Promise<void> {
    const launchedDeployment: LaunchedDeployment = await launched(deploymentService, request);

    await launchedDeployment.completion;
}

// =====================================================================================================================
// a release service whose releases keep a snapshot of the files that their project uses
async function releaseServiceOf(
    fixtures: Fixtures,
    projects: ProjectRegistry<Release>,
    packageReadiness: PackageRepositoryReadiness | null = null,
): Promise<ReleaseService> {
    const result: ReleaseService = new ReleaseService(
        { projects },
        await configurationOf(fixtures, projects, fixtures.environments),
        packageReadiness,
    );

    return result;
}

// =====================================================================================================================
// makes a release as a request does: in a transaction of its own
async function createRelease(
    database: Database,
    releaseService: ReleaseService,
    actor: Actor,
    input: ReleaseParameters,
): Promise<ReleaseRecord> {
    const result: ReleaseRecord = await database.entityManager().transactional(
        (entityManager: EntityManager) => releaseService.createRelease(entityManager, actor, input),
    );

    return result;
}

// =====================================================================================================================
// a service wired to a database of its own that lives in memory and to a fake target, which also hands out the
// database so that the records it writes can be read back
type RecordingService = {
    deploymentService: DeploymentService;
    database: Database;
};

// =====================================================================================================================
type Fixtures = {
    database: Database;
    plugins: ShippedPlugins<Release>;
    environments: EnvironmentRegistry;
    project: Project<Release>;
    nothingSelectedProject: Project<Release>;
    twoPackagesProject: Project<Release>;
};

// =====================================================================================================================
async function runScenarios(): Promise<void> {

    const loadedFixtures: Fixtures = await loadFixtures();

    try {
        targetsAreSelectedByEnvironmentAndFilter(loadedFixtures);
        environmentsAreThoseOfTheStagesOfTheProject(loadedFixtures);
        await requestCarriesTheEnvironmentAndGivesTheRunItsTargets(loadedFixtures);
        await requestResolvesTheEnvironmentVariablesWhenTheRunStarts(loadedFixtures);
        await nothingSelectedIsRefusedWithAnExplanation(loadedFixtures);
        await unknownEnvironmentIsRefused(loadedFixtures);
        await deploymentsAreRecorded(loadedFixtures);
        await failedDeploymentIsRecordedAndThrown(loadedFixtures);
        await releaseCanGoOnAfterTheEnvironmentBeforeItSucceeded(loadedFixtures);
        await releaseIsRefusedUntilThePipelineAllowsItUnlessToldToGoOn(loadedFixtures);
        await environmentThatIsNoStageIsRefused(loadedFixtures);
        await releaseHasAVersionOfEachPackageAndItsLabelDefaultsToTheFirst(loadedFixtures);
        await aReleaseIsNeverChanged(loadedFixtures);
        await releasesAreRefusedForWhatIsNotAllowed(loadedFixtures);
        await aDeploymentFailsBeforeItsStepsWhenAVersionOfItsReleaseIsNotThere(loadedFixtures);
        releaseNeedsAVersionOfEveryPackageOfItsProject(loadedFixtures);
        await deploymentNeedsTheRightToDeployToTheEnvironmentAndAReasonToGoOutOfOrder(loadedFixtures);
        await deploymentIsRefusedWhileATargetItUsesIsNotReady(loadedFixtures);
        await releasesAndDeploymentsAreRefusedWhileAPackageRepositoryIsNotReady(loadedFixtures);
        await deploymentIsRefusedWhileASecretOfItsVariablesHasNotBeenAdded(loadedFixtures);
        await aLaunchedDeploymentWaitsItsTurnAndRecordsWhoAskedAndWhatHappened(loadedFixtures);
        await releasesAndDeploymentsRecordWhereTheConfigurationWasReadFrom(loadedFixtures);
        await anAskedForDeploymentWaitsInTheDatabaseAndTheWorkerCarriesItOut(loadedFixtures);
        await aDeploymentWhoseEnvironmentChangedIsNotCarriedOut(loadedFixtures);
        await aRestartFailsWhatWasGoingOnAndCarriesOutWhatWaited(loadedFixtures);
    }
    finally {
        await loadedFixtures.database.close();

        for (const releaseConfiguration of configurations) {
            await releaseConfiguration.close();
        }
    }

    console.log("All deployment service scenarios passed.");
}

// =====================================================================================================================
async function loadFixtures(): Promise<Fixtures> {
    const plugins: ShippedPlugins<Release> = await ShippedPlugins.load<Release>(pluginsDirectory);
    const packageRepositories: PackageRepositoryRegistry = await readFixturePackageRepositories(plugins);
    const pipelines: PipelineRegistry = await readFixturePipelines();
    const targets: TargetRegistry = await TargetRegistry.read(
        plugins.automationContext,
        await filesOf(path.join(fixtures, "config"), "target"),
    );

    const environments: EnvironmentRegistry = await new EnvironmentReader().readFiles(
        await filesOf(path.join(fixtures, "config"), "environment"),
        targets,
    );
    const readProject: (projectPath: string) => Promise<Project<Release>> = async (projectPath: string) => {
        const processes: ProcessRegistry<Release> = await readFixtureProcesses(plugins, path.dirname(projectPath));

        return Project.read(processes, packageRepositories, environments, pipelines, projectPath);
    };
    return {
        database: await Database.open(":memory:"),
        plugins,
        environments,
        project: await readProject(path.join(fixtures, "project", "project.project.json")),
        nothingSelectedProject: await readProject(
            path.join(fixtures, "project-nothing-selected", "project-nothing-selected.project.json"),
        ),
        twoPackagesProject: await readProject(
            path.join(fixtures, "project-two-packages", "project-two-packages.project.json"),
        ),
    };
}

// =====================================================================================================================
// the configurations of releases that the scenarios made, whose folders are removed when they are done
const configurations: ReleaseConfiguration[] = [];

// =====================================================================================================================
// where the configuration in use was read from, which a scenario changes the way that a server's configuration is
// replaced; every configuration of the scenarios is told about it
const currentOrigins: ConfigOrigin[] = [];

// =====================================================================================================================
// what releases of the database run with: the process as it was kept with the release, written to a temporary folder
async function configurationOf(
    fixtures: Fixtures,
    projects: ProjectRegistry<Release>,
    environments: EnvironmentRegistry,
): Promise<ReleaseConfiguration> {
    const result: ReleaseConfiguration = await ReleaseConfiguration.temporary({
        stepPlugins: fixtures.plugins.automationContext.stepPluginRegistry,
        projects,
        environments,
        targets: new TargetRegistry([]),
        repositories: new ConfigRepositories([]),
        origins: currentOrigins,
    });

    configurations.push(result);

    return result;
}

// =====================================================================================================================
async function serviceFor(
    fixtures: Fixtures,
    project: Project<Release>,
    readiness: TargetReadiness | null = null,
    packageReadiness: PackageRepositoryReadiness | null = null,
    secrets: CredentialSource | null = null,
): Promise<DeploymentService> {
    const result: DeploymentService = new DeploymentService(
        {
            projects: new FixedProjectRegistry(project),
            environments: fixtures.environments,
        },
        fixtures.database.entityManager(),
        await configurationOf(fixtures, new FixedProjectRegistry(project), fixtures.environments),
        new ProcessRunner(
            new ProcessRunRecorder(fixtures.database.entityManager()),
            undefined,
            undefined,
            RunnableTarget.executors(),
        ),
        readiness,
        packageReadiness,
        null,
        secrets,
    );

    setups.set(result, {
        fixtures: fixtures,
        project,
        database: fixtures.database,
    });

    return result;
}

// =====================================================================================================================
async function recordingServiceFor(
    fixtures: Fixtures,
    isFailing: boolean,
    gate: Promise<void> | null = null,
    packageCatalog: PackageCatalog | null = null,
): Promise<RecordingService> {
    const database: Database = await Database.open(":memory:");
    const environments: EnvironmentRegistry =
        new EnvironmentRegistry([
            new Environment(DEV_ID, "Dev", {}, [new FakeTarget("fake-1", isFailing, gate)]),
        ]);
    const deploymentService: DeploymentService = new DeploymentService(
        {
            projects: new FixedProjectRegistry(fixtures.project),
            environments,
        },
        database.entityManager(),
        await configurationOf(fixtures, new FixedProjectRegistry(fixtures.project), environments),
        new ProcessRunner(
            new ProcessRunRecorder(database.entityManager()),
            undefined,
            undefined,
            RunnableTarget.executors(),
        ),
        null,
        null,
        null,
        null,
        packageCatalog,
    );

    setups.set(deploymentService, {
        fixtures: fixtures,
        project: fixtures.project,
        database,
    });

    return {
        deploymentService,
        database,
    };
}

// =====================================================================================================================
function targetsAreSelectedByEnvironmentAndFilter(fixtures: Fixtures): void {
    console.log("1. the targets a step selects are those in the environment that the step's filter accepts");

    const step: Step<Release> = fixtures.project.deployProcess().steps[0] ?? assert.fail("the process has no step");
    const names: (environmentId: string) => string[] = (environmentId: string) =>
        step.targetsIn(fixtures.environments.getById(environmentId).targets).map((target) => target.name);

    // the filter wants unix and not windows: win-1 is in dev but is a windows target
    assert.deepEqual(names(DEV_ID), ["web-1"]);
    // targets come in the order the environment lists them
    assert.deepEqual(names(PROD_ID), ["web-1", "db-1"]);
    assert.deepEqual(names(CANARY_ID), []);
    console.log("PASS\n");
}

// =====================================================================================================================
function environmentsAreThoseOfTheStagesOfTheProject(fixtures: Fixtures): void {
    console.log("2. a project's environments are those of the stages of its pipeline, each after the ones it follows");

    assert.equal(fixtures.project.pipeline.name, "standard");
    assert.deepEqual(fixtures.project.environments().map((item) => item.id), [DEV_ID, PROD_ID]);
    assert.deepEqual(fixtures.project.pipeline.stageOf("prod").after, ["dev"]);
    console.log("PASS\n");
}

// =====================================================================================================================
async function requestCarriesTheEnvironmentAndGivesTheRunItsTargets(fixtures: Fixtures): Promise<void> {
    console.log("3. a request carries the release and the environment, and its run gets the environment's targets");

    const deploymentService: DeploymentService = await serviceFor(fixtures, fixtures.project);
    const request: DeploymentRequest = await requested(deploymentService, await asked(deploymentService, {
        environmentId: DEV_ID,
        versions: { app: "1.2.3" },
    }));
    const runRequest: ProcessRunRequest<Release> = request.toProcessRunRequest();

    assert.equal(request.environment.id, DEV_ID);
    assert.equal(request.release.version, "1.2.3");
    assert.equal(request.release.packageFor("app").version, "1.2.3");
    assert.equal(request.isOutOfOrder, false);
    // the run is given every target of the environment, and the step selects web-1 among them
    assert.deepEqual(runRequest.targets.map((target) => target.name), ["web-1", "win-1"]);
    const selectedTargets: Target[] = runRequest.process.steps[0]?.targetsIn(runRequest.targets) ?? [];

    assert.deepEqual(selectedTargets.map((target) => target.name), ["web-1"]);
    assert.equal(runRequest.labels.environmentId, DEV_ID);
    console.log("PASS\n");
}

// =====================================================================================================================
async function requestResolvesTheEnvironmentVariablesWhenTheRunStarts(fixtures: Fixtures): Promise<void> {
    console.log("4. the variables are resolved when a step is about to run, and a missing secret fails the step");

    const keptValues: Map<string, string> = new Map();
    const secrets: CredentialSource = {
        basic: () => null,
        value: (name: string) => keptValues.get(name) ?? null,
    };
    const deploymentService: DeploymentService = await serviceFor(fixtures, fixtures.project, null, null, secrets);
    const request: DeploymentRequest = await requested(deploymentService, await asked(deploymentService, {
        environmentId: PROD_ID,
        versions: { app: "1.0.0" },
        isOutOfOrderAllowed: true,
        note: "testing",
    }));
    const resolveVariables: (target: Target) => ResolvedVariables = request.toProcessRunRequest().resolveVariables;
    const target: Target = fixtures.environments.getById(PROD_ID).targets[0] as Target;

    // the literal is given as it is, the secret as it is now, and the secrets among them are told apart
    keptValues.set("fixture-token", "s3cret-value");
    assert.deepEqual(resolveVariables(target), {
        values: {
            LEVEL: "warn",
            TOKEN: "s3cret-value",
        },
        secrets: ["s3cret-value"],
        secretNames: ["TOKEN"],
    });

    // a changed secret is used at once, and one that is gone fails with what to do
    keptValues.set("fixture-token", "rotated-value");
    assert.equal(resolveVariables(target).values.TOKEN, "rotated-value");
    keptValues.delete("fixture-token");
    assert.throws(
        () => resolveVariables(target),
        new RegExp(
            "Environment Prod variable TOKEN needs the secret \"fixture-token\", which has not been added\\. "
            + "An administrator adds it on the Credentials page\\.",
        ),
    );
    console.log("PASS\n");
}

// =====================================================================================================================
async function nothingSelectedIsRefusedWithAnExplanation(fixtures: Fixtures): Promise<void> {
    console.log("5. a deployment that selects no target is refused, saying how many targets the environment has");

    const deploymentService: DeploymentService = await serviceFor(fixtures, fixtures.nothingSelectedProject);

    await assert.rejects(
        // a release of its own, since a release is pinned to the files of the project that it was made with
        requested(deploymentService, await asked(deploymentService, {
            environmentId: DEV_ID,
            versions: { app: "1.0.0" },
            label: "nothing-selected",
        })),
        new RegExp(
            "No target in environment \"Dev\" is selected by the target filter of the step\\(s\\) \"Say hello\" of "
            + "project \"Fixture Project\" \\(2 target",
        ),
    );
    console.log("PASS\n");
}

// =====================================================================================================================
async function unknownEnvironmentIsRefused(fixtures: Fixtures): Promise<void> {
    console.log("6. an environment that is not defined is refused, listing the ones that are");

    const deploymentService: DeploymentService = await serviceFor(fixtures, fixtures.project);

    await assert.rejects(
        requested(deploymentService, await asked(deploymentService, {
            environmentId: UNKNOWN_ID,
            versions: { app: "1.0.0" },
        })),
        new RegExp(
            `Unknown environment id "${UNKNOWN_ID}"\\. Known environments: Canary \\(${CANARY_ID}\\), `
            + `Dev \\(${DEV_ID}\\), Prod \\(${PROD_ID}\\)\\.`,
        ),
    );
    console.log("PASS\n");
}

// =====================================================================================================================
async function deploymentsAreRecorded(fixtures: Fixtures): Promise<void> {
    console.log("7. a deployment records its release once and itself each time, and names the run that carried it out");

    const recording: RecordingService = await recordingServiceFor(fixtures, false);

    try {
        const parameters: Ask = {
            environmentId: DEV_ID,
            versions: { app: "1.0.0" },
        };
        const firstDeploymentRequest: DeploymentRequest = await requested(
            recording.deploymentService,
            await asked(recording.deploymentService, parameters),
        );
        const secondDeploymentRequest: DeploymentRequest = await requested(
            recording.deploymentService,
            await asked(recording.deploymentService, parameters),
        );

        await deployed(recording.deploymentService, firstDeploymentRequest);
        await deployed(recording.deploymentService, secondDeploymentRequest);

        const readEntityManager: EntityManager = recording.database.entityManager().fork();
        const releases: ReleaseRecord[] = await readEntityManager.find(ReleaseRecord, {});
        const deployments: DeploymentRecord[] = await readEntityManager.find(DeploymentRecord, {});
        const runs: ProcessRun[] = await readEntityManager.find(ProcessRun, {});
        const releaseRecord: ReleaseRecord | undefined = releases[0];
        const firstDeployment: DeploymentRecord | undefined =
            deployments.find((deployment) => deployment.id === firstDeploymentRequest.requestId);

        assert.equal(releases.length, 1);
        assert.equal(releaseRecord?.projectId, PROJECT_ID);
        assert.equal(releaseRecord?.version, "1.0.0");

        // the packages are kept beside the release, and read with it by the repository
        const wholeRelease: ReleaseRecord | null = await ReleaseRecord.findByProjectAndVersion(
            recording.database.entityManager().fork(),
            PROJECT_ID,
            "1.0.0",
        );

        assert.deepEqual(
            wholeRelease?.packages.map((item) => [item.alias, item.packageName, item.packageVersion]),
            [["app", "fixture-package", "1.0.0"]],
        );
        assert.equal(deployments.length, 2);
        assert.equal(firstDeployment?.releaseId, releaseRecord?.id);
        assert.equal(firstDeployment?.environmentId, DEV_ID);
        assert.equal(firstDeployment?.status, "success");
        assert.notEqual(firstDeployment?.endedAt, null);
        const runIds: string[] = runs.map((run) => run.runId).sort();

        assert.deepEqual(deployments.map((deployment) => deployment.processRunId).sort(), runIds);
        assert.equal(runs.length, 2);

        const records: EntityManager = recording.database.entityManager();

        const latestRelease: ReleaseRecord | null = await ReleaseRecord.findLatestSuccessful(
            records.fork(),
            PROJECT_ID,
            DEV_ID,
        );

        assert.equal(latestRelease?.id, releaseRecord?.id);
        assert.equal(await ReleaseRecord.findLatestSuccessful(records.fork(), PROJECT_ID, PROD_ID), null);
    }
    finally {
        await recording.database.close();
    }

    console.log("PASS\n");
}

// =====================================================================================================================
async function failedDeploymentIsRecordedAndThrown(fixtures: Fixtures): Promise<void> {
    console.log("8. a deployment that fails is recorded as failed and the error is thrown to the caller");

    const recording: RecordingService = await recordingServiceFor(fixtures, true);
    const originalConsoleError: typeof console.error = console.error;

    try {
        const parameters: DeploymentParameters = await asked(
            recording.deploymentService,
            {
                environmentId: DEV_ID,
                versions: { app: "1.0.0" },
            },
        );
        const request: DeploymentRequest = await requested(recording.deploymentService, parameters);

        console.error = function ignoreExpectedFailureLogs(): void { };

        try {
            await assert.rejects(deployed(recording.deploymentService, request), /fake-1 failed/);
        }
        finally {
            console.error = originalConsoleError;
        }

        const deployment: DeploymentRecord | null = await DeploymentRecord.findById(
            recording.database.entityManager().fork(),
            request.requestId,
        );
        const records: EntityManager = recording.database.entityManager();

        assert.equal(deployment?.status, "failure");
        assert.equal(deployment?.errorMessage, "fake-1 failed");
        assert.equal(await ReleaseRecord.findLatestSuccessful(records.fork(), PROJECT_ID, DEV_ID), null);
    }
    finally {
        await recording.database.close();
    }

    console.log("PASS\n");
}

// =====================================================================================================================
// records that a release of the fixture project was deployed to an environment, and how it ended
async function recordDeployment(
    fixtures: Fixtures,
    packageVersion: string,
    environmentId: string,
    stage: string,
    hasSucceeded: boolean,
): Promise<void> {
    const records: EntityManager = fixtures.database.entityManager();
    const releaseId: string = crypto.randomUUID();
    const releaseRecord: ReleaseRecord = await records.transactional(
        (entityManager: EntityManager) => ReleaseRecord.create(
            entityManager,
            {
                id: releaseId,
                projectId: PROJECT_ID,
                version: packageVersion,
                createdAt: new Date(),
                createdBy: ACTOR.userId,
                createdByName: ACTOR.displayName,
                note: null,
                configHash: "",
                packages: [
                    {
                        alias: "app",
                        packageName: "fixture-package",
                        packageRepositoryId: fixtureIdsModule.PACKAGE_REPOSITORY_ID,
                        packageVersion,
                    },
                ],
            },
        ),
    );
    await records.transactional(async (entityManager: EntityManager): Promise<void> => {
        const deployment: DeploymentRecord = DeploymentRecord.create(
            entityManager,
            {
                id: crypto.randomUUID(),
                releaseId: releaseRecord.id,
                processRunId: "run-recorded",
                projectId: PROJECT_ID,
                environmentId,
                stage,
                source: "test",
                requestedBy: ACTOR.userId,
                requestedByName: ACTOR.displayName,
                requestedAt: new Date(),
            },
        );

        if (hasSucceeded) {
            deployment.succeed(new Date());
        }
        else {
            deployment.fail(new Error("it failed"), new Date());
        }
    });
}

// =====================================================================================================================
async function releaseCanGoOnAfterTheEnvironmentBeforeItSucceeded(fixtures: Fixtures): Promise<void> {
    console.log("9. a release can be deployed to an environment once it succeeded in the one before it");

    const deploymentService: DeploymentService = await serviceFor(fixtures, fixtures.project);

    await recordDeployment(fixtures, "2.0.0", DEV_ID, "dev", true);

    const request: DeploymentRequest = await requested(deploymentService, await asked(deploymentService, {
        environmentId: PROD_ID,
        versions: { app: "2.0.0" },
    }));

    assert.equal(request.environment.id, PROD_ID);
    assert.equal(request.stage, "prod");
    assert.equal(request.isOutOfOrder, false);
    console.log("PASS\n");
}

// =====================================================================================================================
async function releaseIsRefusedUntilThePipelineAllowsItUnlessToldToGoOn(fixtures: Fixtures): Promise<void> {
    console.log("10. a release that did not succeed in the environment before is refused, unless told to go on");

    const deploymentService: DeploymentService = await serviceFor(fixtures, fixtures.project);
    const refusedRegExp: RegExp = new RegExp(
        "Release 2\\.1\\.0 of project \"Fixture Project\" cannot be deployed to \"Prod\" yet: no path of "
        + "successful deployments leads from a first stage of the pipeline \"standard\" to its stage \"prod\"\\. "
        + "The stages directly before it are: dev\\.",
    );

    // it failed in dev, and a version that was never deployed has not been anywhere
    await recordDeployment(fixtures, "2.1.0", DEV_ID, "dev", false);

    await assert.rejects(
        requested(deploymentService, await asked(deploymentService, {
            environmentId: PROD_ID,
            versions: { app: "2.1.0" },
        })),
        refusedRegExp,
    );
    await assert.rejects(
        requested(deploymentService, await asked(deploymentService, {
            environmentId: PROD_ID,
            versions: { app: "2.2.0" },
        })),
        /Release 2\.2\.0 of project .* cannot be deployed to "Prod" yet/,
    );

    const forcedDeploymentParameters: DeploymentParameters = await asked(
        deploymentService,
        {
            environmentId: PROD_ID,
            versions: { app: "2.1.0" },
            isOutOfOrderAllowed: true,
            note: "testing",
        },
    );
    const forcedDeploymentRequest: DeploymentRequest = await requested(deploymentService, forcedDeploymentParameters);
    const records: EntityManager = fixtures.database.entityManager();
    await records.transactional(async (entityManager: EntityManager): Promise<void> => {
        DeploymentRecord.create(
            entityManager,
            {
                id: forcedDeploymentRequest.requestId,
                releaseId: crypto.randomUUID(),
                processRunId: "run-forced",
                projectId: PROJECT_ID,
                environmentId: PROD_ID,
                stage: forcedDeploymentRequest.stage,
                source: "test",
                requestedBy: ACTOR.userId,
                requestedByName: ACTOR.displayName,
                note: forcedDeploymentRequest.note,
                requestedAt: new Date(forcedDeploymentRequest.requestedAt),
                isOutOfOrder: forcedDeploymentRequest.isOutOfOrder,
            },
        );
    });

    const storedDeployment: DeploymentRecord | null = await fixtures.database.entityManager().fork().findOne(
        DeploymentRecord,
        { id: forcedDeploymentRequest.requestId },
    );

    assert.equal(forcedDeploymentRequest.isOutOfOrder, true);
    assert.equal(forcedDeploymentRequest.note, "testing");
    assert.equal(storedDeployment?.isOutOfOrder, true);
    assert.equal(storedDeployment?.note, "testing");
    assert.equal(storedDeployment?.stage, "prod");
    console.log("PASS\n");
}

// =====================================================================================================================
async function environmentThatIsNoStageIsRefused(fixtures: Fixtures): Promise<void> {
    console.log("11. an environment that is not a stage of the project is refused, listing the ones that are");

    const deploymentService: DeploymentService = await serviceFor(fixtures, fixtures.project);

    await assert.rejects(
        requested(deploymentService, await asked(deploymentService, {
            environmentId: CANARY_ID,
            versions: { app: "1.0.0" },
            isOutOfOrderAllowed: true,
            note: "testing",
        })),
        new RegExp(
            "The environment \"Canary\" is not a stage of the pipeline \"standard\" of project \"Fixture Project\", "
            + "whose environments are: Dev, Prod\\.",
        ),
    );
    console.log("PASS\n");
}

// =====================================================================================================================
const TWO_PACKAGES_PROJECT_ID: string = "b0000000-0000-4000-8000-000000000030";

// =====================================================================================================================
// versions of both packages of that project, for releases that do not care which
const TWO_PACKAGE_VERSIONS: Record<string, string> = {
    app: "1.0.0",
    database: "1.0.0-schema",
};

// =====================================================================================================================
// a service that makes releases of the project that has two packages
async function releasesOfTwoPackageProject(fixtures: Fixtures): Promise<ReleaseService> {
    const result: ReleaseService = await releaseServiceOf(
        fixtures,
        new FixedProjectRegistry(fixtures.twoPackagesProject),
    );

    return result;
}

// =====================================================================================================================
async function releaseHasAVersionOfEachPackageAndItsLabelDefaultsToTheFirst(fixtures: Fixtures): Promise<void> {
    console.log("12. a release has a version of each package, and its label defaults to the first package's version");

    const releaseService: ReleaseService = await releasesOfTwoPackageProject(fixtures);
    const record: ReleaseRecord = await createRelease(
        fixtures.database,
        releaseService,
        ACTOR,
        {
            projectId: TWO_PACKAGES_PROJECT_ID,
            packageVersions: {
                app: "3.0.0",
                database: "3.0.0-schema",
            },
            note: "  spring release  ",
        },
    );

    assert.equal(record.version, "3.0.0");
    assert.equal(record.createdBy, "tester");
    assert.equal(record.createdByName, "Tester");
    assert.equal(record.note, "spring release");
    assert.deepEqual(
        record.packages.map((item) => [item.alias, item.packageName, item.packageVersion]),
        [["app", "fixture-app", "3.0.0"], ["database", "fixture-schema", "3.0.0-schema"]],
    );

    // a deployment of it carries the release, and its run carries the versions of its packages
    const deploymentService: DeploymentService = await serviceFor(fixtures, fixtures.twoPackagesProject);
    const request: DeploymentRequest = await requested(deploymentService, {
        releaseId: record.id,
        environmentId: DEV_ID,
        actor: ACTOR,
        source: "test",
    });
    const labels: Record<string, string> = request.toProcessRunRequest().labels;

    assert.equal(request.releaseId, record.id);
    assert.equal(request.release.version, "3.0.0");
    assert.equal(request.release.packageFor("app").name, "fixture-app");
    assert.equal(request.release.packageFor("database").version, "3.0.0-schema");
    assert.equal(labels.releaseVersion, "3.0.0");
    assert.equal(labels["package.app"], "fixture-app 3.0.0");
    assert.equal(labels["package.database"], "fixture-schema 3.0.0-schema");
    assert.throws(
        () => request.release.packageFor("nope"),
        /has no package "nope"\. Its packages are: app, database\./,
    );

    // a version label can be chosen, and a package whose version is left out is refused, since a release is made
    // without asking the package repositories
    const namedRelease: ReleaseRecord = await createRelease(
        fixtures.database,
        releaseService,
        ACTOR,
        {
            projectId: TWO_PACKAGES_PROJECT_ID,
            version: "spring-release",
            packageVersions: {
                app: "3.0.1",
                database: "3.0.0-schema",
            },
        },
    );

    assert.equal(namedRelease.version, "spring-release");
    assert.deepEqual(namedRelease.packages.map((item) => item.packageVersion), ["3.0.1", "3.0.0-schema"]);
    await assert.rejects(
        createRelease(
            fixtures.database,
            releaseService,
            ACTOR,
            {
                projectId: TWO_PACKAGES_PROJECT_ID,
                version: "half",
                packageVersions: { app: "3.0.1" },
            },
        ),
        /Name the version of every package of the release; none is named for database\./,
    );
    console.log("PASS\n");
}

// =====================================================================================================================
async function aReleaseIsNeverChanged(fixtures: Fixtures): Promise<void> {
    console.log("13. a release is never changed, and its label must be one");

    const releaseService: ReleaseService = await releasesOfTwoPackageProject(fixtures);
    const firstRelease: ReleaseRecord = await createRelease(
        fixtures.database,
        releaseService,
        ACTOR,
        {
            projectId: TWO_PACKAGES_PROJECT_ID,
            version: "R-1",
            packageVersions: {
                app: "1.0.0",
                database: "1.0.0-schema",
            },
        },
    );

    // the same label cannot be made again, even with other versions, and the refusal leads to the release that there is
    const conflict: unknown = await createRelease(
        fixtures.database,
        releaseService,
        ACTOR,
        {
            projectId: TWO_PACKAGES_PROJECT_ID,
            version: "R-1",
            packageVersions: {
                app: "2.0.0",
                database: "1.0.0-schema",
            },
        },
    ).catch((error: unknown) => error);

    assert.ok(conflict instanceof DeployError);
    assert.equal(conflict.reason, "conflict");
    assert.equal(conflict.relatedId, firstRelease.id);
    assert.match(conflict.message, /already has a release R-1\. A release is never changed/);

    // the label that comes from the first package is taken too
    await createRelease(
        fixtures.database,
        releaseService,
        ACTOR,
        {
            projectId: TWO_PACKAGES_PROJECT_ID,
            packageVersions: {
                app: "2.0.0",
                database: "1.0.0-schema",
            },
        },
    );
    await assert.rejects(
        createRelease(
            fixtures.database,
            releaseService,
            ACTOR,
            {
                projectId: TWO_PACKAGES_PROJECT_ID,
                packageVersions: {
                    app: "2.0.0",
                    database: "1.0.0-schema",
                },
            },
        ),
        /already has a release 2\.0\.0/,
    );

    // a label that is not one is refused
    await assert.rejects(
        createRelease(
            fixtures.database,
            releaseService,
            ACTOR,
            {
                projectId: TWO_PACKAGES_PROJECT_ID,
                version: "x".repeat(101),
                packageVersions: {
                    app: "1.0.0",
                    database: "1.0.0-schema",
                },
            },
        ),
        /A release version is 1 to 100 characters/,
    );
    console.log("PASS\n");
}

// =====================================================================================================================
async function releasesAreRefusedForWhatIsNotAllowed(fixtures: Fixtures): Promise<void> {
    console.log("14. a release is refused for a package the project lacks and for a stranger");

    const releaseService: ReleaseService = await releasesOfTwoPackageProject(fixtures);
    const viewer: Actor = new Actor("v1", "viewer", "Viewer", "local", ["global-viewers"], [new Grant("view", null)]);
    const projectDeployer: Actor = new Actor(
        "p1",
        "prod",
        "Prod",
        "local",
        ["ops"],
        [new Grant("deploy", TWO_PACKAGES_PROJECT_ID, "project")],
    );
    const reason: (promise: Promise<unknown>) => Promise<string> = async (promise: Promise<unknown>) => {
        let result: string = "none";

        try {
            await promise;
        }
        catch (error) {
            result = error instanceof DeployError ? error.reason : "other";
        }

        return result;
    };

    const unknownPackage: ReleaseParameters = {
        projectId: TWO_PACKAGES_PROJECT_ID,
        packageVersions: { nope: "1.0.0" },
    };
    await assert.rejects(
        createRelease(fixtures.database, releaseService, ACTOR, unknownPackage),
        /Project "Two Package Project" has no package "nope"\. Its packages are: app, database\./,
    );
    const noProjectReason: string = await reason(createRelease(
        fixtures.database,
        releaseService,
        ACTOR,
        { projectId: "no-such-project" },
    ));
    const byViewerReason: string = await reason(createRelease(
        fixtures.database,
        releaseService,
        viewer,
        { projectId: TWO_PACKAGES_PROJECT_ID },
    ));
    assert.equal(noProjectReason, "not_found");
    assert.equal(byViewerReason, "forbidden");

    // someone who may deploy the project may make releases of it
    const record: ReleaseRecord = await createRelease(
        fixtures.database,
        releaseService,
        projectDeployer,
        {
            projectId: TWO_PACKAGES_PROJECT_ID,
            version: "by-prod",
            packageVersions: {
                app: "1.0.0",
                database: "1.0.0-schema",
            },
        },
    );

    assert.equal(record.createdBy, "p1");

    console.log("PASS\n");
}

// =====================================================================================================================
async function aDeploymentFailsBeforeItsStepsWhenAVersionOfItsReleaseIsNotThere(fixtures: Fixtures): Promise<void> {
    console.log("14b. a deployment fails before its steps when its package repository lacks a version or cannot say");

    const catalog: FixedCatalog = new FixedCatalog({ projects: new ProjectRegistry<Release>([]) });
    const recording: RecordingService = await recordingServiceFor(fixtures, false, null, catalog);

    try {
        catalog.knownVersions = ["1.0.0"];

        // the release names a version that the repository has not: it is made, and its deployment fails with why
        const missingDeploymentRequest: DeploymentRequest = await requested(
            recording.deploymentService,
            await asked(
                recording.deploymentService,
                {
                    environmentId: DEV_ID,
                    versions: { app: "9.9.9" },
                },
            ),
        );

        await deployed(recording.deploymentService, missingDeploymentRequest).catch(() => undefined);

        const failedDeployment: DeploymentRecord | null = await recording.database.entityManager().fork().findOne(
            DeploymentRecord,
            { id: missingDeploymentRequest.requestId },
        );

        assert.equal(failedDeployment?.status, "failure");
        assert.match(
            failedDeployment?.errorMessage ?? "",
            /The release 9\.9\.9 cannot be deployed: .* has no version "9\.9\.9" of the package "fixture-package"/,
        );

        // a repository that cannot say which versions it has fails the deployment the same way
        catalog.versionsOf = async (): Promise<PackageVersions> => ({
            versions: [],
            latest: null,
            problem: "artifacts is not reachable",
        });

        const blindDeploymentRequest: DeploymentRequest = await requested(
            recording.deploymentService,
            await asked(recording.deploymentService, { environmentId: DEV_ID }),
        );

        await deployed(recording.deploymentService, blindDeploymentRequest).catch(() => undefined);

        const unreadDeployment: DeploymentRecord | null = await recording.database.entityManager().fork().findOne(
            DeploymentRecord,
            { id: blindDeploymentRequest.requestId },
        );

        assert.equal(unreadDeployment?.status, "failure");
        assert.match(unreadDeployment?.errorMessage ?? "", /could not be read from .*: artifacts is not reachable/);
    }
    finally {
        await recording.database.close();
    }

    console.log("PASS\n");
}

// =====================================================================================================================
// says that the targets with the names are not ready, with the reason that is given for each
class FakeReadiness implements TargetReadiness {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // why each target that is not ready is not, by the name of the target
    public readonly problems: Map<string, string> = new Map();

    // -----------------------------------------------------------------------------------------------------------------
    public async problemOf(target: Target): Promise<string | null> {
        return this.problems.get(target.name) ?? null;
    }
}

// =====================================================================================================================
async function deploymentIsRefusedWhileATargetItUsesIsNotReady(fixtures: Fixtures): Promise<void> {
    console.log("17. a deployment is refused, before it is queued, while a target that its steps use is not ready");

    const readiness: FakeReadiness = new FakeReadiness();
    const deploymentService: DeploymentService = await serviceFor(fixtures, fixtures.project, readiness);
    const parameters: DeploymentParameters = await asked(deploymentService, {
        environmentId: DEV_ID,
        versions: { app: "7.0.0" },
    });
    const dev: Environment = fixtures.environments.getById(DEV_ID);
    const usedTargetNames: string[] = fixtures.project.deployProcess().steps
        .flatMap((step) => step.targetsIn(dev.targets))
        .map((target) => target.name);
    const outsideTargetNames: string[] = dev.targets.map((target) => target.name).filter(
        (name) => !usedTargetNames.includes(name),
    );

    // nothing is wrong: the deployment goes ahead
    await requested(deploymentService, parameters);

    // a target that a step uses is not ready: refused, with what to do, and nothing is queued
    readiness.problems.set(usedTargetNames[0] ?? "", `${usedTargetNames[0]} has no key, which an administrator makes.`);
    await assert.rejects(
        requested(deploymentService, parameters),
        new RegExp(
            `The environment "Dev" cannot be deployed to yet: ${usedTargetNames[0]} has no key, which an administrator`,
        ),
    );

    // every target that is not ready is said, once
    for (const name of usedTargetNames) {
        readiness.problems.set(name, `${name} is not trusted.`);
    }

    const refusal: DeployError | null = await requested(deploymentService, parameters).then(
        () => null,
        (error) => error,
    );

    assert.ok(refusal instanceof DeployError);
    assert.equal(refusal.reason, "refused");

    for (const name of new Set(usedTargetNames)) {
        assert.equal(refusal.message.split(`${name} is not trusted.`).length, 2, `${name} is said once`);
    }

    // a target that no step selects does not matter, and neither does one that is ready again
    readiness.problems.clear();

    for (const name of outsideTargetNames) {
        readiness.problems.set(name, `${name} is not ready.`);
    }

    await requested(deploymentService, parameters);
    console.log("PASS\n");
}

// =====================================================================================================================
// says that the package repositories with the names are not ready, with the reason that is given for each
class FakePackageReadiness implements PackageRepositoryReadiness {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // why each package repository that is not ready is not, by the name of the package repository
    public readonly problems: Map<string, string> = new Map();
    // how many times a package repository was asked about
    public askedCount: number = 0;

    // -----------------------------------------------------------------------------------------------------------------
    public problemOf(repository: PackageRepository): string | null {
        this.askedCount += 1;

        return this.problems.get(repository.name) ?? null;
    }
}

// =====================================================================================================================
async function releasesAndDeploymentsAreRefusedWhileAPackageRepositoryIsNotReady(fixtures: Fixtures): Promise<void> {
    console.log("17b. a release and a deployment are refused, before anything is asked, while a repository isnt ready");

    const readiness: FakePackageReadiness = new FakePackageReadiness();
    const releaseService: ReleaseService = await releaseServiceOf(
        fixtures,
        new FixedProjectRegistry(fixtures.twoPackagesProject),
        readiness,
    );

    readiness.problems.set(
        "artifacts",
        "The package repository \"artifacts\" needs the credential \"artifacts\", which has not been added.",
    );

    // the release is refused with what to do
    await assert.rejects(
        createRelease(
            fixtures.database,
            releaseService,
            ACTOR,
            {
                projectId: TWO_PACKAGES_PROJECT_ID,
                version: "needs-credential",
            },
        ),
        new RegExp(
            "No release of the project \"Two Package Project\" can be made yet: The package repository \"artifacts\" "
            + "needs the credential \"artifacts\", which has not been added\\.",
        ),
    );
    assert.ok(readiness.askedCount > 0);

    // the repository is said once, even though two packages come from it
    const releaseParametersAgain: ReleaseParameters = {
        projectId: TWO_PACKAGES_PROJECT_ID,
        version: "again",
    };
    const refusal: DeployError | null = await createRelease(
        fixtures.database,
        releaseService,
        ACTOR,
        releaseParametersAgain,
    )
        .then(() => null, (error) => error);

    assert.ok(refusal instanceof DeployError);
    assert.equal(refusal.reason, "refused");
    assert.equal(refusal.message.split("needs the credential").length, 2);

    // once it is ready the release is made
    readiness.problems.clear();
    await createRelease(
        fixtures.database,
        releaseService,
        ACTOR,
        {
            projectId: TWO_PACKAGES_PROJECT_ID,
            version: "ready",
            packageVersions: {
                app: "1.0.0",
                database: "1.0.0-schema",
            },
        },
    );

    // a deployment of a release of a project is refused the same way, before it is queued
    const deploymentService: DeploymentService = await serviceFor(fixtures, fixtures.project, null, readiness);
    const parameters: DeploymentParameters = await asked(deploymentService, {
        environmentId: DEV_ID,
        versions: { app: "8.0.0" },
    });

    await requested(deploymentService, parameters);
    readiness.problems.set("artifacts", "The package repository \"artifacts\" needs the credential \"artifacts\".");
    await assert.rejects(
        requested(deploymentService, parameters),
        /The environment "Dev" cannot be deployed to yet: The package repository "artifacts" needs the credential/,
    );
    readiness.problems.clear();
    await requested(deploymentService, parameters);
    console.log("PASS\n");
}

// =====================================================================================================================
// says which secrets are not there, as a sentence each, and remembers what it was asked about
class FakeSecretReadiness implements SecretReadiness {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the sentences to say, which is none while everything is there
    public problems: string[] = [];
    // the environment and the targets that it was asked about, one entry for each time
    public readonly askedSubjects: string[] = [];

    // -----------------------------------------------------------------------------------------------------------------
    public secretProblemsOf(environment: Environment, targets: readonly Target[]): string[] {
        this.askedSubjects.push(`${environment.name}: ${targets.map((target) => target.name).sort().join(",")}`);

        return this.problems;
    }
}

// =====================================================================================================================
async function deploymentIsRefusedWhileASecretOfItsVariablesHasNotBeenAdded(fixtures: Fixtures): Promise<void> {
    console.log("17c. a deployment is refused, before it is queued, while a secret that a step needs is missing");

    const readiness: FakeSecretReadiness = new FakeSecretReadiness();
    const baseDeploymentService: DeploymentService = await serviceFor(fixtures, fixtures.project);
    const deploymentService: DeploymentService = await serviceWithSecretReadiness(fixtures, readiness);
    const parameters: DeploymentParameters = await asked(baseDeploymentService, {
        environmentId: DEV_ID,
        versions: { app: "9.0.0" },
    });
    const dev: Environment = fixtures.environments.getById(DEV_ID);
    const usedTargetName: string = fixtures.project.deployProcess().steps
        .flatMap((step) => step.targetsIn(dev.targets))
        .map((target) => target.name)
        .filter((name, index, all) => all.indexOf(name) === index)
        .sort()
        .join(",");

    // nothing is missing: the deployment goes ahead, and was asked about the targets that its steps use and no others
    await requested(deploymentService, parameters);
    assert.deepEqual(readiness.askedSubjects, [`Dev: ${usedTargetName}`]);

    // something is missing: refused, saying what, and nothing is queued
    readiness.problems = [
        "The environment \"Dev\" needs the secret \"dev-token\", which has not been added.",
        "The target \"web-1\" needs the secret \"web-db\", which has not been added.",
    ];
    await assert.rejects(
        requested(deploymentService, parameters),
        new RegExp(
            "The environment \"Dev\" cannot be deployed to yet: The environment \"Dev\" needs the secret "
            + "\"dev-token\", which has not been added\\. The target \"web-1\" needs the secret \"web-db\"",
        ),
    );

    readiness.problems = [];
    await requested(deploymentService, parameters);
    console.log("PASS\n");
}

// =====================================================================================================================
// a deployment service that asks about the secrets of the variables
async function serviceWithSecretReadiness(fixtures: Fixtures, readiness: SecretReadiness): Promise<DeploymentService> {
    const result: DeploymentService = new DeploymentService(
        {
            projects: new FixedProjectRegistry(fixtures.project),
            environments: fixtures.environments,
        },
        fixtures.database.entityManager(),
        await configurationOf(fixtures, new FixedProjectRegistry(fixtures.project), fixtures.environments),
        new ProcessRunner(
            new ProcessRunRecorder(fixtures.database.entityManager()),
            undefined,
            undefined,
            RunnableTarget.executors(),
        ),
        null,
        null,
        readiness,
    );

    setups.set(result, {
        fixtures: fixtures,
        project: fixtures.project,
        database: fixtures.database,
    });

    return result;
}

// =====================================================================================================================
async function deploymentNeedsTheRightToDeployToTheEnvironmentAndAReasonToGoOutOfOrder(
    fixtures: Fixtures,
): Promise<void> {
    console.log("16. a deployment needs the right to deploy to the environment, and a reason to go out of order");

    const deploymentService: DeploymentService = await serviceFor(fixtures, fixtures.project);
    const parameters: DeploymentParameters = await asked(deploymentService, {
        environmentId: DEV_ID,
        versions: { app: "6.0.0" },
    });
    const devOnly: Actor = new Actor(
        "d1",
        "dev",
        "Dev",
        "local",
        ["ops"],
        [new Grant("deploy", PROJECT_ID, "project"), new Grant("deploy-to", DEV_ID, "environment")],
    );
    const viewer: Actor = new Actor("v1", "viewer", "Viewer", "local", ["global-viewers"], [new Grant("view", null)]);

    await requested(deploymentService, { ...parameters, actor: devOnly });
    await assert.rejects(
        requested(deploymentService, { ...parameters, actor: viewer }),
        /You may not deploy the project "Fixture Project"\./,
    );
    await assert.rejects(
        requested(deploymentService, { ...parameters, environmentId: PROD_ID, actor: devOnly }),
        /You may not deploy to the environment "Prod"\./,
    );
    await assert.rejects(
        requested(deploymentService, {
            ...parameters,
            environmentId: PROD_ID,
            isOutOfOrderAllowed: true,
            note: "  ",
        }),
        /A reason is needed to deploy a release out of order\./,
    );
    await assert.rejects(
        requested(deploymentService, { ...parameters, releaseId: "no-such-release" }),
        /There is no such release\./,
    );
    console.log("PASS\n");
}

// =====================================================================================================================
// waits until something is so, which a test checks while a deployment goes on in the background
async function until(condition: () => boolean | Promise<boolean>): Promise<void> {
    let isSatisfied: boolean = await condition();

    for (let attempt: number = 0; attempt < 200 && !isSatisfied; attempt++) {
        await new Promise<void>((resolve) => setTimeout(resolve, 10));
        isSatisfied = await condition();
    }

    assert.equal(isSatisfied, true, "what the test waited for did not happen");
}

// =====================================================================================================================
async function aLaunchedDeploymentWaitsItsTurnAndRecordsWhoAskedAndWhatHappened(fixtures: Fixtures): Promise<void> {
    console.log("18. a launched deployment is recorded at once, waits for its turn, and records who asked and the end");

    let open: () => void = () => { };
    const gate: Promise<void> = new Promise<void>((resolve) => {
        open = resolve;
    });
    const recording: RecordingService = await recordingServiceFor(fixtures, false, gate);

    try {
        const requestFor: (version: string, note: string) => Promise<DeploymentRequest> =
            async (version: string, note: string) => requested(
                recording.deploymentService,
                await asked(recording.deploymentService, {
                    environmentId: DEV_ID,
                    versions: { app: version },
                    note,
                }),
            );
        const firstRequest: DeploymentRequest = await requestFor("5.0.0", "first");
        const firstLaunchedDeployment: LaunchedDeployment = await launched(recording.deploymentService, firstRequest);
        const secondRequest: DeploymentRequest = await requestFor("5.0.1", "second");
        const secondLaunchedDeployment: LaunchedDeployment = await launched(recording.deploymentService, secondRequest);
        const records: EntityManager = recording.database.entityManager();

        // the first has its turn and goes on; the second is for the same project and target, so it waits
        await until(async (): Promise<boolean> => {
            const isLiveRunning: boolean = firstLaunchedDeployment.deployment.status === "running";
            let isStoredRunning: boolean = false;

            if (isLiveRunning) {
                const storedFirst: DeploymentRecord | null = await DeploymentRecord.findById(
                    records.fork(),
                    firstLaunchedDeployment.deployment.id,
                );
                isStoredRunning = storedFirst?.status === "running";
            }

            return isLiveRunning && isStoredRunning;
        });
        assert.equal(secondLaunchedDeployment.deployment.status, "queued");
        assert.equal(
            (await DeploymentRecord.findById(records.fork(), secondLaunchedDeployment.deployment.id))?.status,
            "queued",
        );
        assert.equal(
            (await DeploymentRecord.findById(records.fork(), firstLaunchedDeployment.deployment.id))?.status,
            "running",
        );
        assert.equal(firstLaunchedDeployment.deployment.requestedBy, "tester");
        assert.equal(firstLaunchedDeployment.deployment.requestedByName, "Tester");
        assert.equal(firstLaunchedDeployment.deployment.note, "first");
        assert.equal(firstLaunchedDeployment.response.processRun.requestedBy, "tester");
        assert.equal(secondLaunchedDeployment.response.processRun.status, "queued");

        // when the first ends the second has its turn, and both end well, in that order
        const openedAt: number = Date.now();

        open();
        await firstLaunchedDeployment.completion;
        await secondLaunchedDeployment.completion;
        assert.equal(firstLaunchedDeployment.deployment.status, "success");
        assert.equal(secondLaunchedDeployment.deployment.status, "success");
        assert.equal(
            (await DeploymentRecord.findById(records.fork(), secondLaunchedDeployment.deployment.id))?.status,
            "success",
        );
        assert.ok(
            firstLaunchedDeployment.deployment.endedAt !== null && secondLaunchedDeployment.deployment.endedAt !== null,
        );

        // the second could only have its turn once the first was let go, which is when the gate was opened
        assert.ok(secondLaunchedDeployment.deployment.startedAt.getTime() >= openedAt);
    }
    finally {
        await recording.database.close();
    }

    // a deployment that fails ends as failed, and its completion says why
    const failingRecordingService: RecordingService = await recordingServiceFor(fixtures, true);
    const originalConsoleError: typeof console.error = console.error;

    console.error = function ignoreExpectedFailureLogs(): void { };

    try {
        const parameters: DeploymentParameters = await asked(
            failingRecordingService.deploymentService,
            {
                environmentId: DEV_ID,
                versions: { app: "5.1.0" },
            },
        );
        const request: DeploymentRequest = await requested(failingRecordingService.deploymentService, parameters);
        const failedLaunchedDeployment: LaunchedDeployment = await launched(
            failingRecordingService.deploymentService,
            request,
        );

        await assert.rejects(failedLaunchedDeployment.completion, /fake-1 failed/);
        assert.equal(failedLaunchedDeployment.deployment.status, "failure");
        assert.equal(failedLaunchedDeployment.deployment.errorMessage, "fake-1 failed");
    }
    finally {
        console.error = originalConsoleError;
        await failingRecordingService.database.close();
    }

    console.log("PASS\n");
}

// =====================================================================================================================
function releaseNeedsAVersionOfEveryPackageOfItsProject(fixtures: Fixtures): void {
    console.log("15. a release needs a version of every package of its project and of no other");

    const project: Project<Release> = fixtures.twoPackagesProject;
    const wholeRelease: Release = new Release(
        project,
        " R-7 ",
        new Map([["app", "7.0.0"], ["database", "7.0.1"]]),
    );

    assert.equal(wholeRelease.version, "R-7");
    assert.deepEqual([...wholeRelease.packageVersions()], [["app", "7.0.0"], ["database", "7.0.1"]]);
    assert.throws(
        () => new Release(project, "R-7", new Map([["app", "7.0.0"]])),
        /A release of project "Two Package Project" needs a version of the package "database"\./,
    );
    assert.throws(
        () => new Release(project, "R-7", new Map([["app", "7.0.0"], ["database", "7.0.1"], ["extra", "1"]])),
        /Project "Two Package Project" has no package "extra", so a release cannot have one\./,
    );
    console.log("PASS\n");
}

// =====================================================================================================================
async function releasesAndDeploymentsRecordWhereTheConfigurationWasReadFrom(fixtures: Fixtures): Promise<void> {
    console.log("19. a release and a deployment record the repositories and commits the configuration came from");

    const directory: ConfigOrigin = {
        repository: "shared",
        type: "directory",
        location: "/srv/shared-config",
        ref: "",
        commit: "",
    };
    const firstConfigOrigin: ConfigOrigin = {
        repository: "team-config",
        type: "git",
        location: "git@github.com:team/config.git",
        ref: "main",
        commit: "a".repeat(40),
    };
    const secondConfigOrigin: ConfigOrigin = {
        ...firstConfigOrigin,
        commit: "b".repeat(40),
    };

    currentOrigins.splice(0, currentOrigins.length, firstConfigOrigin, directory);

    // a release records what the configuration was read from when it was made, and is not changed when it is read again
    const releaseService: ReleaseService = await releasesOfTwoPackageProject(fixtures);
    const records: EntityManager = fixtures.database.entityManager();
    const madeRelease: ReleaseRecord = await createRelease(
        fixtures.database,
        releaseService,
        ACTOR,
        {
            projectId: TWO_PACKAGES_PROJECT_ID,
            version: "o-1",
            packageVersions: TWO_PACKAGE_VERSIONS,
        },
    );

    assert.deepEqual(madeRelease.configOrigins, [firstConfigOrigin, directory]);
    assert.deepEqual(
        (await ReleaseRecord.findByProjectAndVersion(records.fork(), TWO_PACKAGES_PROJECT_ID, "o-1"))?.configOrigins,
        [firstConfigOrigin, directory],
    );

    // the configuration is replaced by one read from a newer commit: a release made then has that, the first keeps its
    // own
    currentOrigins.splice(0, currentOrigins.length, secondConfigOrigin, directory);
    await createRelease(
        fixtures.database,
        releaseService,
        ACTOR,
        {
            projectId: TWO_PACKAGES_PROJECT_ID,
            version: "o-2",
            packageVersions: TWO_PACKAGE_VERSIONS,
        },
    );
    assert.deepEqual(
        (await ReleaseRecord.findByProjectAndVersion(records.fork(), TWO_PACKAGES_PROJECT_ID, "o-2"))?.configOrigins,
        [secondConfigOrigin, directory],
    );
    assert.deepEqual(
        (await ReleaseRecord.findByProjectAndVersion(records.fork(), TWO_PACKAGES_PROJECT_ID, "o-1"))?.configOrigins,
        [firstConfigOrigin, directory],
    );

    // a record is a copy: changing what the server holds later changes no release
    currentOrigins[0] = firstConfigOrigin;
    assert.deepEqual(
        (await ReleaseRecord.findByProjectAndVersion(records.fork(), TWO_PACKAGES_PROJECT_ID, "o-2"))?.configOrigins,
        [secondConfigOrigin, directory],
    );

    // a deployment records what the configuration was read from when it was requested
    currentOrigins.splice(0, currentOrigins.length, secondConfigOrigin, directory);

    const recording: RecordingService = await recordingServiceFor(fixtures, false);

    try {
        const request: DeploymentRequest = await requested(
            recording.deploymentService,
            await asked(recording.deploymentService, {
                environmentId: DEV_ID,
                versions: { app: "6.0.0" },
            }),
        );

        assert.deepEqual(request.configOrigins, [secondConfigOrigin, directory]);

        const recordedLaunchedDeployment: LaunchedDeployment = await launched(recording.deploymentService, request);

        await recordedLaunchedDeployment.completion;

        const storedEntityManager: EntityManager = recording.database.entityManager();

        assert.deepEqual(
            (await DeploymentRecord.findById(
                storedEntityManager.fork(),
                recordedLaunchedDeployment.deployment.id,
            ))?.configOrigins,
            [secondConfigOrigin, directory],
        );
    }
    finally {
        await recording.database.close();
    }

    // records from before origins were kept have none recorded, which is not the same as a configuration with none
    await records.transactional(
        (entityManager: EntityManager) => ReleaseRecord.create(
            entityManager,
            {
                id: crypto.randomUUID(),
                projectId: TWO_PACKAGES_PROJECT_ID,
                version: "from-before",
                createdAt: new Date(),
                createdBy: "u",
                createdByName: "U",
                note: null,
                configHash: "",
                packages: [],
            },
        ),
    );


    const fromBefore: ReleaseRecord | null = await ReleaseRecord.findByProjectAndVersion(
        records.fork(),
        TWO_PACKAGES_PROJECT_ID,
        "from-before",
    );

    assert.equal(fromBefore?.configOrigins, null);
    currentOrigins.splice(0, currentOrigins.length);
    console.log("PASS\n");
}

// =====================================================================================================================
// asks for a deployment as a handler does, in a transaction of its own, and returns its record
async function askedFor(recording: RecordingService, versions: Record<string, string>): Promise<DeploymentRecord> {
    const parameters: DeploymentParameters = await asked(
        recording.deploymentService,
        {
            environmentId: DEV_ID,
            versions,
        },
    );
    const result: DeploymentRecord = await recording.database.entityManager().transactional(
        (entityManager: EntityManager) => recording.deploymentService.requestDeployment(entityManager, parameters),
    );

    return result;
}

// =====================================================================================================================
// the work item that carries out the deployment, as it is stored now
async function itemOf(recording: RecordingService, deploymentId: string): Promise<WorkItemRecord | undefined> {
    const items: WorkItemRecord[] = await recording.database.entityManager().transactional(
        (entityManager: EntityManager) => WorkItemRecord.listRecent(
            entityManager,
            deploymentServiceModule.DEPLOYMENT_RUN,
            100,
        ),
    );
    const result: WorkItemRecord | undefined = items.find(
        (candidate) => (candidate.payload as { deploymentId: string }).deploymentId === deploymentId,
    );

    return result;
}

// =====================================================================================================================
// the deployment with the id as it is stored now
async function storedDeployment(recording: RecordingService, id: string): Promise<DeploymentRecord | null> {
    const result: DeploymentRecord | null = await recording.database.entityManager().transactional(
        (entityManager: EntityManager) => DeploymentRecord.findById(entityManager, id),
    );

    return result;
}

// =====================================================================================================================
async function anAskedForDeploymentWaitsInTheDatabaseAndTheWorkerCarriesItOut(fixtures: Fixtures): Promise<void> {
    console.log("20. an asked-for deployment waits as a record and a work item, and the worker carries it out");

    const recording: RecordingService = await recordingServiceFor(fixtures, false);
    const worker: Worker = new Worker(
        recording.database.entityManager(),
        [new DeploymentRunHandler(recording.deploymentService)],
    );

    try {
        const deployment: DeploymentRecord = await askedFor(recording, { app: "6.0.0" });
        const item: WorkItemRecord | undefined = await itemOf(recording, deployment.id);

        // it waits, named by the run that will carry it out, and must not run beside a deployment of the project to
        // its target
        assert.equal((await storedDeployment(recording, deployment.id))?.status, "queued");
        assert.notEqual(deployment.processRunId, "");
        assert.equal(item?.status, "queued");
        assert.equal(item?.lockScopes.length, 1);
        assert.ok(item?.lockScopes[0]?.startsWith(`deployment:${PROJECT_ID}:`));

        worker.start();
        await worker.whenIdle();

        const run: ProcessRun | null = await recording.database.entityManager().transactional(
            (entityManager: EntityManager) => ProcessRun.findById(entityManager, deployment.processRunId),
        );

        assert.equal((await storedDeployment(recording, deployment.id))?.status, "success");
        assert.equal((await itemOf(recording, deployment.id))?.status, "succeeded");
        assert.equal(run?.status, "success");
    }
    finally {
        await worker.stop();
        await recording.database.close();
    }

    console.log("PASS\n");
}

// =====================================================================================================================
async function aDeploymentWhoseEnvironmentChangedIsNotCarriedOut(fixtures: Fixtures): Promise<void> {
    console.log("21. a deployment whose environment changed since it was asked for fails, and nothing is run");

    const recording: RecordingService = await recordingServiceFor(fixtures, false);
    const worker: Worker = new Worker(
        recording.database.entityManager(),
        [new DeploymentRunHandler(recording.deploymentService)],
    );

    try {
        const deployment: DeploymentRecord = await askedFor(recording, { app: "6.1.0" });

        // the environment as it was asked for is not the one there is now
        await recording.database.entityManager().transactional(async (entityManager: EntityManager): Promise<void> => {
            const storedDeployment: DeploymentRecord | null = await DeploymentRecord.findById(
                entityManager,
                deployment.id,
            );

            Object.assign(storedDeployment ?? {}, { environmentHash: "an environment that is gone" });
        });
        worker.start();
        await worker.whenIdle();

        const failedDeployment: DeploymentRecord | null = await storedDeployment(recording, deployment.id);
        const run: ProcessRun | null = await recording.database.entityManager().transactional(
            (entityManager: EntityManager) => ProcessRun.findById(entityManager, deployment.processRunId),
        );

        assert.equal(failedDeployment?.status, "failure");
        assert.match(failedDeployment?.errorMessage ?? "", /changed since the deployment was asked for/);
        assert.equal((await itemOf(recording, deployment.id))?.status, "failed");
        assert.equal(run, null);
    }
    finally {
        await worker.stop();
        await recording.database.close();
    }

    console.log("PASS\n");
}

// =====================================================================================================================
async function aRestartFailsWhatWasGoingOnAndCarriesOutWhatWaited(fixtures: Fixtures): Promise<void> {
    console.log("22. a restart fails the deployment that was going on, and carries out the one that waited");

    const recording: RecordingService = await recordingServiceFor(fixtures, false);
    const worker: Worker = new Worker(
        recording.database.entityManager(),
        [new DeploymentRunHandler(recording.deploymentService)],
    );

    try {
        const cut: DeploymentRecord = await askedFor(recording, { app: "6.2.0" });
        const waitingDeployment: DeploymentRecord = await askedFor(recording, { app: "6.2.1" });
        const cutItem: WorkItemRecord | undefined = await itemOf(recording, cut.id);

        // the server stopped while the first was being carried out
        await recording.database.entityManager().transactional(async (entityManager: EntityManager): Promise<void> => {
            (await WorkItemRecord.findById(entityManager, cutItem?.id ?? ""))?.start(new Date());
        });
        await recording.database.entityManager().transactional(
            (entityManager: EntityManager) => worker.failInterrupted(entityManager, "The server stopped.", new Date()),
        );
        worker.start();
        await worker.whenIdle();

        const failedDeployment: DeploymentRecord | null = await storedDeployment(recording, cut.id);

        assert.equal(failedDeployment?.status, "failure");
        assert.equal(failedDeployment?.errorMessage, "The server stopped.");
        assert.equal((await storedDeployment(recording, waitingDeployment.id))?.status, "success");
    }
    finally {
        await worker.stop();
        await recording.database.close();
    }

    console.log("PASS\n");
}

// the whole run of the package's behaviors is one test until its scenarios are split
// into tests of their own
test("all scenarios", async () => {
    await runScenarios();
});

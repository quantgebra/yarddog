import { test } from "vitest";
import * as assert from "node:assert/strict";
import type { EntityManager } from "@mikro-orm/core";
import { ConfigBlobRecord } from "@quantgebra/yarddog-runtime/deploy/ConfigBlobRecord.ts";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { ConfigRepositories } from "@quantgebra/yarddog-config/deploy/config/ConfigRepositories.ts";
import type { DeploymentParameters } from "@quantgebra/yarddog-runtime/deploy/DeploymentService.ts";
import type { DeploymentRequest } from "@quantgebra/yarddog-runtime/deploy/DeploymentRequest.ts";
import { ReleaseRecord } from "@quantgebra/yarddog-runtime/deploy/ReleaseRecord.ts";
import type { ReleaseParameters } from "@quantgebra/yarddog-runtime/deploy/ReleaseService.ts";
import { Actor } from "@quantgebra/yarddog-runtime/authorization/Actor.ts";
import { ConfigSnapshotRecord } from "@quantgebra/yarddog-runtime/deploy/ConfigSnapshotRecord.ts";
import type { Environment } from "@quantgebra/yarddog-config/deploy/config/Environment.ts";
import type { Project } from "@quantgebra/yarddog-config/deploy/config/Project.ts";
import type { Release } from "@quantgebra/yarddog-runtime/deploy/Release.ts";
import type { ReleaseConfiguration } from "@quantgebra/yarddog-runtime/deploy/ReleaseConfiguration.ts";
import type { Target } from "@quantgebra/yarddog-config/automation/config/Target.ts";
import { DeployServer } from "@quantgebra/yarddog-server/DeployServer.ts";
import { DeployServerConfig } from "@quantgebra/yarddog-server/DeployServerConfig.ts";
import { Grant } from "@quantgebra/yarddog-runtime/authorization/Grant.ts";
import * as fixtureIdsModule from "@quantgebra/yarddog-config/tests/support/FixtureIds.ts";
import * as pathsModule from "@quantgebra/yarddog-config/tests/support/Paths.ts";

// where the script of the fixture project's process is in the configuration
const SCRIPT: string = "projects/fixture-project/processes/steps/hello/step.sh";

// where the process of the fixture project is in the configuration
const PROCESS: string = "projects/fixture-project/processes/deploy.process.json";

const ADMIN: Actor = new Actor("admin", "admin", "Admin", "local", [], [new Grant("admin", null)]);

// =====================================================================================================================
// a server on a copy of the fixture configuration that the scenarios may edit, and where that is
type World = {
    server: DeployServer;
    configDirectory: string;
};

// =====================================================================================================================
async function runScenarios(): Promise<void> {
    const root: string = await fs.mkdtemp(path.join(os.tmpdir(), "release-snapshot-test-"));
    const configDirectory: string = path.join(root, "config");

    await fs.cp(path.join(pathsModule.FIXTURES_DIRECTORY, "config"), configDirectory, { recursive: true });

    const server: DeployServer = await DeployServer.create(new DeployServerConfig(
        pathsModule.PLUGINS_DIRECTORY,
        ConfigRepositories.fromDirectory(configDirectory),
        ":memory:",
    ));

    server.packageRepositories.all()[0]!.packageVersions = async (): Promise<string[]> => ["1.0.0", "1.1.0", "2.0.0"];

    try {
        const world: World = {
            server,
            configDirectory,
        };

        await aReleaseKeepsTheFilesItRunsWith(world);
        await anUnchangedConfigurationIsStoredOnceAndAChangedFileOnlyAddsItself(world);
        await aDeploymentRunsTheFilesItsReleaseWasMadeWith(world);
        await aFolderThatWasChangedIsWrittenAgainAndAnUnstoredSnapshotIsRefused(world);
        await aReleaseFromBeforeSnapshotsRunsTheCurrentFiles(world);
        await theCurrentFilesAreRunOnlyWhenAskedForWithAReason(world);
        await anEnvironmentIsFingerprintedByItsFilesAndItsTargets(world);
        await aConfigurationThatCannotBeKeptRefusesTheRelease(world);
    }
    finally {
        await server.close();
        await fs.rm(root, {
            recursive: true,
            force: true,
        });
    }

    console.log("All release snapshot scenarios passed.");
}

// =====================================================================================================================
// the request for the deployment, made as a handler makes it: in a transaction of its own
async function requested(world: World, parameters: DeploymentParameters): Promise<DeploymentRequest> {
    const result: DeploymentRequest = await world.server.entityManager.transactional(
        (entityManager: EntityManager) => world.server.deploymentService.createRequest(entityManager, parameters),
    );

    return result;
}

// =====================================================================================================================
async function release(world: World, version: string): Promise<ReleaseRecord> {
    const parameters: ReleaseParameters = {
        projectId: fixtureIdsModule.FIXTURE_PROJECT_ID,
        version,
        packageVersions: { app: "1.0.0" },
    };
    const result: ReleaseRecord = await world.server.entityManager.transactional(
        (entityManager: EntityManager) => world.server.releaseService.createRelease(entityManager, ADMIN, parameters),
    );

    return result;
}

// =====================================================================================================================
async function aReleaseKeepsTheFilesItRunsWith(world: World): Promise<void> {
    console.log("1. a release keeps the project file, its processes and the files of their steps, named by repository");

    const record: ReleaseRecord = await release(world, "r1");
    const snapshot: ConfigSnapshotRecord | null = await ConfigSnapshotRecord.findByHash(
        world.server.entityManager.fork(),
        record.configHash,
    );
    const name: string = path.basename(world.configDirectory);

    assert.match(record.configHash, /^[0-9a-f]{64}$/);
    assert.deepEqual(
        snapshot?.entries.map((entry) => entry.path),
        [
            `${name}/projects/fixture-project/fixture-project.project.json`,
            `${name}/projects/fixture-project/processes/deploy.process.json`,
            `${name}/projects/fixture-project/processes/steps/hello/step.sh`,
        ],
    );

    // what is stored is what the files held, found by the hash of it
    const script: string = await fs.readFile(
        path.join(world.configDirectory, SCRIPT),
        "utf8",
    );
    const entry: { sha256: string } | undefined = snapshot?.entries.find((item) => item.path.endsWith("step.sh"));

    assert.equal(
        (await ConfigBlobRecord.contentOf(world.server.entityManager.fork(), entry?.sha256 ?? ""))?.toString("utf8"),
        script,
    );

    // and the release that is read back has the hash
    assert.equal(
        (await ReleaseRecord.findById(world.server.entityManager.fork(), record.id))?.configHash,
        record.configHash,
    );
    console.log("PASS\n");
}

// =====================================================================================================================
async function anUnchangedConfigurationIsStoredOnceAndAChangedFileOnlyAddsItself(world: World): Promise<void> {
    console.log("2. an unchanged configuration is stored once, and a changed file only adds its own content");

    const firstRelease: ReleaseRecord = await release(world, "r2");
    const blobs: number = await ConfigBlobRecord.count(world.server.entityManager.fork());
    const sameRelease: ReleaseRecord = await release(world, "r3");

    assert.equal(sameRelease.configHash, firstRelease.configHash);
    assert.equal(await ConfigBlobRecord.count(world.server.entityManager.fork()), blobs);

    // a script that changed makes another snapshot, with one more content, and the old snapshot is as it was
    const scriptPath: string = path.join(world.configDirectory, SCRIPT);
    const scriptBefore: string = await fs.readFile(scriptPath, "utf8");

    await fs.writeFile(scriptPath, `${scriptBefore}\necho changed\n`);

    const changedRelease: ReleaseRecord = await release(world, "r4");

    assert.notEqual(changedRelease.configHash, firstRelease.configHash);
    assert.equal(await ConfigBlobRecord.count(world.server.entityManager.fork()), blobs + 1);

    const oldConfigSnapshot: ConfigSnapshotRecord | null = await ConfigSnapshotRecord.findByHash(
        world.server.entityManager.fork(),
        firstRelease.configHash,
    );
    const oldScript: { sha256: string } | undefined = oldConfigSnapshot?.entries.find(
        (item) => item.path.endsWith("step.sh"),
    );

    const oldContent: Buffer | null = await ConfigBlobRecord.contentOf(
        world.server.entityManager.fork(),
        oldScript?.sha256 ?? "",
    );

    assert.equal(oldContent?.toString("utf8"), scriptBefore);
    console.log("PASS\n");
}

// =====================================================================================================================
// a release like the record, under another id and version and with the given snapshot hash, stored in a transaction of
// its own
async function storedCopyOf(
    world: World,
    record: ReleaseRecord,
    id: string,
    version: string,
    configHash: string,
): Promise<ReleaseRecord> {
    const result: ReleaseRecord = await world.server.entityManager.transactional(
        (entityManager: EntityManager) => ReleaseRecord.create(
            entityManager,
            {
                id,
                projectId: record.projectId,
                version,
                createdAt: record.createdAt,
                createdBy: record.createdBy,
                createdByName: record.createdByName,
                note: record.note,
                configHash,
                packages: record.packages.map((item) => ({
                    alias: item.alias,
                    packageName: item.packageName,
                    packageRepositoryId: item.packageRepositoryId,
                    packageVersion: item.packageVersion,
                })),
            },
        ),
    );

    return result;
}

// =====================================================================================================================
// a request to deploy a release, and the text of the script that its process runs
type Requested = {
    request: DeploymentRequest;
    script: string;
};

// =====================================================================================================================
// the request to deploy the release to Dev, and the text of the script that its process runs
async function requestFor(world: World, record: ReleaseRecord): Promise<Requested> {
    const request: DeploymentRequest = await requested(world, {
        releaseId: record.id,
        environmentId: fixtureIdsModule.DEV_ENVIRONMENT_ID,
        actor: ADMIN,
        source: "test",
    });
    const folder: string = request.process.steps[0]?.files()[0] ?? "";

    return {
        request,
        script: await fs.readFile(path.join(folder, "step.sh"), "utf8"),
    };
}

// =====================================================================================================================
async function aDeploymentRunsTheFilesItsReleaseWasMadeWith(world: World): Promise<void> {
    console.log("3. a deployment runs the files its release was made with, whatever the current files say now");

    const scriptPath: string = path.join(world.configDirectory, SCRIPT);
    const oldScript: string = await fs.readFile(scriptPath, "utf8");
    const record: ReleaseRecord = await release(world, "r6");

    // the script and the process are edited after the release was made
    await fs.writeFile(scriptPath, `${oldScript}\necho edited after the release\n`);

    const processPath: string = path.join(world.configDirectory, PROCESS);
    const processText: string = await fs.readFile(processPath, "utf8");

    await fs.writeFile(processPath, processText.replace("Say hello", "Say something else"));

    const deployedRequested: Requested = await requestFor(world, record);
    const currentRelease: ReleaseRecord = await release(world, "r7");
    const newerRequested: Requested = await requestFor(world, currentRelease);

    // the old release runs from a folder named by its snapshot, with the script and the step name it had
    assert.ok(deployedRequested.request.process.path.includes(`${path.sep}${record.configHash}${path.sep}`));
    assert.equal(deployedRequested.script, oldScript);
    assert.deepEqual(deployedRequested.request.process.steps.map((step) => step.name), ["Say hello"]);

    // the release made after the edits runs the edited files
    assert.match(newerRequested.script, /edited after the release/);
    assert.deepEqual(newerRequested.request.process.steps.map((step) => step.name), ["Say something else"]);
    assert.notEqual(newerRequested.request.process.path, deployedRequested.request.process.path);

    // the process of the request is the one that is run and recorded
    assert.equal(deployedRequested.request.toProcessRunRequest().process, deployedRequested.request.process);
    console.log("PASS\n");
}

// =====================================================================================================================
async function aFolderThatWasChangedIsWrittenAgainAndAnUnstoredSnapshotIsRefused(world: World): Promise<void> {
    console.log("4. a snapshot folder that was changed is written again, and a snapshot that is not stored is refused");

    const record: ReleaseRecord = await release(world, "r8");
    const firstRequested: Requested = await requestFor(world, record);
    const folder: string = firstRequested.request.process.steps[0]?.files()[0] ?? "";

    // someone changes the copy that runs; it is read-only, so the mode goes first
    await fs.chmod(path.join(folder, "step.sh"), 0o644);
    await fs.writeFile(path.join(folder, "step.sh"), "echo tampered\n");
    await fs.writeFile(path.join(folder, "extra.txt"), "x");

    const requestedAgain: Requested = await requestFor(world, record);

    assert.equal(requestedAgain.script, firstRequested.script);
    assert.ok(await fs.stat(path.join(folder, "extra.txt")).then(() => false, () => true));

    // a release whose snapshot is not in the database cannot be deployed
    const lostRelease: ReleaseRecord = await storedCopyOf(world, record, "lost-release", "lost", "f".repeat(64));

    await assert.rejects(
        requestFor(world, lostRelease),
        /The configuration that release lost was made with is not stored\./,
    );
    console.log("PASS\n");
}

// =====================================================================================================================
async function aReleaseFromBeforeSnapshotsRunsTheCurrentFiles(world: World): Promise<void> {
    console.log("5. a release from before snapshots were kept runs the current files of the project");

    const record: ReleaseRecord = await release(world, "r9");
    const oldRelease: ReleaseRecord = await storedCopyOf(world, record, "old-release", "old", "");

    const deployedRequested: Requested = await requestFor(world, oldRelease);

    assert.ok(deployedRequested.request.process.path.startsWith(world.configDirectory));
    assert.match(deployedRequested.script, /edited after the release/);
    console.log("PASS\n");
}

// =====================================================================================================================
async function theCurrentFilesAreRunOnlyWhenAskedForWithAReason(world: World): Promise<void> {
    console.log("6. the current files are run only when asked for with a reason, and are then kept like any snapshot");

    const record: ReleaseRecord = await release(world, "r10");
    const project: Project<Release> = world.server.projects.get(fixtureIdsModule.FIXTURE_PROJECT_ID);
    const scriptPath: string = path.join(world.configDirectory, SCRIPT);
    const keptScript: string = await fs.readFile(scriptPath, "utf8");

    // the files change after the release was made, which the release can tell
    assert.equal(world.server.releaseConfiguration.currentHashOf(project), record.configHash);
    await fs.writeFile(scriptPath, `${keptScript}\necho current files\n`);
    assert.notEqual(world.server.releaseConfiguration.currentHashOf(project), record.configHash);

    const askedDeploymentParameters: DeploymentParameters = {
        releaseId: record.id,
        environmentId: fixtureIdsModule.DEV_ENVIRONMENT_ID,
        actor: ADMIN,
        source: "test",
    };
    const normalDeploymentRequest: DeploymentRequest = await requested(world, askedDeploymentParameters);

    assert.equal(normalDeploymentRequest.isCurrentConfigUsed, false);
    assert.equal(normalDeploymentRequest.configHash, record.configHash);
    assert.match(normalDeploymentRequest.environmentHash, /^[0-9a-f]{64}$/);

    // the current files need a reason
    await assert.rejects(
        requested(world, { ...askedDeploymentParameters, shouldUseCurrentConfig: true, note: "  " }),
        /A reason is needed to deploy with the current configuration and not the release's\./,
    );

    const currentDeploymentRequest: DeploymentRequest = await requested(world, {
        ...askedDeploymentParameters,
        shouldUseCurrentConfig: true,
        note: "the fix is not in a release yet",
    });
    const folder: string = currentDeploymentRequest.process.steps[0]?.files()[0] ?? "";

    assert.equal(currentDeploymentRequest.isCurrentConfigUsed, true);
    assert.notEqual(currentDeploymentRequest.configHash, record.configHash);
    assert.equal(currentDeploymentRequest.configHash, world.server.releaseConfiguration.currentHashOf(project));
    assert.match(await fs.readFile(path.join(folder, "step.sh"), "utf8"), /echo current files/);

    // what ran is kept, so it can be looked at and run again
    assert.notEqual(
        await ConfigSnapshotRecord.findByHash(world.server.entityManager.fork(), currentDeploymentRequest.configHash),
        null,
    );
    console.log("PASS\n");
}

// =====================================================================================================================
async function anEnvironmentIsFingerprintedByItsFilesAndItsTargets(world: World): Promise<void> {
    console.log("7. an environment is fingerprinted by its file and its targets' files, and by nothing else");

    const dev: Environment | undefined = world.server.environments.all().find((item) => item.name === "Dev");
    const prod: Environment | undefined = world.server.environments.all().find((item) => item.name === "Prod");

    if (dev === undefined || prod === undefined) {
        throw new Error("the fixture configuration lacks Dev or Prod");
    }

    const releaseConfiguration: ReleaseConfiguration = world.server.releaseConfiguration;
    const fingerprintBefore: string = releaseConfiguration.fingerprintOf(dev);
    const prodBefore: string = releaseConfiguration.fingerprintOf(prod);

    assert.match(fingerprintBefore, /^[0-9a-f]{64}$/);
    assert.equal(releaseConfiguration.fingerprintOf(dev), fingerprintBefore);
    assert.notEqual(prodBefore, fingerprintBefore);

    // a change to a target of Dev changes Dev's fingerprint, and Prod's only if Prod has the target too
    const target: Target | undefined = dev.targets[0];
    const targetFile: string | null = world.server.automationServer.targets.sources.fileOf(target?.id ?? "");

    if (targetFile === null) {
        throw new Error("Dev has no target that was read from a file");
    }

    await fs.appendFile(targetFile, " ");
    assert.notEqual(releaseConfiguration.fingerprintOf(dev), fingerprintBefore);

    // a change to the environment file changes it too, and putting it back puts the fingerprint back
    const devFile: string = world.server.environments.sources.fileOf(dev.id) ?? "";
    const text: string = await fs.readFile(devFile, "utf8");

    await fs.writeFile(targetFile, (await fs.readFile(targetFile, "utf8")).slice(0, -1));
    assert.equal(releaseConfiguration.fingerprintOf(dev), fingerprintBefore);
    await fs.writeFile(devFile, `${text} `);
    assert.notEqual(releaseConfiguration.fingerprintOf(dev), fingerprintBefore);
    await fs.writeFile(devFile, text);
    assert.equal(releaseConfiguration.fingerprintOf(dev), fingerprintBefore);

    // the project's files do not count
    await fs.appendFile(path.join(world.configDirectory, SCRIPT), "# unrelated\n");
    assert.equal(releaseConfiguration.fingerprintOf(dev), fingerprintBefore);
    console.log("PASS\n");
}

// =====================================================================================================================
async function aConfigurationThatCannotBeKeptRefusesTheRelease(world: World): Promise<void> {
    console.log("8. a file that is too big to keep refuses the release, naming the file, and records nothing");

    const bigPath: string = path.join(world.configDirectory, "projects/fixture-project/processes/steps/hello/big.bin");

    await fs.writeFile(bigPath, "x".repeat(1024 * 1024 + 1));
    await assert.rejects(
        release(world, "r5"),
        /cannot be kept with a release: .*big\.bin is 1048577 bytes/,
    );
    await fs.rm(bigPath);
    assert.equal(
        await ReleaseRecord.findByProjectAndVersion(
            world.server.entityManager.fork(),
            fixtureIdsModule.FIXTURE_PROJECT_ID,
            "r5",
        ),
        null,
    );
    console.log("PASS\n");
}

// the whole run of the package's behaviors is one test until its scenarios are split
// into tests of their own
test("all scenarios", async () => {
    await runScenarios();
});

import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { ConfigRepositorySync } from "@quantgebra/workdog-runtime/git/config-repository-sync.js";
import type { ConfigRepositoryRecord } from "@quantgebra/workdog-runtime/records/config-repository-record.js";
import { ConfigDirectory } from "@quantgebra/yarddog-config/deploy/config/ConfigDirectory.ts";
import type { ConfigFileKind } from "@quantgebra/yarddog-config/deploy/config/ConfigDirectory.ts";
import type { ConfigurationReport } from "@quantgebra/yarddog-config/deploy/config/Configuration.ts";
import { ConfigRepositories } from "@quantgebra/yarddog-config/deploy/config/ConfigRepositories.ts";
import { Actor } from "@quantgebra/yarddog-runtime/authorization/Actor.ts";
import { ConfigRepositoryError } from "@quantgebra/yarddog-server/configuration/ConfigRepositoryError.ts";
import * as configRepositoryChangesModule from "@quantgebra/yarddog-server/tests/support/ConfigRepositoryChanges.ts";
import type { ConfigRepositoryInput } from "@quantgebra/yarddog-server/configuration/ConfigRepositoryService.ts";
import type { EntityManager } from "@mikro-orm/core";
import { DeployServer } from "@quantgebra/yarddog-server/DeployServer.ts";
import { DeployServerConfig } from "@quantgebra/yarddog-server/DeployServerConfig.ts";
import { Grant } from "@quantgebra/yarddog-runtime/authorization/Grant.ts";
import * as pathsModule from "@quantgebra/yarddog-config/tests/support/Paths.ts";

const ADMIN: Actor = new Actor("a1", "root", "Root", "local", ["administrators"], [new Grant("admin", null)]);

// =====================================================================================================================
// where the scenarios keep the folders that they use as config repositories, and a server that has none yet
type World = {
    root: string;
    server: DeployServer;
    base: string;
    projects: string;
};

// =====================================================================================================================
async function runScenarios(): Promise<void> {
    const root: string = await fs.mkdtemp(path.join(os.tmpdir(), "config-repository-test-"));
    const server: DeployServer = await DeployServer.create(new DeployServerConfig(
        pathsModule.PLUGINS_DIRECTORY,
        new ConfigRepositories([]),
        ":memory:",
    ));

    try {
        const world: World = await prepare(root, server);

        await aListThatIsWrittenByHandIsImportedOnlyByAServerThatHasNone();
        await aConfigRepositoryIsAddedWhenTheConfigurationWithItIsValid(world);
        await aChangeThatWouldMakeTheConfigurationInvalidIsRefusedAndChangesNothing(world);
        await aConfigRepositoryIsRenamedMovedAndReadAgain(world);
        await aConfigurationCanComeFromAPathInsideARepository(world);
    }
    finally {
        await server.close();
        await fs.rm(root, {
            recursive: true,
            force: true,
        });
    }

    console.log("All config repository service scenarios passed.");
}

// =====================================================================================================================
// splits the fixture configuration in two folders, one with what the projects use (targets, environments, pipelines,
// package repositories, processes) and one with the projects, which cannot be read without the first
async function prepare(root: string, server: DeployServer): Promise<World> {
    const fixture: string = path.join(pathsModule.FIXTURES_DIRECTORY, "config");
    const base: string = path.join(root, "base");
    const projects: string = path.join(root, "projects");

    await fs.mkdir(base);
    await fs.mkdir(projects);

    for (const folder of ["targets", "environments", "pipelines", "package-repositories", "processes"]) {
        await fs.cp(path.join(fixture, folder), path.join(base, folder), { recursive: true });
    }

    await fs.cp(path.join(fixture, "projects"), path.join(projects, "projects"), { recursive: true });

    return {
        root,
        server,
        base,
        projects,
    };
}

// =====================================================================================================================
// the name of the config repository that the first project is defined in
function repositoryOfTheProject(server: DeployServer): string | undefined {
    const project: string = server.projects.all()[0]?.id ?? "";

    return server.originOf(server.projects.sources.fileOf(project))?.repositoryName;
}

// =====================================================================================================================
async function rejectionOf(promise: Promise<unknown>): Promise<ConfigRepositoryError | null> {
    let result: ConfigRepositoryError | null = null;

    try {
        await promise;
    }
    catch (error) {
        result = error instanceof ConfigRepositoryError ? error : null;
    }

    return result;
}

// =====================================================================================================================
async function aListThatIsWrittenByHandIsImportedOnlyByAServerThatHasNone(): Promise<void> {
    console.log("1. a list written by hand is imported by a server that has no config repositories, and only then");

    const server: DeployServer = await DeployServer.create(new DeployServerConfig(
        pathsModule.PLUGINS_DIRECTORY,
        ConfigRepositories.fromDirectory(path.join(pathsModule.FIXTURES_DIRECTORY, "config")),
        ":memory:",
    ));

    try {
        const records: ConfigRepositoryRecord[] = await configRepositoryChangesModule.list(server);

        assert.deepEqual(records.map((record) => [record.name, record.type]), [["config", "directory"]]);
        assert.equal(records[0]?.createdBy, "import");
        assert.deepEqual(server.projects.all().map((project) => project.name), ["Fixture Project"]);

        // a server that has config repositories is not changed by the list
        const otherConfigRepositories: ConfigRepositories = ConfigRepositories.fromDirectory(
            path.join(pathsModule.FIXTURES_DIRECTORY, "config-unknown-target"),
        );

        const configRepositorySync: ConfigRepositorySync<ConfigFileKind, ConfigurationReport> =
            new ConfigRepositorySync<ConfigFileKind, ConfigurationReport>(
                server.liveConfiguration,
                null,
                ConfigDirectory.KINDS,
            );
        const importedCount: number = await server.entityManager.transactional(
            (entityManager: EntityManager) =>
                configRepositorySync.importFrom(entityManager, otherConfigRepositories.toWorkDogRepositories()),
        );

        assert.equal(importedCount, 0);
        assert.equal((await configRepositoryChangesModule.list(server)).length, 1);
    }
    finally {
        await server.close();
    }

    console.log("PASS\n");
}

// =====================================================================================================================
async function aConfigRepositoryIsAddedWhenTheConfigurationWithItIsValid(world: World): Promise<void> {
    console.log("2. a config repository is added when the configuration with it is valid, and is then in use");

    const generation: number = world.server.liveConfiguration.generation;

    // the files that projects use are valid alone: projects are what needs them
    const base: ConfigRepositoryRecord = await configRepositoryChangesModule.add(world.server, ADMIN, {
        name: " base ",
        type: "directory",
        location: world.base,
    });

    assert.equal(base.name, "base");
    assert.equal(base.syncState, "ok");
    assert.equal(base.createdBy, "a1");
    assert.equal(world.server.liveConfiguration.generation, generation + 1);
    assert.deepEqual(
        world.server.automationServer.targets.all().map((target) => target.name),
        ["db-1", "web-1", "win-1"],
    );
    assert.deepEqual(world.server.projects.all(), []);

    // the projects are valid with them, and appear, with the folder of each thing that the page of config shows
    await configRepositoryChangesModule.add(world.server, ADMIN, {
        name: "projects",
        type: "directory",
        location: world.projects,
    });
    assert.deepEqual(world.server.projects.all().map((project) => project.name), ["Fixture Project"]);
    assert.equal(repositoryOfTheProject(world.server), "projects");
    console.log("PASS\n");
}

// =====================================================================================================================
async function aChangeThatWouldMakeTheConfigurationInvalidIsRefusedAndChangesNothing(world: World): Promise<void> {
    console.log("3. a change that makes the configuration invalid is refused, with the problems, and changes nothing");

    const generation: number = world.server.liveConfiguration.generation;

    // removing what the projects use would leave projects that cannot be read
    const records: ConfigRepositoryRecord[] = await configRepositoryChangesModule.list(world.server);
    const base: ConfigRepositoryRecord | undefined = records.find((record) => record.name === "base");
    const refusal: ConfigRepositoryError | null = await rejectionOf(
        configRepositoryChangesModule.remove(world.server, ADMIN, base?.id ?? ""),
    );

    assert.equal(refusal?.reason, "refused");
    assert.match(refusal?.message ?? "", /Removing "base" would make a configuration that is not valid/);
    assert.ok((refusal?.problems.length ?? 0) > 0);
    assert.equal(world.server.liveConfiguration.generation, generation);
    assert.equal((await configRepositoryChangesModule.list(world.server)).length, 2);
    assert.deepEqual(world.server.projects.all().map((project) => project.name), ["Fixture Project"]);

    // the same file twice is a clash between config repositories, and so is a folder that is not a folder
    const twiceFolder: string = path.join(world.root, "twice");

    await fs.cp(world.base, twiceFolder, { recursive: true });
    const attempt: (name: string, location: string) => Promise<string | undefined> = async (name, location) => {
        const input: ConfigRepositoryInput = {
            name,
            type: "directory",
            location,
        };

        return (await rejectionOf(configRepositoryChangesModule.add(world.server, ADMIN, input)))?.reason;
    };

    assert.equal(await attempt("twice", twiceFolder), "refused");
    assert.equal(await attempt("nope", path.join(world.root, "nope")), "invalid_request");
    assert.equal(await attempt("base", world.base), "conflict");
    assert.equal(await attempt("Bad Name!", world.base), "invalid_request");
    assert.equal((await configRepositoryChangesModule.list(world.server)).length, 2);
    console.log("PASS\n");
}

// =====================================================================================================================
async function aConfigRepositoryIsRenamedMovedAndReadAgain(world: World): Promise<void> {
    console.log("4. a config repository is renamed, moved and read again, and a broken file keeps the old in use");

    const records: ConfigRepositoryRecord[] = await configRepositoryChangesModule.list(world.server);
    const projects: ConfigRepositoryRecord | undefined = records.find((record) => record.name === "projects");
    const movedFolder: string = path.join(world.root, "projects-moved");

    await fs.cp(world.projects, movedFolder, { recursive: true });

    const updatedConfigRepository: ConfigRepositoryRecord = await configRepositoryChangesModule.update(
        world.server,
        ADMIN,
        projects?.id ?? "",
        {
            name: "team-projects",
            type: "directory",
            location: movedFolder,
        },
    );

    assert.deepEqual([updatedConfigRepository.name, updatedConfigRepository.location], ["team-projects", movedFolder]);
    assert.equal(repositoryOfTheProject(world.server), "team-projects");

    // a file that breaks the configuration is only noticed when the repository is read again, which leaves what is in
    // use
    const projectFile: string = path.join(movedFolder, "projects", "fixture-project", "fixture-project.project.json");
    const text: string = await fs.readFile(projectFile, "utf8");

    await fs.writeFile(projectFile, text.replace('"pipeline": "standard"', '"pipeline": "no-such-pipeline"'));

    const failedConfigurationReport: ConfigurationReport = await configRepositoryChangesModule.sync(
        world.server,
        ADMIN,
        updatedConfigRepository.id,
    );
    const record: ConfigRepositoryRecord = await configRepositoryChangesModule.get(
        world.server,
        updatedConfigRepository.id,
    );

    assert.ok(failedConfigurationReport.problems.length > 0);
    assert.equal(record.syncState, "failed");
    assert.match(record.syncMessage, /no-such-pipeline/);
    assert.deepEqual(world.server.projects.all().map((project) => project.name), ["Fixture Project"]);
    assert.ok(world.server.liveConfiguration.problems.length > 0);

    // put right, it is read again and is fine
    await fs.writeFile(projectFile, text);

    const fixedConfigurationReport: ConfigurationReport = await configRepositoryChangesModule.sync(
        world.server,
        ADMIN,
        updatedConfigRepository.id,
    );

    assert.deepEqual(fixedConfigurationReport.problems, []);
    assert.equal((await configRepositoryChangesModule.get(world.server, updatedConfigRepository.id)).syncState, "ok");
    assert.deepEqual(world.server.liveConfiguration.problems, []);

    // and a config repository that nothing depends on is removed
    await configRepositoryChangesModule.remove(world.server, ADMIN, updatedConfigRepository.id);
    assert.deepEqual(world.server.projects.all(), []);
    assert.deepEqual((await configRepositoryChangesModule.list(world.server)).map((item) => item.name), ["base"]);
    console.log("PASS\n");
}

// =====================================================================================================================
// reads only the selected path of a directory repository, keeping documentation and unrelated JSON outside it
async function aConfigurationCanComeFromAPathInsideARepository(world: World): Promise<void> {
    console.log("5. a configuration can come from a relative path inside a directory repository");

    const location: string = path.join(world.root, "nested-repository");
    const configurationRoot: string = path.join(location, "resources");

    await fs.mkdir(path.join(configurationRoot, "targets"), { recursive: true });
    await fs.writeFile(path.join(location, "README.md"), "Documentation outside the configuration.");
    await fs.writeFile(path.join(location, "notes.example.json"), "{}");
    await fs.writeFile(
        path.join(configurationRoot, "targets", "nested.target.json"),
        JSON.stringify({
            id: "a0000000-0000-4000-8000-0000000000ff",
            name: "nested-target",
            type: "ssh",
            instance: {
                user: "deploy",
                host: "nested.example",
            },
            workDirectory: "yarddog-work/nested-target",
        }),
    );

    const nested: ConfigRepositoryRecord = await configRepositoryChangesModule.add(world.server, ADMIN, {
        name: "nested",
        type: "directory",
        location,
        path: "resources",
    });

    assert.equal(nested.path, "resources");
    assert.equal(world.server.automationServer.targets.hasByName("nested-target"), true);
    const originPath: string | undefined = world.server.liveConfiguration.origins.find(
        (origin) => origin.repository === "nested",
    )?.path;

    assert.equal(originPath, "resources");

    for (const [index, invalidPath] of ["/etc", "../outside", "nested/../../outside", "C:\\outside"].entries()) {
        const refusal: ConfigRepositoryError | null = await rejectionOf(
            configRepositoryChangesModule.add(
                world.server,
                ADMIN,
                {
                    name: `invalid-path-${index}`,
                    type: "directory",
                    location,
                    path: invalidPath,
                },
            ),
        );

        assert.equal(refusal?.reason, "invalid_request");
        assert.match(refusal?.message ?? "", /must be relative and stay inside/);
    }

    const missing: ConfigRepositoryError | null = await rejectionOf(
        configRepositoryChangesModule.add(
            world.server,
            ADMIN,
            {
                name: "missing-path",
                type: "directory",
                location,
                path: "missing",
            },
        ),
    );

    assert.equal(missing?.reason, "invalid_request");
    assert.match(missing?.message ?? "", /nested-repository\/missing is not a folder/);
    console.log("PASS\n");
}

// the whole run of the package's behaviors is one test until its scenarios are split
// into tests of their own
test("all scenarios", async () => {
    await runScenarios();
});

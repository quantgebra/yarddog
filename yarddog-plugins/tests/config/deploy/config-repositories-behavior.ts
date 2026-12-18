import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { ConfigRepositories } from "@quantgebra/yarddog-config/deploy/config/ConfigRepositories.ts";
import type { ConfigSource } from "@quantgebra/yarddog-config/deploy/config/ConfigRepositories.ts";
import { Configuration } from "@quantgebra/yarddog-config/deploy/config/Configuration.ts";
import * as fixtureIdsModule from "@quantgebra/yarddog-config/tests/support/FixtureIds.ts";
import * as pathsModule from "@quantgebra/yarddog-config/tests/support/Paths.ts";

// =====================================================================================================================
type RepositoryEntry = {
    name: string;
    type: string;
    path: string;
};

// =====================================================================================================================
async function runScenarios(): Promise<void> {
    const root: string = await fs.mkdtemp(path.join(os.tmpdir(), "config-repositories-test-"));

    try {
        await listFileIsReadWithPathsRelativeToIt(root);
        await badListsAreRefusedNamingTheFile(root);
        await aPathIsAListFileOrAFolder(root);
        await repositoriesTogetherAreOneConfiguration(root);
        await thingsDefinedInTwoRepositoriesAreRefused(root);
        await missingFolderIsRefusedNamingTheRepository(root);
    }
    finally {
        await fs.rm(root, { recursive: true, force: true });
    }

    console.log("All config repositories scenarios passed.");
}

// =====================================================================================================================
// writes a list of config repositories and returns the path of the file
async function writeList(folder: string, repositories: RepositoryEntry[]): Promise<string> {
    const result: string = path.join(folder, "config-repositories.json");

    await fs.mkdir(folder, { recursive: true });
    await fs.writeFile(result, JSON.stringify({ repositories }));

    return result;
}

// =====================================================================================================================
// splits the fixture configuration in two config repositories: the projects of the teams in one, and what they share
// (the targets, environments, pipelines, package repositories and the processes of no project) in the other
async function splitFixtureConfiguration(folder: string): Promise<string> {
    const sharedFolder: string = path.join(folder, "shared");
    const team: string = path.join(folder, "team");

    await fs.cp(pathsModule.CONFIG_FIXTURES_DIRECTORY, sharedFolder, { recursive: true });
    await fs.mkdir(team, { recursive: true });
    await fs.rename(path.join(sharedFolder, "projects"), path.join(team, "projects"));

    return writeList(
        folder,
        [
            {
                name: "shared",
                type: "directory",
                path: "shared",
            },
            {
                name: "team",
                type: "directory",
                path: "team",
            },
        ],
    );
}

// =====================================================================================================================
async function listFileIsReadWithPathsRelativeToIt(root: string): Promise<void> {
    console.log("1. a list of config repositories is read in order, with relative paths starting at the list");

    const folder: string = path.join(root, "list");
    const file: string = await writeList(
        folder,
        [
            {
                name: "second",
                type: "directory",
                path: "../elsewhere",
            },
            {
                name: "first",
                type: "directory",
                path: "here",
            },
        ],
    );
    const repositories: ConfigRepositories = ConfigRepositories.fromFile(file);

    assert.deepEqual(
        repositories.all().map((repository) => [repository.name, repository.type, repository.root]),
        [
            ["second", "directory", path.join(root, "elsewhere")],
            ["first", "directory", path.join(folder, "here")],
        ],
    );

    const insideConfigSource: ConfigSource | null = repositories.locate(
        path.join(folder, "here", "targets", "web-1.target.json"),
    );

    assert.deepEqual(insideConfigSource, {
        repositoryName: "first",
        file: "targets/web-1.target.json",
    });
    assert.equal(repositories.locate(path.join(root, "nowhere", "x.target.json")), null);
    assert.equal(repositories.locate(path.join(folder, "here")), null);
    console.log("PASS\n");
}

// =====================================================================================================================
async function badListsAreRefusedNamingTheFile(root: string): Promise<void> {
    console.log("2. a list that is not valid, is empty, or names a repository twice is refused, naming the file");

    const folder: string = path.join(root, "bad");
    const twiceListPath: string = await writeList(
        folder,
        [
            {
                name: "same",
                type: "directory",
                path: "a",
            },
            {
                name: "same",
                type: "directory",
                path: "b",
            },
        ],
    );
    const emptyList: string = await writeList(path.join(root, "empty"), []);
    const git: string = await writeList(
        path.join(root, "git"),
        [
            {
                name: "remote",
                type: "git",
                path: "x",
            },
        ],
    );

    assert.throws(
        () => ConfigRepositories.fromFile(twiceListPath),
        /config-repositories\.json: the config repository "same" is listed twice\./,
    );
    assert.throws(
        () => ConfigRepositories.fromFile(emptyList),
        /config-repositories\.json: Invalid list of config repositories: repositories/,
    );
    assert.throws(() => ConfigRepositories.fromFile(git), /Invalid list of config repositories: repositories\.0\.type/);
    assert.throws(() => ConfigRepositories.fromFile(path.join(folder, "missing.json")), /missing\.json/);
    console.log("PASS\n");
}

// =====================================================================================================================
async function aPathIsAListFileOrAFolder(root: string): Promise<void> {
    console.log("3. a path is a list file, or a folder, which is one config repository named after the folder");

    const folder: string = path.join(root, "one-folder");
    const file: string = await writeList(
        path.join(root, "a-list"),
        [
            {
                name: "listed",
                type: "directory",
                path: ".",
            },
        ],
    );

    await fs.mkdir(folder, { recursive: true });
    assert.deepEqual(ConfigRepositories.fromPath(folder).all().map((repository) => repository.name), ["one-folder"]);
    assert.deepEqual(ConfigRepositories.fromPath(file).all().map((repository) => repository.name), ["listed"]);
    console.log("PASS\n");
}

// =====================================================================================================================
async function repositoriesTogetherAreOneConfiguration(root: string): Promise<void> {
    console.log("4. the repositories together are one configuration, and each thing knows the repository it is from");

    const list: string = await splitFixtureConfiguration(path.join(root, "split"));
    const repositories: ConfigRepositories = ConfigRepositories.fromFile(list);
    const configuration: Configuration<unknown> = await Configuration.load<unknown>(
        pathsModule.PLUGINS_DIRECTORY,
        repositories,
    );
    const locate: (file: string | null) => ConfigSource | null = (file: string | null) => {
        let result: ConfigSource | null = null;

        if (file !== null) {
            result = repositories.locate(file);
        }

        return result;
    };

    // the project is in the team's repository, and names an environment, a pipeline and a package repository that are
    // in the shared one
    assert.equal(configuration.projects.all().length, 1);
    assert.equal(configuration.environments.all().length, 3);
    assert.deepEqual(locate(configuration.projects.sources.fileOf(fixtureIdsModule.FIXTURE_PROJECT_ID)), {
        repositoryName: "team",
        file: "projects/fixture-project/fixture-project.project.json",
    });
    assert.deepEqual(locate(configuration.environments.sources.fileOf(fixtureIdsModule.DEV_ENVIRONMENT_ID)), {
        repositoryName: "shared",
        file: "environments/dev.environment.json",
    });
    assert.equal(configuration.projects.sources.fileOf("not-an-id"), null);

    // each project and environment knows the config repository that it was read from, which is what grants for a
    // config repository are looked up by
    assert.equal(configuration.projects.get(fixtureIdsModule.FIXTURE_PROJECT_ID).repositoryId, "team");
    assert.equal(configuration.environments.getById(fixtureIdsModule.DEV_ENVIRONMENT_ID).repositoryId, "shared");
    console.log("PASS\n");
}

// =====================================================================================================================
async function thingsDefinedInTwoRepositoriesAreRefused(root: string): Promise<void> {
    console.log("5. a thing that two repositories both define is refused, naming both files");

    const folder: string = path.join(root, "clash");
    const list: string = await splitFixtureConfiguration(folder);

    await fs.cp(
        path.join(folder, "shared", "environments", "dev.environment.json"),
        path.join(folder, "team", "dev-again.environment.json"),
    );
    await assert.rejects(
        Configuration.load<unknown>(pathsModule.PLUGINS_DIRECTORY, ConfigRepositories.fromFile(list)),
        new RegExp(
            "Environment id e0000000-0000-4000-8000-000000000001 is used by both "
            + ".*shared.*dev\\.environment\\.json and .*team.*dev-again\\.environment\\.json",
        ),
    );
    console.log("PASS\n");
}

// =====================================================================================================================
async function missingFolderIsRefusedNamingTheRepository(root: string): Promise<void> {
    console.log("6. a repository whose folder is missing is refused, naming the repository");

    const list: string = await writeList(
        path.join(root, "missing-folder"),
        [
            {
                name: "gone",
                type: "directory",
                path: "not-there",
            },
        ],
    );

    await assert.rejects(
        ConfigRepositories.fromFile(list).scan(),
        /Config repository "gone": Directory not found: .*not-there/,
    );
    console.log("PASS\n");
}

// the whole run of the package's behaviors is one test until its scenarios are split
// into tests of their own
test("all scenarios", async () => {
    await runScenarios();
});

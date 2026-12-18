import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { PackageRepository } from "@quantgebra/yarddog-config/deploy/config/PackageRepository.ts";
import {
    DirectoryPackageRepository,
} from "@quantgebra/yarddog-plugins/quantgebra/package-repository/directory/DirectoryPackageRepository.ts";
import {
    DirectoryPackageRepositoryPlugin,
} from "@quantgebra/yarddog-plugins/quantgebra/package-repository/directory/DirectoryPackageRepositoryPlugin.ts";

// =====================================================================================================================
async function runScenarios(): Promise<void> {
    configurationNamesAnAbsoluteFolder();
    await versionsAreTheFoldersOfThePackage();
    await versionFolderIsFoundOrNamedAsMissing();
    await repositoryIsCheckedByReadingItsFolder();

    console.log("All directory package repository scenarios passed.");
}

// =====================================================================================================================
// runs the action with a repository folder of its own, removed afterwards
async function withRepositoryFolder(action: (directory: string) => Promise<void>): Promise<void> {
    const directory: string = await fs.mkdtemp(path.join(os.tmpdir(), "directory-repository-test-"));

    try {
        await action(directory);
    }
    finally {
        await fs.rm(directory, {
            recursive: true,
            force: true,
        });
    }
}

// =====================================================================================================================
function configurationNamesAnAbsoluteFolder(): void {
    console.log("1. a directory repository names the absolute path of its folder, and logs in to nothing");

    const plugin: DirectoryPackageRepositoryPlugin = new DirectoryPackageRepositoryPlugin();
    const file = (instance: Record<string, unknown>): PackageRepository => plugin.createFromJson({
        id: "d0000000-0000-4000-8000-000000000002",
        name: "local-packages",
        plugin: "quantgebra.package-repository.directory.DirectoryPackageRepositoryPlugin",
        instance,
    });

    const repository: PackageRepository = file({ path: "/srv/packages/./app/.." });

    assert.ok(repository instanceof DirectoryPackageRepository);
    assert.equal(repository.directory, "/srv/packages");
    assert.equal(repository.credentialName(), null);

    assert.throws(() => file({ path: "packages" }), /path: an absolute path/);
    assert.throws(() => file({}), /path: /);
    assert.throws(
        () => file({
            path: "/srv/packages",
            credential: "x",
        }),
        /credential/,
    );
    console.log("PASS\n");
}

// =====================================================================================================================
async function versionsAreTheFoldersOfThePackage(): Promise<void> {
    console.log("2. the versions of a package are its folders, with numbers compared as numbers; files are not");

    await withRepositoryFolder(async (directory) => {
        const repository: DirectoryPackageRepository = new DirectoryPackageRepository("id", "local", directory);
        const packageDirectory: string = path.join(directory, "packrat-server");

        for (const version of ["0.10.0", "0.9.0", "0.1.0-202611261530", "0.1.0-202611261205", ".partial"]) {
            await fs.mkdir(path.join(packageDirectory, version), { recursive: true });
        }
        await fs.writeFile(path.join(packageDirectory, "notes.txt"), "not a version");

        assert.deepEqual(await repository.packageVersions("packrat-server"), [
            "0.1.0-202611261205",
            "0.1.0-202611261530",
            "0.9.0",
            "0.10.0",
        ]);
        assert.equal(await repository.getLatestPackageVersion("packrat-server"), "0.10.0");

        // a package that nothing was put in for yet has no versions
        assert.deepEqual(await repository.packageVersions("other"), []);
        await assert.rejects(repository.getLatestPackageVersion("other"), /Package other has no versions/);

        // a package name is one folder name, so it never leads out of the repository's folder
        for (const name of ["", "..", "../etc", "a/b", "a\\b", ".hidden"]) {
            await assert.rejects(repository.packageVersions(name), /is not a package name that a folder can have/);
        }
    });
    console.log("PASS\n");
}

// =====================================================================================================================
async function versionFolderIsFoundOrNamedAsMissing(): Promise<void> {
    console.log("3. the folder of a version is found, and one that is not there is an error that names it");

    await withRepositoryFolder(async (directory) => {
        const repository: DirectoryPackageRepository = new DirectoryPackageRepository("id", "local", directory);
        const versionDirectory: string = path.join(directory, "app", "1.0");

        await fs.mkdir(versionDirectory, { recursive: true });
        await fs.writeFile(path.join(directory, "app", "2.0"), "a file, not a version");

        assert.equal(repository.versionDirectory("app", "1.0"), versionDirectory);
        assert.throws(() => repository.versionDirectory("app", "2.0"), /local has no version 2\.0 of app/);
        assert.throws(() => repository.versionDirectory("app", "3.0"), /local has no version 3\.0 of app/);
        assert.throws(() => repository.versionDirectory("app", ".."), /is not a package version that a folder/);
    });
    console.log("PASS\n");
}

// =====================================================================================================================
async function repositoryIsCheckedByReadingItsFolder(): Promise<void> {
    console.log("4. a repository can be used when its folder is there and can be read");

    await withRepositoryFolder(async (directory) => {
        const file: string = path.join(directory, "a-file");

        await fs.writeFile(file, "");

        await new DirectoryPackageRepository("id", "local", directory).check();
        await assert.rejects(
            new DirectoryPackageRepository("id", "local", path.join(directory, "gone")).check(),
            /The folder .*gone of package repository local cannot be read/,
        );
        await assert.rejects(
            new DirectoryPackageRepository("id", "local", file).check(),
            /a-file, the folder of package repository local, is not a folder/,
        );
    });
    console.log("PASS\n");
}

// the whole run of the package's behaviors is one test until its scenarios are split
// into tests of their own
test("all scenarios", async () => {
    await runScenarios();
});

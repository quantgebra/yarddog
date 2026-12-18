import { afterAll, beforeAll, test } from "vitest";
import * as assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { ConfigRepositories } from "@quantgebra/yarddog-config/deploy/config/ConfigRepositories.ts";
import { ConfigSnapshot } from "@quantgebra/yarddog-config/deploy/config/ConfigSnapshot.ts";

let root: string = "";

beforeAll(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "config-snapshot-test-"));
});

afterAll(async () => {
    if (root !== "") {
        await fs.rm(root, {
            recursive: true,
            force: true,
        });
    }
});

test(
    "files are named by their config repository and hashed by content",
    () => filesAreNamedByTheirConfigRepositoryAndHashedByContent(root),
);
test(
    "the hash changes with any path or content but not with order",
    () => theHashChangesWithAnyPathOrContentAndNotWithTheOrder(root),
);
test("a folder contains everything inside it without git or links", () => aFolderIsEverythingInsideItWithoutGitOrLinks(root));
test("files that are too big or missing are refused", () => filesThatAreTooBigOrMissingAreRefused(root));

// =====================================================================================================================
async function write(root: string, relativePath: string, content: string): Promise<string> {
    const result: string = path.join(root, relativePath);

    await fs.mkdir(path.dirname(result), { recursive: true });
    await fs.writeFile(result, content);

    return result;
}

// =====================================================================================================================
async function filesAreNamedByTheirConfigRepositoryAndHashedByContent(root: string): Promise<void> {
    const repository: string = path.join(root, "one", "config");
    const insidePath: string = await write(repository, "projects/a.project.json", "{}");
    const outsidePath: string = await write(root, "elsewhere/step.sh", "echo hi\n");
    const repositories: ConfigRepositories = ConfigRepositories.fromDirectory(repository);
    const snapshot: ConfigSnapshot = ConfigSnapshot.collect([outsidePath, insidePath], repositories);

    assert.deepEqual(
        snapshot.files.map((file) => file.path),
        ["@external/" + outsidePath.split(path.sep).join("/").replace(
            /^\/+/,
            "",
        ), "config/projects/a.project.json"].sort(),
    );
    assert.equal(snapshot.files[0]?.sha256.length, 64);
    assert.equal(snapshot.hash.length, 64);
    assert.equal(snapshot.files.find((file) => file.path.endsWith("step.sh"))?.size, 8);
}

// =====================================================================================================================
async function theHashChangesWithAnyPathOrContentAndNotWithTheOrder(root: string): Promise<void> {
    const repository: string = path.join(root, "two", "config");
    const firstPath: string = await write(repository, "a.txt", "one");
    const secondPath: string = await write(repository, "b.txt", "two");
    const repositories: ConfigRepositories = ConfigRepositories.fromDirectory(repository);
    const base: string = ConfigSnapshot.collect([firstPath, secondPath], repositories).hash;

    // the same files in another order, and the same file given twice
    assert.equal(ConfigSnapshot.collect([secondPath, firstPath, firstPath], repositories).hash, base);

    // the same files in a folder of the same name somewhere else
    const movedFolder: string = path.join(root, "elsewhere", "config");

    await write(movedFolder, "a.txt", "one");
    await write(movedFolder, "b.txt", "two");
    assert.equal(
        ConfigSnapshot.collect(
            [path.join(movedFolder, "a.txt"), path.join(movedFolder, "b.txt")],
            ConfigRepositories.fromDirectory(movedFolder),
        ).hash,
        base,
    );

    // one byte of content, a file less, and the same content under another name all give another hash
    await fs.writeFile(secondPath, "twO");
    assert.notEqual(ConfigSnapshot.collect([firstPath, secondPath], repositories).hash, base);
    await fs.writeFile(secondPath, "two");
    assert.equal(ConfigSnapshot.collect([firstPath, secondPath], repositories).hash, base);
    assert.notEqual(ConfigSnapshot.collect([firstPath], repositories).hash, base);

    const renamedPath: string = await write(repository, "c.txt", "two");

    assert.notEqual(ConfigSnapshot.collect([firstPath, renamedPath], repositories).hash, base);
}

// =====================================================================================================================
async function aFolderIsEverythingInsideItWithoutGitOrLinks(root: string): Promise<void> {
    const repository: string = path.join(root, "three", "config");

    await write(repository, "steps/x/step.sh", "run");
    await write(repository, "steps/x/data/query.sql", "select 1");
    await write(repository, "steps/x/.git/HEAD", "ref");
    await fs.symlink(path.join(repository, "steps/x/step.sh"), path.join(repository, "steps/x/link.sh"));

    const snapshot: ConfigSnapshot = ConfigSnapshot.collect(
        [path.join(repository, "steps/x")],
        ConfigRepositories.fromDirectory(repository),
    );

    assert.deepEqual(
        snapshot.files.map((file) => file.path),
        ["config/steps/x/data/query.sql", "config/steps/x/step.sh"],
    );
}

// =====================================================================================================================
async function filesThatAreTooBigOrMissingAreRefused(root: string): Promise<void> {
    const repository: string = path.join(root, "four", "config");
    const repositories: ConfigRepositories = ConfigRepositories.fromDirectory(repository);
    const bigPath: string = await write(repository, "big.bin", "x".repeat(1024 * 1024 + 1));

    assert.throws(() => ConfigSnapshot.collect([path.join(repository, "nope")], repositories), /ENOENT/);
    assert.throws(() => ConfigSnapshot.collect([bigPath], repositories), /a file of a release is at most 1048576/);

    for (let index: number = 0; index < 9; index++) {
        await write(repository, `many/${index}.txt`, "y".repeat(1024 * 1024));
    }

    assert.throws(
        () => ConfigSnapshot.collect([path.join(repository, "many")], repositories),
        /at most 8388608 are kept/,
    );
}

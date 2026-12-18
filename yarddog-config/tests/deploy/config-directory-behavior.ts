import { afterAll, beforeAll, test } from "vitest";
import * as assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { ConfigDirectory, ConfigFiles } from "@quantgebra/yarddog-config/deploy/config/ConfigDirectory.ts";

let root: string = "";

beforeAll(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "config-directory-test-"));
});

afterAll(async () => {
    if (root !== "") {
        await fs.rm(root, {
            recursive: true,
            force: true,
        });
    }
});

test("a file's kind is told by its name wherever it is", () => kindOfAFileIsToldByItsNameWhereverItIs(root));
test(
    "folders and files that are not configuration are left out",
    () => foldersAndFilesThatAreNotConfigurationAreLeftOut(root),
);
test("files of no known kind are reported", () => filesOfNoKnownKindAreReported(root));
test("a missing directory is an error", () => missingDirectoryIsAnError(root));

// =====================================================================================================================
async function writeFiles(directory: string, relativePaths: string[]): Promise<void> {
    for (const relativePath of relativePaths) {
        const file: string = path.join(directory, relativePath);

        await fs.mkdir(path.dirname(file), { recursive: true });
        await fs.writeFile(file, "{}");
    }
}

// =====================================================================================================================
async function kindOfAFileIsToldByItsNameWhereverItIs(root: string): Promise<void> {
    const directory: string = path.join(root, "by-name");

    await writeFiles(directory, [
        "web-1.target.json",
        "team/payments/payments.project.json",
        "team/payments/deploy.process.json",
        "team/payments/nested/restart.process.json",
        "shared/dev.environment.json",
        "shared/packrat.package-repository.json",
        "db.1.target.json",
    ]);

    const files: ConfigFiles = await new ConfigDirectory(directory).scan();
    const relativePathsOf: (kind: "target" | "process") => string[] =
        (kind) => files.files(kind).map((file) => path.relative(directory, file));

    assert.deepEqual(relativePathsOf("target"), ["db.1.target.json", "web-1.target.json"]);
    assert.deepEqual(relativePathsOf("process"), [
        path.join("team", "payments", "deploy.process.json"),
        path.join("team", "payments", "nested", "restart.process.json"),
    ]);
    assert.equal(files.files("project").length, 1);
    assert.equal(files.files("environment").length, 1);
    assert.equal(files.files("package-repository").length, 1);
    assert.equal(files.all().length, 7);
    assert.deepEqual(files.unrecognizedFiles, []);
}

// =====================================================================================================================
async function foldersAndFilesThatAreNotConfigurationAreLeftOut(root: string): Promise<void> {
    const directory: string = path.join(root, "left-out");

    await writeFiles(directory, [
        "web-1.target.json",
        ".git/hooks/odd.target.json",
        "node_modules/package/thing.target.json",
        "steps/hello/data.json",
        "package.json",
        "notes.txt",
        "README.md",
    ]);

    const files: ConfigFiles = await new ConfigDirectory(directory).scan();

    assert.deepEqual(files.all().map((file) => path.relative(directory, file)), ["web-1.target.json"]);
    assert.deepEqual(files.unrecognizedFiles, []);
}

// =====================================================================================================================
async function filesOfNoKnownKindAreReported(root: string): Promise<void> {
    const directory: string = path.join(root, "unrecognized");

    await writeFiles(directory, [
        "web-1.target.json",
        "team/web-2.targt.json",
        "team/build.config.json",
    ]);

    const files: ConfigFiles = await new ConfigDirectory(directory).scan();

    assert.deepEqual(
        files.unrecognizedFiles.map((item) => `${path.relative(directory, item.file)}: ${item.word}`),
        [`team${path.sep}build.config.json: config`, `team${path.sep}web-2.targt.json: targt`],
    );
    assert.equal(files.files("target").length, 1);
}

// =====================================================================================================================
async function missingDirectoryIsAnError(root: string): Promise<void> {
    await assert.rejects(
        new ConfigDirectory(path.join(root, "no-such-directory")).scan(),
        /Directory not found: .*no-such-directory/,
    );
}

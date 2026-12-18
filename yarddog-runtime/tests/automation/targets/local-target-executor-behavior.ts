import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { Command } from "@quantgebra/yarddog-config/automation/config/Command.ts";
import type { CommandUpload } from "@quantgebra/yarddog-config/automation/config/Command.ts";
import type { TargetJsonType } from "@quantgebra/yarddog-config/automation/config/Target.ts";
import { LocalTarget } from "@quantgebra/yarddog-config/automation/config/LocalTarget.ts";
import { LocalTargetExecutor } from "@quantgebra/yarddog-runtime/automation/targets/LocalTargetExecutor.ts";

// =====================================================================================================================
// what runs commands on a local target
const EXECUTOR: LocalTargetExecutor = new LocalTargetExecutor();

// =====================================================================================================================
async function runScenarios(): Promise<void> {
    await eachRunWorksInAFolderOfItsOwn();
    await relativeWorkDirectoryStartsWhereTheServerRuns();
    await runFolderMustBeOnePlainName();
    await uploadsAreCopiedIntoTheRunFolder();

    console.log("All local target executor scenarios passed.");
}

// =====================================================================================================================
function localTarget(workDirectory: string): LocalTarget {
    const json: TargetJsonType = {
        id: crypto.randomUUID(),
        name: "local-1",
        type: "local",
        workDirectory,
        tags: [],
    };

    return new LocalTarget(json);
}

// =====================================================================================================================
// the lines a shell command prints on a target when run in the given run folder
async function printed(
    target: LocalTarget,
    runDirectory: string,
    script: string,
): Promise<string[]> {
    const result: string[] = [];

    await EXECUTOR.run(
        target,
        new Command("bash", ["-c", script], {}),
        {
            runDirectory,
            output: {
                writeStdout: (chunk: string | Buffer) => {
                    result.push(...chunk.toString().split("\n").filter((line) => line.length > 0));
                },
                writeStderr: () => { },
                waitForWrites: async () => { },
            },
        },
    );

    return result;
}

// =====================================================================================================================
async function eachRunWorksInAFolderOfItsOwn(): Promise<void> {
    console.log("1. each run gets its own folder inside the work directory, and the command is told where they are");

    const root: string = await fs.mkdtemp(path.join(os.tmpdir(), "local-target-test-"));

    try {
        const work: string = await fs.realpath(root).then((real) => path.join(real, "work"));
        const target: LocalTarget = localTarget(work);
        const script: string = 'pwd; echo "$YARDDOG_WORK_DIR"; echo "$YARDDOG_TARGET_DIR"; touch made-here';

        // pwd may print a symlink-resolved form of the folder
        const firstLines: string[] = await printed(target, "deploy-1", script);
        const secondLines: string[] = await printed(target, "deploy-2", script);

        assert.deepEqual(firstLines, [path.join(work, "deploy-1"), path.join(work, "deploy-1"), work]);
        assert.deepEqual(secondLines, [path.join(work, "deploy-2"), path.join(work, "deploy-2"), work]);
        assert.deepEqual((await fs.readdir(work)).sort(), ["deploy-1", "deploy-2"]);
        assert.deepEqual(await fs.readdir(path.join(work, "deploy-1")), ["made-here"]);
        assert.deepEqual(await fs.readdir(path.join(work, "deploy-2")), ["made-here"]);
    }
    finally {
        await fs.rm(root, { recursive: true, force: true });
    }

    console.log("PASS\n");
}

// =====================================================================================================================
async function relativeWorkDirectoryStartsWhereTheServerRuns(): Promise<void> {
    console.log("2. a relative work directory is resolved from the folder the server runs in");

    const root: string = await fs.mkdtemp(path.join(os.tmpdir(), "local-target-test-"));
    const originalDirectory: string = process.cwd();

    try {
        process.chdir(root);

        const home: string = process.cwd();
        const configuredLocalTarget: LocalTarget = localTarget("relative/base");
        const configuredLines: string[] = await printed(configuredLocalTarget, "d", 'echo "$YARDDOG_TARGET_DIR"');

        assert.deepEqual(configuredLines, [path.join(home, "relative", "base")]);
    }
    finally {
        process.chdir(originalDirectory);
        await fs.rm(root, { recursive: true, force: true });
    }

    console.log("PASS\n");
}

// =====================================================================================================================
async function runFolderMustBeOnePlainName(): Promise<void> {
    console.log("3. a run folder that is empty, climbs out or holds a path is refused before anything runs");

    const root: string = await fs.mkdtemp(path.join(os.tmpdir(), "local-target-test-"));

    try {
        const target: LocalTarget = localTarget(path.join(root, "work"));

        for (const runDirectory of ["", ".", "..", "../escape", "a/b"]) {
            await assert.rejects(printed(target, runDirectory, "true"), /is not a folder name for a run/);
        }

        await assert.rejects(fs.stat(path.join(root, "work")), /ENOENT/);
    }
    finally {
        await fs.rm(root, { recursive: true, force: true });
    }

    console.log("PASS\n");
}

// =====================================================================================================================
async function uploadsAreCopiedIntoTheRunFolder(): Promise<void> {
    console.log("4. uploads are copied into the run's folder before the command starts, replacing what was there");

    const root: string = await fs.mkdtemp(path.join(os.tmpdir(), "local-target-test-"));

    try {
        const work: string = path.join(root, "work");
        const source: string = path.join(root, "packages", "app", "1.0");
        const target: LocalTarget = localTarget(work);
        const uploads: CommandUpload[] = [
            {
                source,
                destination: "local-artifact/app",
            },
            {
                source: path.join(source, "app.tgz"),
                destination: "copy.tgz",
            },
        ];
        const script: string = "cat local-artifact/app/app.tgz copy.tgz";
        const command: Command = new Command("bash", ["-c", script], {}, [], uploads);
        const lines: string[] = [];

        await fs.mkdir(source, { recursive: true });
        await fs.writeFile(path.join(source, "app.tgz"), "bytes of 1.0\n");

        // a file left from an earlier delivery is gone once the folder is delivered again
        await fs.mkdir(path.join(work, "d", "local-artifact", "app"), { recursive: true });
        await fs.writeFile(path.join(work, "d", "local-artifact", "app", "stale.txt"), "old");

        await EXECUTOR.run(
            target,
            command,
            {
                runDirectory: "d",
                output: {
                    writeStdout: (chunk: string | Buffer) => {
                        lines.push(...chunk.toString().split("\n").filter((line) => line.length > 0));
                    },
                    writeStderr: () => { },
                    waitForWrites: async () => { },
                },
            },
        );

        assert.deepEqual(lines, ["bytes of 1.0", "bytes of 1.0"]);
        assert.deepEqual(await fs.readdir(path.join(work, "d", "local-artifact", "app")), ["app.tgz"]);

        // the run has a copy, which a later change at the source does not reach
        await fs.writeFile(path.join(source, "app.tgz"), "changed\n");
        assert.equal(await fs.readFile(path.join(work, "d", "copy.tgz"), "utf8"), "bytes of 1.0\n");

        // an upload never goes anywhere but into the run's folder, and always comes from an absolute path
        for (const destination of ["", "/etc/passwd", "../escape", "a/../../b", "a//b", "./a", "a\\b"]) {
            const outsideCommandUpload: CommandUpload = {
                source,
                destination,
            };

            assert.throws(
                () => new Command("bash", [], {}, [], [outsideCommandUpload]),
                /must go to a path inside the run/,
            );
        }

        const fromRelative: CommandUpload = {
            source: "relative/app",
            destination: "app",
        };

        assert.throws(() => new Command("bash", [], {}, [], [fromRelative]), /must come from an absolute path/);
    }
    finally {
        await fs.rm(root, { recursive: true, force: true });
    }

    console.log("PASS\n");
}

// the whole run of the package's behaviors is one test until its scenarios are split
// into tests of their own
test("all scenarios", async () => {
    await runScenarios();
});

import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as childProcess from "node:child_process";
import type { ChildProcess } from "node:child_process";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import * as pathsModule from "@quantgebra/yarddog-config/tests/support/Paths.ts";

const repositoryRoot: string = pathsModule.REPOSITORY_ROOT;
const entryPoint: string = path.join(repositoryRoot, "yarddog-server", "src", "Main.ts");

// =====================================================================================================================
// what a program process did: everything it printed, and how it ended
type ProgramRun = {
    output: string;
    exitCode: number | null;
};

// =====================================================================================================================
// the output of a program process while it runs, and the promise of how it ended
type CollectedOutput = {
    output: () => string;
    endedRun: Promise<ProgramRun>;
};

// =====================================================================================================================
async function runScenarios(): Promise<void> {
    const root: string = await fs.mkdtemp(path.join(os.tmpdir(), "main-process-test-"));

    try {
        await realProcessStopsCleanlyOnSigterm(root);
        await realProcessRefusesBadSettings(root);
    }
    finally {
        await fs.rm(root, { recursive: true, force: true });
    }

    console.log("All main process scenarios passed.");
}

// =====================================================================================================================
// starts the real entry point as a child process with the given settings in its environment
function startProgramProcess(settings: Record<string, string>): ChildProcess {
    return childProcess.spawn(
        process.execPath,
        ["--import", "tsx", entryPoint],
        {
            cwd: repositoryRoot,
            env: {
                ...process.env,
                ...settings,
            },
            stdio: ["ignore", "pipe", "pipe"],
        },
    );
}

// =====================================================================================================================
// collects what the process prints and settles when it exits; the output so far can be read while it runs
function collectOutput(child: ChildProcess): CollectedOutput {
    let text: string = "";

    child.stdout?.on("data", (chunk: Buffer) => {
        text += chunk.toString();
    });
    child.stderr?.on("data", (chunk: Buffer) => {
        text += chunk.toString();
    });

    const endedProgramRun: Promise<ProgramRun> = new Promise<ProgramRun>((resolve) => {
        child.once("close", (exitCode: number | null) => resolve({ output: text, exitCode }));
    });

    return {
        output: () => text,
        endedRun: endedProgramRun,
    };
}

// =====================================================================================================================
// waits until the process has printed the given text, or fails after a timeout so a broken program cannot hang the test
async function waitForOutput(output: () => string, expectedOutput: RegExp): Promise<RegExpMatchArray> {
    const deadline: number = Date.now() + 30000;
    let result: RegExpMatchArray | null = output().match(expectedOutput);

    while (result === null && Date.now() < deadline) {
        await new Promise<void>((resolve) => setTimeout(resolve, 100));
        result = output().match(expectedOutput);
    }

    if (result === null) {
        throw new Error(`Timed out waiting for ${expectedOutput}. Output so far:\n${output()}`);
    }

    return result;
}

// =====================================================================================================================
async function realProcessStopsCleanlyOnSigterm(root: string): Promise<void> {
    console.log("1. the real program answers on its port, and exits 0 after stopping on SIGTERM");

    const child: ChildProcess = startProgramProcess({
        YARDDOG_HOST: "127.0.0.1",
        YARDDOG_PORT: "0",
        YARDDOG_DATABASE: path.join(root, "records", "yarddog.sqlite"),
    });
    const collectedOutput: CollectedOutput = collectOutput(child);

    try {
        const listeningRegExpMatchArray: RegExpMatchArray =
            await waitForOutput(collectedOutput.output, /listening on http:\/\/127\.0\.0\.1:(\d+)/);
        const response: Response = await fetch(`http://127.0.0.1:${listeningRegExpMatchArray[1]}/api/health`);

        assert.deepEqual(await response.json(), {
            status: "ok",
            version: "0.1.0-dev",
            commit: null,
            builtAt: null,
        });
        child.kill("SIGTERM");

        const run: ProgramRun = await collectedOutput.endedRun;

        assert.equal(run.exitCode, 0);
        assert.match(run.output, /SIGTERM: stopping\./);
        assert.match(run.output, /Stopped\./);
        await fs.stat(path.join(root, "records", "yarddog.sqlite"));
    }
    finally {
        child.kill("SIGKILL");
    }

    console.log("PASS\n");
}

// =====================================================================================================================
async function realProcessRefusesBadSettings(root: string): Promise<void> {
    console.log("2. the real program exits 1 with a message that names a setting that is not valid");

    const child: ChildProcess = startProgramProcess({
        YARDDOG_PORT: "not-a-port",
        YARDDOG_DATABASE: path.join(root, "unused.sqlite"),
    });
    const run: ProgramRun = await collectOutput(child).endedRun;

    assert.equal(run.exitCode, 1);
    assert.match(run.output, /Invalid http server settings: YARDDOG_PORT: /);
    console.log("PASS\n");
}

// the whole run of the package's behaviors is one test until its scenarios are split
// into tests of their own
test("all scenarios", async () => {
    await runScenarios();
});

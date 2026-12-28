import * as childProcess from "node:child_process";
import type { ChildProcessByStdio } from "node:child_process";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { Readable } from "node:stream";
import type { Command, CommandUpload } from "@quantgebra/workdog-config/execution/command.js";
import type { CommandOutput } from "@quantgebra/workdog-runtime/logging/step-log-writer.js";

const COMMAND_TIMEOUT_MINUTES: number = 2;
const COMMAND_TIMEOUT_MS: number = COMMAND_TIMEOUT_MINUTES * 60 * 1000;

// =====================================================================================================================
// runs a step command in a temporary local directory for step-plugin tests, copying declared uploads and capturing logs
export async function runStepCommandLocally(
    command: Command,
    runDirectory: string,
    output: CommandOutput,
    extraEnvironment: Readonly<Record<string, string>> = {},
): Promise<void> {
    await fs.mkdir(runDirectory, { recursive: true });
    await copyUploads(runDirectory, command.uploads);

    const childEnvironment: NodeJS.ProcessEnv = {
        PATH: process.env.PATH ?? "",
        TMPDIR: process.env.TMPDIR ?? os.tmpdir(),
        ...extraEnvironment,
        ...command.env,
        WORKDOG_WORK_DIR: runDirectory,
        WORKDOG_TARGET_DIR: path.dirname(runDirectory),
        YARDDOG_WORK_DIR: runDirectory,
        YARDDOG_TARGET_DIR: path.dirname(runDirectory),
    };
    const child: ChildProcessByStdio<null, Readable, Readable> = childProcess.spawn(
        command.executable,
        command.args,
        {
            cwd: runDirectory,
            env: childEnvironment,
            stdio: ["ignore", "pipe", "pipe"],
        },
    );

    child.stdout.on("data", (chunk: Buffer) => {
        output.writeStdout(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
        output.writeStderr(chunk);
    });

    try {
        await awaitChildExit(child, command);
    }
    finally {
        await output.waitForWrites();
    }
}

// =====================================================================================================================
// copies each upload into the temporary run folder before executing the step script
async function copyUploads(runDirectory: string, uploads: CommandUpload[]): Promise<void> {
    for (const upload of uploads) {
        const destination: string = path.join(runDirectory, upload.destination);

        await fs.rm(
            destination,
            {
                recursive: true,
                force: true,
            },
        );
        await fs.mkdir(path.dirname(destination), { recursive: true });
        await fs.cp(upload.source, destination, { recursive: true });
    }
}

// =====================================================================================================================
// waits for the spawned step command to exit with status zero, rejecting on nonzero exit, spawn error, or timeout
async function awaitChildExit(
    child: ChildProcessByStdio<null, Readable, Readable>,
    command: Command,
): Promise<void> {
    const completion: Promise<void> = new Promise<void>((resolve, reject) => {
        let didTimeOut: boolean = false;
        const timeout: NodeJS.Timeout = setTimeout(() => {
            didTimeOut = true;
            child.kill("SIGKILL");
        }, COMMAND_TIMEOUT_MS);

        child.once("error", (error: Error) => {
            clearTimeout(timeout);
            reject(error);
        });
        child.once("close", (code: number | null) => {
            clearTimeout(timeout);

            if (didTimeOut) {
                reject(new Error(`${command.executable} timed out after ${COMMAND_TIMEOUT_MINUTES} minutes.`));
            }
            else if (code === 0) {
                resolve();
            }
            else {
                const commandLine: string = `${command.executable} ${command.args.join(" ")}`;
                reject(new Error(`${commandLine} exited with code ${code ?? "unknown"}.`));
            }
        });
    });

    await completion;
}

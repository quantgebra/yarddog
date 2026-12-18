import * as childProcess from "node:child_process";
import type { ChildProcessByStdio } from "node:child_process";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import type { Readable } from "node:stream";
import type { Command, CommandUpload } from "@quantgebra/yarddog-config/automation/config/Command.ts";
import type { LocalTarget } from "@quantgebra/yarddog-config/automation/config/LocalTarget.ts";
import type {
    CommandOutput,
    TargetExecutor,
    TargetRunOptions,
} from "@quantgebra/yarddog-runtime/automation/TargetExecutor.ts";
import * as runDirectoriesModule from "@quantgebra/yarddog-runtime/automation/targets/RunDirectories.ts";

const commandTimeoutMinutes: number = 30;
const commandTimeoutMs: number = commandTimeoutMinutes * 60 * 1000;

// =====================================================================================================================
// runs commands on a folder of this machine, as child processes in a folder of their own inside the work directory of
// the target
export class LocalTargetExecutor implements TargetExecutor<LocalTarget> {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================

    // -----------------------------------------------------------------------------------------------------------------
    public async run(target: LocalTarget, command: Command, options: TargetRunOptions): Promise<void> {
        const output: CommandOutput | undefined = options.output;
        const targetDirectory: string = path.resolve(target.workDirectory);
        const runDirectory: string = path.join(
            targetDirectory,
            runDirectoriesModule.check(target.name, options.runDirectory),
        );

        await fs.mkdir(runDirectory, { recursive: true });
        await copyUploads(runDirectory, command.uploads);

        const child: ChildProcessByStdio<null, Readable, Readable> = childProcess.spawn(
            command.executable,
            command.args,
            {
                cwd: runDirectory,
                env: {
                    ...process.env,
                    ...command.env,
                    YARDDOG_WORK_DIR: runDirectory,
                    YARDDOG_TARGET_DIR: targetDirectory,
                },
                stdio: ["ignore", "pipe", "pipe"],
            },
        );

        child.stdout.on("data", (chunk: Buffer) => {
            output?.writeStdout(chunk);
            process.stdout.write(chunk);
        });
        child.stderr.on("data", (chunk: Buffer) => {
            output?.writeStderr(chunk);
            process.stderr.write(chunk);
        });

        try {
            await new Promise<void>((resolve, reject) => {
                let timedOut: boolean = false;
                const timeout: NodeJS.Timeout = setTimeout(() => {
                    timedOut = true;
                    child.kill("SIGKILL");
                }, commandTimeoutMs);

                child.once("error", (error) => {
                    clearTimeout(timeout);
                    reject(error);
                });
                child.once("close", (code) => {
                    clearTimeout(timeout);

                    if (timedOut) {
                        reject(new Error(`${command.executable} timed out after ${commandTimeoutMinutes} minutes.`));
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
        }
        finally {
            await output?.waitForWrites();
        }
    }
}

// =====================================================================================================================
// copies each upload into the run's folder, replacing what is there; a copy and not a link, so that a later change at
// the source cannot change what a run that has started works with
async function copyUploads(runDirectory: string, uploads: CommandUpload[]): Promise<void> {
    for (const upload of uploads) {
        const destination: string = path.join(runDirectory, upload.destination);

        await fs.rm(destination, {
            recursive: true,
            force: true,
        });
        await fs.mkdir(path.dirname(destination), { recursive: true });
        await fs.cp(upload.source, destination, { recursive: true });
    }
}

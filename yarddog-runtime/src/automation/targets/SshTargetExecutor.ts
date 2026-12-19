import * as childProcess from "node:child_process";
import type { ChildProcess } from "node:child_process";
import * as path from "node:path";
import type { Command, CommandUpload } from "@quantgebra/yarddog-config/automation/config/Command.ts";
import { SshTarget } from "@quantgebra/yarddog-config/automation/config/SshTarget.ts";
import * as targetModule from "@quantgebra/yarddog-config/automation/config/Target.ts";
import * as variablesModule from "@quantgebra/yarddog-config/automation/config/Variables.ts";
import type {
    CommandOutput,
    TargetExecutor,
    TargetRunOptions,
} from "@quantgebra/yarddog-runtime/automation/TargetExecutor.ts";
import * as runDirectoriesModule from "@quantgebra/yarddog-runtime/automation/targets/RunDirectories.ts";
import * as sshOptionsModule from "@quantgebra/yarddog-runtime/ssh/SshOptions.ts";

const commandTimeoutMinutes: number = 30;
const commandTimeoutMs: number = commandTimeoutMinutes * 60 * 1000;

// =====================================================================================================================
// runs commands on a remote machine reached over ssh; scripts and uploads are copied over with scp and the script is
// run through ssh
export class SshTargetExecutor implements TargetExecutor<SshTarget> {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================

    // -----------------------------------------------------------------------------------------------------------------
    public async run(target: SshTarget, command: Command, options: TargetRunOptions): Promise<void> {
        const output: CommandOutput | undefined = options.output;
        const destination: string = target.destination();
        const sshOptions: string[] = sshOptionsModule.sshOptions(target, options.sshDirectory);
        const scpOptions: string[] = sshOptionsModule.scpOptions(target, options.sshDirectory);

        if (command.executable !== "bash") {
            throw new Error(`SSH target only supports bash commands.`);
        }

        const localScriptPath: string | undefined = command.args[0];

        if (!localScriptPath) {
            throw new Error(`SSH target needs a script path.`);
        }

        if (!SshTarget.USER_NAME_REGEXP.test(target.userName) || !SshTarget.isValidHost(target.host)) {
            throw new Error(`Target "${target.name}" has an invalid SSH user or host.`);
        }

        if (!targetModule.isSafeWorkDirectory(target.workDirectory)) {
            throw new Error(`Target "${target.name}" has an unsafe workDirectory "${target.workDirectory}".`);
        }

        // the run's folder inside the work directory; a relative work directory starts in the login user's home
        const targetDirectory: string = target.workDirectory.replace(/\/+$/, "");
        const runName: string = runDirectoriesModule.check(target.name, options.runDirectory);
        const runDirectory: string = `${targetDirectory}/${runName}`;
        const remoteScriptsDirectory: string = `${runDirectory}/.yarddog/scripts`;
        const remoteScriptRelativePath: string = `.yarddog/scripts/${path.basename(localScriptPath)}`;
        const remoteScriptPath: string = `${runDirectory}/${remoteScriptRelativePath}`;

        const prepareScript: string = `rm -f ${quote(remoteScriptPath)} && mkdir -p ${quote(remoteScriptsDirectory)}`;

        await runProcess(
            "ssh",
            [...sshOptions, destination, prepareScript],
            undefined,
            output,
        );
        await runProcess(
            "scp",
            [...scpOptions, localScriptPath, `${destination}:${remoteScriptPath}`],
            undefined,
            output,
        );

        for (const upload of command.uploads) {
            await sendUpload(destination, sshOptions, scpOptions, runDirectory, upload, output);
        }

        const environmentLines: string[] = [];

        for (const [key, value] of Object.entries(command.env)) {
            if (!variablesModule.isAllowedVariableName(key)) {
                throw new Error(`Invalid environment variable name "${key}".`);
            }

            environmentLines.push(`export ${key}=${quote(value)}`);
        }

        const environment: string = environmentLines.join("\n");

        const remoteScript: string = [
            "set -euo pipefail",
            `cd ${quote(runDirectory)}`,
            'export YARDDOG_WORK_DIR="$PWD"',
            'export YARDDOG_TARGET_DIR="$(dirname "$PWD")"',
            'export YARDDOG_SCRIPTS_DIR="$PWD/.yarddog/scripts"',
            environment,
            `bash ${quote(remoteScriptRelativePath)}`,
        ].join("\n");

        await runProcess("ssh", [...sshOptions, destination, "bash", "-s"], remoteScript, output);
    }
}

// =====================================================================================================================
// puts one upload into the run's folder on the remote machine: whatever is at its place is removed first, so that scp
// makes the folder or file there afresh rather than copying a folder into an older one
async function sendUpload(
    destination: string,
    sshOptions: string[],
    scpOptions: string[],
    runDirectory: string,
    upload: CommandUpload,
    output: CommandOutput | undefined,
): Promise<void> {
    const safeDestination: string = checkUploadDestination(upload.destination);
    const remotePath: string = `${runDirectory}/${safeDestination}`;
    const prepare: string = `rm -rf ${quote(remotePath)} && mkdir -p ${quote(path.posix.dirname(remotePath))}`;

    await runProcess("ssh", [...sshOptions, destination, prepare], undefined, output);
    await runProcess("scp", [...scpOptions, "-r", upload.source, `${destination}:${remotePath}`], undefined, output);
}

// =====================================================================================================================
// a safe relative path segment for scp upload destinations inside the remote run directory
const UPLOAD_SEGMENT_REGEXP: RegExp = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

// =====================================================================================================================
// ensures an upload destination is a clean relative POSIX path inside the run directory without shell metacharacters
function checkUploadDestination(destination: string): string {
    const trimmed: string = destination.trim();
    const isAbsoluteOrBackslash: boolean = trimmed.startsWith("/") || trimmed.includes("\\");
    const segments: string[] = trimmed.split("/");
    const areSegmentsSafe: boolean = segments.every(
        (segment: string) => segment !== "." && segment !== ".." && UPLOAD_SEGMENT_REGEXP.test(segment),
    );
    const isInvalid: boolean = trimmed === "" || isAbsoluteOrBackslash || !areSegmentsSafe;

    if (isInvalid) {
        throw new Error(`Unsafe upload destination "${destination}".`);
    }

    return trimmed;
}

// =====================================================================================================================
// runs a local process to completion, writing its output only to the masked step log writer
async function runProcess(
    executable: string,
    args: string[],
    stdin?: string,
    output?: CommandOutput,
): Promise<void> {
    let stdinMode: "pipe" | "ignore" = "ignore";

    if (stdin) {
        stdinMode = "pipe";
    }

    const child: ChildProcess = childProcess.spawn(
        executable,
        args,
        { stdio: [stdinMode, "pipe", "pipe"] },
    );

    child.stdout?.on("data", (chunk: Buffer) => {
        output?.writeStdout(chunk);
    });
    child.stderr?.on("data", (chunk: Buffer) => {
        output?.writeStderr(chunk);
    });

    if (stdin) {
        child.stdin?.end(stdin);
    }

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
                    reject(new Error(`${executable} timed out after ${commandTimeoutMinutes} minutes.`));
                }
                else if (code === 0) {
                    resolve();
                }
                else if (code === 255 && (executable === "ssh" || executable === "scp")) {
                    reject(new Error(
                        `${executable} could not connect or log in (exit code 255): see the step's stderr. `
                        + "Check the host key in known_hosts, the key in the ssh config, and that the user may log in.",
                    ));
                }
                else {
                    reject(new Error(`${executable} exited with code ${code ?? "unknown"}.`));
                }
            });
        });
    }
    finally {
        await output?.waitForWrites();
    }
}

// =====================================================================================================================
// makes a value safe to insert into the shell command
function quote(value: string): string {
    return `'${value.replaceAll("'", "'\"'\"'")}'`;
}

import * as childProcess from "node:child_process";

// =====================================================================================================================
// how a program that was run ended: its exit code (-1 when it was killed for taking too long) and what it printed
export type ProcessResult = {
    exitCode: number;
    stdout: string;
    stderr: string;
};

// =====================================================================================================================
// what a program is run with besides its arguments: what it reads on its input, how long it may take, the settings of
// its environment that are added to those of the server, and the folder it runs in
export type ProcessOptions = {
    stdin?: string | undefined;
    timeoutMs?: number | undefined;
    environment?: Record<string, string> | undefined;
    workingDirectory?: string | undefined;
};

// =====================================================================================================================
// runs a program to its end and returns what it printed, for the programs of ssh that the server makes its keys and its
// known hosts with. A program that is not installed is an error that says so; one that fails is a result, which the
// caller reads.
export async function runProcess(
    executable: string,
    args: string[],
    options: ProcessOptions = {},
): Promise<ProcessResult> {
    return new Promise<ProcessResult>((resolve, reject) => {
        const child: childProcess.ChildProcess = childProcess.spawn(
            executable,
            args,
            {
                stdio: [options.stdin === undefined ? "ignore" : "pipe", "pipe", "pipe"],
                env: {
                    ...process.env,
                    ...options.environment,
                },
                cwd: options.workingDirectory,
            },
        );
        let stdout: string = "";
        let stderr: string = "";
        let hasTimedOut: boolean = false;
        const timeout: NodeJS.Timeout = setTimeout(() => {
            hasTimedOut = true;
            child.kill("SIGKILL");
        }, options.timeoutMs ?? 30000);

        child.stdout?.on("data", (chunk: Buffer) => {
            stdout += chunk.toString("utf8");
        });
        child.stderr?.on("data", (chunk: Buffer) => {
            stderr += chunk.toString("utf8");
        });

        if (options.stdin !== undefined) {
            child.stdin?.end(options.stdin);
        }

        child.once("error", (error: NodeJS.ErrnoException) => {
            clearTimeout(timeout);

            if (error.code === "ENOENT") {
                reject(new Error(`${executable} is not installed on the server, and the ssh features need it.`));
            }
            else {
                reject(error);
            }
        });
        child.once("close", (code: number | null) => {
            clearTimeout(timeout);
            resolve({
                exitCode: hasTimedOut ? -1 : code ?? -1,
                stdout,
                stderr,
            });
        });
    });
}

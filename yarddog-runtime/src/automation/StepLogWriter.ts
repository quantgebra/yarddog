import * as fs from "node:fs/promises";
import * as path from "node:path";
import type { CommandOutput } from "@quantgebra/yarddog-runtime/automation/TargetExecutor.ts";
import { SecretMasker } from "@quantgebra/yarddog-runtime/automation/SecretMasker.ts";

// =====================================================================================================================
type StepLogWriterInput = {
    rootDirectory: string;
    deploymentId: string;
    stepRunId: string;
};

// =====================================================================================================================
// writes a step's stdout and stderr to log files, queueing appends so chunks stay in order. The secrets that the step
// is given are hidden in what is written, so that a step that prints one does not put it in a log that people read.
export class StepLogWriter implements CommandOutput {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    public static async create(input: StepLogWriterInput): Promise<StepLogWriter> {
        const directory: string = path.join(
            input.rootDirectory,
            "deployments",
            input.deploymentId,
            "steps",
            input.stepRunId,
        );
        const stdoutPath: string = path.join(directory, "stdout.log");
        const stderrPath: string = path.join(directory, "stderr.log");

        await fs.mkdir(directory, { recursive: true });
        await Promise.all([
            fs.writeFile(stdoutPath, ""),
            fs.writeFile(stderrPath, ""),
        ]);

        return new StepLogWriter(directory, stdoutPath, stderrPath);
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // folder holding the step's logs
    public readonly directory: string;
    // file receiving the step's stdout
    public readonly stdoutPath: string;
    // file receiving the step's stderr
    public readonly stderrPath: string;
    // tail of the stdout append queue
    private stdoutWrite: Promise<void> = Promise.resolve();
    // tail of the stderr append queue
    private stderrWrite: Promise<void> = Promise.resolve();
    // first write failure, reported by waitForWrites
    private writeError: Error | null = null;
    // hides the secrets in the stdout, null while the step has none
    private stdoutMasker: SecretMasker | null = null;
    // hides the secrets in the stderr, null while the step has none
    private stderrMasker: SecretMasker | null = null;

    // -----------------------------------------------------------------------------------------------------------------
    private constructor(directory: string, stdoutPath: string, stderrPath: string) {
        this.directory = directory;
        this.stdoutPath = stdoutPath;
        this.stderrPath = stderrPath;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // says which secrets are hidden in what is written from now on: the ones that the step that is about to run is
    // given
    public maskSecrets(secrets: string[]): void {
        const stdout: SecretMasker = new SecretMasker(secrets);
        const stderr: SecretMasker = new SecretMasker(secrets);

        this.stdoutMasker = null;
        this.stderrMasker = null;

        if (stdout.active) {
            this.stdoutMasker = stdout;
            this.stderrMasker = stderr;
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    public writeStdout(chunk: string | Buffer): void {
        const text: string | Buffer = this.stdoutMasker?.mask(chunk) ?? chunk;

        this.stdoutWrite = this.queueWrite(this.stdoutWrite, this.stdoutPath, text);
    }

    // -----------------------------------------------------------------------------------------------------------------
    public writeStderr(chunk: string | Buffer): void {
        const text: string | Buffer = this.stderrMasker?.mask(chunk) ?? chunk;

        this.stderrWrite = this.queueWrite(this.stderrWrite, this.stderrPath, text);
    }

    // -----------------------------------------------------------------------------------------------------------------
    public async waitForWrites(): Promise<void> {
        this.flushMaskers();

        await Promise.all([
            this.stdoutWrite,
            this.stderrWrite,
        ]);

        if (this.writeError !== null) {
            throw this.writeError;
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    public async logFailureBlock(): Promise<string> {
        this.flushMaskers();
        await Promise.all([
            this.stdoutWrite,
            this.stderrWrite,
        ]);

        let stdout: string = "";
        let stderr: string = "";

        try {
            stdout = await fs.readFile(this.stdoutPath, "utf8");
        }
        catch (error) {
            stdout = `(could not read log file: ${errorMessage(error)})`;
        }

        try {
            stderr = await fs.readFile(this.stderrPath, "utf8");
        }
        catch (error) {
            stderr = `(could not read log file: ${errorMessage(error)})`;
        }

        return [
            "== step failure logs ==========================================",
            `stdout: ${this.stdoutPath}`,
            stdout || "(empty)",
            "",
            `stderr: ${this.stderrPath}`,
            stderr || "(empty)",
            "== end step failure logs ======================================",
            "",
        ].join("\n");
    }

    // -----------------------------------------------------------------------------------------------------------------
    private queueWrite(
        previousWrite: Promise<void>,
        filePath: string,
        chunk: string | Buffer,
    ): Promise<void> {
        return previousWrite
            .then(() => fs.appendFile(filePath, chunk))
            .catch((error: unknown) => {
                if (this.writeError === null) {
                    if (error instanceof Error) {
                        this.writeError = error;
                    }
                    else {
                        this.writeError = new Error(String(error));
                    }
                }
            });
    }

    // -----------------------------------------------------------------------------------------------------------------
    // writes what the maskers held back, since nothing more is coming
    private flushMaskers(): void {
        if (this.stdoutMasker !== null) {
            this.stdoutWrite = this.queueWrite(this.stdoutWrite, this.stdoutPath, this.stdoutMasker.flush());
        }

        if (this.stderrMasker !== null) {
            this.stderrWrite = this.queueWrite(this.stderrWrite, this.stderrPath, this.stderrMasker.flush());
        }
    }
}

// =====================================================================================================================
function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

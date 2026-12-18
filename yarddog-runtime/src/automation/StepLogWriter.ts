import type { Stats } from "node:fs";
import * as fs from "node:fs/promises";
import type { FileHandle, FileReadResult } from "node:fs/promises";
import * as path from "node:path";
import type { CommandOutput } from "@quantgebra/yarddog-runtime/automation/TargetExecutor.ts";
import { SecretMasker } from "@quantgebra/yarddog-runtime/automation/SecretMasker.ts";

// =====================================================================================================================
// parameters for creating the per-step stdout and stderr log files of a deployment step run
export type StepLogWriterInput = {
    rootDirectory: string;
    deploymentId: string;
    stepRunId: string;
    maximumLogBytes?: number | undefined;
};

// =====================================================================================================================
// bounded trailing slice of a step output file together with its full byte size and truncation status
export type StepLogTail = {
    text: string;
    isTruncated: boolean;
    totalBytes: number;
};

// =====================================================================================================================
// mutable write queue, secret masker, and byte-cap bookkeeping for one output stream file
type StreamLogState = {
    filePath: string;
    pendingWrite: Promise<void>;
    masker: SecretMasker | null;
    bytesWritten: number;
    isTruncated: boolean;
};

// =====================================================================================================================
// writes a step's stdout and stderr to log files, queueing appends so chunks stay in order and capping each stream on
// disk. The secrets that the step is given are hidden in what is written, so that a step that prints one does not put
// it in a log that people read.
export class StepLogWriter implements CommandOutput {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // maximum bytes written per stream file before appending a truncation notice and dropping further output
    public static readonly MAXIMUM_LOG_BYTES: number = 10 * 1024 * 1024;
    // maximum trailing bytes included per stream in a step failure diagnostic block
    public static readonly MAXIMUM_FAILURE_TAIL_BYTES: number = 64 * 1024;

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
        const maximumLogBytes: number = input.maximumLogBytes ?? StepLogWriter.MAXIMUM_LOG_BYTES;

        await fs.mkdir(directory, { recursive: true });
        await Promise.all([
            fs.writeFile(stdoutPath, ""),
            fs.writeFile(stderrPath, ""),
        ]);

        const result: StepLogWriter = new StepLogWriter(directory, stdoutPath, stderrPath, maximumLogBytes);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // reads at most the trailing maximumBytes of a log file without loading the full file into memory
    public static async readTail(filePath: string, maximumBytes: number): Promise<StepLogTail> {
        const handle: FileHandle = await fs.open(filePath, "r");
        let text: string = "";
        let isTruncated: boolean = false;
        let totalBytes: number = 0;

        try {
            const stats: Stats = await handle.stat();
            const boundedLimit: number = Math.max(0, maximumBytes);
            totalBytes = stats.size;
            isTruncated = totalBytes > boundedLimit;
            const readLength: number = isTruncated ? boundedLimit : totalBytes;

            if (readLength > 0) {
                const buffer: Buffer = Buffer.alloc(readLength);
                const startPosition: number = totalBytes - readLength;
                const readOutcome: FileReadResult<Buffer> = await handle.read(buffer, 0, readLength, startPosition);
                text = buffer.subarray(0, readOutcome.bytesRead).toString("utf8");
            }
        }
        finally {
            await handle.close();
        }

        const result: StepLogTail = {
            text,
            isTruncated,
            totalBytes,
        };

        return result;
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
    // maximum content bytes written to each stream file before truncation
    private readonly maximumLogBytes: number;
    // queue, secret masker, and byte counters for stdout.log
    private readonly stdoutState: StreamLogState;
    // queue, secret masker, and byte counters for stderr.log
    private readonly stderrState: StreamLogState;
    // first write failure, reported by waitForWrites
    private writeError: Error | null = null;

    // -----------------------------------------------------------------------------------------------------------------
    private constructor(
        directory: string,
        stdoutPath: string,
        stderrPath: string,
        maximumLogBytes: number,
    ) {
        this.directory = directory;
        this.stdoutPath = stdoutPath;
        this.stderrPath = stderrPath;
        this.maximumLogBytes = maximumLogBytes;
        this.stdoutState = createStreamLogState(stdoutPath);
        this.stderrState = createStreamLogState(stderrPath);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // says which secrets are hidden in what is written from now on: the ones that the step that is about to run is
    // given
    public maskSecrets(secrets: string[]): void {
        const stdoutMasker: SecretMasker = new SecretMasker(secrets);
        const stderrMasker: SecretMasker = new SecretMasker(secrets);

        this.stdoutState.masker = null;
        this.stderrState.masker = null;

        if (stdoutMasker.active) {
            this.stdoutState.masker = stdoutMasker;
            this.stderrState.masker = stderrMasker;
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    public writeStdout(chunk: string | Buffer): void {
        const text: string | Buffer = this.stdoutState.masker?.mask(chunk) ?? chunk;

        this.queueWrite(this.stdoutState, text);
    }

    // -----------------------------------------------------------------------------------------------------------------
    public writeStderr(chunk: string | Buffer): void {
        const text: string | Buffer = this.stderrState.masker?.mask(chunk) ?? chunk;

        this.queueWrite(this.stderrState, text);
    }

    // -----------------------------------------------------------------------------------------------------------------
    public async waitForWrites(): Promise<void> {
        this.flushMaskers();

        await Promise.all([
            this.stdoutState.pendingWrite,
            this.stderrState.pendingWrite,
        ]);

        if (this.writeError !== null) {
            throw this.writeError;
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    public async logFailureBlock(): Promise<string> {
        this.flushMaskers();
        await Promise.all([
            this.stdoutState.pendingWrite,
            this.stderrState.pendingWrite,
        ]);

        const stdout: string = await this.readFailureStream(this.stdoutPath);
        const stderr: string = await this.readFailureStream(this.stderrPath);
        const result: string = [
            "== step failure logs ==========================================",
            `stdout: ${this.stdoutPath}`,
            stdout === "" ? "(empty)" : stdout,
            "",
            `stderr: ${this.stderrPath}`,
            stderr === "" ? "(empty)" : stderr,
            "== end step failure logs ======================================",
            "",
        ].join("\n");

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    private queueWrite(streamState: StreamLogState, chunk: string | Buffer): void {
        const previousWrite: Promise<void> = streamState.pendingWrite;
        streamState.pendingWrite = this.appendAfterPrevious(previousWrite, streamState, chunk);
    }

    // -----------------------------------------------------------------------------------------------------------------
    private async appendAfterPrevious(
        previousWrite: Promise<void>,
        streamState: StreamLogState,
        chunk: string | Buffer,
    ): Promise<void> {
        await previousWrite;

        if (!streamState.isTruncated) {
            const buffer: Buffer = toBuffer(chunk);

            if (buffer.length > 0) {
                try {
                    const nextByteCount: number = streamState.bytesWritten + buffer.length;

                    if (nextByteCount <= this.maximumLogBytes) {
                        await fs.appendFile(streamState.filePath, buffer);
                        streamState.bytesWritten = nextByteCount;
                    }
                    else {
                        const remainingBytes: number = this.maximumLogBytes - streamState.bytesWritten;
                        const noticeBuffer: Buffer = Buffer.from(
                            `\n[yarddog: step output truncated after ${this.maximumLogBytes} bytes]\n`,
                            "utf8",
                        );
                        let finalWrite: Buffer = noticeBuffer;

                        if (remainingBytes > 0) {
                            finalWrite = Buffer.concat([buffer.subarray(0, remainingBytes), noticeBuffer]);
                        }

                        await fs.appendFile(streamState.filePath, finalWrite);
                        streamState.bytesWritten = this.maximumLogBytes;
                        streamState.isTruncated = true;
                    }
                }
                catch (error) {
                    if (this.writeError === null) {
                        if (error instanceof Error) {
                            this.writeError = error;
                        }
                        else {
                            this.writeError = new Error(String(error));
                        }
                    }
                }
            }
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // writes what the maskers held back, since nothing more is coming
    private flushMaskers(): void {
        if (this.stdoutState.masker !== null) {
            this.queueWrite(this.stdoutState, this.stdoutState.masker.flush());
        }

        if (this.stderrState.masker !== null) {
            this.queueWrite(this.stderrState, this.stderrState.masker.flush());
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    private async readFailureStream(filePath: string): Promise<string> {
        let result: string = "";

        try {
            const tail: StepLogTail = await StepLogWriter.readTail(filePath, StepLogWriter.MAXIMUM_FAILURE_TAIL_BYTES);

            if (tail.isTruncated) {
                result = `(showing last ${StepLogWriter.MAXIMUM_FAILURE_TAIL_BYTES} of ${tail.totalBytes} bytes)\n`
                    + tail.text;
            }
            else {
                result = tail.text;
            }
        }
        catch (error) {
            result = `(could not read log file: ${errorMessage(error)})`;
        }

        return result;
    }
}

// =====================================================================================================================
function createStreamLogState(filePath: string): StreamLogState {
    const result: StreamLogState = {
        filePath,
        pendingWrite: Promise.resolve(),
        masker: null,
        bytesWritten: 0,
        isTruncated: false,
    };

    return result;
}

// =====================================================================================================================
function toBuffer(chunk: string | Buffer): Buffer {
    let result: Buffer;

    if (Buffer.isBuffer(chunk)) {
        result = chunk;
    }
    else {
        result = Buffer.from(chunk, "utf8");
    }

    return result;
}

// =====================================================================================================================
function errorMessage(error: unknown): string {
    const result: string = error instanceof Error ? error.message : String(error);

    return result;
}

import type { Stats } from "node:fs";
import * as fs from "node:fs/promises";
import type { FileHandle, FileReadResult } from "node:fs/promises";
import * as path from "node:path";
import * as z from "zod";
import type { Command, CommandUpload } from "@quantgebra/yarddog-config/automation/config/Command.ts";
import { SshTarget } from "@quantgebra/yarddog-config/automation/config/SshTarget.ts";
import type { Target } from "@quantgebra/yarddog-config/automation/config/Target.ts";
import type { ResolvedVariables } from "@quantgebra/yarddog-config/automation/config/Variables.ts";
import { SecretMasker } from "@quantgebra/yarddog-runtime/automation/SecretMasker.ts";

// =====================================================================================================================
// maximum bytes captured per script or uploaded text file in execution.json before appending a truncation marker
const MAXIMUM_FILE_PREVIEW_BYTES: number = 64 * 1024;

// =====================================================================================================================
// file name written beside stdout.log and stderr.log in each step run's log directory
const EXECUTION_FILE_NAME: string = "execution.json";

// =====================================================================================================================
// one secret-masked environment variable shown for a step run
export const StepVariableEntryJsonSchema = z.strictObject({
    name: z.string(),
    value: z.string(),
    isSecret: z.boolean(),
});

export type StepVariableEntryJsonType = z.infer<typeof StepVariableEntryJsonSchema>;

// =====================================================================================================================
// one script or uploaded file materialized on the target before the step command starts
export const StepExecutedFileJsonSchema = z.strictObject({
    remotePath: z.string(),
    content: z.string(),
    isTruncated: z.boolean(),
});

export type StepExecutedFileJsonType = z.infer<typeof StepExecutedFileJsonSchema>;

// =====================================================================================================================
// the persisted, secret-masked record of what YardDog executed for one step run on one target
export const StepExecutionJsonSchema = z.strictObject({
    targetType: z.string(),
    destination: z.string(),
    workingDirectory: z.string(),
    commandLine: z.string(),
    shellPreview: z.string(),
    variables: z.array(StepVariableEntryJsonSchema),
    files: z.array(StepExecutedFileJsonSchema),
});

export type StepExecutionJsonType = z.infer<typeof StepExecutionJsonSchema>;

// =====================================================================================================================
// inputs gathered by ProcessRunner right before invoking the target executor for one step
export type RecordStepExecutionInput = {
    stdoutPath: string;
    target: Target;
    command: Command;
    resolvedVariables: ResolvedVariables;
    runDirectory: string;
};

// =====================================================================================================================
// builds, masks, writes, and reads the execution.json diagnostic file kept alongside a step's stdout.log and stderr.log
export class StepExecution {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // derives the path of execution.json from the step run's recorded stdout.log path
    public static pathFor(stdoutPath: string): string {
        return path.join(path.dirname(stdoutPath), EXECUTION_FILE_NAME);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // builds and writes the secret-masked execution.json file for a step before its command runs
    public static async record(input: RecordStepExecutionInput): Promise<StepExecutionJsonType> {
        const snapshot: StepExecutionJsonType = await buildStepExecution(input);
        const filePath: string = StepExecution.pathFor(input.stdoutPath);
        const serialized: string = `${JSON.stringify(snapshot, null, 2)}\n`;

        await fs.writeFile(filePath, serialized, "utf8");

        return snapshot;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // reads and validates a step's execution.json file, returning null for older runs recorded before it existed
    public static async read(stdoutPath: string): Promise<StepExecutionJsonType | null> {
        let result: StepExecutionJsonType | null = null;
        const filePath: string = StepExecution.pathFor(stdoutPath);

        try {
            const rawText: string = await fs.readFile(filePath, "utf8");
            const parsedJson: unknown = JSON.parse(rawText);
            const parsedSchema: z.ZodSafeParseResult<StepExecutionJsonType> =
                StepExecutionJsonSchema.safeParse(parsedJson);

            if (parsedSchema.success) {
                result = parsedSchema.data;
            }
        }
        catch {
            result = null;
        }

        return result;
    }
}

// =====================================================================================================================
// constructs the masked execution record for a step, redacting all known secret keys and secret substrings
async function buildStepExecution(input: RecordStepExecutionInput): Promise<StepExecutionJsonType> {
    const target: Target = input.target;
    const command: Command = input.command;
    const resolvedVariables: ResolvedVariables = input.resolvedVariables;
    const targetDirectory: string = target.workDirectory.replace(/\/+$/, "");
    const workingDirectory: string = `${targetDirectory}/${input.runDirectory}`;

    const secretValues: string[] = [
        ...resolvedVariables.secrets,
        ...command.secrets.map((name: string) => command.env[name] ?? ""),
    ];
    const secretKeySet: Set<string> = new Set<string>([
        ...(resolvedVariables.secretNames ?? []),
        ...command.secrets,
    ]);

    const mergedEnv: Record<string, string> = {
        ...resolvedVariables.values,
        ...command.env,
    };

    const isSshBashStep: boolean = target instanceof SshTarget
        && command.executable === "bash"
        && typeof command.args[0] === "string"
        && command.args[0] !== "";

    let destination: string = target.resourceId();

    if (target instanceof SshTarget) {
        if (target.port === 22) {
            destination = `ssh ${target.destination()}`;
        }
        else {
            destination = `ssh -p ${target.port} ${target.destination()}`;
        }
    }

    const builtInVariables: StepVariableEntryJsonType[] = [
        {
            name: "YARDDOG_TARGET_DIR",
            value: maskString(targetDirectory, secretValues),
            isSecret: false,
        },
        {
            name: "YARDDOG_WORK_DIR",
            value: maskString(workingDirectory, secretValues),
            isSecret: false,
        },
    ];

    if (isSshBashStep) {
        builtInVariables.push({
            name: "YARDDOG_SCRIPTS_DIR",
            value: maskString(`${workingDirectory}/.yarddog/scripts`, secretValues),
            isSecret: false,
        });
    }

    const builtInNames: Set<string> = new Set<string>(builtInVariables.map((item) => item.name));
    const configuredVariables: StepVariableEntryJsonType[] = Object.keys(mergedEnv)
        .filter((key: string) => !builtInNames.has(key))
        .sort((left: string, right: string) => left.localeCompare(right))
        .map((name: string): StepVariableEntryJsonType => {
            const rawValue: string = mergedEnv[name] ?? "";
            const maskedValue: string = maskString(rawValue, secretValues);
            const isNamedSecret: boolean = secretKeySet.has(name);
            const didMaskSubstring: boolean = maskedValue !== rawValue;
            const isSecret: boolean = isNamedSecret || didMaskSubstring;
            const shownValue: string = isNamedSecret ? "***" : maskedValue;

            return {
                name,
                value: shownValue,
                isSecret,
            };
        });

    const variables: StepVariableEntryJsonType[] = [
        ...builtInVariables.sort((left, right) => left.name.localeCompare(right.name)),
        ...configuredVariables,
    ];

    let commandLine: string;
    const shellLines: string[] = [
        `# Target: ${maskString(destination, secretValues)}`,
        `cd ${quoteShell(maskString(workingDirectory, secretValues))}`,
    ];

    if (isSshBashStep) {
        const scriptBaseName: string = path.basename(command.args[0] ?? "step.sh");
        const remoteScriptRelativePath: string = `.yarddog/scripts/${scriptBaseName}`;
        commandLine = `bash ${quoteShell(remoteScriptRelativePath)}`;
        shellLines.push('export YARDDOG_WORK_DIR="$PWD"');
        shellLines.push('export YARDDOG_TARGET_DIR="$(dirname "$PWD")"');
        shellLines.push('export YARDDOG_SCRIPTS_DIR="$PWD/.yarddog/scripts"');
    }
    else {
        const maskedArgs: string[] = command.args.map((arg: string) => quoteShell(maskString(arg, secretValues)));
        const maskedExecutable: string = maskString(command.executable, secretValues);

        if (maskedArgs.length > 0) {
            commandLine = `${maskedExecutable} ${maskedArgs.join(" ")}`;
        }
        else {
            commandLine = maskedExecutable;
        }

        shellLines.push('export YARDDOG_WORK_DIR="$PWD"');
        shellLines.push('export YARDDOG_TARGET_DIR="$(dirname "$PWD")"');
    }

    for (const entry of configuredVariables) {
        shellLines.push(`export ${entry.name}=${quoteShell(entry.value)}`);
    }

    shellLines.push(commandLine);

    const files: StepExecutedFileJsonType[] = await collectExecutedFiles(command, isSshBashStep, secretValues);

    const result: StepExecutionJsonType = {
        targetType: target.type,
        destination: maskString(destination, secretValues),
        workingDirectory: maskString(workingDirectory, secretValues),
        commandLine,
        shellPreview: shellLines.join("\n"),
        variables,
        files,
    };

    return result;
}

// =====================================================================================================================
// collects bounded, secret-masked previews of the step script and any uploaded files (such as compose.yaml)
async function collectExecutedFiles(
    command: Command,
    isSshBashStep: boolean,
    secretValues: string[],
): Promise<StepExecutedFileJsonType[]> {
    const result: StepExecutedFileJsonType[] = [];
    const candidates: { sourcePath: string; remotePath: string }[] = [];

    if (command.executable === "bash" && typeof command.args[0] === "string" && command.args[0] !== "") {
        const scriptSourcePath: string = command.args[0];
        let scriptRemotePath: string = path.basename(scriptSourcePath);

        if (isSshBashStep) {
            scriptRemotePath = `.yarddog/scripts/${path.basename(scriptSourcePath)}`;
        }

        candidates.push({
            sourcePath: scriptSourcePath,
            remotePath: scriptRemotePath,
        });
    }

    for (const upload of command.uploads) {
        candidates.push(uploadCandidateOf(upload));
    }

    for (const candidate of candidates) {
        const preview: StepExecutedFileJsonType | null = await readFilePreview(
            candidate.sourcePath,
            candidate.remotePath,
            secretValues,
        );

        if (preview !== null) {
            result.push(preview);
        }
    }

    return result;
}

// =====================================================================================================================
// pairs a CommandUpload's local source path with its relative destination inside the remote run directory
function uploadCandidateOf(upload: CommandUpload): { sourcePath: string; remotePath: string } {
    const result: { sourcePath: string; remotePath: string } = {
        sourcePath: upload.source,
        remotePath: upload.destination,
    };

    return result;
}

// =====================================================================================================================
// reads up to MAXIMUM_FILE_PREVIEW_BYTES of a local script or upload file, summarizing directories and binary payloads
async function readFilePreview(
    sourcePath: string,
    remotePath: string,
    secretValues: string[],
): Promise<StepExecutedFileJsonType | null> {
    let result: StepExecutedFileJsonType | null = null;

    try {
        const stats: Stats = await fs.stat(sourcePath);

        if (stats.isDirectory()) {
            result = {
                remotePath: maskString(remotePath, secretValues),
                content: "(directory upload)",
                isTruncated: false,
            };
        }
        else if (stats.isFile()) {
            const readLength: number = Math.min(stats.size, MAXIMUM_FILE_PREVIEW_BYTES);
            const isTruncated: boolean = stats.size > MAXIMUM_FILE_PREVIEW_BYTES;
            let buffer: Buffer = Buffer.alloc(0);

            if (readLength > 0) {
                const handle: FileHandle = await fs.open(sourcePath, "r");

                try {
                    const targetBuffer: Buffer = Buffer.alloc(readLength);
                    const readOutcome: FileReadResult<Buffer> = await handle.read(targetBuffer, 0, readLength, 0);
                    buffer = targetBuffer.subarray(0, readOutcome.bytesRead);
                }
                finally {
                    await handle.close();
                }
            }

            if (buffer.includes(0)) {
                result = {
                    remotePath: maskString(remotePath, secretValues),
                    content: `(binary file, ${stats.size} bytes)`,
                    isTruncated: false,
                };
            }
            else {
                const textContent: string = buffer.toString("utf8");
                result = {
                    remotePath: maskString(remotePath, secretValues),
                    content: maskString(textContent, secretValues),
                    isTruncated,
                };
            }
        }
    }
    catch {
        result = null;
    }

    return result;
}

// =====================================================================================================================
// masks any secret substrings of length >= 4 inside a single string synchronously through SecretMasker
function maskString(value: string, secretValues: string[]): string {
    const masker: SecretMasker = new SecretMasker(secretValues);
    let result: string = value;

    if (masker.active) {
        const firstChunk: string = String(masker.mask(value));
        const trailingChunk: string = String(masker.flush());
        result = `${firstChunk}${trailingChunk}`;
    }

    return result;
}

// =====================================================================================================================
// quotes a shell word with single quotes so copy-pasted commands match what SshTargetExecutor runs
function quoteShell(value: string): string {
    return `'${value.replaceAll("'", "'\"'\"'")}'`;
}

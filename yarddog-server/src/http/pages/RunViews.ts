import * as fs from "node:fs/promises";
import * as stepSummaryMarkdownModule from "@quantgebra/workdog-http/ui/step-summary-markdown.js";
import { StepExecution } from "@quantgebra/workdog-runtime/automation/step-execution.js";
import type {
    StepExecutionJsonType,
    StepVariableEntryJsonType,
} from "@quantgebra/workdog-runtime/automation/step-execution.js";
import type { ProcessRun } from "@quantgebra/workdog-runtime/records/process-run.js";
import type { RunStatus } from "@quantgebra/workdog-runtime/records/run-status.js";
import type { StepRun } from "@quantgebra/workdog-runtime/records/step-run.js";
import * as pageFormatModule from "@quantgebra/yarddog-server/http/pages/PageFormat.ts";
import type { TimeView } from "@quantgebra/yarddog-server/http/pages/PageFormat.ts";

// =====================================================================================================================
// the most of a log that a page shows, from its end; a longer log is cut at the start
const MAXIMUM_LOG_BYTES: number = 200_000;

// =====================================================================================================================
// what a step printed to one of its outputs, and whether only the end of it is shown
export type LogView = {
    text: string;
    isTruncated: boolean;
};

// =====================================================================================================================
// one script or uploaded file materialized on the target as the step details panel renders it
export type StepFileView = {
    index: number;
    remotePath: string;
    content: string;
    isTruncated: boolean;
};

// =====================================================================================================================
// one STEP_OUTPUT key-value pair emitted by a step
export type StepOutputEntryView = {
    key: string;
    value: string;
};

// =====================================================================================================================
// the secret-masked command, working directory, environment variables, and files recorded for a step run
export type StepExecutionView = {
    destination: string;
    workingDirectory: string;
    commandLine: string;
    shellPreview: string;
    variableCount: number;
    hasVariables: boolean;
    variables: StepVariableEntryJsonType[];
    fileCount: number;
    hasFiles: boolean;
    files: StepFileView[];
};

// =====================================================================================================================
// one step run as a page shows it, with what the step printed, its STEP_OUTPUT entries, and XSS-safe STEP_SUMMARY HTML
export type StepView = {
    key: string;
    number: number;
    name: string;
    targetId: string;
    targetName: string;
    status: RunStatus;
    took: string;
    isOpen: boolean;
    errorMessage: string | null;
    hasOutputs: boolean;
    outputCount: number;
    outputs: StepOutputEntryView[];
    hasSummary: boolean;
    summaryHtml: string | null;
    execution: StepExecutionView | null;
    stdout: LogView;
    stderr: LogView | null;
};

// =====================================================================================================================
// a process run as a page shows it, apart from its steps
export type RunView = {
    runId: string;
    processName: string;
    status: RunStatus;
    source: string;
    requested: TimeView | null;
    started: TimeView | null;
    ended: TimeView | null;
    took: string;
    errorMessage: string | null;
    labels: { name: string; value: string }[];
};

// =====================================================================================================================
// the process run as a page shows it
export function describeRun(run: ProcessRun): RunView {
    const result: RunView = {
        runId: run.runId,
        processName: run.processName,
        status: run.status,
        source: run.source,
        requested: pageFormatModule.formatTime(run.requestedAt),
        started: pageFormatModule.formatTime(run.startedAt),
        ended: pageFormatModule.formatTime(run.endedAt),
        took: pageFormatModule.formatDuration(run.startedAt, run.endedAt),
        errorMessage: run.errorMessage,
        labels: Object.entries(run.labels).map(([name, value]) => ({
            name,
            value,
        })),
    };

    return result;
}

// =====================================================================================================================
// the step runs of a process run as a page shows them, each with what it printed, outputs, and rendered summary HTML
export async function describeSteps(run: ProcessRun, steps: StepRun[]): Promise<StepView[]> {
    const result: StepView[] = await Promise.all(steps.map(async (stepRun: StepRun): Promise<StepView> => {
        const [stdout, stderr, recordedExecution]: [LogView, LogView, StepExecutionJsonType | null] =
            await Promise.all([
                readLog(stepRun.stdoutPath),
                readLog(stepRun.stderrPath),
                StepExecution.read(stepRun.stdoutPath),
            ]);
        let shownStderr: LogView | null = null;
        let execution: StepExecutionView | null = null;

        if (stderr.text !== "") {
            shownStderr = stderr;
        }

        if (recordedExecution !== null) {
            execution = describeExecution(recordedExecution);
        }

        const outputs: StepOutputEntryView[] = Object.entries(stepRun.outputs).map(([key, value]) => ({
            key,
            value,
        }));
        let summaryHtml: string | null = null;

        if (stepRun.summaryMarkdown !== null && stepRun.summaryMarkdown !== "") {
            summaryHtml = stepSummaryMarkdownModule.renderStepSummaryMarkdownHtml(stepRun.summaryMarkdown);
        }

        return {
            key: `${run.runId}/${stepRun.stepId}`,
            number: stepRun.stepIndex + 1,
            name: stepRun.stepName,
            targetId: stepRun.targetId,
            targetName: stepRun.targetName,
            status: stepRun.status,
            took: pageFormatModule.formatDuration(stepRun.startedAt, stepRun.endedAt),
            isOpen: stepRun.status === "failure",
            errorMessage: stepRun.errorMessage,
            hasOutputs: outputs.length > 0,
            outputCount: outputs.length,
            outputs,
            hasSummary: summaryHtml !== null,
            summaryHtml,
            execution,
            stdout,
            stderr: shownStderr,
        };
    }));

    return result;
}

// =====================================================================================================================
// shapes a persisted StepExecutionJsonType into the template model rendered inside steps.html
function describeExecution(execution: StepExecutionJsonType): StepExecutionView {
    const files: StepFileView[] = execution.files.map((file, index: number): StepFileView => ({
        index: index + 1,
        remotePath: file.remotePath,
        content: file.content,
        isTruncated: file.isTruncated,
    }));
    const result: StepExecutionView = {
        destination: execution.destination,
        workingDirectory: execution.workingDirectory,
        commandLine: execution.commandLine,
        shellPreview: execution.shellPreview,
        variableCount: execution.variables.length,
        hasVariables: execution.variables.length > 0,
        variables: execution.variables,
        fileCount: files.length,
        hasFiles: files.length > 0,
        files,
    };

    return result;
}

// =====================================================================================================================
// the end of a log file, or a note when the file is gone
async function readLog(file: string): Promise<LogView> {
    let result: LogView = {
        text: "(the output is gone)",
        isTruncated: false,
    };

    try {
        const handle: fs.FileHandle = await fs.open(file, "r");

        try {
            const size: number = (await handle.stat()).size;
            const length: number = Math.min(size, MAXIMUM_LOG_BYTES);
            const buffer: Buffer = Buffer.alloc(length);

            await handle.read(buffer, 0, length, size - length);
            result = {
                text: buffer.toString("utf8"),
                isTruncated: size > length,
            };
        }
        finally {
            await handle.close();
        }
    }
    catch {
        // the file is gone, which is what the note says
    }

    return result;
}

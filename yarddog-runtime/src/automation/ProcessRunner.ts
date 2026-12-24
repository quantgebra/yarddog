import * as crypto from "node:crypto";
import * as path from "node:path";
import { Mutex } from "async-mutex";
import { Command } from "@quantgebra/yarddog-config/automation/config/Command.ts";
import type { ProcessRunRecorder } from "@quantgebra/yarddog-runtime/automation/ProcessRunRecorder.ts";
import type { ProcessRunRequest } from "@quantgebra/yarddog-runtime/automation/ProcessRunRequest.ts";
import { TargetExecutors } from "@quantgebra/yarddog-runtime/automation/TargetExecutors.ts";
import { ProcessRunResponse } from "@quantgebra/yarddog-runtime/automation/ProcessRunResponse.ts";
import { ProcessRun } from "@quantgebra/yarddog-runtime/automation/ProcessRun.ts";
import { StepExecution } from "@quantgebra/yarddog-runtime/automation/StepExecution.ts";
import { StepLogWriter } from "@quantgebra/yarddog-runtime/automation/StepLogWriter.ts";
import type { Step } from "@quantgebra/yarddog-config/automation/config/Step.ts";
import { StepRun } from "@quantgebra/yarddog-runtime/automation/StepRun.ts";
import type { ResolvedVariables } from "@quantgebra/yarddog-config/automation/config/Variables.ts";
import type { Target } from "@quantgebra/yarddog-config/automation/config/Target.ts";

// =====================================================================================================================
// what one run of a request needs while its steps are run
type RunContext<TSubject> = {
    request: ProcessRunRequest<TSubject>;
    processRun: ProcessRun;
    response: ProcessRunResponse;
    runDirectory: string;
};

// =====================================================================================================================
// runs a request's process: its steps in order, each on every target it selects, one at a time. A run holds the lock of
// its lock scope on every target it uses until it ends, so conflicting runs wait for each other.
export class ProcessRunner {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // a new id of a run: the time, with the characters that a folder name cannot have on every system replaced, and a
    // random part, since the time only has millisecond resolution and runs that start together need to stay distinct
    public static newRunId(): string {
        let timestamp: string = new Date().toISOString();
        timestamp = timestamp.replaceAll(":", "-");
        timestamp = timestamp.replaceAll(".", "-");

        const uniqueSuffix: string = crypto.randomUUID().slice(0, 8);
        const result: string = `${timestamp}-${uniqueSuffix}`;

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // turns a name such as "Say hello, World!" into a form that is safe as a directory name: "say-hello-world". Accents
    // are dropped, every other run of characters outside a-z and 0-9 becomes one dash, and a name with nothing usable
    // in it becomes "step". It is what the folder of a run and of each step's logs is named with.
    public static safeDirectoryName(name: string): string {
        const withoutAccents: string = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
        const slug: string = withoutAccents
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-|-$/g, "");
        let result: string = slug;

        if (slug === "") {
            result = "step";
        }

        return result;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // told about each run whenever it changes
    private readonly processRunRecorder: ProcessRunRecorder;
    // one lock per lock scope and target, so conflicting runs wait for each other
    private readonly resourceMutexes: Map<string, Mutex> = new Map();
    // where the logs of steps are written, in a folder for each run
    private readonly logDirectory: string;
    // where the ssh settings and keys that targets log in with are kept, undefined when the server has none
    private readonly sshDirectory: string | undefined;
    // what runs commands on the targets, found by the type of the target
    public readonly executors: TargetExecutors;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(
        processRunRecorder: ProcessRunRecorder,
        logDirectory: string = path.resolve("yarddog-logs"),
        sshDirectory: string | undefined = undefined,
        executors: TargetExecutors = TargetExecutors.builtIn(),
    ) {
        this.processRunRecorder = processRunRecorder;
        this.logDirectory = logDirectory;
        this.sshDirectory = sshDirectory;
        this.executors = executors;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // starts the run of a request, which is returned at once and goes on in the background
    public start<TSubject>(
        request: ProcessRunRequest<TSubject>,
    ): ProcessRunResponse {
        const processRun: ProcessRun = createProcessRun(request, this.logDirectory);
        const result: ProcessRunResponse = new ProcessRunResponse(processRun);

        result.setBarrier(this.runExclusively(request, processRun, result));

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // waits for the lock of the request's lock scope on every target its steps use, in a fixed order so that two runs
    // that share targets cannot wait for each other, then runs the steps, and lets the locks go when the run ends
    private async runExclusively<TSubject>(
        request: ProcessRunRequest<TSubject>,
        processRun: ProcessRun,
        response: ProcessRunResponse,
    ): Promise<void> {
        const resourceKeys: Set<string> = new Set();
        const releases: (() => void)[] = [];

        for (const step of request.process.steps) {
            for (const target of step.targetsIn(request.targets)) {
                resourceKeys.add(`${request.lockScope}:${target.resourceId()}`);
            }
        }

        try {
            // the run is recorded as waiting its turn, so that whoever looks can see it before it has locks
            await this.processRunRecorder.queued(processRun);

            const sortedResourceKeys: string[] = [...resourceKeys].sort();

            for (const resourceKey of sortedResourceKeys) {
                releases.push(await this.mutexFor(resourceKey).acquire());
            }

            await this.runSteps(request, processRun, response);
        }
        finally {
            for (const release of releases) {
                release();
            }
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the lock of a lock scope on a target, created the first time it is asked for
    private mutexFor(resourceKey: string): Mutex {
        let result: Mutex | undefined = this.resourceMutexes.get(resourceKey);

        if (result === undefined) {
            result = new Mutex();
            this.resourceMutexes.set(resourceKey, result);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // runs the steps of the process in order, each on the targets it selects, and records how the run ended. The first
    // failure ends the run.
    private async runSteps<TSubject>(
        request: ProcessRunRequest<TSubject>,
        processRun: ProcessRun,
        response: ProcessRunResponse,
    ): Promise<void> {
        try {
            const context: RunContext<TSubject> = {
                request,
                processRun,
                response,
                // every step of the run works in one folder on each target, named after the run
                runDirectory: ProcessRunner.safeDirectoryName(processRun.runId),
            };

            // the run has its turn, which is when it starts
            processRun.start(new Date());
            response.processUpdated(processRun);
            await this.processRunRecorder.started(processRun);

            // what the request checks before the steps, which fails the run as a step would
            await request.beforeSteps();

            for (const [index, step] of request.process.steps.entries()) {
                for (const target of step.targetsIn(request.targets)) {
                    await this.runStep(context, step, index, target);
                }
            }

            processRun.succeed(new Date());
            response.processUpdated(processRun);
            await this.processRunRecorder.ended(processRun);
        }
        catch (error) {
            processRun.fail(error, new Date());
            response.processUpdated(processRun);

            try {
                await this.processRunRecorder.ended(processRun);
            }
            catch (recordingError) {
                console.error(`The end of the process run ${processRun.runId} could not be recorded:`, recordingError);
            }

            throw error;
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // runs one step on one target, recording it as it goes; a failure is recorded as the step's and thrown
    private async runStep<TSubject>(
        context: RunContext<TSubject>,
        step: Step<TSubject>,
        index: number,
        target: Target,
    ): Promise<void> {
        const stepId: string = stepRunId(index, step.name, target.name);
        const logWriter: StepLogWriter = await StepLogWriter.create({
            rootDirectory: this.logDirectory,
            deploymentId: context.processRun.runId,
            stepRunId: stepId,
        });
        const stepRun: StepRun = StepRun.live({
            id: crypto.randomUUID(),
            runId: context.processRun.runId,
            stepId,
            stepName: step.name,
            stepIndex: index,
            target,
            logWriter,
            startedAt: new Date(),
        });
        let isRecorded: boolean = false;

        context.processRun.addStep(stepRun);
        context.response.stepUpdated(stepRun);

        try {
            await this.processRunRecorder.stepStarted(stepRun);
            isRecorded = true;

            // working out the command is part of the step, so a failure there is recorded as the step's
            const command: Command = step.command(context.request.subject);
            const resolvedVariables: ResolvedVariables = context.request.resolveVariables(target);

            // what the step is given as a secret, which the variables say and the command says, is hidden in its log
            logWriter.maskSecrets([
                ...resolvedVariables.secrets,
                ...command.secrets.map((name) => command.env[name] ?? ""),
            ]);

            await StepExecution.record({
                stdoutPath: logWriter.stdoutPath,
                target,
                command,
                resolvedVariables,
                runDirectory: context.runDirectory,
            });

            await this.runCommand(target, command, resolvedVariables.values, context.runDirectory, logWriter);

            stepRun.succeed(new Date());
            context.response.stepUpdated(stepRun);
            await this.processRunRecorder.stepEnded(stepRun);
        }
        catch (error) {
            stepRun.fail(error, new Date());
            context.response.stepUpdated(stepRun);

            try {
                console.error(await logWriter.logFailureBlock());
            }
            catch (logError) {
                console.error(
                    `The failure log of the step ${stepRun.stepId} of the run ${stepRun.runId} could not be read:`,
                    logError,
                );
            }

            // a step whose record could not be made has no record to end
            if (isRecorded) {
                try {
                    await this.processRunRecorder.stepEnded(stepRun);
                }
                catch (recordingError) {
                    console.error(
                        `The end of the step ${stepRun.stepId} of the run ${stepRun.runId} could not be recorded:`,
                        recordingError,
                    );
                }
            }

            throw error;
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // runs one command on the target, with what the executor of its type does, with the run's variables added; the
    // command's own variables take precedence
    private async runCommand(
        target: Target,
        command: Command,
        variables: Record<string, string>,
        runDirectory: string,
        logWriter: StepLogWriter,
    ): Promise<void> {
        await this.executors.executorFor(target).run(
            target,
            new Command(
                command.executable,
                command.args,
                {
                    ...variables,
                    ...command.env,
                },
                command.secrets,
                command.uploads,
            ),
            {
                runDirectory,
                output: logWriter,
                sshDirectory: this.sshDirectory,
            },
        );
    }
}

// =====================================================================================================================
function createProcessRun<TSubject>(
    request: ProcessRunRequest<TSubject>,
    logRootDirectory: string,
): ProcessRun {
    const runId: string = request.runId ?? ProcessRunner.newRunId();
    const logDirectory: string = path.join(logRootDirectory, "deployments", runId);

    return ProcessRun.live({
        runId,
        startedAt: new Date(),
        process: request.process,
        source: request.source,
        requestedBy: request.requestedBy,
        requestedByName: request.requestedByName,
        requestedAt: new Date(request.requestedAt),
        labels: request.labels,
        logDirectory,
    });
}

// =====================================================================================================================
function stepRunId(index: number, stepName: string, targetName: string): string {
    const step: string = ProcessRunner.safeDirectoryName(stepName);
    const target: string = ProcessRunner.safeDirectoryName(targetName);

    return `${String(index + 1).padStart(2, "0")}-${step}-${target}`;
}

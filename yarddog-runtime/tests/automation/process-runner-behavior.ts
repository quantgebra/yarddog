import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { MemoryDatabase } from "@quantgebra/yarddog-runtime/tests/support/MemoryDatabase.ts";
import { Command } from "@quantgebra/yarddog-config/automation/config/Command.ts";
import type { CommandUpload } from "@quantgebra/yarddog-config/automation/config/Command.ts";
import { Process } from "@quantgebra/yarddog-config/automation/config/Process.ts";
import { ProcessRunRecorder } from "@quantgebra/yarddog-runtime/automation/ProcessRunRecorder.ts";
import { ProcessRun } from "@quantgebra/yarddog-runtime/automation/ProcessRun.ts";
import { ProcessRunRequest } from "@quantgebra/yarddog-runtime/automation/ProcessRunRequest.ts";
import type { ProcessRunResponse } from "@quantgebra/yarddog-runtime/automation/ProcessRunResponse.ts";
import { ProcessRunner } from "@quantgebra/yarddog-runtime/automation/ProcessRunner.ts";
import { Step } from "@quantgebra/yarddog-config/automation/config/Step.ts";
import { StepRun } from "@quantgebra/yarddog-runtime/automation/StepRun.ts";
import { TargetFilter } from "@quantgebra/yarddog-config/automation/config/TargetFilter.ts";
import type { TargetRunOptions } from "@quantgebra/yarddog-runtime/automation/TargetExecutor.ts";
import type { Target } from "@quantgebra/yarddog-config/automation/config/Target.ts";
import { RunnableTarget } from "@quantgebra/yarddog-runtime/tests/support/RunnableTarget.ts";

const DEMO_PROCESS_ID: string = "c0000000-0000-4000-8000-0000000000d1";

type TargetAction = (targetId: string, subject: string) => Promise<void>;

// =====================================================================================================================
// a step whose command carries the subject, so the fake target can tell which run it belongs to
class DemoStep extends Step<string> {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    public command(subject: string): Command {
        return new Command("demo", [subject], {});
    }
}

// =====================================================================================================================
// a step whose command asks for a folder of the server's machine to be put into the run's folder
class UploadingStep extends Step<string> {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    public command(subject: string): Command {
        const upload: CommandUpload = {
            source: "/packages/app/1.0",
            destination: "local-artifact/app",
        };

        return new Command("demo", [subject], {}, [], [upload]);
    }
}

// =====================================================================================================================
// a target that carries out the scenario's action instead of starting a process
class ActionTarget extends RunnableTarget {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // what the target does with each command it is given
    private readonly action: TargetAction;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(name: string, action: TargetAction, tags: string[] = []) {
        super({
            id: crypto.randomUUID(),
            name,
            workDirectory: "unused",
            tags,
        });
        this.action = action;
    }

    // -----------------------------------------------------------------------------------------------------------------
    public resourceId(): string {
        return "fake";
    }

    // -----------------------------------------------------------------------------------------------------------------
    public async run(command: Command): Promise<void> {
        await this.action(this.name, command.args[0] ?? "");
    }
}

// =====================================================================================================================
async function runScenarios(): Promise<void> {
    const database: MemoryDatabase = await MemoryDatabase.open();

    try {
        const processRunRecorder: ProcessRunRecorder = new ProcessRunRecorder(database.entityManager());
        const processRunner: ProcessRunner = new ProcessRunner(
            processRunRecorder,
            undefined,
            undefined,
            RunnableTarget.executors(),
        );

        await multipleTargetsSucceed(processRunner);
        await multipleTargetsFail(processRunner);
        await resourceLocks(processRunner);
        await runsAndStepsAreRecorded(database);
        await everyStepOfARunWorksInOneFolderNamedAfterTheRun(processRunner);
        await stepsRunOneAfterAnotherEachOnTheTargetsItSelects(processRunner);
        await requestWithAStepThatSelectsNoTargetIsRefused();
        await logsAreWrittenWhereTheRunnerIsToldTo(processRunRecorder);
        await secretsAreGivenToStepsAndHiddenInTheirLogs(processRunRecorder);
        await recorderFailureDuringErrorHandlingDoesNotMaskStepFailure();
        aNameIsMadeSafeAsAFolderName();
    }
    finally {
        await database.close();
    }

    console.log("All ProcessRunner scenarios passed.");
}

// =====================================================================================================================
async function logsAreWrittenWhereTheRunnerIsToldTo(processRunRecorder: ProcessRunRecorder): Promise<void> {
    console.log("8. the logs of a run are written in the folder that the runner was given, in a folder for the run");

    const logDirectory: string = await fs.mkdtemp(path.join(os.tmpdir(), "runner-logs-test-"));

    try {
        const processRunner: ProcessRunner = new ProcessRunner(
            processRunRecorder,
            logDirectory,
            undefined,
            RunnableTarget.executors(),
        );
        const request: ProcessRunRequest<string> = createRequest("logs-project", "1", 1, async () => undefined);
        const response: ProcessRunResponse = processRunner.start(request);

        await response.waitForCompletion();

        const runFolder: string = path.join(logDirectory, "deployments", response.processRun.runId);
        const files: string[] = await fs.readdir(runFolder, { recursive: true });

        // the run says where its logs are, and they are there and nowhere else
        assert.equal(response.processRun.logDirectory, runFolder);
        assert.ok(files.some((file) => file.endsWith("stdout.log")), files.join(", "));
        assert.deepEqual(await fs.readdir(logDirectory), ["deployments"]);
        console.log("PASS\n");
    }
    finally {
        await fs.rm(logDirectory, {
            recursive: true,
            force: true,
        });
    }
}

// =====================================================================================================================
// a step whose command carries a secret of its own, which it says is one
class SecretStep extends Step<string> {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    public command(): Command {
        return new Command("demo", [], { DOWNLOAD_PASSWORD: "step-password-123" }, ["DOWNLOAD_PASSWORD"]);
    }
}

// =====================================================================================================================
// a target that prints the variables that it is given, a piece at a time so that a secret is cut in two, and remembers
// what it was given
class PrintingTarget extends RunnableTarget {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the variables of the command that it was given
    public givenVariables: Record<string, string> = {};

    // -----------------------------------------------------------------------------------------------------------------
    constructor() {
        super({
            id: crypto.randomUUID(),
            name: "printing",
            workDirectory: "unused",
            tags: [],
        });
    }

    // -----------------------------------------------------------------------------------------------------------------
    public resourceId(): string {
        return "printing";
    }

    // -----------------------------------------------------------------------------------------------------------------
    public async run(command: Command, options: TargetRunOptions): Promise<void> {
        const token: string = command.env.TOKEN ?? "";
        const password: string = command.env.DOWNLOAD_PASSWORD ?? "";

        this.givenVariables = command.env;
        options.output?.writeStdout(`token=${token.slice(0, 5)}`);
        options.output?.writeStdout(Buffer.from(`${token.slice(5)} plain=${command.env.PLAIN}\n`));
        options.output?.writeStderr(`password=${password}\n`);
        await options.output?.waitForWrites();
    }
}

// =====================================================================================================================
async function secretsAreGivenToStepsAndHiddenInTheirLogs(processRunRecorder: ProcessRunRecorder): Promise<void> {
    console.log("9. the secrets that a step is given reach it, and are hidden in its log, even when cut in two");

    const logDirectory: string = await fs.mkdtemp(path.join(os.tmpdir(), "runner-secrets-test-"));

    try {
        const processRunner: ProcessRunner = new ProcessRunner(
            processRunRecorder,
            logDirectory,
            undefined,
            RunnableTarget.executors(),
        );
        const target: PrintingTarget = new PrintingTarget();
        const process: Process<string> = new Process<string>(DEMO_PROCESS_ID, "Secret process", "demo/process.json");

        process.addStep(new SecretStep("Secret step", process));

        const response: ProcessRunResponse = processRunner.start(new ProcessRunRequest<string>({
            process,
            subject: "s",
            targets: [target],
            resolveVariables: (askedTarget: Target) => ({
                values: {
                    TOKEN: "environment-token-value",
                    PLAIN: `plain-on-${askedTarget.name}`,
                },
                secrets: ["environment-token-value"],
            }),
            lockScope: "secrets",
            source: "demo",
            requestedBy: "demo-user",
            requestedByName: "Demo User",
            requestedAt: new Date().toISOString(),
            labels: {},
        }));

        await response.waitForCompletion();

        // the step got the real values, those of the run for this target and its own
        assert.equal(target.givenVariables.TOKEN, "environment-token-value");
        assert.equal(target.givenVariables.PLAIN, "plain-on-printing");
        assert.equal(target.givenVariables.DOWNLOAD_PASSWORD, "step-password-123");

        // and the logs have the secrets hidden and everything else as it was
        const runFolder: string = path.join(logDirectory, "deployments", response.processRun.runId);
        const files: string[] = await fs.readdir(runFolder, { recursive: true });
        const stdoutFile: string = files.find((file) => file.endsWith("stdout.log")) ?? "";
        const stderrFile: string = files.find((file) => file.endsWith("stderr.log")) ?? "";
        const stdout: string = await fs.readFile(path.join(runFolder, stdoutFile), "utf8");
        const stderr: string = await fs.readFile(path.join(runFolder, stderrFile), "utf8");

        assert.equal(stdout, "token=*** plain=plain-on-printing\n");
        assert.equal(stderr, "password=***\n");
        console.log("PASS\n");
    }
    finally {
        await fs.rm(logDirectory, {
            recursive: true,
            force: true,
        });
    }
}

// =====================================================================================================================
async function recorderFailureDuringErrorHandlingDoesNotMaskStepFailure(): Promise<void> {
    const failingDatabase: MemoryDatabase = await MemoryDatabase.open();
    let isClosed: boolean = false;
    const originalConsoleError: typeof console.error = console.error;

    console.error = function ignoreExpectedFailureLogs(): void { };

    try {
        const recorder: ProcessRunRecorder = new ProcessRunRecorder(failingDatabase.entityManager());
        const runner: ProcessRunner = new ProcessRunner(
            recorder,
            undefined,
            undefined,
            RunnableTarget.executors(),
        );
        const request: ProcessRunRequest<string> = createRequest(
            "recorder-failure-project",
            "1",
            1,
            async function closeDatabaseAndFail(): Promise<void> {
                await failingDatabase.close();
                isClosed = true;
                throw new Error("step exploded");
            },
        );
        const response: ProcessRunResponse = runner.start(request);

        await assert.rejects(response.waitForCompletion(), /^Error: step exploded$/);
        assert.equal(response.processRun.status, "failure");
        assert.equal(response.processRun.errorMessage, "step exploded");
    }
    finally {
        console.error = originalConsoleError;

        if (!isClosed) {
            await failingDatabase.close();
        }
    }
}

// =====================================================================================================================
function aNameIsMadeSafeAsAFolderName(): void {
    console.log("10. a name is turned into a safe folder name, which names the folder of a run and of a step's logs");

    const cases: Record<string, string> = {
        "Say hello": "say-hello",
        "  Say   Hello, World!  ": "say-hello-world",
        "D\u00e9ployer l'app (v2)": "deployer-l-app-v2",
        "get_repo.artifacts": "get-repo-artifacts",
        "../../etc/passwd": "etc-passwd",
        "a/b\\c": "a-b-c",
        "!!!": "step",
        "": "step",
        "\u65e5\u672c\u8a9e": "step",
    };

    for (const [name, expected] of Object.entries(cases)) {
        assert.equal(ProcessRunner.safeDirectoryName(name), expected, `name: ${JSON.stringify(name)}`);
    }

    console.log("PASS\n");
}

// =====================================================================================================================
async function multipleTargetsSucceed(processRunner: ProcessRunner): Promise<void> {
    console.log("1. one run goes through the targets of a step, and succeeds");

    const request: ProcessRunRequest<string> = createRequest(
        "success-project",
        "1",
        2,
        async function succeed(targetId): Promise<void> {
            console.log(`${targetId} started`);
            await delay(20);
            console.log(`${targetId} finished`);
        },
    );
    const response: ProcessRunResponse = processRunner.start(request);

    await response.waitForCompletion();
    assert.equal(response.processRun.status, "success");
    assert.deepEqual(response.processRun.steps.map((stepRun) => [stepRun.targetName, stepRun.status]), [
        ["target-1", "success"],
        ["target-2", "success"],
    ]);
    console.log("PASS: one run, with the step run on each of the two targets\n");
}

// =====================================================================================================================
async function multipleTargetsFail(processRunner: ProcessRunner): Promise<void> {
    console.log("2. the first failure ends the run, and later targets are not tried");

    const request: ProcessRunRequest<string> = createRequest(
        "failure-project",
        "1",
        2,
        async function fail(targetId): Promise<void> {
            throw new Error(`${targetId} failed`);
        },
    );
    const response: ProcessRunResponse = processRunner.start(request);
    const originalConsoleError: typeof console.error = console.error;
    let failure: unknown;

    console.error = function ignoreExpectedFailureLogs(): void { };

    try {
        await response.waitForCompletion();
    }
    catch (error) {
        failure = error;
    }
    finally {
        console.error = originalConsoleError;
    }

    assert.ok(failure instanceof Error);
    assert.equal(failure.message, "target-1 failed");
    assert.equal(response.processRun.status, "failure");
    assert.deepEqual(response.processRun.steps.map((stepRun) => [stepRun.targetName, stepRun.status]), [
        ["target-1", "failure"],
    ]);
    console.log("PASS: the failure was reported and target-2 was never tried\n");
}

// =====================================================================================================================
async function resourceLocks(processRunner: ProcessRunner): Promise<void> {
    console.log("3. Resource locks");

    const events: string[] = [];
    let activeRuns: number = 0;
    let maximumActiveRuns: number = 0;

    async function trackRun(_targetId: string, subject: string): Promise<void> {
        activeRuns++;
        maximumActiveRuns = Math.max(maximumActiveRuns, activeRuns);
        events.push(`${subject} started`);
        await delay(50);
        events.push(`${subject} finished`);
        activeRuns--;
    }

    const firstProcessRunResponse: ProcessRunResponse = processRunner.start(
        createRequest("project-a", "1", 1, trackRun),
    );

    await delay(10);

    const unrelatedProcessRunResponse: ProcessRunResponse = processRunner.start(
        createRequest("project-b", "1", 1, trackRun),
    );
    const conflictingProcessRunResponse: ProcessRunResponse = processRunner.start(
        createRequest("project-a", "2", 1, trackRun),
    );

    await firstProcessRunResponse.waitForCompletion();
    await unrelatedProcessRunResponse.waitForCompletion();
    await conflictingProcessRunResponse.waitForCompletion();

    console.log(events.join("\n"));
    const firstFinished: number = events.indexOf("project-a-1 finished");

    assert.equal(maximumActiveRuns, 2);
    assert.ok(events.indexOf("project-b-1 started") < firstFinished);
    assert.ok(events.indexOf("project-a-2 started") > firstFinished);
    console.log("PASS: unrelated run proceeded while conflicting run waited\n");
}

// =====================================================================================================================
// the runs of the earlier scenarios were all reported to the recorder, each with its step
async function runsAndStepsAreRecorded(database: MemoryDatabase): Promise<void> {
    console.log("4. every run and its steps are recorded in the database, with how they ended");

    const records: ProcessRun[] = await database.entityManager().fork().find(ProcessRun, {});
    const succeededProcessRun: ProcessRun | undefined = records.find(
        (record) => record.labels.scenario === "success-project-1",
    );
    const failedProcessRun: ProcessRun | undefined = records.find(
        (record) => record.labels.scenario === "failure-project-1",
    );

    assert.equal(succeededProcessRun?.status, "success");
    assert.equal(succeededProcessRun?.processId, DEMO_PROCESS_ID);
    assert.equal(succeededProcessRun?.processName, "Demo process");
    assert.equal(succeededProcessRun?.source, "demo");
    assert.notEqual(succeededProcessRun?.endedAt, null);
    assert.equal(failedProcessRun?.status, "failure");
    assert.equal(failedProcessRun?.errorMessage, "target-1 failed");

    const steps: StepRun[] = await database.entityManager().fork().find(StepRun, {});
    const stepsOf: (runId: string | undefined) => string[][] = (runId: string | undefined) => steps
        .filter((stepRun) => stepRun.runId === runId)
        .map((stepRun) => [stepRun.stepName, stepRun.targetName, stepRun.status]);

    assert.deepEqual(stepsOf(succeededProcessRun?.runId), [
        ["Demo step", "target-1", "success"],
        ["Demo step", "target-2", "success"],
    ]);
    assert.deepEqual(stepsOf(failedProcessRun?.runId), [["Demo step", "target-1", "failure"]]);
    console.log("PASS\n");
}

// =====================================================================================================================
// remembers the run folder and the command of every call, instead of running anything
class FolderRecordingTarget extends RunnableTarget {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the run folder each call was given, in order
    public readonly runDirectories: string[] = [];
    // the uploads each call was given, in order
    public readonly uploads: CommandUpload[][] = [];

    // -----------------------------------------------------------------------------------------------------------------
    constructor() {
        super({
            id: crypto.randomUUID(),
            name: "folder-recording",
            workDirectory: "unused",
            tags: [],
        });
    }

    // -----------------------------------------------------------------------------------------------------------------
    public resourceId(): string {
        return "folder-recording";
    }

    // -----------------------------------------------------------------------------------------------------------------
    public async run(command: Command, options: TargetRunOptions): Promise<void> {
        this.runDirectories.push(options.runDirectory);
        this.uploads.push(command.uploads);
    }
}

// =====================================================================================================================
async function everyStepOfARunWorksInOneFolderNamedAfterTheRun(
    processRunner: ProcessRunner,
): Promise<void> {
    console.log("5. every step of a run gets the same run folder, named after the run, and the uploads it asks for");

    const target: FolderRecordingTarget = new FolderRecordingTarget();
    const process: Process<string> = new Process<string>(
        crypto.randomUUID(),
        "Two steps",
        "demo/process.json",
    );

    process.addStep(new DemoStep("First", process));
    process.addStep(new UploadingStep("Second", process));

    const response: ProcessRunResponse = processRunner.start(new ProcessRunRequest<string>({
        process,
        subject: "s",
        targets: [target],
        resolveVariables: () => ({ values: {}, secrets: [] }),
        lockScope: "folders",
        source: "demo",
        requestedBy: "demo-user",
        requestedByName: "Demo User",
        requestedAt: new Date().toISOString(),
        labels: {},
    }));

    await response.waitForCompletion();

    // the folder name is the run id made safe as a folder name, which also makes it lower case
    const runDirectory: string = response.processRun.runId.toLowerCase();

    assert.deepEqual(target.runDirectories, [runDirectory, runDirectory]);
    assert.match(runDirectory, /^[0-9a-z-]+$/);

    // the runner adds the run's variables to a step's command without losing what the step asked to have delivered
    const expectedUploads: CommandUpload[] = [
        {
            source: "/packages/app/1.0",
            destination: "local-artifact/app",
        },
    ];

    assert.deepEqual(target.uploads, [[], expectedUploads]);
    console.log("PASS\n");
}

// =====================================================================================================================
async function stepsRunOneAfterAnotherEachOnTheTargetsItSelects(processRunner: ProcessRunner): Promise<void> {
    console.log("6. steps run in order, each on the targets it selects, one step finishing before the next starts");

    const calls: string[] = [];
    const record: TargetAction = async (targetName: string, subject: string): Promise<void> => {
        calls.push(`${subject}@${targetName}`);
    };
    const targets: ActionTarget[] = [
        new ActionTarget("web-1", record, ["web"]),
        new ActionTarget("web-2", record, ["web"]),
        new ActionTarget("db-1", record, ["db"]),
    ];
    const process: Process<string> = new Process<string>(crypto.randomUUID(), "Two kinds", "demo/process.json");
    const migrate: DemoStep = new DemoStep("migrate", process);
    const rollout: DemoStep = new DemoStep("rollout", process);
    const everywhere: DemoStep = new DemoStep("check", process);

    migrate.targetFilter = new TargetFilter({ allOf: ["db"], anyOf: [], noneOf: [] });
    rollout.targetFilter = new TargetFilter({ allOf: ["web"], anyOf: [], noneOf: [] });
    process.addStep(migrate);
    process.addStep(rollout);
    process.addStep(everywhere);

    const response: ProcessRunResponse = processRunner.start(new ProcessRunRequest<string>({
        process,
        subject: "s",
        targets,
        resolveVariables: () => ({ values: {}, secrets: [] }),
        lockScope: "steps",
        source: "demo",
        requestedBy: "demo-user",
        requestedByName: "Demo User",
        requestedAt: new Date().toISOString(),
        labels: {},
    }));

    await response.waitForCompletion();
    assert.deepEqual(calls, ["s@db-1", "s@web-1", "s@web-2", "s@web-1", "s@web-2", "s@db-1"]);
    assert.deepEqual(
        response.processRun.steps.map((stepRun) => stepRun.stepId),
        [
            "01-migrate-db-1",
            "02-rollout-web-1",
            "02-rollout-web-2",
            "03-check-web-1",
            "03-check-web-2",
            "03-check-db-1",
        ],
    );
    console.log("PASS\n");
}

// =====================================================================================================================
async function requestWithAStepThatSelectsNoTargetIsRefused(): Promise<void> {
    console.log("7. a request is refused when one of its steps selects none of the targets");

    const process: Process<string> = new Process<string>(crypto.randomUUID(), "Needs a db", "demo/process.json");
    const step: DemoStep = new DemoStep("migrate", process);

    step.targetFilter = new TargetFilter({ allOf: ["db"], anyOf: [], noneOf: [] });
    process.addStep(step);

    assert.throws(
        () => new ProcessRunRequest<string>({
            process,
            subject: "s",
            targets: [new ActionTarget("web-1", async () => { }, ["web"])],
            resolveVariables: () => ({ values: {}, secrets: [] }),
            lockScope: "refused",
            source: "demo",
            requestedBy: "demo-user",
            requestedByName: "Demo User",
            requestedAt: new Date().toISOString(),
            labels: {},
        }),
        /The step "migrate" of the process "Needs a db" selects none of the targets: web-1\./,
    );
    console.log("PASS\n");
}

// =====================================================================================================================
// the subject is a plain string, which shows that the automation code does not depend on the deployment domain
function createRequest(
    lockScope: string,
    version: string,
    targetCount: number,
    action: TargetAction,
): ProcessRunRequest<string> {
    const targets: ActionTarget[] = [];

    for (let index = 0; index < targetCount; index++) {
        targets.push(new ActionTarget(`target-${index + 1}`, action));
    }

    const process: Process<string> = new Process<string>(
        DEMO_PROCESS_ID,
        "Demo process",
        "demo/process.json",
    );

    process.addStep(new DemoStep("Demo step", process));

    return new ProcessRunRequest<string>({
        process,
        subject: `${lockScope}-${version}`,
        targets,
        resolveVariables: () => ({
            values: {},
            secrets: [],
        }),
        lockScope,
        source: "demo",
        requestedBy: "demo-user",
        requestedByName: "Demo User",
        requestedAt: new Date().toISOString(),
        labels: { scenario: `${lockScope}-${version}` },
    });
}

// =====================================================================================================================
function delay(milliseconds: number): Promise<void> {
    return new Promise(function wait(resolve): void {
        setTimeout(resolve, milliseconds);
    });
}

// the whole run of the package's behaviors is one test until its scenarios are split
// into tests of their own
test("all scenarios", async () => {
    await runScenarios();
});

import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { Command } from "@quantgebra/yarddog-config/automation/config/Command.ts";
import { Process } from "@quantgebra/yarddog-config/automation/config/Process.ts";
import { MemoryDatabase } from "@quantgebra/yarddog-runtime/tests/support/MemoryDatabase.ts";
import { ProcessRun } from "@quantgebra/yarddog-runtime/automation/ProcessRun.ts";
import { ProcessRunRecorder } from "@quantgebra/yarddog-runtime/automation/ProcessRunRecorder.ts";
import { StepLogWriter } from "@quantgebra/yarddog-runtime/automation/StepLogWriter.ts";
import { StepRun } from "@quantgebra/yarddog-runtime/automation/StepRun.ts";
import { Target } from "@quantgebra/yarddog-config/automation/config/Target.ts";

// =====================================================================================================================
// a target that is only named by the runs the scenarios build
class NamedTarget extends Target {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    constructor(name: string) {
        super({
            id: crypto.randomUUID(),
            name,
            type: "named",
            workDirectory: "unused",
            tags: [],
        });
    }

    // -----------------------------------------------------------------------------------------------------------------
    public resourceId(): string {
        return this.name;
    }

    // -----------------------------------------------------------------------------------------------------------------
    public async run(_command: Command): Promise<void> { }
}

// =====================================================================================================================
async function runScenarios(): Promise<void> {
    const database: MemoryDatabase = await MemoryDatabase.open();

    try {
        await runAndStepsAreSavedAndUpdated(database);
    }
    finally {
        await database.close();
    }

    console.log("All process run recorder scenarios passed.");
}

// =====================================================================================================================
async function runAndStepsAreSavedAndUpdated(database: MemoryDatabase): Promise<void> {
    console.log("1. a run and its steps are recorded as they progress, with the labels and the times kept intact");

    const processRunRecorder: ProcessRunRecorder = new ProcessRunRecorder(database.entityManager());
    const logRoot: string = await fs.mkdtemp(path.join(os.tmpdir(), "records-test-"));

    try {
        const target: NamedTarget = new NamedTarget("web-1");
        const process: Process<string> = new Process<string>(
            "c0000000-0000-4000-8000-000000000012",
            "Deploy",
            "deploy.json",
        );
        const run: ProcessRun = ProcessRun.live({
            runId: "run-1",
            startedAt: new Date("2026-01-01T00:00:02.000Z"),
            process,
            source: "test",
            requestedBy: "user-1",
            requestedByName: "User One",
            requestedAt: new Date("2026-01-01T00:00:00.000Z"),
            labels: {
                projectId: "project-1",
                environmentId: "dev",
            },
            logDirectory: path.join(logRoot, "run-1"),
        });

        await processRunRecorder.queued(run);
        run.start(new Date("2026-01-01T00:00:03.000Z"));
        await processRunRecorder.started(run);

        const logWriter: StepLogWriter = await StepLogWriter.create({
            rootDirectory: logRoot,
            deploymentId: "run-1",
            stepRunId: "01-hello",
        });
        const stepRun: StepRun = StepRun.live({
            id: crypto.randomUUID(),
            runId: "run-1",
            stepId: "01-hello",
            stepName: "Hello",
            stepIndex: 0,
            target,
            logWriter,
            startedAt: new Date("2026-01-01T00:00:04.000Z"),
        });

        run.addStep(stepRun);
        await processRunRecorder.stepStarted(stepRun);
        stepRun.succeed(new Date("2026-01-01T00:00:05.000Z"));
        await processRunRecorder.stepEnded(stepRun);
        run.succeed(new Date("2026-01-01T00:00:06.000Z"));
        await processRunRecorder.ended(run);

        const runs: ProcessRun[] = await database.entityManager().fork().find(
            ProcessRun,
            {},
        );
        const steps: StepRun[] = await database.entityManager().fork().find(
            StepRun,
            {},
        );

        assert.equal(runs.length, 1);
        assert.equal(runs[0]?.processId, "c0000000-0000-4000-8000-000000000012");
        assert.equal(runs[0]?.processName, "Deploy");
        assert.equal(runs[0]?.status, "success");
        assert.equal(runs[0]?.startedAt.toISOString(), "2026-01-01T00:00:03.000Z");
        assert.equal(runs[0]?.endedAt?.toISOString(), "2026-01-01T00:00:06.000Z");
        assert.equal(runs[0]?.requestedBy, "user-1");
        assert.equal(runs[0]?.requestedByName, "User One");
        assert.deepEqual(runs[0]?.labels, { projectId: "project-1", environmentId: "dev" });
        assert.equal(steps.length, 1);
        assert.equal(steps[0]?.id, stepRun.id);
        assert.equal(steps[0]?.stepId, "01-hello");
        assert.equal(steps[0]?.runId, "run-1");
        assert.equal(steps[0]?.stepIndex, 0);
        assert.equal(steps[0]?.targetId, target.id);
        assert.equal(steps[0]?.targetName, "web-1");
        assert.equal(steps[0]?.status, "success");
        assert.equal(steps[0]?.startedAt.toISOString(), "2026-01-01T00:00:04.000Z");
        assert.equal(steps[0]?.endedAt?.toISOString(), "2026-01-01T00:00:05.000Z");
        assert.equal(steps[0]?.stdoutPath, logWriter.stdoutPath);
    }
    finally {
        await fs.rm(logRoot, { recursive: true, force: true });
    }

    console.log("PASS\n");
}

// the whole run of the package's behaviors is one test until its scenarios are split
// into tests of their own
test("all scenarios", async () => {
    await runScenarios();
});

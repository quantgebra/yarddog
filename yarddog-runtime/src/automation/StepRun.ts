import type { EntityManager } from "@mikro-orm/core";
import { EntitySchema } from "@mikro-orm/core";
import type { RunStatus } from "@quantgebra/yarddog-runtime/automation/RunStatus.ts";
import type { Target } from "@quantgebra/yarddog-config/automation/config/Target.ts";
import type { StepLogWriter } from "@quantgebra/yarddog-runtime/automation/StepLogWriter.ts";

// =====================================================================================================================
// what a step run is made of when it starts
export type StepRunInput = {
    id: string;
    runId: string;
    stepId: string;
    stepIndex: number;
    stepName: string;
    target: Target;
    logWriter: StepLogWriter;
    startedAt: Date;
};

// =====================================================================================================================
// one step of a process run on one of the targets the step selects: when it started and ended, how it ended, and where
// its output went. Like the process run, the runner follows it in memory (live) and the recorder makes and changes its
// record. It names its target by id, and keeps the name the target had, so that it stays readable after the
// configuration changes.
export class StepRun {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // the step run as the runner follows it in memory while it goes on; it is not a record of the database, whose
    // record the recorder makes with create
    public static live(input: StepRunInput): StepRun {
        return new StepRun(input);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // makes the record of a step run in the transaction, which inserts it when it commits
    public static create(entityManager: EntityManager, input: StepRunInput): StepRun {
        const result: StepRun = new StepRun(input);

        entityManager.persist(result);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the step run with the id, null when there is none
    public static async findById(entityManager: EntityManager, id: string): Promise<StepRun | null> {
        return entityManager.findOne(StepRun, { id });
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the step runs of a process run, in the order they ran
    public static async listByRun(entityManager: EntityManager, runId: string): Promise<StepRun[]> {
        return entityManager.find(
            StepRun,
            { runId },
            { orderBy: { stepId: "asc" } },
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the most recent step runs that executed on a target, the latest first
    public static async listByTarget(
        entityManager: EntityManager,
        targetId: string,
        limit: number,
    ): Promise<StepRun[]> {
        return entityManager.find(
            StepRun,
            { targetId },
            {
                orderBy: { startedAt: "desc" },
                limit,
            },
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // ends the step runs that were going on, as failed with the message
    public static async failRunning(entityManager: EntityManager, message: string, endedAt: Date): Promise<void> {
        for (const step of await entityManager.find(StepRun, { status: "running" })) {
            step.fail(message, endedAt);
        }
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the id of the step run, which the live one and its record share
    public readonly id: string;
    // id of the run the step belongs to
    public readonly runId: string;
    // identifier unique within the run: the step and the target together
    public readonly stepId: string;
    // position of the step in the process
    public readonly stepIndex: number;
    // name of the step that is run
    public readonly stepName: string;
    // id of the target the step runs on
    public readonly targetId: string;
    // name the target had when the step was run
    public readonly targetName: string;
    // when the step started
    public readonly startedAt: Date;
    // file the step's stdout is written to
    public readonly stdoutPath: string;
    // file the step's stderr is written to
    public readonly stderrPath: string;
    // how the step is going
    public status: RunStatus;
    // when the step ended, null while it runs
    public endedAt: Date | null;
    // why the step failed, null unless it failed
    public errorMessage: string | null;
    // the target the step runs on; not stored, so a step loaded from the database does not have it
    public readonly target: Target;
    // where the step's output is written; not stored, so a step loaded from the database does not have it
    public readonly logWriter: StepLogWriter;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(input: StepRunInput) {
        this.id = input.id;
        this.runId = input.runId;
        this.stepId = input.stepId;
        this.stepIndex = input.stepIndex;
        this.stepName = input.stepName;
        this.targetId = input.target.id;
        this.targetName = input.target.name;
        this.startedAt = input.startedAt;
        this.stdoutPath = input.logWriter.stdoutPath;
        this.stderrPath = input.logWriter.stderrPath;
        this.status = "running";
        this.endedAt = null;
        this.errorMessage = null;
        this.target = input.target;
        this.logWriter = input.logWriter;
    }

    // -----------------------------------------------------------------------------------------------------------------
    public succeed(at: Date): void {
        this.status = "success";
        this.endedAt = at;
    }

    // -----------------------------------------------------------------------------------------------------------------
    public fail(error: unknown, at: Date): void {
        this.status = "failure";
        this.endedAt = at;
        this.errorMessage = describeError(error);
    }
}

// =====================================================================================================================
// how a step run is stored: one step of a process run on one target, with the files its output went to
export const StepRunSchema: EntitySchema<StepRun> =
    new EntitySchema<StepRun>({
        class: StepRun,
        tableName: "step_run",
        properties: {
            id: {
                type: "string",
                primary: true,
            },
            runId: {
                type: "string",
                index: true,
            },
            stepId: { type: "string" },
            stepIndex: { type: "integer" },
            stepName: { type: "string" },
            targetId: { type: "string" },
            targetName: { type: "string" },
            startedAt: { type: "Date" },
            stdoutPath: { type: "text" },
            stderrPath: { type: "text" },
            status: { type: "string" },
            endedAt: {
                type: "Date",
                nullable: true,
            },
            errorMessage: {
                type: "text",
                nullable: true,
            },
            // the target and where the step's output is written, which are kept in memory and not stored
            target: {
                type: "json",
                persist: false,
            },
            logWriter: {
                type: "json",
                persist: false,
            },
        },
        uniques: [{ properties: ["runId", "stepId"] }],
    });

// =====================================================================================================================
function describeError(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

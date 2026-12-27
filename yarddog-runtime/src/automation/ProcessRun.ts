import type { EntityManager, FilterQuery } from "@mikro-orm/core";
import { EntitySchema } from "@mikro-orm/core";
import type { Process } from "@quantgebra/yarddog-config/automation/config/Process.ts";
import type { RunStatus } from "@quantgebra/yarddog-runtime/automation/RunStatus.ts";
import { StepRun } from "@quantgebra/yarddog-runtime/automation/StepRun.ts";
import * as recordSearchModule from "@quantgebra/yarddog-runtime/RecordSearch.ts";

// =====================================================================================================================
// which process runs to list: the most recent ones, optionally only those of one process or with one status
export type ProcessRunFilter = {
    processId?: string | undefined;
    status?: RunStatus | undefined;
    search?: string | undefined;
    limit: number;
    offset?: number | undefined;
};

// =====================================================================================================================
// what a run is made of when it is requested
export type ProcessRunInput = {
    runId: string;
    startedAt: Date;
    process: Process<unknown>;
    source: string;
    requestedBy: string;
    requestedByName: string;
    requestedAt: Date;
    labels: Record<string, string>;
    logDirectory: string;
};

// =====================================================================================================================
// one run of a process, which is what a request to run a process becomes: who asked and when, how it went, and the runs
// of its steps, each on one of the targets that the step selects. The runner follows a run in memory for as long as it
// goes on (live), and the recorder makes its record and changes it, in a transaction for each change, as the run goes.
// It names its process by id, and keeps the name it had, so that it stays readable after the configuration changes.
export class ProcessRun {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // the run as the runner follows it in memory while it goes on, with its process and the steps it starts; it is not
    // a record of the database, whose record the recorder makes with create
    public static live(input: ProcessRunInput): ProcessRun {
        return new ProcessRun(input);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // makes the record of a run in the transaction, which inserts it when it commits
    public static create(entityManager: EntityManager, input: ProcessRunInput): ProcessRun {
        const result: ProcessRun = new ProcessRun(input);

        entityManager.persist(result);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the most recent process runs that fit the filter, the latest first, without their step runs
    public static async listRecent(entityManager: EntityManager, filter: ProcessRunFilter): Promise<ProcessRun[]> {
        const where: FilterQuery<ProcessRun> = ProcessRun.whereOf(entityManager, filter);
        const result: ProcessRun[] = await entityManager.find(
            ProcessRun,
            where,
            {
                orderBy: { startedAt: "desc", runId: "desc" },
                limit: filter.limit,
                offset: filter.offset ?? 0,
            },
        );

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // how many process runs fit the filters, without the page limit
    public static async countRecent(entityManager: EntityManager, filter: ProcessRunFilter): Promise<number> {
        const where: FilterQuery<ProcessRun> = ProcessRun.whereOf(entityManager, filter);
        const result: number = await entityManager.count(ProcessRun, where);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the process run with the id, null when there is none
    public static async findById(entityManager: EntityManager, runId: string): Promise<ProcessRun | null> {
        return entityManager.findOne(ProcessRun, { runId });
    }

    // -----------------------------------------------------------------------------------------------------------------
    // ends the runs, and their steps, that were waiting or going on when the server stopped, as failed with the
    // message, since nothing is running them any more; returns how many runs there were
    public static async failInterrupted(entityManager: EntityManager, message: string): Promise<number> {
        const endedAt: Date = new Date();
        const runs: ProcessRun[] = await entityManager.find(ProcessRun, { status: { $in: ["queued", "running"] } });

        for (const run of runs) {
            run.fail(message, endedAt);
        }

        await StepRun.failRunning(entityManager, message, endedAt);

        return runs.length;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // combines process and status filters with process, source, and requester search
    private static whereOf(entityManager: EntityManager, filter: ProcessRunFilter): FilterQuery<ProcessRun> {
        const where: FilterQuery<ProcessRun> = {};

        if (filter.processId !== undefined) {
            where.processId = filter.processId;
        }

        if (filter.status !== undefined) {
            where.status = filter.status;
        }

        if (filter.search !== undefined && filter.search !== "") {
            where.$or = [
                { processName: recordSearchModule.textContains(entityManager, filter.search) },
                { source: recordSearchModule.textContains(entityManager, filter.search) },
                { requestedByName: recordSearchModule.textContains(entityManager, filter.search) },
            ];
        }

        return where;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // identifier unique across runs, also the name of the run's log folder
    public readonly runId: string;
    // id of the process that is run
    public readonly processId: string;
    // name the process had when it was run
    public readonly processName: string;
    // who asked, such as cli or cron
    public readonly source: string;
    // id of the user who asked
    public readonly requestedBy: string;
    // name the user had when they asked
    public readonly requestedByName: string;
    // when the request was made
    public readonly requestedAt: Date;
    // descriptive values supplied by whoever made the request
    public readonly labels: Record<string, string>;
    // folder holding the run's trace and logs
    public readonly logDirectory: string;
    // when the run was made, which is when it started unless it had to wait for its turn
    public startedAt: Date;
    // how the run is going: it waits its turn, which is the first state, and then goes on until it ends
    public status: RunStatus;
    // when the run ended, null while it runs
    public endedAt: Date | null;
    // why the run failed, null unless it failed
    public errorMessage: string | null;
    // the process that is run; not stored, so a run loaded from the database does not have it
    public readonly process: Process<unknown>;
    // the runs of the steps started so far, which the runner follows in memory; not stored with the run, so a run
    // loaded from the database does not have them
    public readonly steps: StepRun[];

    // -----------------------------------------------------------------------------------------------------------------
    constructor(input: ProcessRunInput) {
        this.runId = input.runId;
        this.processId = input.process.id;
        this.processName = input.process.name;
        this.source = input.source;
        this.requestedBy = input.requestedBy;
        this.requestedByName = input.requestedByName;
        this.requestedAt = input.requestedAt;
        this.labels = input.labels;
        this.logDirectory = input.logDirectory;
        this.startedAt = input.startedAt;
        this.status = "queued";
        this.endedAt = null;
        this.errorMessage = null;
        this.process = input.process;
        this.steps = [];
    }

    // -----------------------------------------------------------------------------------------------------------------
    // notes that the run has had its turn and is going on, which is when it started
    public start(at: Date): void {
        this.status = "running";
        this.startedAt = at;
    }

    // -----------------------------------------------------------------------------------------------------------------
    public addStep(stepRun: StepRun): void {
        this.steps.push(stepRun);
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
// how a process run is stored: one run of a process; its process and its step runs are kept in memory, and the step
// runs are stored with their own schema
export const ProcessRunSchema: EntitySchema<ProcessRun> =
    new EntitySchema<ProcessRun>({
        class: ProcessRun,
        tableName: "process_run",
        properties: {
            runId: {
                type: "string",
                primary: true,
            },
            processId: { type: "string" },
            processName: { type: "string" },
            source: { type: "string" },
            requestedBy: {
                type: "string",
                default: "",
            },
            requestedByName: {
                type: "string",
                default: "",
            },
            requestedAt: { type: "Date" },
            labels: { type: "json" },
            logDirectory: { type: "text" },
            startedAt: { type: "Date" },
            status: { type: "string" },
            endedAt: {
                type: "Date",
                nullable: true,
            },
            errorMessage: {
                type: "text",
                nullable: true,
            },
            // the parts of a run that are kept in memory and not stored: its process and its step runs
            process: {
                type: "json",
                persist: false,
            },
            steps: {
                type: "json",
                persist: false,
            },
        },
    });

// =====================================================================================================================
function describeError(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

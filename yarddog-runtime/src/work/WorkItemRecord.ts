import type { EntityManager } from "@mikro-orm/core";
import { EntitySchema } from "@mikro-orm/core";

// =====================================================================================================================
// how a work item is going: it waits for the worker, which takes it and does it, and then it has succeeded or failed
export type WorkItemStatus = "queued" | "running" | "succeeded" | "failed";

// =====================================================================================================================
// what a new work item is made of: what kind of work it is and what it is given, the work that it must not run at once
// with (none when it is empty), and who asked when
export type WorkItemInput = {
    id: string;
    kind: string;
    payload: unknown;
    lockScopes: string[];
    requestedBy: string;
    requestedByName: string;
    requestedAt: Date;
};

// =====================================================================================================================
// the stored record of a piece of work that a request asked for and the worker does after it, so that the request is
// answered at once: making a release, reading a config repository. The request makes the item in its transaction; the
// worker takes it, does the work outside any transaction, and keeps what it made, or why it failed, with the item. The
// payload is the item's kind's own, which the kind checks when the work is done.
export class WorkItemRecord {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // makes a work item that waits for the worker, in the transaction, which inserts it when it commits
    public static create(entityManager: EntityManager, input: WorkItemInput): WorkItemRecord {
        const result: WorkItemRecord = new WorkItemRecord(input);

        entityManager.persist(result);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the work item with the id, null when there is none
    public static async findById(entityManager: EntityManager, id: string): Promise<WorkItemRecord | null> {
        return entityManager.findOne(WorkItemRecord, { id });
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the work items that wait for the worker, the oldest first
    public static async listQueued(entityManager: EntityManager): Promise<WorkItemRecord[]> {
        return entityManager.find(WorkItemRecord, { status: "queued" }, { orderBy: { requestedAt: "asc" } });
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the most recent work items of a kind, the latest first
    public static async listRecent(
        entityManager: EntityManager,
        kind: string,
        limit: number,
    ): Promise<WorkItemRecord[]> {
        return entityManager.find(
            WorkItemRecord,
            { kind },
            {
                orderBy: { requestedAt: "desc" },
                limit,
            },
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the work items of a kind that wait for the worker or are being done, the oldest first
    public static async listPending(entityManager: EntityManager, kind: string): Promise<WorkItemRecord[]> {
        return entityManager.find(
            WorkItemRecord,
            {
                kind,
                status: { $in: ["queued", "running"] },
            },
            { orderBy: { requestedAt: "asc" } },
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the work items that the worker is doing, or was doing when the server stopped
    public static async listRunning(entityManager: EntityManager): Promise<WorkItemRecord[]> {
        return entityManager.find(WorkItemRecord, { status: "running" });
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // identifier unique across work items
    public readonly id: string;
    // the kind of work, which says which worker's handler does it and what its payload is
    public readonly kind: string;
    // what the work is given, which its kind checks
    public readonly payload: unknown;
    // the work that this must not run at once with: it waits while another item that has one of these is being done,
    // such as a change of the config repositories, or a deployment to a target of the same project
    public readonly lockScopes: string[];
    // id of the user who asked
    public readonly requestedBy: string;
    // name the user had when they asked
    public readonly requestedByName: string;
    // when the request was made
    public readonly requestedAt: Date;
    // how the work is going
    public status: WorkItemStatus;
    // when the worker took it, null before
    public startedAt: Date | null;
    // when it ended, null before
    public endedAt: Date | null;
    // what the work made, which its kind says, such as the id of the release; null before it succeeded
    public result: unknown;
    // why the work failed, null unless it failed
    public errorMessage: string | null;
    // what was wrong, a line each, when the work said more than why it failed; empty otherwise
    public errorDetails: string[];

    // -----------------------------------------------------------------------------------------------------------------
    constructor(input: WorkItemInput) {
        this.id = input.id;
        this.kind = input.kind;
        this.payload = input.payload;
        this.lockScopes = input.lockScopes;
        this.requestedBy = input.requestedBy;
        this.requestedByName = input.requestedByName;
        this.requestedAt = input.requestedAt;
        this.status = "queued";
        this.startedAt = null;
        this.endedAt = null;
        this.result = null;
        this.errorMessage = null;
        this.errorDetails = [];
    }

    // -----------------------------------------------------------------------------------------------------------------
    // notes that the worker has taken the item
    public start(at: Date): void {
        this.status = "running";
        this.startedAt = at;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // notes that the work was done, with what it made
    public succeed(result: unknown, at: Date): void {
        this.status = "succeeded";
        this.result = result;
        this.endedAt = at;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // notes that the work failed, why, and what was wrong
    public fail(message: string, details: string[], at: Date): void {
        this.status = "failed";
        this.errorMessage = message;
        this.errorDetails = details;
        this.endedAt = at;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // whether the work has ended, either way
    public hasEnded(): boolean {
        return this.status === "succeeded" || this.status === "failed";
    }
}

// =====================================================================================================================
// how a work item is stored: one row for each piece of work that was asked for
export const WorkItemRecordSchema: EntitySchema<WorkItemRecord> =
    new EntitySchema<WorkItemRecord>({
        class: WorkItemRecord,
        tableName: "work_item",
        properties: {
            id: {
                type: "string",
                primary: true,
            },
            kind: { type: "string" },
            payload: { type: "json" },
            lockScopes: { type: "json" },
            requestedBy: { type: "string" },
            requestedByName: { type: "string" },
            requestedAt: { type: "Date" },
            status: { type: "string" },
            startedAt: {
                type: "Date",
                nullable: true,
            },
            endedAt: {
                type: "Date",
                nullable: true,
            },
            result: {
                type: "json",
                nullable: true,
            },
            errorMessage: {
                type: "text",
                nullable: true,
            },
            errorDetails: { type: "json" },
        },
        indexes: [{ properties: ["status", "requestedAt"] }],
    });

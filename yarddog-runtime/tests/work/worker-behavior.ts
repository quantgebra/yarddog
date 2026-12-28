import { test, vi } from "vitest";
import * as assert from "node:assert/strict";
import * as crypto from "node:crypto";
import type { EntityManager } from "@mikro-orm/core";
import { MemoryDatabase } from "@quantgebra/yarddog-runtime/tests/support/MemoryDatabase.ts";
import { WorkItemRecord } from "@quantgebra/workdog-runtime/records/work-item-record.js";
import type { WorkItemHandler } from "@quantgebra/workdog-runtime/work/work-item-handler.js";
import { Worker } from "@quantgebra/workdog-runtime/work/worker.js";

// =====================================================================================================================
// a kind of work for the tests: it waits a moment, notes when it ran and with what payload, and fails when the payload
// says so
class RecordingHandler implements WorkItemHandler {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the kind of work that it does
    public readonly kind: string;
    // what it did, in the order that it began and ended its items
    public readonly events: string[] = [];
    // how many items it was doing at most at once
    public mostAtOnce: number = 0;
    // how many items it is doing now
    private atOnce: number = 0;
    // the items that it was told were cut off by a stop of the server, with the message
    public readonly interruptions: string[] = [];

    // -----------------------------------------------------------------------------------------------------------------
    constructor(kind: string = "test.record") {
        this.kind = kind;
    }

    // -----------------------------------------------------------------------------------------------------------------
    public async perform(_entityManager: EntityManager, item: WorkItemRecord): Promise<unknown> {
        const payload: { name: string; shouldFail?: boolean } = item.payload as { name: string; shouldFail?: boolean };

        this.atOnce += 1;
        this.mostAtOnce = Math.max(this.mostAtOnce, this.atOnce);
        this.events.push(`begin ${payload.name}`);
        await new Promise<void>((resolve) => setTimeout(resolve, 20));
        this.events.push(`end ${payload.name}`);
        this.atOnce -= 1;

        if (payload.shouldFail === true) {
            throw new Error(`${payload.name} could not be done`);
        }

        return { made: payload.name };
    }

    // -----------------------------------------------------------------------------------------------------------------
    public async interrupted(_entityManager: EntityManager, item: WorkItemRecord, message: string): Promise<void> {
        this.interruptions.push(`${item.id}: ${message}`);
    }
}

// =====================================================================================================================
// asks for a piece of work, as a request does: the item is made in a transaction of its own
async function ask(
    entityManager: EntityManager,
    kind: string,
    payload: unknown,
    lockScopes: string[] = [],
): Promise<string> {
    const result: string = crypto.randomUUID();

    await entityManager.transactional(async (inner: EntityManager): Promise<void> => {
        WorkItemRecord.create(
            inner,
            {
                id: result,
                kind,
                payload,
                lockScopes,
                requestedBy: "user-1",
                requestedByName: "User One",
                requestedAt: new Date(),
            },
        );
    });

    return result;
}

// =====================================================================================================================
// the work item with the id as it is stored now
async function itemOf(entityManager: EntityManager, id: string): Promise<WorkItemRecord | null> {
    const result: WorkItemRecord | null = await entityManager.transactional(
        (inner: EntityManager) => WorkItemRecord.findById(inner, id),
    );

    return result;
}

// =====================================================================================================================
async function runScenarios(): Promise<void> {
    await anItemIsDoneAndWhatItMadeIsKept();
    await aFailureIsKeptWithTheItemAndAnUnknownKindFails();
    await itemsOfOneLockScopeRunOneAfterTheOther();
    await anItemWaitsForEveryOneOfItsLockScopesAndEachKindHasItsOwnRoom();
    await aFailureToTakeWorkIsLoggedAndTheWorkerKeepsGoing();
    await whatWasRunningWhenTheServerStoppedFails();

    console.log("All worker scenarios passed.");
}

// =====================================================================================================================
async function anItemIsDoneAndWhatItMadeIsKept(): Promise<void> {
    console.log("1. an item that a request made is done by the worker, and what it made is kept with it");

    const database: MemoryDatabase = await MemoryDatabase.open();
    const handler: RecordingHandler = new RecordingHandler();
    const worker: Worker = new Worker(database.entityManager(), [handler]);

    try {
        const id: string = await ask(database.entityManager(), handler.kind, { name: "first" });

        assert.equal((await itemOf(database.entityManager(), id))?.status, "queued");
        worker.start();
        await worker.whenIdle();

        const item: WorkItemRecord | null = await itemOf(database.entityManager(), id);

        assert.equal(item?.status, "succeeded");
        assert.deepEqual(item?.result, { made: "first" });
        assert.ok(item?.startedAt instanceof Date);
        assert.ok(item?.endedAt instanceof Date);
        assert.equal(item?.errorMessage, null);
    }
    finally {
        await worker.stop();
        await database.close();
    }

    console.log("PASS\n");
}

// =====================================================================================================================
async function aFailureIsKeptWithTheItemAndAnUnknownKindFails(): Promise<void> {
    console.log("2. why a piece of work failed is kept with its item, and a kind of work that nobody does fails");

    const database: MemoryDatabase = await MemoryDatabase.open();
    const handler: RecordingHandler = new RecordingHandler();
    const worker: Worker = new Worker(database.entityManager(), [handler]);

    try {
        worker.start();

        const failingItemId: string = await ask(
            database.entityManager(),
            handler.kind,
            {
                name: "broken",
                shouldFail: true,
            },
        );
        const unknownItemId: string = await ask(database.entityManager(), "test.nobody", {});

        worker.wake();
        await worker.whenIdle();

        const failedWorkItem: WorkItemRecord | null = await itemOf(database.entityManager(), failingItemId);
        const orphanWorkItem: WorkItemRecord | null = await itemOf(database.entityManager(), unknownItemId);

        assert.equal(failedWorkItem?.status, "failed");
        assert.equal(failedWorkItem?.errorMessage, "broken could not be done");
        assert.equal(failedWorkItem?.result, null);
        assert.equal(orphanWorkItem?.status, "failed");
        assert.match(orphanWorkItem?.errorMessage ?? "", /There is no worker for the work "test.nobody"/);
    }
    finally {
        await worker.stop();
        await database.close();
    }

    console.log("PASS\n");
}

// =====================================================================================================================
async function itemsOfOneLockScopeRunOneAfterTheOther(): Promise<void> {
    console.log("3. items of one lock scope run one after the other, and items of other scopes run beside them");

    const database: MemoryDatabase = await MemoryDatabase.open();
    const handler: RecordingHandler = new RecordingHandler();
    const worker: Worker = new Worker(database.entityManager(), [handler]);

    try {
        await ask(database.entityManager(), handler.kind, { name: "a1" }, ["repositories"]);
        await ask(database.entityManager(), handler.kind, { name: "a2" }, ["repositories"]);
        await ask(database.entityManager(), handler.kind, { name: "b" }, ["project:shop"]);
        worker.start();
        await worker.whenIdle();

        const a2Begins: number = handler.events.indexOf("begin a2");
        const a1Ends: number = handler.events.indexOf("end a1");

        assert.ok(a1Ends >= 0 && a2Begins > a1Ends, handler.events.join(", "));
        assert.ok(handler.events.indexOf("begin b") < a1Ends, handler.events.join(", "));
        assert.equal(handler.mostAtOnce, 2);
    }
    finally {
        await worker.stop();
        await database.close();
    }

    console.log("PASS\n");
}

// =====================================================================================================================
async function anItemWaitsForEveryOneOfItsLockScopesAndEachKindHasItsOwnRoom(): Promise<void> {
    console.log("4. an item waits while any of its lock scopes is busy, and each kind has room of its own");

    const database: MemoryDatabase = await MemoryDatabase.open();
    const slowRecordingHandler: RecordingHandler = new RecordingHandler("test.slow");
    const otherRecordingHandler: RecordingHandler = new RecordingHandler("test.other");
    const worker: Worker = new Worker(
        database.entityManager(),
        [slowRecordingHandler, otherRecordingHandler],
        {
            pollMilliseconds: 5000,
            concurrency: 1,
        },
    );

    try {
        // the second shares one of its two scopes with the first, so it waits; the third shares none, but its kind has
        // no room while the first goes on; the item of the other kind runs beside the first
        await ask(database.entityManager(), slowRecordingHandler.kind, { name: "web" }, ["shop:web-1", "shop:web-2"]);
        await ask(
            database.entityManager(),
            slowRecordingHandler.kind,
            { name: "overlap" },
            ["shop:web-2", "shop:web-3"],
        );
        await ask(database.entityManager(), otherRecordingHandler.kind, { name: "beside" }, []);
        worker.start();
        await worker.whenIdle();

        assert.ok(
            slowRecordingHandler.events.indexOf("begin overlap") > slowRecordingHandler.events.indexOf("end web"),
            slowRecordingHandler.events.join(", "),
        );
        assert.equal(slowRecordingHandler.mostAtOnce, 1);
        assert.deepEqual(otherRecordingHandler.events, ["begin beside", "end beside"]);
    }
    finally {
        await worker.stop();
        await database.close();
    }

    console.log("PASS\n");
}

// =====================================================================================================================
async function aFailureToTakeWorkIsLoggedAndTheWorkerKeepsGoing(): Promise<void> {
    console.log("5. a failure to take work is logged, and the worker takes the item when it tries again");

    const database: MemoryDatabase = await MemoryDatabase.open();
    const entityManager: EntityManager = database.entityManager();
    const handler: RecordingHandler = new RecordingHandler();
    const worker: Worker = new Worker(entityManager, [handler]);
    const errorMessages: string[] = [];

    vi.spyOn(console, "error").mockImplementation((message?: unknown) => {
        errorMessages.push(String(message));
    });

    try {
        const id: string = await ask(entityManager, handler.kind, { name: "after-a-busy-database" });

        vi.spyOn(entityManager, "transactional").mockRejectedValueOnce(new Error("database is busy"));
        worker.start();
        await worker.whenIdle();

        assert.equal((await itemOf(entityManager, id))?.status, "succeeded");
        assert.deepEqual(handler.events, ["begin after-a-busy-database", "end after-a-busy-database"]);
        assert.ok(errorMessages.some((message) => message.includes("could not take the next work item")));
    }
    finally {
        vi.restoreAllMocks();
        await worker.stop();
        await database.close();
    }

    console.log("PASS\n");
}

// =====================================================================================================================
async function whatWasRunningWhenTheServerStoppedFails(): Promise<void> {
    console.log("6. an item that was being done when the server stopped fails at the next start, and the rest wait");

    const database: MemoryDatabase = await MemoryDatabase.open();
    const entityManager: EntityManager = database.entityManager();
    const handler: RecordingHandler = new RecordingHandler();
    const worker: Worker = new Worker(entityManager, [handler]);

    try {
        const runningItemId: string = await ask(entityManager, "test.record", { name: "cut" });
        const waitingItemId: string = await ask(entityManager, "test.record", { name: "next" });

        await entityManager.transactional(async (inner: EntityManager): Promise<void> => {
            (await WorkItemRecord.findById(inner, runningItemId))?.start(new Date());
        });

        const failedCount: number = await entityManager.transactional(
            (inner: EntityManager) => worker.failInterrupted(inner, "The server stopped.", new Date()),
        );

        // the handler of its kind ended what the item was doing
        assert.equal(failedCount, 1);
        assert.deepEqual(handler.interruptions, [`${runningItemId}: The server stopped.`]);
        assert.equal((await itemOf(entityManager, runningItemId))?.errorMessage, "The server stopped.");
        assert.equal((await itemOf(entityManager, waitingItemId))?.status, "queued");
    }
    finally {
        await database.close();
    }

    console.log("PASS\n");
}

// the whole run of the package's behaviors is one test until its scenarios are split
// into tests of their own
test("all scenarios", async () => {
    await runScenarios();
});

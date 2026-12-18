import type { EntityManager } from "@mikro-orm/core";
import { WorkFailure } from "@quantgebra/yarddog-runtime/work/WorkFailure.ts";
import type { WorkItemHandler } from "@quantgebra/yarddog-runtime/work/WorkItemHandler.ts";
import { WorkItemRecord } from "@quantgebra/yarddog-runtime/work/WorkItemRecord.ts";

// =====================================================================================================================
// how the worker is set up: how often it looks for work when nobody tells it that there is some, and how many items of
// each kind it does at once, so that long work of one kind, such as deployments, does not hold up the others
export type WorkerOptions = {
    pollMilliseconds: number;
    concurrency: number;
};

// =====================================================================================================================
// what the loop of the worker waits on, and how it is given
type Signal = {
    promise: Promise<void>;
    resolve: () => void;
};

// =====================================================================================================================
// an item that the worker is doing: its kind, what it must not run at once with, and the work, which ends when the
// item has ended
type RunningItem = {
    kind: string;
    lockScopes: string[];
    work: Promise<void>;
};

// =====================================================================================================================
// does the work items that requests made, after the requests were answered. It takes the oldest item that waits, whose
// kind has room and none of whose lock scopes is busy, in a transaction of its own, gives it to the handler of its
// kind, and keeps what the handler made, or why it failed, in another. It runs in the process of the server; a request
// that makes an item tells it with wake, and it also looks for work every so often, so that an item is never left
// waiting.
export class Worker {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // what the worker does when it is not told otherwise
    public static readonly DEFAULT_OPTIONS: WorkerOptions = {
        pollMilliseconds: 5000,
        concurrency: 4,
    };

    // -----------------------------------------------------------------------------------------------------------------
    // a signal that has not been given yet
    private static newSignal(): Signal {
        let resolve: () => void = () => undefined;
        const promise: Promise<void> = new Promise<void>((done) => {
            resolve = done;
        });
        const result: Signal = {
            promise,
            resolve,
        };

        return result;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the database that the items are kept in, which each step of the worker opens a transaction of its own on
    private readonly entityManager: EntityManager;
    // the handler of each kind of work, by kind
    private readonly handlers: Map<string, WorkItemHandler>;
    // how often it looks and how many items it does at once
    private readonly options: WorkerOptions;
    // the items that are being done, by id
    private readonly runningItems: Map<string, RunningItem> = new Map();
    // what the loop waits on when there is nothing to take, which wake, a timer or an item that ends resolves
    private signal: Signal;
    // those who wait for the worker to have nothing to do
    private idleWaiters: (() => void)[] = [];
    // the loop of the worker, null when it is not started
    private loop: Promise<void> | null = null;
    // whether the worker was told to stop
    private isStopping: boolean = false;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(
        entityManager: EntityManager,
        handlers: WorkItemHandler[],
        options: WorkerOptions = Worker.DEFAULT_OPTIONS,
    ) {
        this.entityManager = entityManager;
        this.handlers = new Map(handlers.map((handler) => [handler.kind, handler]));
        this.options = options;
        this.signal = Worker.newSignal();
    }

    // -----------------------------------------------------------------------------------------------------------------
    // starts the worker, which then takes work until it is stopped
    public start(): void {
        if (this.loop === null) {
            this.isStopping = false;
            this.loop = this.run();
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the loop: takes items while there are some and room for them, and otherwise waits to be woken, for an item to
    // end, or for the time to look again. A failure to take work is logged and tried again later; it does not report
    // that the worker is idle, since work could be waiting.
    private async run(): Promise<void> {
        while (!this.isStopping) {
            let takenItem: WorkItemRecord | null;

            try {
                takenItem = await this.takeNext();
            }
            catch (error) {
                console.error("The worker could not take the next work item:", error);
                await this.nextSignal();
                continue;
            }

            if (takenItem === null) {
                if (this.runningItems.size === 0) {
                    this.tellIdle();
                }

                await this.nextSignal();
            }
            else {
                this.runningItems.set(
                    takenItem.id,
                    {
                        kind: takenItem.kind,
                        lockScopes: takenItem.lockScopes,
                        work: this.perform(takenItem),
                    },
                );
            }
        }

        this.tellIdle();
    }

    // -----------------------------------------------------------------------------------------------------------------
    // takes the oldest item that waits, whose kind has room and none of whose lock scopes is busy, in a transaction of
    // its own; null when there is none
    private async takeNext(): Promise<WorkItemRecord | null> {
        const busyKeys: Set<string> = new Set();
        const runningByKind: Map<string, number> = new Map();

        for (const entry of this.runningItems.values()) {
            entry.lockScopes.forEach((lockScope) => busyKeys.add(lockScope));
            runningByKind.set(entry.kind, (runningByKind.get(entry.kind) ?? 0) + 1);
        }

        const canTake: (item: WorkItemRecord) => boolean = (item: WorkItemRecord) => {
            const hasRoom: boolean = (runningByKind.get(item.kind) ?? 0) < this.options.concurrency;
            const isFree: boolean = item.lockScopes.every((lockScope) => !busyKeys.has(lockScope));

            return hasRoom && isFree;
        };
        const result: WorkItemRecord | null = await this.entityManager.transactional(
            async (entityManager: EntityManager): Promise<WorkItemRecord | null> => {
                const queuedItems: WorkItemRecord[] = await WorkItemRecord.listQueued(entityManager);
                const nextItem: WorkItemRecord | undefined = queuedItems.find(canTake);

                nextItem?.start(new Date());

                return nextItem ?? null;
            },
        );

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // tells those who wait for the worker to have nothing to do that it has nothing to do
    private tellIdle(): void {
        const waiters: (() => void)[] = this.idleWaiters;

        this.idleWaiters = [];
        waiters.forEach((resolve) => resolve());
    }

    // -----------------------------------------------------------------------------------------------------------------
    // waits to be woken, or for the time to look again
    private async nextSignal(): Promise<void> {
        let timer: NodeJS.Timeout | null = null;
        const timeout: Promise<void> = new Promise<void>((resolve) => {
            timer = setTimeout(resolve, this.options.pollMilliseconds);
        });

        await Promise.race([this.signal.promise, timeout]);

        if (timer !== null) {
            clearTimeout(timer);
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // does the item with the handler of its kind, outside any transaction, and keeps what it made or why it failed in a
    // transaction of its own; then tells the loop that there is room again
    private async perform(item: WorkItemRecord): Promise<void> {
        let result: unknown = null;
        const handler: WorkItemHandler | undefined = this.handlers.get(item.kind);
        let failure: string | null = null;
        let details: string[] = [];

        try {
            if (handler === undefined) {
                throw new Error(`There is no worker for the work "${item.kind}".`);
            }

            result = await handler.perform(this.entityManager, item);
        }
        catch (error) {
            failure = error instanceof Error ? error.message : String(error);

            if (error instanceof WorkFailure) {
                details = error.details;
            }
        }

        const endedAt: Date = new Date();

        try {
            await this.entityManager.transactional(async (entityManager: EntityManager): Promise<void> => {
                const storedItem: WorkItemRecord | null = await WorkItemRecord.findById(entityManager, item.id);

                if (failure === null) {
                    storedItem?.succeed(result, endedAt);
                }
                else {
                    storedItem?.fail(failure, details, endedAt);
                }
            });
        }
        catch (error) {
            console.error(`The end of the work item ${item.id} could not be kept:`, error);
        }
        finally {
            this.runningItems.delete(item.id);
            this.wake();
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // ends, in the caller's transaction, the items that were being done when the server stopped, since nothing does
    // them any more: the handler of each ends what the item was doing, and the item fails with the message. Called at
    // startup, before the worker starts; returns how many there were.
    public async failInterrupted(entityManager: EntityManager, message: string, at: Date): Promise<number> {
        const items: WorkItemRecord[] = await WorkItemRecord.listRunning(entityManager);

        for (const item of items) {
            await this.handlers.get(item.kind)?.interrupted?.(entityManager, item, message, at);
            item.fail(message, [], at);
        }

        return items.length;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // tells the worker that there may be work, which a request does after the transaction that made an item committed
    public wake(): void {
        const signal: Signal = this.signal;

        this.signal = Worker.newSignal();
        signal.resolve();
    }

    // -----------------------------------------------------------------------------------------------------------------
    // waits until the worker has nothing to do: no item waits that it could take, and none is being done
    public async whenIdle(): Promise<void> {
        const idlePromise: Promise<void> = new Promise<void>((resolve) => {
            this.idleWaiters.push(resolve);
        });

        this.wake();
        await idlePromise;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // stops taking work, and waits for the items that are being done to end
    public async stop(): Promise<void> {
        this.isStopping = true;
        this.wake();

        if (this.loop !== null) {
            await this.loop;
            this.loop = null;
        }

        await Promise.all([...this.runningItems.values()].map((entry) => entry.work));
    }
}

import type { EntityManager } from "@mikro-orm/core";
import type { WorkItemRecord } from "@quantgebra/yarddog-runtime/work/WorkItemRecord.ts";

// =====================================================================================================================
// does one kind of work for the worker: making a release, reading a config repository. It checks the item's payload,
// does what waits on another machine outside any transaction, and opens the transactions that it reads and stores in on
// the entity manager that it is given, since each piece of work is an entry point of its own. What it returns is kept
// with the item; what it throws is kept as why the item failed.
export interface WorkItemHandler {

    // the kind of work that it does, which the items that it does have
    readonly kind: string;

    // -----------------------------------------------------------------------------------------------------------------
    // does the work of the item, and says what it made
    perform(entityManager: EntityManager, item: WorkItemRecord): Promise<unknown>;

    // -----------------------------------------------------------------------------------------------------------------
    // ends, in the caller's transaction, what the item was doing when the server stopped, such as the deployment that
    // it carried out; the worker fails the item itself. A kind that keeps nothing of its own leaves it out.
    interrupted?(entityManager: EntityManager, item: WorkItemRecord, message: string, at: Date): Promise<void>;
}

import type { EntityManager } from "@mikro-orm/core";
import * as z from "zod";
import { ConfigRepositoryRecord } from "@quantgebra/workdog-runtime/records/config-repository-record.js";
import { WorkItemRecord } from "@quantgebra/workdog-runtime/records/work-item-record.js";
import type { DeployServer } from "@quantgebra/yarddog-server/DeployServer.ts";

// =====================================================================================================================
// default maximum time a caller asking to wait will block for a config repository sync work item to finish
export const DEFAULT_SYNC_WAIT_MILLISECONDS: number = 30_000;

// =====================================================================================================================
// interval between short read transactions while polling for a queued config repository sync to finish
const SYNC_POLL_INTERVAL_MILLISECONDS: number = 40;

// =====================================================================================================================
// subset of a sync work item's stored result used to extract configuration validation problems
const WorkItemReportSchema = z.object({
    report: z.object({
        problems: z.array(z.string()),
    }).nullable().optional(),
});

// =====================================================================================================================
// summary of a config repository included in sync and webhook responses
export type SyncedRepositorySummary = {
    id: string;
    name: string;
    type: string;
};

// =====================================================================================================================
// outcome of waiting for a queued config repository sync work item
export type ConfigSyncOutcome =
    | {
        kind: "queued";
        httpStatus: 202;
        body: {
            status: "queued";
            workItemId: string;
            wasAlreadyQueued: boolean;
            repository: SyncedRepositorySummary;
        };
    }
    | {
        kind: "synced";
        httpStatus: 200;
        body: {
            status: "synced";
            workItemId: string;
            wasAlreadyQueued: boolean;
            commit: string | null;
            repository: SyncedRepositorySummary;
        };
    }
    | {
        kind: "failed";
        httpStatus: 422;
        body: {
            status: "failed";
            error: "invalid_configuration";
            message: string;
            problems: string[];
            workItemId: string;
            wasAlreadyQueued: boolean;
            repository: SyncedRepositorySummary;
        };
    };

// =====================================================================================================================
// snapshot of a sync work item and its config repository read inside one short polling transaction
type PolledSyncState = {
    workItem: WorkItemRecord | null;
    repositoryRecord: ConfigRepositoryRecord | null;
};

// =====================================================================================================================
// wakes the background worker and optionally waits outside any SQLite transaction for the sync work item to finish
export async function resolveConfigSyncOutcome(
    deployServer: DeployServer,
    workItemId: string,
    wasAlreadyQueued: boolean,
    repositorySummary: SyncedRepositorySummary,
    shouldWait: boolean,
    timeoutMilliseconds: number = DEFAULT_SYNC_WAIT_MILLISECONDS,
): Promise<ConfigSyncOutcome> {
    let result: ConfigSyncOutcome = buildQueuedOutcome(workItemId, wasAlreadyQueued, repositorySummary);

    deployServer.worker.wake();

    if (shouldWait) {
        result = await waitForSyncWorkItem(
            deployServer,
            workItemId,
            wasAlreadyQueued,
            repositorySummary,
            timeoutMilliseconds,
        );
    }

    return result;
}

// =====================================================================================================================
// builds the immediate 202 Accepted outcome when the caller does not wait or when the wait window expires
function buildQueuedOutcome(
    workItemId: string,
    wasAlreadyQueued: boolean,
    repositorySummary: SyncedRepositorySummary,
): ConfigSyncOutcome {
    return {
        kind: "queued",
        httpStatus: 202,
        body: {
            status: "queued",
            workItemId,
            wasAlreadyQueued,
            repository: repositorySummary,
        },
    };
}

// =====================================================================================================================
// polls short read-only transactions until the sync work item ends or the timeout elapses
async function waitForSyncWorkItem(
    deployServer: DeployServer,
    workItemId: string,
    wasAlreadyQueued: boolean,
    repositorySummary: SyncedRepositorySummary,
    timeoutMilliseconds: number,
): Promise<ConfigSyncOutcome> {
    let result: ConfigSyncOutcome = buildQueuedOutcome(workItemId, wasAlreadyQueued, repositorySummary);
    const deadlineMilliseconds: number = Date.now() + timeoutMilliseconds;
    let isFinished: boolean = false;

    while (!isFinished && Date.now() <= deadlineMilliseconds) {
        const polledState: PolledSyncState = await readPolledSyncState(
            deployServer.entityManager,
            workItemId,
            repositorySummary.id,
        );
        const workItem: WorkItemRecord | null = polledState.workItem;

        if (workItem === null) {
            isFinished = true;
        }
        else if (workItem.hasEnded()) {
            result = outcomeFromEndedWorkItem(workItem, polledState.repositoryRecord, wasAlreadyQueued, repositorySummary);
            isFinished = true;
        }
        else {
            await delayMilliseconds(SYNC_POLL_INTERVAL_MILLISECONDS);
        }
    }

    return result;
}

// =====================================================================================================================
// reads the current state of the work item and its config repository in a dedicated forked read transaction
async function readPolledSyncState(
    serverEntityManager: EntityManager,
    workItemId: string,
    repositoryId: string,
): Promise<PolledSyncState> {
    const forkedEntityManager: EntityManager = serverEntityManager.fork();
    const result: PolledSyncState = await forkedEntityManager.transactional(
        async (entityManager: EntityManager): Promise<PolledSyncState> => {
            const workItem: WorkItemRecord | null = await WorkItemRecord.findById(entityManager, workItemId);
            const repositoryRecord: ConfigRepositoryRecord | null = await ConfigRepositoryRecord.findById(
                entityManager,
                repositoryId,
            );

            return {
                workItem,
                repositoryRecord,
            };
        },
    );

    return result;
}

// =====================================================================================================================
// translates a completed sync work item and updated repository record into a 200 synced or 422 failed outcome
function outcomeFromEndedWorkItem(
    workItem: WorkItemRecord,
    repositoryRecord: ConfigRepositoryRecord | null,
    wasAlreadyQueued: boolean,
    repositorySummary: SyncedRepositorySummary,
): ConfigSyncOutcome {
    let result: ConfigSyncOutcome;
    const problems: string[] = extractProblems(workItem, repositoryRecord);
    const didWorkItemFail: boolean = workItem.status === "failed";
    const didSyncFail: boolean = repositoryRecord?.syncState === "failed" || problems.length > 0;

    if (didWorkItemFail || didSyncFail) {
        const fallbackMessage: string =
            "The fetched configuration is not valid; the previous configuration remains active.";
        const message: string = workItem.errorMessage ?? (problems[0] ?? fallbackMessage);

        result = {
            kind: "failed",
            httpStatus: 422,
            body: {
                status: "failed",
                error: "invalid_configuration",
                message,
                problems,
                workItemId: workItem.id,
                wasAlreadyQueued,
                repository: repositorySummary,
            },
        };
    }
    else {
        let commit: string | null = null;

        if (repositoryRecord !== null && repositoryRecord.type === "git" && repositoryRecord.commit !== "") {
            commit = repositoryRecord.commit;
        }

        result = {
            kind: "synced",
            httpStatus: 200,
            body: {
                status: "synced",
                workItemId: workItem.id,
                wasAlreadyQueued,
                commit,
                repository: repositorySummary,
            },
        };
    }

    return result;
}

// =====================================================================================================================
// gathers validation or git-fetch problems from either the work item result report, errorDetails, or repository record
function extractProblems(workItem: WorkItemRecord, repositoryRecord: ConfigRepositoryRecord | null): string[] {
    let result: string[] = [];
    const parsedReport: z.ZodSafeParseResult<z.infer<typeof WorkItemReportSchema>> = WorkItemReportSchema.safeParse(
        workItem.result,
    );

    if (parsedReport.success && parsedReport.data.report !== null && parsedReport.data.report !== undefined) {
        result = parsedReport.data.report.problems;
    }

    if (result.length === 0 && workItem.errorDetails.length > 0) {
        result = workItem.errorDetails;
    }

    if (result.length === 0 && repositoryRecord !== null && repositoryRecord.syncMessage !== "") {
        result = repositoryRecord.syncMessage.split("\n").filter((line) => line.trim() !== "");
    }

    return result;
}

// =====================================================================================================================
// waits for the given number of milliseconds outside any database transaction
function delayMilliseconds(milliseconds: number): Promise<void> {
    const result: Promise<void> = new Promise<void>((resolve) => {
        setTimeout(resolve, milliseconds);
    });

    return result;
}

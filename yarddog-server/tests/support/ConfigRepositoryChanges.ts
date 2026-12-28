import type { EntityManager } from "@mikro-orm/core";
import type { ConfigurationReport } from "@quantgebra/yarddog-config/projects/Configuration.ts";
import type { Actor } from "@quantgebra/yarddog-runtime/authorization/Actor.ts";
import { ConfigRepositoryRecord } from "@quantgebra/workdog-runtime/records/config-repository-record.js";
import { WorkItemRecord } from "@quantgebra/workdog-runtime/records/work-item-record.js";
import type { DeployServer } from "@quantgebra/yarddog-server/server/DeployServer.ts";
import { ConfigRepositoryError } from "@quantgebra/yarddog-server/configuration/ConfigRepositoryError.ts";
import type {
    ConfigRepositoryChangeResult,
} from "@quantgebra/yarddog-server/configuration/ConfigRepositoryChangeHandler.ts";
import type { ConfigRepositoryInput } from "@quantgebra/yarddog-server/configuration/ConfigRepositoryService.ts";

// =====================================================================================================================
// asks for a change as a page does, in a transaction of its own, lets the worker do it, and returns what it made; a
// change that the worker refused is thrown as the refusal, with every problem that it found
export async function changed(
    server: DeployServer,
    request: (entityManager: EntityManager) => Promise<WorkItemRecord>,
): Promise<ConfigRepositoryChangeResult> {
    const askedWorkItem: WorkItemRecord = await server.entityManager.transactional(request);

    server.worker.wake();
    await server.worker.whenIdle();

    const item: WorkItemRecord | null = await server.entityManager.transactional(
        (entityManager: EntityManager) => WorkItemRecord.findById(entityManager, askedWorkItem.id),
    );

    if (item === null || item.status !== "succeeded") {
        const message: string = item?.errorMessage ?? "The change was not done.";

        throw new ConfigRepositoryError("refused", message, item?.errorDetails);
    }

    return item.result as ConfigRepositoryChangeResult;
}

// =====================================================================================================================
// the config repository with the id as it is stored now
async function recordOf(server: DeployServer, id: string): Promise<ConfigRepositoryRecord> {
    const result: ConfigRepositoryRecord | null = await server.entityManager.transactional(
        (entityManager: EntityManager) => ConfigRepositoryRecord.findById(entityManager, id),
    );

    if (result === null) {
        throw new Error(`there is no config repository ${id}`);
    }

    return result;
}

// =====================================================================================================================
// adds a config repository, and returns its record
export async function add(
    server: DeployServer,
    actor: Actor,
    input: ConfigRepositoryInput,
): Promise<ConfigRepositoryRecord> {
    const changeResult: ConfigRepositoryChangeResult = await changed(
        server,
        (entityManager: EntityManager) => server.configRepositoryService.requestAdd(entityManager, actor, input),
    );
    const result: ConfigRepositoryRecord = await recordOf(server, changeResult.repositoryId);

    return result;
}

// =====================================================================================================================
// changes a config repository, and returns its record
export async function update(
    server: DeployServer,
    actor: Actor,
    id: string,
    input: ConfigRepositoryInput,
): Promise<ConfigRepositoryRecord> {
    const changeResult: ConfigRepositoryChangeResult = await changed(
        server,
        (entityManager: EntityManager) => server.configRepositoryService.requestUpdate(entityManager, actor, id, input),
    );
    const result: ConfigRepositoryRecord = await recordOf(server, changeResult.repositoryId);

    return result;
}

// =====================================================================================================================
// removes a config repository
export async function remove(server: DeployServer, actor: Actor, id: string): Promise<void> {
    await changed(
        server,
        (entityManager: EntityManager) => server.configRepositoryService.requestRemove(entityManager, actor, id),
    );
}

// =====================================================================================================================
// reads a config repository again, and returns what the reading found
export async function sync(server: DeployServer, actor: Actor, id: string): Promise<ConfigurationReport> {
    const result: ConfigRepositoryChangeResult = await changed(
        server,
        (entityManager: EntityManager) => server.configRepositoryService.requestSync(entityManager, actor, id),
    );

    if (result.report === null) {
        throw new Error("reading a repository again says what it found");
    }

    return result.report;
}

// =====================================================================================================================
// every config repository as it is stored now
export async function list(server: DeployServer): Promise<ConfigRepositoryRecord[]> {
    const result: ConfigRepositoryRecord[] = await server.entityManager.transactional(
        (entityManager: EntityManager) => server.configRepositoryService.list(entityManager),
    );

    return result;
}

// =====================================================================================================================
// the config repository with the id as it is stored now
export async function get(server: DeployServer, id: string): Promise<ConfigRepositoryRecord> {
    const result: ConfigRepositoryRecord = await recordOf(server, id);

    return result;
}

// =====================================================================================================================
// asks for the repositories that are due at the time to be read again, as a tick of the timer does, and lets the
// worker read them; says how many were asked for
export async function syncDue(server: DeployServer, now: Date): Promise<number> {
    const result: number = await server.entityManager.transactional(
        (entityManager: EntityManager) => server.configRepositoryService.requestDueSyncs(entityManager, now),
    );

    server.worker.wake();
    await server.worker.whenIdle();

    return result;
}

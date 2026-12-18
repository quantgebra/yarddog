import type { EntityManager } from "@mikro-orm/core";
import type * as express from "express";
import * as requestEntityManagersModule from "@quantgebra/barnowl-http/RequestEntityManagers.js";
import type { ConfigRepository } from "@quantgebra/yarddog-config/deploy/config/ConfigRepository.ts";
import type { Actor } from "@quantgebra/yarddog-runtime/authorization/Actor.ts";
import { AuthorizationTarget } from "@quantgebra/yarddog-runtime/authorization/AuthorizationTarget.ts";
import type { ConfigRepositoryRecord } from "@quantgebra/yarddog-runtime/configuration/ConfigRepositoryRecord.ts";
import { ConfigRepositoryError } from "@quantgebra/yarddog-server/configuration/ConfigRepositoryError.ts";
import type { QueuedConfigSync } from "@quantgebra/yarddog-server/configuration/ConfigRepositoryService.ts";
import { ApiResource } from "@quantgebra/yarddog-server/http/ApiResource.ts";
import * as configSyncWaiterModule from "@quantgebra/yarddog-server/http/ConfigSyncWaiter.ts";
import type { ConfigSyncOutcome, SyncedRepositorySummary } from "@quantgebra/yarddog-server/http/ConfigSyncWaiter.ts";
import * as actorsModule from "@quantgebra/yarddog-server/http/auth/Actors.ts";

// =====================================================================================================================
// what GET /api/config-repositories says about one active config repository: its name and what kind of place it is
type ConfigRepositoryResponse = {
    name: string;
    type: string;
};

// =====================================================================================================================
// the response to GET /api/config-repositories
type ConfigRepositoryListResponse = {
    repositories: ConfigRepositoryResponse[];
};

// =====================================================================================================================
// detailed status of one stored config repository as returned to MCP inspection tools
export type DetailedConfigRepositoryResponse = {
    id: string;
    name: string;
    type: string;
    ref: string | null;
    commit: string | null;
    syncState: string;
    syncedAt: string | null;
};

// =====================================================================================================================
// result of checking permission and queueing a sync inside the caller's transaction
type TransactionalSyncQueueAttempt =
    | {
        kind: "queued";
        queuedSync: QueuedConfigSync;
        repositorySummary: SyncedRepositorySummary;
    }
    | {
        kind: "forbidden";
    };

// =====================================================================================================================
// result of an authenticated request to sync a config repository
export type AuthenticatedConfigSyncAttempt =
    | {
        kind: "ok";
        outcome: ConfigSyncOutcome;
    }
    | {
        kind: "invalid_request" | "forbidden" | "not_found";
        httpStatus: 400 | 403 | 404;
        message: string;
    };

// =====================================================================================================================
// the config repositories under /api/config-repositories: GET / lists them in order, and POST /{idOrName}/sync queues a
// coalesced reload for callers holding sync-config (or admin) on that config repository
export class ConfigRepositoriesResource extends ApiResource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // where the resource is mounted
    public readonly path: string = "/api/config-repositories";

    // -----------------------------------------------------------------------------------------------------------------
    protected routes(router: express.Router): void {
        router.get("/", (request: express.Request, response: express.Response) => this.list(request, response));
        router.post(
            "/:repositoryIdOrName/sync",
            (request: express.Request, response: express.Response, next: express.NextFunction) => {
                this.sync(request, response).catch(next);
            },
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // lists every stored config repository with its current sync status and active git commit, without filesystem paths
    public async listDetailedRepositories(
        requestEntityManager: EntityManager,
    ): Promise<{ repositories: DetailedConfigRepositoryResponse[] }> {
        const records: ConfigRepositoryRecord[] = await requestEntityManager.transactional(
            (entityManager: EntityManager) => this.deployServer.configRepositoryService.list(entityManager),
        );
        const repositories: DetailedConfigRepositoryResponse[] = records.map((record) => ({
            id: record.id,
            name: record.name,
            type: record.type,
            ref: record.type === "git" && record.ref !== "" ? record.ref : null,
            commit: record.type === "git" && record.commit !== "" ? record.commit : null,
            syncState: record.syncState,
            syncedAt: record.syncedAt !== null ? record.syncedAt.toISOString() : null,
        }));

        return { repositories };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // checks sync-config permission, queues a coalesced sync for the named or identified config repository, and
    // optionally waits outside any transaction for the worker to finish
    public async triggerSync(
        requestEntityManager: EntityManager,
        actor: Actor,
        idOrName: string,
        shouldWait: boolean,
    ): Promise<AuthenticatedConfigSyncAttempt> {
        let result: AuthenticatedConfigSyncAttempt;

        try {
            const queuedAttempt: TransactionalSyncQueueAttempt = await requestEntityManager.transactional(
                (entityManager: EntityManager) => this.queueAuthenticatedSync(entityManager, actor, idOrName),
            );

            if (queuedAttempt.kind === "queued") {
                const outcome: ConfigSyncOutcome = await configSyncWaiterModule.resolveConfigSyncOutcome(
                    this.deployServer,
                    queuedAttempt.queuedSync.workItem.id,
                    queuedAttempt.queuedSync.wasAlreadyQueued,
                    queuedAttempt.repositorySummary,
                    shouldWait,
                );

                result = {
                    kind: "ok",
                    outcome,
                };
            }
            else {
                result = {
                    kind: "forbidden",
                    httpStatus: 403,
                    message: "You do not have permission to sync this config repository.",
                };
            }
        }
        catch (error) {
            if (error instanceof ConfigRepositoryError && error.reason === "invalid_request") {
                result = {
                    kind: "invalid_request",
                    httpStatus: 400,
                    message: error.message,
                };
            }
            else if (error instanceof ConfigRepositoryError && error.reason === "not_found") {
                result = {
                    kind: "not_found",
                    httpStatus: 404,
                    message: error.message,
                };
            }
            else {
                throw error;
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // looks up the config repository, verifies sync-config permission, and enqueues a coalesced sync work item
    private async queueAuthenticatedSync(
        entityManager: EntityManager,
        actor: Actor,
        idOrName: string,
    ): Promise<TransactionalSyncQueueAttempt> {
        let result: TransactionalSyncQueueAttempt;
        const record: ConfigRepositoryRecord = await this.deployServer.configRepositoryService.findByIdOrName(
            entityManager,
            idOrName,
        );
        const target: AuthorizationTarget = new AuthorizationTarget("config-repository", record.id);

        if (actor.can("sync-config", target)) {
            const queuedSync: QueuedConfigSync = await this.deployServer.configRepositoryService.requestCoalescedSync(
                entityManager,
                actor.userId,
                actor.displayName,
                record,
            );

            result = {
                kind: "queued",
                queuedSync,
                repositorySummary: {
                    id: record.id,
                    name: record.name,
                    type: record.type,
                },
            };
        }
        else {
            result = { kind: "forbidden" };
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /: every config repository in the order of the active configuration
    private list(_request: express.Request, response: express.Response): void {
        const body: ConfigRepositoryListResponse = {
            repositories: this.deployServer.repositories.all().map((repository: ConfigRepository) => ({
                name: repository.name,
                type: repository.type,
            })),
        };

        response.json(body);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // POST /{repositoryIdOrName}/sync: queues a reload of the config repository and optionally waits for completion
    private async sync(request: express.Request, response: express.Response): Promise<void> {
        const actor: Actor | null = actorsModule.actorOf(this.deployServer, response);

        if (actor === null) {
            response.status(401).json({ error: "unauthenticated" });
        }
        else {
            const idOrName: string = String(request.params.repositoryIdOrName ?? "");
            const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
            const shouldWait: boolean = this.shouldWaitForCompletion(request);
            const attempt: AuthenticatedConfigSyncAttempt = await this.triggerSync(
                requestEntityManager,
                actor,
                idOrName,
                shouldWait,
            );

            if (attempt.kind === "ok") {
                response.status(attempt.outcome.httpStatus).json(attempt.outcome.body);
            }
            else if (attempt.kind === "not_found") {
                ApiResource.notFound(response);
            }
            else {
                response.status(attempt.httpStatus).json({
                    error: attempt.kind,
                    message: attempt.message,
                });
            }
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // checks whether ?wait=true / ?wait=1 or JSON { "wait": true } / { "shouldWait": true } asked to block for sync
    private shouldWaitForCompletion(request: express.Request): boolean {
        const waitQuery: string = typeof request.query.wait === "string" ? request.query.wait.trim().toLowerCase() : "";
        const isQueryWait: boolean = waitQuery === "true" || waitQuery === "1";
        let bodyRecord: { wait?: unknown; shouldWait?: unknown } | null = null;

        if (typeof request.body === "object" && request.body !== null) {
            bodyRecord = request.body as { wait?: unknown; shouldWait?: unknown };
        }

        const isBodyWait: boolean = bodyRecord?.wait === true || bodyRecord?.shouldWait === true;

        return isQueryWait || isBodyWait;
    }
}

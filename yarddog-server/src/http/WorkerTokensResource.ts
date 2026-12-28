import type { EntityManager } from "@mikro-orm/core";
import type * as express from "express";
import * as z from "zod";
import * as requestEntityManagersModule from "@quantgebra/barnowl-http/RequestEntityManagers.js";
import type { WorkerHostInfoJsonType } from "@quantgebra/workdog-config/protocol/worker-protocol.js";
import type { WorkerTokenScopeKind } from "@quantgebra/workdog-runtime/records/worker-token-record.js";
import type { Actor } from "@quantgebra/yarddog-runtime/authorization/Actor.ts";
import type { DeployServer } from "@quantgebra/yarddog-server/DeployServer.ts";
import { ApiResource } from "@quantgebra/yarddog-server/http/ApiResource.ts";
import * as actorsModule from "@quantgebra/yarddog-server/http/auth/Actors.ts";
import { WorkerTokenError } from "@quantgebra/yarddog-server/workers/WorkerTokenService.ts";
import type {
    MintedWorkerTokenOutcome,
    WorkerTokenSummary,
} from "@quantgebra/yarddog-server/workers/WorkerTokenService.ts";

// =====================================================================================================================
// request payload accepted by POST /api/worker-tokens (and /api/admin/worker-tokens)
const CreateWorkerTokenRequestJsonSchema = z.strictObject({
    name: z.string(),
    scopeKind: z.enum(["target", "tags"]).default("target"),
    targetId: z.string().optional(),
    targetName: z.string().optional(),
    allowedTags: z.array(z.string()).optional(),
});

type CreateWorkerTokenRequestJsonType = z.infer<typeof CreateWorkerTokenRequestJsonSchema>;

// =====================================================================================================================
// JSON representation of one stored worker token (never includes tokenHash)
export type WorkerTokenResponse = {
    id: string;
    name: string;
    tokenPrefix: string;
    scopeKind: WorkerTokenScopeKind;
    targetId: string | null;
    targetName: string | null;
    allowedTags: string[];
    createdBy: string;
    createdAt: string;
    lastUsedAt: string | null;
    lastSeenTargetId: string | null;
    lastSeenTargetName: string | null;
    lastSeenHost: WorkerHostInfoJsonType | null;
    isRevoked: boolean;
};

// =====================================================================================================================
// response envelope for POST /api/worker-tokens containing the shown-once raw wd_... token
export type MintedWorkerTokenResponse = {
    token: WorkerTokenResponse;
    rawToken: string;
};

// =====================================================================================================================
// administrator REST endpoints for listing, minting, and revoking wd_... worker tokens
export class WorkerTokensResource extends ApiResource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // -----------------------------------------------------------------------------------------------------------------
    // serializes one WorkerTokenSummary to JSON
    private static serializeSummary(summary: WorkerTokenSummary): WorkerTokenResponse {
        const result: WorkerTokenResponse = {
            id: summary.id,
            name: summary.name,
            tokenPrefix: summary.tokenPrefix,
            scopeKind: summary.scopeKind,
            targetId: summary.targetId,
            targetName: summary.targetName,
            allowedTags: [...summary.allowedTags],
            createdBy: summary.createdBy,
            createdAt: summary.createdAt.toISOString(),
            lastUsedAt: summary.lastUsedAt === null ? null : summary.lastUsedAt.toISOString(),
            lastSeenTargetId: summary.lastSeenTargetId,
            lastSeenTargetName: summary.lastSeenTargetName,
            lastSeenHost: summary.lastSeenHost,
            isRevoked: summary.isRevoked,
        };

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // sends a 400 / 404 / 409 JSON refusal for a WorkerTokenError
    private static sendTokenError(response: express.Response, error: WorkerTokenError): void {
        let status: number = 400;

        if (error.reason === "not_found") {
            status = 404;
        }
        else if (error.reason === "conflict") {
            status = 409;
        }

        response.status(status).json({
            error: error.reason,
            message: error.message,
        });
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // mount path (/api/worker-tokens or /api/admin/worker-tokens)
    public readonly path: string;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(deployServer: DeployServer, mountPath: string = "/api/worker-tokens") {
        super(deployServer);
        this.path = mountPath;
    }

    // -----------------------------------------------------------------------------------------------------------------
    protected routes(router: express.Router): void {
        router.get("/", (request: express.Request, response: express.Response, next: express.NextFunction) => {
            this.list(request, response).catch(next);
        });
        router.post("/", (request: express.Request, response: express.Response, next: express.NextFunction) => {
            this.create(request, response).catch(next);
        });
        router.post(
            "/:tokenId/revoke",
            (request: express.Request, response: express.Response, next: express.NextFunction) => {
                this.revoke(request, response).catch(next);
            },
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // verifies the caller holds admin privileges; sends 403 and returns null otherwise
    private requireAdministrator(response: express.Response): Actor | null {
        let result: Actor | null = null;
        const actor: Actor | null = actorsModule.actorOf(this.deployServer, response);

        if (actor !== null && actor.can("admin")) {
            result = actor;
        }
        else {
            response.status(403).json({
                error: "forbidden",
                message: "Only administrators may manage worker tokens.",
            });
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /: lists all stored worker tokens without secret material
    private async list(_request: express.Request, response: express.Response): Promise<void> {
        const actor: Actor | null = this.requireAdministrator(response);

        if (actor !== null) {
            const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
            const tokens: WorkerTokenSummary[] = await requestEntityManager.transactional(
                (entityManager: EntityManager) => this.deployServer.workerTokenService.listTokens(entityManager),
            );

            response.json({
                workerTokens: tokens.map((item) => WorkerTokensResource.serializeSummary(item)),
            });
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // POST /: mints a new 1:1 target-bound or tag-pool wd_... worker token
    private async create(request: express.Request, response: express.Response): Promise<void> {
        const actor: Actor | null = this.requireAdministrator(response);

        if (actor !== null) {
            const parsed: z.ZodSafeParseResult<CreateWorkerTokenRequestJsonType> =
                CreateWorkerTokenRequestJsonSchema.safeParse(request.body);

            if (!parsed.success) {
                const reason: string = parsed.error.issues[0]?.message ?? "Invalid worker token payload.";
                ApiResource.badRequest(response, reason);
            }
            else {
                const body: CreateWorkerTokenRequestJsonType = parsed.data;
                const targetIdOrName: string = (body.targetId ?? body.targetName ?? "").trim();
                const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);

                try {
                    const outcome: MintedWorkerTokenOutcome = await requestEntityManager.transactional(
                        (entityManager: EntityManager) => this.deployServer.workerTokenService.mintToken(
                            entityManager,
                            {
                                name: body.name,
                                scopeKind: body.scopeKind,
                                targetIdOrName,
                                allowedTags: body.allowedTags,
                                createdBy: actor.username,
                            },
                        ),
                    );
                    const responseBody: MintedWorkerTokenResponse = {
                        token: WorkerTokensResource.serializeSummary(outcome.token),
                        rawToken: outcome.rawToken,
                    };

                    response.status(201).json(responseBody);
                }
                catch (error) {
                    if (error instanceof WorkerTokenError) {
                        WorkerTokensResource.sendTokenError(response, error);
                    }
                    else {
                        throw error;
                    }
                }
            }
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // POST /:tokenId/revoke: revokes an existing worker token
    private async revoke(request: express.Request, response: express.Response): Promise<void> {
        const actor: Actor | null = this.requireAdministrator(response);

        if (actor !== null) {
            const tokenId: string = String(request.params.tokenId ?? "");
            const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);

            try {
                const summary: WorkerTokenSummary = await requestEntityManager.transactional(
                    (entityManager: EntityManager) => this.deployServer.workerTokenService.revokeToken(
                        entityManager,
                        tokenId,
                    ),
                );

                response.json({
                    token: WorkerTokensResource.serializeSummary(summary),
                });
            }
            catch (error) {
                if (error instanceof WorkerTokenError) {
                    WorkerTokensResource.sendTokenError(response, error);
                }
                else {
                    throw error;
                }
            }
        }
    }
}

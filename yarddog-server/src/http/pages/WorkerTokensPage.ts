import type { EntityManager } from "@mikro-orm/core";
import type * as express from "express";
import * as requestEntityManagersModule from "@quantgebra/barnowl-http/RequestEntityManagers.js";
import * as requestOriginModule from "@quantgebra/barnowl-http/RequestOrigin.js";
import type { WorkerTarget } from "@quantgebra/workdog-config/targets/worker-target.js";
import type { WorkerTokenScopeKind } from "@quantgebra/workdog-runtime/records/worker-token-record.js";
import type { Actor } from "@quantgebra/yarddog-runtime/authorization/Actor.ts";
import * as actorsModule from "@quantgebra/yarddog-server/http/auth/Actors.ts";
import * as pageFormatModule from "@quantgebra/yarddog-server/http/pages/PageFormat.ts";
import type { TimeView } from "@quantgebra/yarddog-server/http/pages/PageFormat.ts";
import { PageResource } from "@quantgebra/yarddog-server/http/pages/PageResource.ts";
import { WorkerTokenError } from "@quantgebra/yarddog-server/workers/WorkerTokenService.ts";
import type {
    MintedWorkerTokenOutcome,
    WorkerTokenSummary,
} from "@quantgebra/yarddog-server/workers/WorkerTokenService.ts";

// =====================================================================================================================
// one row in the /admin/worker-tokens inventory table
type WorkerTokenRowView = {
    id: string;
    name: string;
    tokenPrefix: string;
    isTargetScope: boolean;
    targetId: string | null;
    targetName: string | null;
    allowedTags: string[];
    scopeAttr: string;
    statusAttr: "active" | "revoked";
    isRevoked: boolean;
    createdBy: string;
    created: TimeView | null;
    lastUsed: TimeView | null;
    lastSeenSummary: string | null;
    csrfToken: string;
};

// =====================================================================================================================
// shown-once banner view model after minting a new wd_... worker token
type MintedWorkerTokenBannerView = {
    name: string;
    rawToken: string;
    targetFlagHint: string;
    quickStartCommand: string;
};

// =====================================================================================================================
// selectable "type": "worker" target option on /admin/worker-tokens/new
type WorkerTargetChoiceView = {
    id: string;
    name: string;
    workDirectory: string;
    tagsSummary: string;
    isSelected: boolean;
};

// =====================================================================================================================
// view model for GET /admin/worker-tokens
type WorkerTokensInventoryModel = {
    tokens: WorkerTokenRowView[];
    hasTokens: boolean;
    newToken: MintedWorkerTokenBannerView | null;
    csrfToken: string;
    error: string | null;
};

// =====================================================================================================================
// view model for GET /admin/worker-tokens/new
type NewWorkerTokenFormModel = {
    name: string;
    isTargetScope: boolean;
    isTagsScope: boolean;
    targetChoices: WorkerTargetChoiceView[];
    hasTargetChoices: boolean;
    allowedTagsText: string;
    serverUrl: string;
    csrfToken: string;
    error: string | null;
};

// =====================================================================================================================
// administrator pages under /admin/worker-tokens for minting and revoking wd_... outbound worker tokens
export class WorkerTokensPage extends PageResource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // where the pages are mounted
    public readonly path: string = "/admin/worker-tokens";

    // -----------------------------------------------------------------------------------------------------------------
    protected routes(router: express.Router): void {
        router.get("/", this.createRequestHandler((request, response) => this.inventory(request, response)));
        router.get("/new", this.createRequestHandler((request, response) => this.newTokenForm(request, response)));
        router.post("/", this.createRequestHandler((request, response) => this.create(request, response)));
        router.post(
            "/:tokenId/revoke",
            this.createRequestHandler((request, response) => this.revoke(request, response)),
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /: renders the worker tokens inventory table
    private async inventory(_request: express.Request, response: express.Response): Promise<void> {
        const actor: Actor | null = actorsModule.actorOf(this.deployServer, response);

        if (actor !== null && actor.can("admin")) {
            const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
            const model: WorkerTokensInventoryModel = await requestEntityManager.transactional(
                (entityManager: EntityManager) => this.inventoryModelOf(entityManager, response, null, null),
            );

            this.showInventory(response, model, 200);
        }
        else {
            this.forbidden(response);
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /new: renders the two-column form for minting a target-bound or tag-pool wd_... token
    private async newTokenForm(request: express.Request, response: express.Response): Promise<void> {
        const actor: Actor | null = actorsModule.actorOf(this.deployServer, response);

        if (actor !== null && actor.can("admin")) {
            const preselectedTarget: string = this.queryText(request, "target") ?? "";
            const model: NewWorkerTokenFormModel = this.formModelOf(
                request,
                response,
                "",
                "target",
                preselectedTarget,
                "",
                null,
            );

            this.showNewForm(response, model, 200);
        }
        else {
            this.forbidden(response);
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // POST /: mints a wd_... worker token and displays the shown-once raw secret banner
    private async create(request: express.Request, response: express.Response): Promise<void> {
        const actor: Actor | null = actorsModule.actorOf(this.deployServer, response);

        if (actor !== null && actor.can("admin")) {
            const rawName: string = String(request.body?.name ?? "");
            const rawScopeKind: string = String(request.body?.scopeKind ?? "target").trim();
            const scopeKind: WorkerTokenScopeKind = rawScopeKind === "tags" ? "tags" : "target";
            const selectedTarget: string = String(request.body?.targetId ?? "").trim();
            const rawTagsText: string = String(request.body?.allowedTags ?? "");
            const allowedTags: string[] = rawTagsText
                .split(/[\s,]+/)
                .map((tag) => tag.trim())
                .filter((tag) => tag !== "");
            const serverUrl: string = this.deployServer.publicUrl ?? requestOriginModule.originOf(request);
            const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);

            try {
                const model: WorkerTokensInventoryModel = await requestEntityManager.transactional(
                    async (entityManager: EntityManager): Promise<WorkerTokensInventoryModel> => {
                        const outcome: MintedWorkerTokenOutcome = await this.deployServer.workerTokenService.mintToken(
                            entityManager,
                            {
                                name: rawName,
                                scopeKind,
                                targetIdOrName: selectedTarget,
                                allowedTags,
                                createdBy: actor.username,
                            },
                        );
                        const targetFlagName: string = outcome.token.targetName ?? "<worker-target-name>";
                        const banner: MintedWorkerTokenBannerView = {
                            name: outcome.token.name,
                            rawToken: outcome.rawToken,
                            targetFlagHint: targetFlagName,
                            quickStartCommand: `WORKDOG_TOKEN='${outcome.rawToken}' workdog `
                                + `--server ${serverUrl} --target ${targetFlagName}`,
                        };

                        return this.inventoryModelOf(entityManager, response, banner, null);
                    },
                );

                this.showInventory(response, model, 200);
            }
            catch (error) {
                if (error instanceof WorkerTokenError) {
                    const formModel: NewWorkerTokenFormModel = this.formModelOf(
                        request,
                        response,
                        rawName,
                        scopeKind,
                        selectedTarget,
                        rawTagsText,
                        error.message,
                    );

                    this.showNewForm(response, formModel, 400);
                }
                else {
                    throw error;
                }
            }
        }
        else {
            this.forbidden(response);
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // POST /:tokenId/revoke: revokes a worker token and re-renders the inventory page
    private async revoke(request: express.Request, response: express.Response): Promise<void> {
        const actor: Actor | null = actorsModule.actorOf(this.deployServer, response);

        if (actor !== null && actor.can("admin")) {
            const tokenId: string = String(request.params.tokenId ?? "");
            const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);

            try {
                const model: WorkerTokensInventoryModel = await requestEntityManager.transactional(
                    async (entityManager: EntityManager): Promise<WorkerTokensInventoryModel> => {
                        await this.deployServer.workerTokenService.revokeToken(entityManager, tokenId);

                        return this.inventoryModelOf(entityManager, response, null, null);
                    },
                );

                this.showInventory(response, model, 200);
            }
            catch (error) {
                if (error instanceof WorkerTokenError) {
                    const model: WorkerTokensInventoryModel = await requestEntityManager.transactional(
                        (entityManager: EntityManager) => this.inventoryModelOf(
                            entityManager,
                            response,
                            null,
                            error.message,
                        ),
                    );

                    this.showInventory(response, model, 400);
                }
                else {
                    throw error;
                }
            }
        }
        else {
            this.forbidden(response);
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // constructs the inventory view model inside the caller's transaction
    private async inventoryModelOf(
        entityManager: EntityManager,
        response: express.Response,
        newToken: MintedWorkerTokenBannerView | null,
        error: string | null,
    ): Promise<WorkerTokensInventoryModel> {
        const csrfToken: string = this.csrfToken(response);
        const summaries: WorkerTokenSummary[] = await this.deployServer.workerTokenService.listTokens(entityManager);
        const tokens: WorkerTokenRowView[] = summaries.map((item): WorkerTokenRowView => {
            let lastSeenSummary: string | null = null;

            if (item.lastSeenTargetName !== null && item.lastSeenHost !== null) {
                lastSeenSummary = `${item.lastSeenTargetName} (${item.lastSeenHost.hostname})`;
            }
            else if (item.lastSeenTargetName !== null) {
                lastSeenSummary = item.lastSeenTargetName;
            }

            return {
                id: item.id,
                name: item.name,
                tokenPrefix: item.tokenPrefix,
                isTargetScope: item.scopeKind === "target",
                targetId: item.targetId,
                targetName: item.targetName,
                allowedTags: [...item.allowedTags],
                scopeAttr: item.scopeKind,
                statusAttr: item.isRevoked ? "revoked" : "active",
                isRevoked: item.isRevoked,
                createdBy: item.createdBy,
                created: pageFormatModule.formatTime(item.createdAt),
                lastUsed: pageFormatModule.formatTime(item.lastUsedAt),
                lastSeenSummary,
                csrfToken,
            };
        });
        const result: WorkerTokensInventoryModel = {
            tokens,
            hasTokens: tokens.length > 0,
            newToken,
            csrfToken,
            error,
        };

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // constructs the form view model for GET /admin/worker-tokens/new
    private formModelOf(
        request: express.Request,
        response: express.Response,
        name: string,
        scopeKind: WorkerTokenScopeKind,
        selectedTarget: string,
        allowedTagsText: string,
        error: string | null,
    ): NewWorkerTokenFormModel {
        const configuredTargets: WorkerTarget[] = this.deployServer.workerTokenService.configuredWorkerTargets();
        const firstTargetId: string = configuredTargets[0]?.id ?? "";
        const effectiveSelection: string = selectedTarget !== "" ? selectedTarget : firstTargetId;
        const targetChoices: WorkerTargetChoiceView[] = configuredTargets.map(
            (target: WorkerTarget): WorkerTargetChoiceView => ({
                id: target.id,
                name: target.name,
                workDirectory: target.workDirectory,
                tagsSummary: target.tags.length > 0 ? target.tags.join(", ") : "no tags",
                isSelected: target.id === effectiveSelection || target.name === effectiveSelection,
            }),
        );
        const result: NewWorkerTokenFormModel = {
            name,
            isTargetScope: scopeKind === "target",
            isTagsScope: scopeKind === "tags",
            targetChoices,
            hasTargetChoices: targetChoices.length > 0,
            allowedTagsText,
            serverUrl: this.deployServer.publicUrl ?? requestOriginModule.originOf(request),
            csrfToken: this.csrfToken(response),
            error,
        };

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // renders the /admin/worker-tokens inventory page
    private showInventory(response: express.Response, model: WorkerTokensInventoryModel, status: number): void {
        this.send(
            response,
            "worker-tokens",
            {
                title: "Worker tokens",
                section: "admin-worker-tokens",
                isLive: false,
            },
            model,
            status,
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // renders the /admin/worker-tokens/new workbench form
    private showNewForm(response: express.Response, model: NewWorkerTokenFormModel, status: number): void {
        this.send(
            response,
            "worker-token-new",
            {
                title: "New worker token",
                section: "admin-worker-tokens",
                isLive: false,
            },
            model,
            status,
        );
    }
}

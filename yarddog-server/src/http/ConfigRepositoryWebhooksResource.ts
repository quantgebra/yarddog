import * as crypto from "node:crypto";
import type { EntityManager } from "@mikro-orm/core";
import type * as express from "express";
import * as z from "zod";
import * as requestEntityManagersModule from "@quantgebra/barnowl-http/RequestEntityManagers.js";
import type { ConfigRepositoryRecord } from "@quantgebra/yarddog-runtime/configuration/ConfigRepositoryRecord.ts";
import { ConfigRepositoryError } from "@quantgebra/yarddog-server/configuration/ConfigRepositoryError.ts";
import type { QueuedConfigSync } from "@quantgebra/yarddog-server/configuration/ConfigRepositoryService.ts";
import { ApiResource } from "@quantgebra/yarddog-server/http/ApiResource.ts";
import * as configSyncWaiterModule from "@quantgebra/yarddog-server/http/ConfigSyncWaiter.ts";
import type { ConfigSyncOutcome, SyncedRepositorySummary } from "@quantgebra/yarddog-server/http/ConfigSyncWaiter.ts";
import * as webhookRawBodiesModule from "@quantgebra/yarddog-server/http/WebhookRawBodies.ts";

// =====================================================================================================================
// optional fields read from a GitHub push event payload or a direct webhook JSON body
const WebhookPayloadSchema = z.object({
    ref: z.string().optional(),
    after: z.string().optional(),
    deleted: z.boolean().optional(),
    wait: z.boolean().optional(),
    shouldWait: z.boolean().optional(),
    repository: z.object({
        default_branch: z.string().optional(),
    }).optional(),
});

type WebhookPayload = z.infer<typeof WebhookPayloadSchema>;

// =====================================================================================================================
// whether an incoming authenticated webhook delivery should pong, ignore the event, or trigger a repository sync
type WebhookDecision =
    | {
        kind: "pong";
    }
    | {
        kind: "ignored";
        reason: string;
        details: Record<string, string>;
    }
    | {
        kind: "sync";
        sourceLabel: string;
        shouldWait: boolean;
    };

// =====================================================================================================================
// public webhook endpoint at /api/webhooks/config-repositories/{idOrName} for git config repositories: authenticates
// each POST with the repository's dedicated webhook secret (either GitHub's X-Hub-Signature-256 HMAC header or an
// Authorization: Bearer <secret> header from CI), ignores pushes to unrelated branches, coalesces bursts of sync
// triggers, and optionally waits for completion when ?wait=true is passed
export class ConfigRepositoryWebhooksResource extends ApiResource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // mount path shared with HttpServer so webhook deliveries bypass session and user API-key gates
    public static readonly PATH: string = "/api/webhooks/config-repositories";

    // -----------------------------------------------------------------------------------------------------------------
    // compares two strings in constant time by comparing their SHA-256 digests so secret lengths do not leak
    private static timingSafeStringEqual(left: string, right: string): boolean {
        const leftDigest: Buffer = crypto.createHash("sha256").update(left, "utf8").digest();
        const rightDigest: Buffer = crypto.createHash("sha256").update(right, "utf8").digest();

        return crypto.timingSafeEqual(leftDigest, rightDigest);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // verifies a GitHub X-Hub-Signature-256 header ("sha256=<hex>") against the raw request payload bytes
    private static isValidGitHubSignature(signatureHeader: string, secret: string, rawBody: Buffer): boolean {
        let result: boolean = false;
        const trimmedHeader: string = signatureHeader.trim().toLowerCase();

        if (trimmedHeader.startsWith("sha256=")) {
            const expectedHex: string = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
            const expectedSignature: string = `sha256=${expectedHex}`;

            result = ConfigRepositoryWebhooksResource.timingSafeStringEqual(trimmedHeader, expectedSignature);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // extracts a bearer token from an Authorization header, returning null when absent or of another scheme
    private static bearerTokenOf(authorizationHeader: string | undefined): string | null {
        let result: string | null = null;

        if (authorizationHeader !== undefined) {
            const match: RegExpExecArray | null = /^Bearer\s+(\S+)$/i.exec(authorizationHeader.trim());

            if (match !== null && match[1] !== undefined) {
                result = match[1];
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // checks whether a GitHub push event's ref matches the ref configured on the git config repository
    private static doesPushMatchConfiguredRef(
        configuredRef: string,
        pushedRef: string,
        pushedCommit: string,
        defaultBranch: string,
    ): boolean {
        let result: boolean = true;

        if (pushedRef !== "") {
            if (configuredRef !== "") {
                const isExactRef: boolean = pushedRef === configuredRef;
                const isBranchMatch: boolean = pushedRef === `refs/heads/${configuredRef}`;
                const isTagMatch: boolean = pushedRef === `refs/tags/${configuredRef}`;
                const isCommitMatch: boolean = pushedCommit !== "" && pushedCommit === configuredRef;

                result = isExactRef || isBranchMatch || isTagMatch || isCommitMatch;
            }
            else if (defaultBranch !== "") {
                const isDefaultHead: boolean = pushedRef === `refs/heads/${defaultBranch}`;
                const isDefaultName: boolean = pushedRef === defaultBranch;

                result = isDefaultHead || isDefaultName;
            }
        }

        return result;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // where the resource is mounted
    public readonly path: string = ConfigRepositoryWebhooksResource.PATH;

    // -----------------------------------------------------------------------------------------------------------------
    protected routes(router: express.Router): void {
        router.post(
            "/:repositoryIdOrName",
            (request: express.Request, response: express.Response, next: express.NextFunction) => {
                this.deliver(request, response).catch(next);
            },
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // POST /{repositoryIdOrName}: authenticates a webhook or CI sync trigger and queues a coalesced git pull
    private async deliver(request: express.Request, response: express.Response): Promise<void> {
        const idOrName: string = String(request.params.repositoryIdOrName ?? "");
        const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
        const record: ConfigRepositoryRecord | null = await this.findGitRepository(requestEntityManager, idOrName);

        if (record === null) {
            ApiResource.notFound(response);
        }
        else {
            const secret: string | null = await this.deployServer.configRepositoryService.readWebhookSecret(record);

            if (secret === null) {
                ApiResource.notFound(response);
            }
            else if (!this.isAuthenticated(request, secret)) {
                response.status(401).json({
                    error: "unauthenticated",
                    message: "Valid X-Hub-Signature-256 or Authorization: Bearer <webhook-secret> header required.",
                });
            }
            else {
                await this.handleAuthenticatedDelivery(request, response, requestEntityManager, record);
            }
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // looks up a git config repository by id or name in a read transaction, returning null when absent or not git-based
    private async findGitRepository(
        requestEntityManager: EntityManager,
        idOrName: string,
    ): Promise<ConfigRepositoryRecord | null> {
        let result: ConfigRepositoryRecord | null = null;

        try {
            const candidate: ConfigRepositoryRecord = await requestEntityManager.transactional(
                (entityManager: EntityManager) =>
                    this.deployServer.configRepositoryService.findByIdOrName(entityManager, idOrName),
            );

            if (candidate.type === "git") {
                result = candidate;
            }
        }
        catch (error) {
            if (!(error instanceof ConfigRepositoryError)) {
                throw error;
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // verifies either X-Hub-Signature-256 (when present) or Authorization: Bearer <webhook-secret>
    private isAuthenticated(request: express.Request, secret: string): boolean {
        let result: boolean = false;
        const signatureHeader: string | undefined = request.get("x-hub-signature-256");

        if (signatureHeader !== undefined && signatureHeader.trim() !== "") {
            const rawBody: Buffer = webhookRawBodiesModule.rawBodyOf(request);

            result = ConfigRepositoryWebhooksResource.isValidGitHubSignature(signatureHeader, secret, rawBody);
        }
        else {
            const bearerToken: string | null = ConfigRepositoryWebhooksResource.bearerTokenOf(
                request.get("authorization"),
            );

            if (bearerToken !== null) {
                result = ConfigRepositoryWebhooksResource.timingSafeStringEqual(bearerToken, secret);
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // classifies the authenticated request and responds with pong, ignored, or a queued/completed sync outcome
    private async handleAuthenticatedDelivery(
        request: express.Request,
        response: express.Response,
        requestEntityManager: EntityManager,
        record: ConfigRepositoryRecord,
    ): Promise<void> {
        const repositorySummary: SyncedRepositorySummary = {
            id: record.id,
            name: record.name,
            type: record.type,
        };
        const decision: WebhookDecision = this.classifyDelivery(request, record);

        if (decision.kind === "pong") {
            response.status(200).json({
                status: "pong",
                repository: repositorySummary,
            });
        }
        else if (decision.kind === "ignored") {
            response.status(200).json({
                status: "ignored",
                reason: decision.reason,
                ...decision.details,
                repository: repositorySummary,
            });
        }
        else {
            const queuedSync: QueuedConfigSync = await requestEntityManager.transactional(
                (entityManager: EntityManager) =>
                    this.deployServer.configRepositoryService.requestCoalescedSync(
                        entityManager,
                        "webhook",
                        decision.sourceLabel,
                        record,
                    ),
            );
            const outcome: ConfigSyncOutcome = await configSyncWaiterModule.resolveConfigSyncOutcome(
                this.deployServer,
                queuedSync.workItem.id,
                queuedSync.wasAlreadyQueued,
                repositorySummary,
                decision.shouldWait,
            );

            response.status(outcome.httpStatus).json(outcome.body);
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // determines whether the authenticated delivery is a GitHub ping, an unrelated event/ref, or an actionable sync
    private classifyDelivery(request: express.Request, record: ConfigRepositoryRecord): WebhookDecision {
        let result: WebhookDecision;
        const payload: WebhookPayload | null = this.parsePayload(request);
        const githubEvent: string = (request.get("x-github-event") ?? "").trim().toLowerCase();
        const shouldWait: boolean = this.shouldWaitForCompletion(request, payload);

        if (githubEvent === "ping") {
            result = { kind: "pong" };
        }
        else if (githubEvent !== "" && githubEvent !== "push") {
            result = {
                kind: "ignored",
                reason: "unsupported_event",
                details: { event: githubEvent },
            };
        }
        else if (githubEvent === "push" && payload?.deleted === true) {
            result = {
                kind: "ignored",
                reason: "deleted_ref",
                details: { pushedRef: payload.ref ?? "" },
            };
        }
        else if (githubEvent === "push") {
            const pushedRef: string = (payload?.ref ?? "").trim();
            const pushedCommit: string = (payload?.after ?? "").trim();
            const defaultBranch: string = (payload?.repository?.default_branch ?? "").trim();
            const doesMatch: boolean = ConfigRepositoryWebhooksResource.doesPushMatchConfiguredRef(
                record.ref,
                pushedRef,
                pushedCommit,
                defaultBranch,
            );

            if (doesMatch) {
                result = {
                    kind: "sync",
                    sourceLabel: "GitHub push webhook",
                    shouldWait,
                };
            }
            else {
                result = {
                    kind: "ignored",
                    reason: "ref_mismatch",
                    details: {
                        configuredRef: record.ref !== "" ? record.ref : defaultBranch,
                        pushedRef,
                    },
                };
            }
        }
        else {
            result = {
                kind: "sync",
                sourceLabel: "webhook",
                shouldWait,
            };
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // extracts structured webhook fields from either application/json or urlencoded payload=... form bodies
    private parsePayload(request: express.Request): WebhookPayload | null {
        let result: WebhookPayload | null = null;
        let rawCandidate: unknown = request.body;

        if (
            typeof rawCandidate === "object"
            && rawCandidate !== null
            && typeof (rawCandidate as { payload?: unknown }).payload === "string"
        ) {
            try {
                rawCandidate = JSON.parse((rawCandidate as { payload: string }).payload);
            }
            catch {
                rawCandidate = null;
            }
        }

        const parsed: z.ZodSafeParseResult<WebhookPayload> = WebhookPayloadSchema.safeParse(rawCandidate);

        if (parsed.success) {
            result = parsed.data;
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // checks whether ?wait=true / ?wait=1 or JSON { "wait": true } / { "shouldWait": true } asked to block for sync
    private shouldWaitForCompletion(request: express.Request, payload: WebhookPayload | null): boolean {
        const waitQuery: string = typeof request.query.wait === "string" ? request.query.wait.trim().toLowerCase() : "";
        const isQueryWait: boolean = waitQuery === "true" || waitQuery === "1";
        const isBodyWait: boolean = payload?.wait === true || payload?.shouldWait === true;

        return isQueryWait || isBodyWait;
    }
}

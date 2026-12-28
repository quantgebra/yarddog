import type { EntityManager } from "@mikro-orm/core";
import type { WorkerHostInfoJsonType } from "@quantgebra/workdog-config/protocol/worker-protocol.js";
import type { Target } from "@quantgebra/workdog-config/targets/target.js";
import type { TargetRegistry } from "@quantgebra/workdog-config/targets/target-registry.js";
import { WorkerTarget } from "@quantgebra/workdog-config/targets/worker-target.js";
import * as hashingModule from "@quantgebra/workdog-runtime/utils/hashing.js";
import type { MintedWorkerToken } from "@quantgebra/workdog-runtime/utils/hashing.js";
import { WorkerTokenRecord } from "@quantgebra/workdog-runtime/records/worker-token-record.js";
import type { WorkerTokenScopeKind } from "@quantgebra/workdog-runtime/records/worker-token-record.js";
import type {
    WorkerHub,
    WorkerPresenceSnapshot,
} from "@quantgebra/workdog-runtime/workers/worker-hub.js";

const MAXIMUM_TOKEN_NAME_LENGTH: number = 64;
const WORKER_TAG_REGEXP: RegExp = /^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/;

// =====================================================================================================================
// reasons a worker token operation can be refused
export type WorkerTokenErrorReason = "invalid_request" | "not_found" | "conflict";

// =====================================================================================================================
// domain error raised when minting or revoking a worker token fails validation
export class WorkerTokenError extends Error {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // categorized reason code mapped to HTTP 400 / 404 / 409
    public readonly reason: WorkerTokenErrorReason;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(reason: WorkerTokenErrorReason, message: string) {
        super(message);
        this.reason = reason;
    }
}

// =====================================================================================================================
// source exposing the currently loaded target registry
export type WorkerTargetsSource = {
    readonly targets: TargetRegistry;
};

// =====================================================================================================================
// parameters for minting a 1:1 target-bound or tag-pool wd_... worker token
export type MintWorkerTokenInput = {
    name: string;
    scopeKind: WorkerTokenScopeKind;
    targetIdOrName?: string | null | undefined;
    allowedTags?: readonly string[] | undefined;
    createdBy: string;
};

// =====================================================================================================================
// non-secret summary of a stored worker token record
export type WorkerTokenSummary = {
    id: string;
    name: string;
    tokenPrefix: string;
    scopeKind: WorkerTokenScopeKind;
    targetId: string | null;
    targetName: string | null;
    allowedTags: string[];
    createdBy: string;
    createdAt: Date;
    lastUsedAt: Date | null;
    lastSeenTargetId: string | null;
    lastSeenTargetName: string | null;
    lastSeenHost: WorkerHostInfoJsonType | null;
    isRevoked: boolean;
};

// =====================================================================================================================
// newly minted worker token summary paired with its shown-once raw wd_... secret
export type MintedWorkerTokenOutcome = {
    token: WorkerTokenSummary;
    rawToken: string;
};

// =====================================================================================================================
// live presence and configuration metadata for one configured "type": "worker" target
export type WorkerFleetMember = {
    targetId: string;
    targetName: string;
    workDirectory: string;
    tags: string[];
    configuredConcurrency: number;
    isOnline: boolean;
    lastSeenAt: Date | null;
    hostInfo: WorkerHostInfoJsonType | null;
    freeSlotCount: number;
    maximumSlotCount: number;
    activeLeaseCount: number;
};

// =====================================================================================================================
// live fleet summary across all configured "type": "worker" targets
export type WorkerFleetSnapshot = {
    workers: WorkerFleetMember[];
    totalCount: number;
    onlineCount: number;
    offlineCount: number;
    activeLeaseCount: number;
};

// =====================================================================================================================
// manages wd_... outbound worker authentication tokens and aggregates live WorkerHub fleet presence
export class WorkerTokenService {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // live configuration source supplying configured targets
    private readonly source: WorkerTargetsSource;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(source: WorkerTargetsSource) {
        this.source = source;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // returns all configured WorkerTargets sorted by name
    public configuredWorkerTargets(): WorkerTarget[] {
        const result: WorkerTarget[] = this.source.targets
            .all()
            .filter((target: Target): target is WorkerTarget => target instanceof WorkerTarget);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // aggregates live WorkerHub presence for every configured WorkerTarget
    public listWorkerFleet(workerHub: WorkerHub, now: Date = new Date()): WorkerFleetSnapshot {
        const workerTargets: WorkerTarget[] = this.configuredWorkerTargets();
        const presenceList: WorkerPresenceSnapshot[] = workerHub.listWorkerPresence(workerTargets, now);
        const presenceById: Map<string, WorkerPresenceSnapshot> = new Map(
            presenceList.map((item) => [item.targetId, item]),
        );
        let onlineCount: number = 0;
        let activeLeaseCount: number = 0;
        const workers: WorkerFleetMember[] = workerTargets.map((target: WorkerTarget): WorkerFleetMember => {
            const presence: WorkerPresenceSnapshot | undefined = presenceById.get(target.id);
            const isOnline: boolean = presence?.isOnline ?? false;
            const targetActiveLeases: number = presence?.activeLeaseCount ?? 0;

            if (isOnline) {
                onlineCount += 1;
            }

            activeLeaseCount += targetActiveLeases;

            return {
                targetId: target.id,
                targetName: target.name,
                workDirectory: target.workDirectory,
                tags: [...target.tags],
                configuredConcurrency: target.maximumConcurrency,
                isOnline,
                lastSeenAt: presence?.lastSeenAt ?? null,
                hostInfo: presence?.hostInfo ?? null,
                freeSlotCount: presence?.freeSlotCount ?? 0,
                maximumSlotCount: presence !== undefined && presence.maximumSlotCount > 0
                    ? presence.maximumSlotCount
                    : target.maximumConcurrency,
                activeLeaseCount: targetActiveLeases,
            };
        });
        const result: WorkerFleetSnapshot = {
            workers,
            totalCount: workers.length,
            onlineCount,
            offlineCount: workers.length - onlineCount,
            activeLeaseCount,
        };

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // checks whether a WorkerTarget currently has an online workdog agent connected; returns null for non-worker targets
    public problemOfWorkerTarget(target: Target, workerHub: WorkerHub): string | null {
        let result: string | null = null;

        if (target instanceof WorkerTarget) {
            const presenceSnapshots: WorkerPresenceSnapshot[] = workerHub.listWorkerPresence([target]);
            const isWorkerOnline: boolean = presenceSnapshots[0]?.isOnline ?? false;

            if (!isWorkerOnline) {
                result = `The worker target "${target.name}" has no online workdog agent connected. `
                    + "Start a workdog agent with a worker token for this target on the Workers page.";
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // lists all stored worker token records in the caller's transaction without exposing token hashes
    public async listTokens(entityManager: EntityManager): Promise<WorkerTokenSummary[]> {
        const records: WorkerTokenRecord[] = await WorkerTokenRecord.listAll(entityManager);
        const result: WorkerTokenSummary[] = records.map((record) => this.summarizeRecord(record));

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // mints and persists a new 1:1 target-bound or tag-pool wd_... worker token in the caller's transaction
    public async mintToken(
        entityManager: EntityManager,
        input: MintWorkerTokenInput,
    ): Promise<MintedWorkerTokenOutcome> {
        const cleanedName: string = this.validateTokenName(input.name);
        const existingByName: WorkerTokenRecord | null = await WorkerTokenRecord.findByName(entityManager, cleanedName);

        if (existingByName !== null) {
            throw new WorkerTokenError("conflict", `There is already a worker token named "${cleanedName}".`);
        }

        let targetId: string | null = null;
        let allowedTags: string[] = [];

        if (input.scopeKind === "target") {
            const target: WorkerTarget = this.resolveWorkerTarget(input.targetIdOrName ?? "");
            targetId = target.id;
        }
        else if (input.scopeKind === "tags") {
            allowedTags = this.validateAllowedTags(input.allowedTags ?? []);
        }
        else {
            throw new WorkerTokenError("invalid_request", "scopeKind must be \"target\" or \"tags\".");
        }

        const minted: MintedWorkerToken = hashingModule.mintWorkerToken();
        const record: WorkerTokenRecord = WorkerTokenRecord.create(entityManager, {
            name: cleanedName,
            tokenPrefix: minted.tokenPrefix,
            tokenHash: minted.tokenHash,
            scopeKind: input.scopeKind,
            targetId,
            allowedTags,
            createdBy: input.createdBy,
            createdAt: new Date(),
        });
        const result: MintedWorkerTokenOutcome = {
            token: this.summarizeRecord(record),
            rawToken: minted.rawToken,
        };

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // marks an existing worker token revoked in the caller's transaction so subsequent worker polls are rejected
    public async revokeToken(entityManager: EntityManager, tokenId: string): Promise<WorkerTokenSummary> {
        const trimmedId: string = tokenId.trim();
        const record: WorkerTokenRecord | null = await WorkerTokenRecord.findById(entityManager, trimmedId);

        if (record === null) {
            throw new WorkerTokenError("not_found", "There is no such worker token.");
        }

        record.revoke();
        const result: WorkerTokenSummary = this.summarizeRecord(record);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // validates a human-readable worker token label
    private validateTokenName(rawName: string): string {
        const result: string = rawName.trim();
        const hasControlCharacter: boolean = /[\u0000-\u001f\u007f]/.test(result);
        const isInvalidLength: boolean = result.length === 0 || result.length > MAXIMUM_TOKEN_NAME_LENGTH;

        if (isInvalidLength || hasControlCharacter) {
            throw new WorkerTokenError(
                "invalid_request",
                `A worker token name is 1 to ${MAXIMUM_TOKEN_NAME_LENGTH} characters, without control characters.`,
            );
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // resolves a configured "type": "worker" target by UUID or exact target name
    private resolveWorkerTarget(targetIdOrName: string): WorkerTarget {
        const trimmed: string = targetIdOrName.trim();

        if (trimmed === "") {
            throw new WorkerTokenError("invalid_request", "Select a worker target for a target-bound token.");
        }

        let matchedTarget: Target | null = null;

        if (this.source.targets.hasById(trimmed)) {
            matchedTarget = this.source.targets.getById(trimmed);
        }
        else if (this.source.targets.hasByName(trimmed)) {
            matchedTarget = this.source.targets.getByName(trimmed);
        }

        if (matchedTarget === null) {
            throw new WorkerTokenError("invalid_request", `There is no target "${trimmed}" in the configuration.`);
        }

        if (!(matchedTarget instanceof WorkerTarget)) {
            throw new WorkerTokenError(
                "invalid_request",
                `Target "${matchedTarget.name}" has type "${matchedTarget.type}"; worker tokens apply only to `
                + "\"worker\" targets.",
            );
        }

        const result: WorkerTarget = matchedTarget;

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // validates and deduplicates allowed tags for a tag-pool worker token
    private validateAllowedTags(rawTags: readonly string[]): string[] {
        const seen: Set<string> = new Set();

        for (const rawTag of rawTags) {
            const trimmed: string = rawTag.trim();

            if (trimmed !== "") {
                if (!WORKER_TAG_REGEXP.test(trimmed)) {
                    throw new WorkerTokenError(
                        "invalid_request",
                        `Invalid worker tag "${trimmed}": use letters, digits, '.', '_' and '-', starting with a `
                        + "letter or digit.",
                    );
                }

                seen.add(trimmed);
            }
        }

        if (seen.size === 0) {
            throw new WorkerTokenError(
                "invalid_request",
                "Enter at least one allowed tag for a tag-scoped worker token.",
            );
        }

        const result: string[] = [...seen];

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // shapes a WorkerTokenRecord into its non-secret summary
    private summarizeRecord(record: WorkerTokenRecord): WorkerTokenSummary {
        let targetName: string | null = null;

        if (record.targetId !== null) {
            if (this.source.targets.hasById(record.targetId)) {
                targetName = this.source.targets.getById(record.targetId).name;
            }
            else {
                targetName = record.lastSeenTargetName;
            }
        }

        const result: WorkerTokenSummary = {
            id: record.id,
            name: record.name,
            tokenPrefix: record.tokenPrefix,
            scopeKind: record.scopeKind,
            targetId: record.targetId,
            targetName,
            allowedTags: record.allowedTags(),
            createdBy: record.createdBy,
            createdAt: record.createdAt,
            lastUsedAt: record.lastUsedAt,
            lastSeenTargetId: record.lastSeenTargetId,
            lastSeenTargetName: record.lastSeenTargetName,
            lastSeenHost: record.lastSeenHost(),
            isRevoked: record.isRevoked,
        };

        return result;
    }
}

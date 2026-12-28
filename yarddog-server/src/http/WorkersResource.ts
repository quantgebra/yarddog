import type * as express from "express";
import type { WorkerHostInfoJsonType } from "@quantgebra/workdog-config/protocol/worker-protocol.js";
import type { ConfigSource } from "@quantgebra/yarddog-config/deploy/config/ConfigRepositories.ts";
import { ApiResource } from "@quantgebra/yarddog-server/http/ApiResource.ts";
import type {
    WorkerFleetMember,
    WorkerFleetSnapshot,
} from "@quantgebra/yarddog-server/workers/WorkerTokenService.ts";

// =====================================================================================================================
// what GET /api/workers returns for one configured "type": "worker" target and its live outbound workdog presence
export type WorkerPresenceResponse = {
    targetId: string;
    targetName: string;
    status: "online" | "offline";
    isOnline: boolean;
    lastSeenAt: string | null;
    hostInfo: WorkerHostInfoJsonType | null;
    freeSlotCount: number;
    maximumSlotCount: number;
    activeLeaseCount: number;
    configuredConcurrency: number;
    workDirectory: string;
    tags: string[];
    origin: ConfigSource | null;
};

// =====================================================================================================================
// full response envelope for GET /api/workers
export type WorkerListResponse = {
    workers: WorkerPresenceResponse[];
    totalCount: number;
    onlineCount: number;
    offlineCount: number;
    activeLeaseCount: number;
};

// =====================================================================================================================
// live outbound workdog worker fleet presence under /api/workers
export class WorkersResource extends ApiResource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // where the resource is mounted
    public readonly path: string = "/api/workers";

    // -----------------------------------------------------------------------------------------------------------------
    protected routes(router: express.Router): void {
        router.get("/", (request: express.Request, response: express.Response) => this.list(request, response));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // returns the live fleet presence snapshot across all configured "type": "worker" targets
    public listWorkers(): WorkerListResponse {
        const fleet: WorkerFleetSnapshot = this.deployServer.workerTokenService.listWorkerFleet(
            this.deployServer.workerHub,
        );
        const result: WorkerListResponse = {
            workers: fleet.workers.map((member) => this.describeMember(member)),
            totalCount: fleet.totalCount,
            onlineCount: fleet.onlineCount,
            offlineCount: fleet.offlineCount,
            activeLeaseCount: fleet.activeLeaseCount,
        };

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /: live presence of all configured worker targets
    private list(_request: express.Request, response: express.Response): void {
        response.json(this.listWorkers());
    }

    // -----------------------------------------------------------------------------------------------------------------
    // formats one WorkerFleetMember for the REST API
    private describeMember(member: WorkerFleetMember): WorkerPresenceResponse {
        const sourceFile: string | null = this.deployServer.automationServer.targets.sources.fileOf(member.targetId);
        const result: WorkerPresenceResponse = {
            targetId: member.targetId,
            targetName: member.targetName,
            status: member.isOnline ? "online" : "offline",
            isOnline: member.isOnline,
            lastSeenAt: member.lastSeenAt === null ? null : member.lastSeenAt.toISOString(),
            hostInfo: member.hostInfo,
            freeSlotCount: member.freeSlotCount,
            maximumSlotCount: member.maximumSlotCount,
            activeLeaseCount: member.activeLeaseCount,
            configuredConcurrency: member.configuredConcurrency,
            workDirectory: member.workDirectory,
            tags: [...member.tags],
            origin: this.deployServer.originOf(sourceFile),
        };

        return result;
    }
}

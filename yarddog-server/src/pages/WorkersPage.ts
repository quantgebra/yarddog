import type * as express from "express";
import * as requestOriginModule from "@quantgebra/barnowl-http/RequestOrigin.js";
import * as workerInstallModule from "@quantgebra/workdog-http/ui/worker-install.js";
import type {
    WorkerBundleAsset,
    WorkerInstallPageModel,
} from "@quantgebra/workdog-http/ui/worker-install.js";
import type { ConfigSource } from "@quantgebra/yarddog-config/loading/ConfigRepositories.ts";
import type { Actor } from "@quantgebra/yarddog-runtime/authorization/Actor.ts";
import * as actorsModule from "../api/Actors.js";
import * as pageFormatModule from "../ui/PageFormat.js";
import type { TimeView } from "../ui/PageFormat.js";
import { PageResource } from "../ui/PageResource.js";
import type {
    WorkerFleetMember,
    WorkerFleetSnapshot,
} from "../workers/WorkerTokenService.js";

// =====================================================================================================================
// one configured "type": "worker" target row on /workers
type WorkerRowView = {
    targetId: string;
    targetName: string;
    statusAttr: "online" | "offline";
    isOnline: boolean;
    lastSeen: TimeView | null;
    hostname: string | null;
    platformSummary: string | null;
    workerVersion: string | null;
    expectedWorkerVersion: string;
    isVersionMismatch: boolean;
    activeLeaseCount: number;
    freeSlotCount: number;
    maximumSlotCount: number;
    workDirectory: string;
    tags: string[];
    tagsText: string;
    origin: ConfigSource | null;
    installHref: string;
};

// =====================================================================================================================
// view model for GET /workers
type WorkersFleetModel = {
    workers: WorkerRowView[];
    hasWorkers: boolean;
    expectedWorkerVersion: string;
    mismatchedVersionCount: number;
    hasVersionMismatches: boolean;
    totalCount: number;
    onlineCount: number;
    offlineCount: number;
    activeLeaseCount: number;
    tags: string[];
    isAdministrator: boolean;
};

// =====================================================================================================================
// view model for GET /workers/install
type WorkersInstallViewModel = WorkerInstallPageModel & {
    bundleSha256: string;
    isAdministrator: boolean;
};

// =====================================================================================================================
// live outbound workdog agent fleet overview (/workers) and interactive setup guide (/workers/install)
export class WorkersPage extends PageResource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // where the pages are mounted
    public readonly path: string = "/workers";

    // -----------------------------------------------------------------------------------------------------------------
    protected routes(router: express.Router): void {
        router.get("/", this.createRequestHandler((request, response) => this.list(request, response)));
        router.get("/install", this.createRequestHandler((request, response) => this.installGuide(request, response)));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /: live presence table of all configured "type": "worker" targets
    private async list(_request: express.Request, response: express.Response): Promise<void> {
        const actor: Actor | null = actorsModule.actorOf(this.deployServer, response);
        const isAdministrator: boolean = actor !== null && actor.can("admin");
        const expectedWorkerVersion: string = workerInstallModule.WORKDOG_HTTP_VERSION;
        const fleet: WorkerFleetSnapshot = this.deployServer.workerTokenService.listWorkerFleet(
            this.deployServer.workerHub,
        );
        const tagSet: Set<string> = new Set();
        let mismatchedVersionCount: number = 0;
        const workers: WorkerRowView[] = fleet.workers.map((member: WorkerFleetMember): WorkerRowView => {
            for (const tag of member.tags) {
                tagSet.add(tag);
            }

            const sourceFile: string | null = this.deployServer.automationServer.targets.sources.fileOf(
                member.targetId,
            );
            let hostname: string | null = null;
            let platformSummary: string | null = null;
            let workerVersion: string | null = null;

            if (member.hostInfo !== null) {
                hostname = member.hostInfo.hostname;
                platformSummary = `${member.hostInfo.platform}/${member.hostInfo.architecture}`;
                workerVersion = member.hostInfo.workerVersion;
            }

            const isVersionMismatch: boolean = member.isOnline
                && workerInstallModule.isWorkerVersionMismatched(workerVersion, expectedWorkerVersion);

            if (isVersionMismatch) {
                mismatchedVersionCount += 1;
            }

            return {
                targetId: member.targetId,
                targetName: member.targetName,
                statusAttr: member.isOnline ? "online" : "offline",
                isOnline: member.isOnline,
                lastSeen: pageFormatModule.formatTime(member.lastSeenAt),
                hostname,
                platformSummary,
                workerVersion,
                expectedWorkerVersion,
                isVersionMismatch,
                activeLeaseCount: member.activeLeaseCount,
                freeSlotCount: member.freeSlotCount,
                maximumSlotCount: member.maximumSlotCount,
                workDirectory: member.workDirectory,
                tags: [...member.tags],
                tagsText: member.tags.join(" "),
                origin: this.deployServer.originOf(sourceFile),
                installHref: `/workers/install?target=${encodeURIComponent(member.targetName)}`,
            };
        });
        const model: WorkersFleetModel = {
            workers,
            hasWorkers: workers.length > 0,
            expectedWorkerVersion,
            mismatchedVersionCount,
            hasVersionMismatches: mismatchedVersionCount > 0,
            totalCount: fleet.totalCount,
            onlineCount: fleet.onlineCount,
            offlineCount: fleet.offlineCount,
            activeLeaseCount: fleet.activeLeaseCount,
            tags: [...tagSet].sort((left, right) => left.localeCompare(right)),
            isAdministrator,
        };

        this.send(
            response,
            "workers",
            {
                title: "Workers",
                section: "workers",
                isLive: fleet.activeLeaseCount > 0,
            },
            model,
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /install: interactive Linux systemd, Docker Compose, and Windows NSSM setup guide for workdog
    private async installGuide(request: express.Request, response: express.Response): Promise<void> {
        const actor: Actor | null = actorsModule.actorOf(this.deployServer, response);
        const isAdministrator: boolean = actor !== null && actor.can("admin");
        const serverUrl: string = this.deployServer.publicUrl ?? requestOriginModule.originOf(request);
        const selectedTargetName: string | null = this.queryText(request, "target") ?? null;
        const installModel: WorkerInstallPageModel = workerInstallModule.buildWorkerInstallPageModel({
            serverUrl,
            productName: "YardDog",
            configCliBinary: "yarddog-config",
            configuredTargets: this.deployServer.workerTokenService.configuredWorkerTargets(),
            selectedTargetName,
        });
        const bundledAsset: WorkerBundleAsset = workerInstallModule.loadBundledWorkerScript();
        const model: WorkersInstallViewModel = {
            ...installModel,
            bundleSha256: bundledAsset.sha256,
            isAdministrator,
        };

        this.send(
            response,
            "workers-install",
            {
                title: "Install workdog worker",
                section: "workers",
                isLive: false,
            },
            model,
        );
    }
}

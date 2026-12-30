import type * as express from "express";
import * as requestOriginModule from "@quantgebra/barnowl-http/RequestOrigin.js";
import * as workerInstallModule from "@quantgebra/workdog-http/ui/worker-install.js";
import type { WorkerInstallPageModel } from "@quantgebra/workdog-http/ui/worker-install.js";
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
    totalCount: number;
    onlineCount: number;
    offlineCount: number;
    activeLeaseCount: number;
    tags: string[];
    isAdministrator: boolean;
};

// =====================================================================================================================
// normalized /workers/install model exposing direct server-bundle download snippets alongside pinned npm snippets
type EnrichedWorkerInstallModel = WorkerInstallPageModel & {
    bundleEndpointUrl: string;
    workerVersion: string;
    pinnedNpmSpec: string;
    snippets: WorkerInstallPageModel["snippets"] & {
        linuxBundleInstall: string;
        windowsBundleInstall: string;
    };
};

// =====================================================================================================================
// view model for GET /workers/install
type WorkersInstallViewModel = EnrichedWorkerInstallModel & {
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

            const hasReportedVersion: boolean = workerVersion !== null && workerVersion.trim() !== "";
            const isVersionMismatch: boolean = member.isOnline
                && hasReportedVersion
                && workerVersion !== null
                && workerVersion.trim() !== expectedWorkerVersion.trim();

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
        const rawInstallModel: WorkerInstallPageModel = workerInstallModule.buildWorkerInstallPageModel({
            serverUrl,
            productName: "YardDog",
            configCliBinary: "yarddog-config",
            configuredTargets: this.deployServer.workerTokenService.configuredWorkerTargets(),
            selectedTargetName,
        });
        const enrichedInstallModel: EnrichedWorkerInstallModel = enrichWorkerInstallModel(rawInstallModel);
        const model: WorkersInstallViewModel = {
            ...enrichedInstallModel,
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

// =====================================================================================================================
// normalizes buildWorkerInstallPageModel output across workdog-http versions with direct bundle and pinned npm fields
function enrichWorkerInstallModel(installModel: WorkerInstallPageModel): EnrichedWorkerInstallModel {
    const candidate: Partial<EnrichedWorkerInstallModel> = installModel as Partial<EnrichedWorkerInstallModel>;
    const workerVersion: string = candidate.workerVersion ?? workerInstallModule.WORKDOG_HTTP_VERSION;
    const bundleEndpointUrl: string = candidate.bundleEndpointUrl
        ?? `${installModel.serverUrl}/api/worker/bundle/workdog.mjs`;
    const pinnedNpmSpec: string = candidate.pinnedNpmSpec ?? `${installModel.npmPackage}@${workerVersion}`;
    const tokenPlaceholder: string = "wd_replace_with_minted_token";
    const candidateSnippets: Partial<EnrichedWorkerInstallModel["snippets"]> =
        installModel.snippets as Partial<EnrichedWorkerInstallModel["snippets"]>;

    const linuxBundleInstall: string = candidateSnippets.linuxBundleInstall ?? [
        "sudo install -d -m 0755 /opt/workdog",
        "sudo curl -fsSL \\",
        `  -H "Authorization: Bearer ${tokenPlaceholder}" \\`,
        `  "${bundleEndpointUrl}" \\`,
        "  -o /opt/workdog/workdog.mjs",
        "sudo chmod 0755 /opt/workdog/workdog.mjs",
    ].join("\n");

    const windowsBundleInstall: string = candidateSnippets.windowsBundleInstall ?? [
        "New-Item -ItemType Directory -Force -Path C:\\workdog | Out-Null",
        "Invoke-WebRequest `",
        `  -Headers @{ Authorization = "Bearer ${tokenPlaceholder}" } \``,
        `  -Uri "${bundleEndpointUrl}" \``,
        "  -OutFile \"C:\\workdog\\workdog.mjs\"",
    ].join("\n");

    const doesNeedNpmPinFallback: boolean = !installModel.snippets.linuxNpmInstall.includes(`@${workerVersion}`);
    let linuxNpmInstall: string = installModel.snippets.linuxNpmInstall;
    let windowsNpmInstall: string = installModel.snippets.windowsNpmInstall;
    if (doesNeedNpmPinFallback) {
        linuxNpmInstall = installModel.snippets.linuxNpmInstall.replace(
            `npm install ${installModel.npmPackage}`,
            `npm install --save-exact ${pinnedNpmSpec}`,
        );
        windowsNpmInstall = installModel.snippets.windowsNpmInstall.replace(
            `npm install ${installModel.npmPackage}`,
            `npm install --save-exact ${pinnedNpmSpec}`,
        );
    }

    const result: EnrichedWorkerInstallModel = {
        ...installModel,
        bundleEndpointUrl,
        workerVersion,
        pinnedNpmSpec,
        snippets: {
            ...installModel.snippets,
            linuxBundleInstall,
            windowsBundleInstall,
            linuxNpmInstall,
            windowsNpmInstall,
        },
    };
    return result;
}

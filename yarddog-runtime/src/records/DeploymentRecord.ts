import type { EntityManager, FilterQuery } from "@mikro-orm/core";
import { EntitySchema } from "@mikro-orm/core";
import * as recordSearchModule from "@quantgebra/workdog-runtime/utils/record-search.js";
import type { ConfigOrigin } from "@quantgebra/workdog-runtime/git/config-origin.js";
import type { RunStatus } from "@quantgebra/workdog-runtime/records/run-status.js";

// =====================================================================================================================
// which deployments to list: the most recent ones, optionally only those of one project or environment, or with one
// status
export type DeploymentFilter = {
    projectId?: string | undefined;
    environmentId?: string | undefined;
    status?: RunStatus | undefined;
    search?: string | undefined;
    releaseIds?: string[] | undefined;
    limit: number;
    offset?: number | undefined;
};

// =====================================================================================================================
// what a deployment is made of when it is requested
export type DeploymentRecordInput = {
    id: string;
    releaseId: string;
    processRunId: string;
    projectId: string;
    projectName?: string | undefined;
    environmentId: string;
    environmentName?: string | undefined;
    stage: string;
    source: string;
    requestedBy: string;
    requestedByName: string;
    note?: string | null | undefined;
    requestedAt: Date;
    isOutOfOrder?: boolean | undefined;
    configHash?: string | undefined;
    isCurrentConfigUsed?: boolean | undefined;
    environmentHash?: string | undefined;
    configOrigins?: ConfigOrigin[] | null | undefined;
};

// =====================================================================================================================
// the stored record of a request to deploy a release to an environment, and how the deployment ended. The id is the
// request id, so the runs of the request name the deployment they belong to. The deployment service follows a
// deployment in memory while it goes on (live), and makes its record and changes it, in a transaction for each change,
// as it goes.
export class DeploymentRecord {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // the deployment as the deployment service follows it in memory while it goes on; it is not a record of the
    // database, whose record is made with create
    public static live(input: DeploymentRecordInput): DeploymentRecord {
        return new DeploymentRecord(input);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // makes the record of a deployment in the transaction, which inserts it when it commits
    public static create(entityManager: EntityManager, input: DeploymentRecordInput): DeploymentRecord {
        const result: DeploymentRecord = new DeploymentRecord(input);

        entityManager.persist(result);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the deployment with the id, null when there is none
    public static async findById(entityManager: EntityManager, id: string): Promise<DeploymentRecord | null> {
        return entityManager.findOne(DeploymentRecord, { id });
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the most recent deployments that fit the filter, the latest request first
    public static async listRecent(
        entityManager: EntityManager,
        filter: DeploymentFilter,
    ): Promise<DeploymentRecord[]> {
        const where: FilterQuery<DeploymentRecord> = DeploymentRecord.whereOf(entityManager, filter);
        const result: DeploymentRecord[] = await entityManager.find(
            DeploymentRecord,
            where,
            {
                orderBy: { requestedAt: "desc", id: "desc" },
                limit: filter.limit,
                offset: filter.offset ?? 0,
            },
        );

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // how many deployments fit the filters, without the page limit
    public static async countRecent(entityManager: EntityManager, filter: DeploymentFilter): Promise<number> {
        const where: FilterQuery<DeploymentRecord> = DeploymentRecord.whereOf(entityManager, filter);
        const result: number = await entityManager.count(DeploymentRecord, where);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the deployments of a release, the latest first
    public static async listByRelease(entityManager: EntityManager, releaseId: string): Promise<DeploymentRecord[]> {
        return entityManager.find(
            DeploymentRecord,
            { releaseId },
            { orderBy: { requestedAt: "desc" } },
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // deployments recorded before project and environment names were stored alongside their ids
    public static async listMissingNames(entityManager: EntityManager): Promise<DeploymentRecord[]> {
        return entityManager.find(
            DeploymentRecord,
            {
                $or: [
                    { projectName: "" },
                    { environmentName: "" },
                ],
            },
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the deployments of any of the given releases, the latest request first
    public static async listByReleases(
        entityManager: EntityManager,
        releaseIds: string[],
    ): Promise<DeploymentRecord[]> {
        let result: DeploymentRecord[] = [];

        if (releaseIds.length > 0) {
            result = await entityManager.find(
                DeploymentRecord,
                { releaseId: { $in: releaseIds } },
                { orderBy: { requestedAt: "desc" } },
            );
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the deployments carried out by any of the given process runs, the latest request first
    public static async listByProcessRuns(
        entityManager: EntityManager,
        processRunIds: string[],
    ): Promise<DeploymentRecord[]> {
        let result: DeploymentRecord[] = [];

        if (processRunIds.length > 0) {
            result = await entityManager.find(
                DeploymentRecord,
                { processRunId: { $in: processRunIds } },
                { orderBy: { requestedAt: "desc" } },
            );
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the names of the stages that the release was deployed to successfully
    public static async succeededStages(entityManager: EntityManager, releaseId: string): Promise<Set<string>> {
        const deployments: DeploymentRecord[] = await entityManager.find(
            DeploymentRecord,
            {
                releaseId,
                status: "success",
            },
        );

        return new Set(deployments.map((deployment) => deployment.stage));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the most recent deployment of each of the projects to each environment, optionally only with one status, read in
    // two queries however many projects there are. Requests are ordered by request time, successful deployments by
    // completion time, and the id makes equal timestamps deterministic.
    public static async listLatestByProjects(
        entityManager: EntityManager,
        projectIds: string[],
        status?: RunStatus,
    ): Promise<DeploymentRecord[]> {
        let result: DeploymentRecord[] = [];

        if (projectIds.length > 0) {
            const placeholders: string = projectIds.map(() => "?").join(", ");
            const statusClause: string = status === undefined ? "" : " and status = ?";
            const parameters: string[] = status === undefined ? projectIds : [...projectIds, status];
            const orderClause: string = status === undefined
                ? "requested_at desc, id desc"
                : "coalesce(ended_at, requested_at) desc, requested_at desc, id desc";
            const rows: { id: string }[] = await entityManager.getConnection().execute(
                "select id from (select id, row_number() over (partition by project_id, environment_id "
                + `order by ${orderClause}) as position `
                + `from "deployment" where project_id in (${placeholders})${statusClause}) as ranked where position = 1`,
                parameters,
                "all",
                entityManager.getTransactionContext(),
            );

            if (rows.length > 0) {
                result = await entityManager.find(DeploymentRecord, { id: { $in: rows.map((row) => row.id) } });
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the most recent successful deployment of the project to the environment, null when there is none
    public static async findLatestSuccessful(
        entityManager: EntityManager,
        projectId: string,
        environmentId: string,
    ): Promise<DeploymentRecord | null> {
        return entityManager.findOne(
            DeploymentRecord,
            {
                projectId,
                environmentId,
                status: "success",
            },
            { orderBy: { endedAt: "desc" } },
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // combines project, environment, and status filters with project, release, environment, and requester search
    private static whereOf(entityManager: EntityManager, filter: DeploymentFilter): FilterQuery<DeploymentRecord> {
        const where: FilterQuery<DeploymentRecord> = {};

        if (filter.projectId !== undefined) {
            where.projectId = filter.projectId;
        }

        if (filter.environmentId !== undefined) {
            where.environmentId = filter.environmentId;
        }

        if (filter.status !== undefined) {
            where.status = filter.status;
        }

        if (filter.search !== undefined && filter.search !== "") {
            where.$or = [
                { projectName: recordSearchModule.textContains(entityManager, filter.search) },
                { environmentName: recordSearchModule.textContains(entityManager, filter.search) },
                { stage: recordSearchModule.textContains(entityManager, filter.search) },
                { requestedByName: recordSearchModule.textContains(entityManager, filter.search) },
                { releaseId: { $in: filter.releaseIds ?? [] } },
            ];
        }

        return where;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // identifier unique across deployments, the same as the id of the request
    public readonly id: string;
    // id of the release that was deployed
    public readonly releaseId: string;
    // id of the process run that carries out the deployment
    public readonly processRunId: string;
    // id of the project the release belongs to
    public readonly projectId: string;
    // name the project had when the deployment was requested, kept so history stays readable when unloaded
    public projectName: string;
    // id of the environment that was deployed to
    public readonly environmentId: string;
    // name the environment had when the deployment was requested, kept so history stays readable when unloaded
    public environmentName: string;
    // the stage of the project's pipeline that the environment was when the deployment was requested, kept here so that
    // a later change of the project's stages does not change what this deployment counted for
    public readonly stage: string;
    // who asked, such as cli or cron
    public readonly source: string;
    // id of the user who asked
    public readonly requestedBy: string;
    // name the user had when they asked
    public readonly requestedByName: string;
    // what the person who asked wrote about why, null when they wrote nothing
    public readonly note: string | null;
    // when the request was made
    public readonly requestedAt: Date;
    // when the deployment was made, which is when it started unless it had to wait for its turn
    public startedAt: Date;
    // whether the deployment was requested although the pipeline of the project did not allow it yet, which the person
    // who asked said to do anyway
    public readonly isOutOfOrder: boolean;
    // the hash of the snapshot of the files that the deployment ran, empty when it ran the current files of a release
    // from before snapshots were kept
    public readonly configHash: string;
    // whether the person who asked chose to run the files as they were then and not the ones that the release was made
    // with
    public readonly isCurrentConfigUsed: boolean;
    // the hash of the files that defined the environment and its targets when the deployment was requested; they are
    // not pinned, but it says whether two deployments went to the same thing; empty when it is not known
    public readonly environmentHash: string;
    // the config repositories, and the commits of the git ones, that the configuration in use was read from when the
    // deployment was requested, which is what its environment and targets came from; null for a deployment made before
    // they were recorded
    public readonly configOrigins: ConfigOrigin[] | null;
    // how the deployment is going
    public status: RunStatus;
    // when the deployment ended, null while it runs
    public endedAt: Date | null;
    // why the deployment failed, null unless it failed
    public errorMessage: string | null;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(input: DeploymentRecordInput) {
        this.id = input.id;
        this.releaseId = input.releaseId;
        this.processRunId = input.processRunId;
        this.projectId = input.projectId;
        this.projectName = input.projectName ?? "";
        this.environmentId = input.environmentId;
        this.environmentName = input.environmentName ?? "";
        this.stage = input.stage;
        this.source = input.source;
        this.requestedBy = input.requestedBy;
        this.requestedByName = input.requestedByName;
        this.note = input.note ?? null;
        this.requestedAt = input.requestedAt;
        this.startedAt = input.requestedAt;
        this.isOutOfOrder = input.isOutOfOrder ?? false;
        this.configHash = input.configHash ?? "";
        this.isCurrentConfigUsed = input.isCurrentConfigUsed ?? false;
        this.environmentHash = input.environmentHash ?? "";
        this.configOrigins = input.configOrigins ?? null;
        this.status = "queued";
        this.endedAt = null;
        this.errorMessage = null;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // notes that the deployment has had its turn and is going on, which is when it started
    public start(at: Date): void {
        this.status = "running";
        this.startedAt = at;
    }

    // -----------------------------------------------------------------------------------------------------------------
    public succeed(at: Date): void {
        this.status = "success";
        this.endedAt = at;
    }

    // -----------------------------------------------------------------------------------------------------------------
    public fail(error: unknown, at: Date): void {
        this.status = "failure";
        this.endedAt = at;

        if (error instanceof Error) {
            this.errorMessage = error.message;
        }
        else {
            this.errorMessage = String(error);
        }
    }

}

// =====================================================================================================================
// how a deployment is stored: a request to deploy a release to an environment, and how it ended
export const DeploymentRecordSchema: EntitySchema<DeploymentRecord> =
    new EntitySchema<DeploymentRecord>({
        class: DeploymentRecord,
        tableName: "deployment",
        properties: {
            id: {
                type: "string",
                primary: true,
            },
            releaseId: { type: "string" },
            processRunId: {
                type: "string",
                default: "",
                index: true,
            },
            projectId: { type: "string" },
            projectName: {
                type: "string",
                default: "",
            },
            environmentId: { type: "string" },
            environmentName: {
                type: "string",
                default: "",
            },
            stage: {
                type: "string",
                default: "",
            },
            source: { type: "string" },
            requestedBy: {
                type: "string",
                default: "",
            },
            requestedByName: {
                type: "string",
                default: "",
            },
            note: {
                type: "text",
                nullable: true,
            },
            requestedAt: { type: "Date" },
            startedAt: { type: "Date" },
            isOutOfOrder: {
                type: "boolean",
                default: false,
            },
            configHash: {
                type: "string",
                default: "",
            },
            isCurrentConfigUsed: {
                type: "boolean",
                default: false,
            },
            environmentHash: {
                type: "string",
                default: "",
            },
            configOrigins: {
                type: "json",
                nullable: true,
            },
            status: { type: "string" },
            endedAt: {
                type: "Date",
                nullable: true,
            },
            errorMessage: {
                type: "text",
                nullable: true,
            },
        },
        indexes: [{ properties: ["projectId", "environmentId", "status"] }],
    });

import type { EntityManager, FilterQuery } from "@mikro-orm/core";
import { EntitySchema } from "@mikro-orm/core";
import * as recordSearchModule from "@quantgebra/workdog-runtime/core/record-search.js";
import type { ConfigOrigin } from "@quantgebra/workdog-runtime/git/config-origin.js";
import { DeploymentRecord } from "@quantgebra/yarddog-runtime/deploy/DeploymentRecord.ts";
import { ReleasePackageRecord } from "@quantgebra/yarddog-runtime/deploy/ReleasePackageRecord.ts";
import type { ReleasePackageInput } from "@quantgebra/yarddog-runtime/deploy/ReleasePackageRecord.ts";

// =====================================================================================================================
// what a new release is made of
export type ReleaseRecordInput = {
    id: string;
    projectId: string;
    projectName?: string | undefined;
    version: string;
    createdAt: Date;
    createdBy: string;
    createdByName: string;
    note: string | null;
    configHash: string;
    configOrigins?: ConfigOrigin[] | null | undefined;
    packages: ReleasePackageInput[];
};

// =====================================================================================================================
// the stored record of a release: a version label of a project, with a version of each of the project's packages, and
// who made it. It names the project instead of holding it, so it stays readable after the configuration changes, and it
// is created once and never changed.
export class ReleaseRecord {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // makes the release and its packages in the transaction, which inserts them when it commits
    public static create(entityManager: EntityManager, input: ReleaseRecordInput): ReleaseRecord {
        const result: ReleaseRecord = new ReleaseRecord(input);

        entityManager.persist(result);
        result.packages = input.packages.map(
            (item) => ReleasePackageRecord.create(entityManager, result.id, item),
        );

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the release with the id, with its packages, null when there is none
    public static async findById(entityManager: EntityManager, id: string): Promise<ReleaseRecord | null> {
        const releaseRecord: ReleaseRecord | null = await entityManager.findOne(ReleaseRecord, { id });

        return ReleaseRecord.withPackages(entityManager, releaseRecord);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the release recorded for the version label of the project, with its packages, null when it was never recorded
    public static async findByProjectAndVersion(
        entityManager: EntityManager,
        projectId: string,
        version: string,
    ): Promise<ReleaseRecord | null> {
        const releaseRecord: ReleaseRecord | null = await entityManager.findOne(
            ReleaseRecord,
            {
                projectId,
                version,
            },
        );

        return ReleaseRecord.withPackages(entityManager, releaseRecord);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the most recent releases, latest first, optionally narrowed to one project and search text, with their packages
    public static async listRecent(
        entityManager: EntityManager,
        projectId: string | undefined,
        limit: number,
        offset: number = 0,
        search?: string,
    ): Promise<ReleaseRecord[]> {
        const where: FilterQuery<ReleaseRecord> = await ReleaseRecord.whereOf(entityManager, projectId, search);
        const result: ReleaseRecord[] = await entityManager.find(
            ReleaseRecord,
            where,
            {
                orderBy: { createdAt: "desc", id: "desc" },
                limit,
                offset,
            },
        );

        await ReleaseRecord.withPackagesOfAll(entityManager, result);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // how many releases fit the project and search filters
    public static async countRecent(
        entityManager: EntityManager,
        projectId: string | undefined,
        search?: string,
    ): Promise<number> {
        const where: FilterQuery<ReleaseRecord> = await ReleaseRecord.whereOf(entityManager, projectId, search);
        const result: number = await entityManager.count(ReleaseRecord, where);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // ids of releases whose version contains the search text, used when searching deployment history
    public static async listIdsMatchingVersion(entityManager: EntityManager, search: string): Promise<string[]> {
        const records: ReleaseRecord[] = await entityManager.find(
            ReleaseRecord,
            { version: recordSearchModule.textContains(entityManager, search) },
        );
        const result: string[] = records.map((record) => record.id);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // releases recorded before project names were stored alongside project ids
    public static async listMissingProjectNames(entityManager: EntityManager): Promise<ReleaseRecord[]> {
        return entityManager.find(ReleaseRecord, { projectName: "" });
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the most recent release of each of the projects, by project id, with their packages, read in three queries
    // however many there are: the first picks their ids, which a query of the entity manager cannot do. A project
    // without releases is left out. It reads what is stored, so it is for pages, which change nothing first.
    public static async listLatestByProjects(
        entityManager: EntityManager,
        projectIds: string[],
    ): Promise<Map<string, ReleaseRecord>> {
        const result: Map<string, ReleaseRecord> = new Map();

        if (projectIds.length > 0) {
            const placeholders: string = projectIds.map(() => "?").join(", ");
            const rows: { id: string }[] = await entityManager.getConnection().execute(
                "select id from (select id, row_number() over (partition by project_id order by created_at desc, id desc) "
                + `as position from "release" where project_id in (${placeholders})) as ranked where position = 1`,
                projectIds,
                "all",
                entityManager.getTransactionContext(),
            );
            const releases: Map<string, ReleaseRecord> = await ReleaseRecord.listByIds(
                entityManager,
                rows.map((row) => row.id),
            );

            for (const releaseRecord of releases.values()) {
                result.set(releaseRecord.projectId, releaseRecord);
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the releases with the ids, by id, with their packages, read in two queries however many there are; an id that no
    // release has is left out
    public static async listByIds(entityManager: EntityManager, ids: string[]): Promise<Map<string, ReleaseRecord>> {
        let records: ReleaseRecord[] = [];

        if (ids.length > 0) {
            records = await entityManager.find(ReleaseRecord, { id: { $in: [...new Set(ids)] } });
        }

        await ReleaseRecord.withPackagesOfAll(entityManager, records);

        const result: Map<string, ReleaseRecord> = new Map(records.map((record) => [record.id, record]));

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the release of the most recent successful deployment of the project to the environment, null when there is none
    public static async findLatestSuccessful(
        entityManager: EntityManager,
        projectId: string,
        environmentId: string,
    ): Promise<ReleaseRecord | null> {
        let result: ReleaseRecord | null = null;
        const deployment: DeploymentRecord | null = await DeploymentRecord.findLatestSuccessful(
            entityManager,
            projectId,
            environmentId,
        );

        if (deployment !== null) {
            result = await ReleaseRecord.findById(entityManager, deployment.releaseId);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // combines the project filter with release, author, and package search
    private static async whereOf(
        entityManager: EntityManager,
        projectId: string | undefined,
        search: string | undefined,
    ): Promise<FilterQuery<ReleaseRecord>> {
        const where: FilterQuery<ReleaseRecord> = {};

        if (projectId !== undefined) {
            where.projectId = projectId;
        }

        if (search !== undefined && search !== "") {
            const packageReleaseIds: string[] = await ReleasePackageRecord.listReleaseIdsMatching(
                entityManager,
                search,
            );
            where.$or = [
                { version: recordSearchModule.textContains(entityManager, search) },
                { projectName: recordSearchModule.textContains(entityManager, search) },
                { createdByName: recordSearchModule.textContains(entityManager, search) },
                { id: { $in: packageReleaseIds } },
            ];
        }

        return where;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the release record with its packages, which are kept beside it; null for no record
    private static async withPackages(
        entityManager: EntityManager,
        releaseRecord: ReleaseRecord | null,
    ): Promise<ReleaseRecord | null> {
        if (releaseRecord !== null) {
            await ReleaseRecord.withPackagesOfAll(entityManager, [releaseRecord]);
        }

        return releaseRecord;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // gives each of the release records its packages, read in one query
    private static async withPackagesOfAll(
        entityManager: EntityManager,
        releaseRecords: ReleaseRecord[],
    ): Promise<void> {
        const packagesByRelease: Map<string, ReleasePackageRecord[]> = await ReleasePackageRecord.listByReleases(
            entityManager,
            releaseRecords.map((record) => record.id),
        );

        for (const releaseRecord of releaseRecords) {
            releaseRecord.packages = packagesByRelease.get(releaseRecord.id) ?? [];
        }
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // identifier unique across releases
    public readonly id: string;
    // id of the project that the release is of
    public readonly projectId: string;
    // name the project had when the release was made, kept so history stays readable when the project is unloaded
    public projectName: string;
    // the version of the release, which is a label; unique within the project
    public readonly version: string;
    // when the release was made
    public readonly createdAt: Date;
    // id of the user who made it
    public readonly createdBy: string;
    // name the user had when they made it
    public readonly createdByName: string;
    // what the person who made the release wrote about it, null when they wrote nothing
    public readonly note: string | null;
    // the hash of the snapshot of the configuration that the release runs with, empty for a release made before
    // snapshots were kept
    public readonly configHash: string;
    // the config repositories, and the commits of the git ones, that the configuration was read from when the release
    // was made; null for a release made before they were recorded
    public readonly configOrigins: ConfigOrigin[] | null;
    // the packages of the release; not stored with the release, which the repository saves them beside, so a release
    // that is loaded some other way than through the repository does not have them
    public packages: ReleasePackageRecord[];

    // -----------------------------------------------------------------------------------------------------------------
    constructor(input: ReleaseRecordInput) {
        this.id = input.id;
        this.projectId = input.projectId;
        this.projectName = input.projectName ?? "";
        this.version = input.version;
        this.createdAt = input.createdAt;
        this.createdBy = input.createdBy;
        this.createdByName = input.createdByName;
        this.note = input.note;
        this.configHash = input.configHash;
        this.configOrigins = input.configOrigins ?? null;
        this.packages = [];
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the version of the package with the logical name, undefined when the release has no such package
    public packageVersionOf(alias: string): string | undefined {
        return this.packages.find((item) => item.alias === alias)?.packageVersion;
    }

}

// =====================================================================================================================
// how a release is stored: one version label of a project, recorded once; its packages are stored with their own schema
export const ReleaseRecordSchema: EntitySchema<ReleaseRecord> =
    new EntitySchema<ReleaseRecord>({
        class: ReleaseRecord,
        tableName: "release",
        properties: {
            id: {
                type: "string",
                primary: true,
            },
            projectId: { type: "string" },
            projectName: {
                type: "string",
                default: "",
            },
            version: { type: "string" },
            createdAt: { type: "Date" },
            createdBy: {
                type: "string",
                default: "",
            },
            createdByName: {
                type: "string",
                default: "",
            },
            note: {
                type: "text",
                nullable: true,
            },
            configHash: {
                type: "string",
                default: "",
            },
            configOrigins: {
                type: "json",
                nullable: true,
            },
            // the packages of a release are kept beside it and not in its row
            packages: {
                type: "json",
                persist: false,
            },
        },
        uniques: [{ properties: ["projectId", "version"] }],
    });

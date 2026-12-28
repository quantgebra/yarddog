import * as crypto from "node:crypto";
import type { EntityManager } from "@mikro-orm/core";
import { EntitySchema } from "@mikro-orm/core";
import * as recordSearchModule from "@quantgebra/workdog-runtime/utils/record-search.js";

// =====================================================================================================================
// what one package of a new release is made of; the release that it belongs to is given beside it
export type ReleasePackageInput = {
    alias: string;
    packageName: string;
    packageRepositoryId: string;
    packageVersion: string;
    packageDigest?: string | null | undefined;
};

// =====================================================================================================================
type ReleasePackageRecordInput = {
    id: string;
    releaseId: string;
    alias: string;
    packageName: string;
    packageRepositoryId: string;
    packageVersion: string;
    packageDigest: string | null;
};

// =====================================================================================================================
// the stored record of one package of a release: the logical name the project gave it, the package and the package
// repository it is in, the version tag the release has of it, and its optional immutable content digest.
export class ReleasePackageRecord {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // makes a package of the release in the transaction, which inserts it when it commits; only the release's own
    // create makes them
    public static create(
        entityManager: EntityManager,
        releaseId: string,
        input: ReleasePackageInput,
    ): ReleasePackageRecord {
        const result: ReleasePackageRecord = new ReleasePackageRecord({
            id: crypto.randomUUID(),
            releaseId,
            alias: input.alias,
            packageName: input.packageName,
            packageRepositoryId: input.packageRepositoryId,
            packageVersion: input.packageVersion,
            packageDigest: input.packageDigest ?? null,
        });

        entityManager.persist(result);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the packages of the release, by alias
    public static async listByRelease(
        entityManager: EntityManager,
        releaseId: string,
    ): Promise<ReleasePackageRecord[]> {
        return entityManager.find(
            ReleasePackageRecord,
            { releaseId },
            { orderBy: { alias: "asc" } },
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the packages of each of the releases, by release id and then by alias, read in one query
    public static async listByReleases(
        entityManager: EntityManager,
        releaseIds: string[],
    ): Promise<Map<string, ReleasePackageRecord[]>> {
        const result: Map<string, ReleasePackageRecord[]> = new Map(releaseIds.map((id) => [id, []]));
        let records: ReleasePackageRecord[] = [];

        if (releaseIds.length > 0) {
            records = await entityManager.find(
                ReleasePackageRecord,
                { releaseId: { $in: releaseIds } },
                { orderBy: { alias: "asc" } },
            );
        }

        for (const record of records) {
            result.get(record.releaseId)?.push(record);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // ids of releases whose package alias, name, version, or digest contains the search text
    public static async listReleaseIdsMatching(entityManager: EntityManager, search: string): Promise<string[]> {
        const records: ReleasePackageRecord[] = await entityManager.find(
            ReleasePackageRecord,
            {
                $or: [
                    { alias: recordSearchModule.textContains(entityManager, search) },
                    { packageName: recordSearchModule.textContains(entityManager, search) },
                    { packageVersion: recordSearchModule.textContains(entityManager, search) },
                    { packageDigest: recordSearchModule.textContains(entityManager, search) },
                ],
            },
        );
        const result: string[] = [...new Set(records.map((record) => record.releaseId))];

        return result;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the id of the record
    public readonly id: string;
    // id of the release the package belongs to
    public readonly releaseId: string;
    // the logical name that the project gave the package
    public readonly alias: string;
    // name of the package in its package repository
    public readonly packageName: string;
    // id of the package repository that holds the package
    public readonly packageRepositoryId: string;
    // version of the package that the release has
    public readonly packageVersion: string;
    // optional immutable content digest (such as sha256:<64 hex>) pinned for the package version
    public readonly packageDigest: string | null;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(input: ReleasePackageRecordInput) {
        this.id = input.id;
        this.releaseId = input.releaseId;
        this.alias = input.alias;
        this.packageName = input.packageName;
        this.packageRepositoryId = input.packageRepositoryId;
        this.packageVersion = input.packageVersion;
        this.packageDigest = input.packageDigest;
    }
}

// =====================================================================================================================
// how a package of a release is stored: one row for each package of each release, whose alias it has once
export const ReleasePackageRecordSchema: EntitySchema<ReleasePackageRecord> =
    new EntitySchema<ReleasePackageRecord>({
        class: ReleasePackageRecord,
        tableName: "release_package",
        properties: {
            id: {
                type: "string",
                primary: true,
            },
            releaseId: {
                type: "string",
                index: true,
            },
            alias: { type: "string" },
            packageName: { type: "string" },
            packageRepositoryId: { type: "string" },
            packageVersion: { type: "string" },
            packageDigest: {
                type: "string",
                nullable: true,
            },
        },
        uniques: [{ properties: ["releaseId", "alias"] }],
    });

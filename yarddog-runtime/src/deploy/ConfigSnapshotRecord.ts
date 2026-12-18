import type { EntityManager } from "@mikro-orm/core";
import { EntitySchema } from "@mikro-orm/core";
import { ConfigBlobRecord } from "@quantgebra/yarddog-runtime/deploy/ConfigBlobRecord.ts";
import type { ConfigSnapshot } from "@quantgebra/yarddog-config/deploy/config/ConfigSnapshot.ts";

// =====================================================================================================================
// one file in the list of what a stored snapshot holds: its path, the hash of its content and its size
export type ConfigSnapshotEntry = {
    path: string;
    sha256: string;
    size: number;
};

// =====================================================================================================================
type ConfigSnapshotRecordInput = {
    hash: string;
    createdAt: Date;
    entries: ConfigSnapshotEntry[];
};

// =====================================================================================================================
// the stored list of a snapshot of the configuration that releases run with: the files by path and the hash of each,
// whose content is stored once for all snapshots (ConfigBlobRecord). It is created once and never changed, and the
// releases that were made with it name it by its hash.
export class ConfigSnapshotRecord {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // the stored list of the snapshot with the hash, null when there is none
    public static async findByHash(entityManager: EntityManager, hash: string): Promise<ConfigSnapshotRecord | null> {
        return entityManager.findOne(ConfigSnapshotRecord, { hash });
    }

    // -----------------------------------------------------------------------------------------------------------------
    // makes the stored snapshot, and the stored content of the files that no earlier snapshot had, in the transaction;
    // a snapshot that is stored already is left as it is, since the same hash is the same files
    public static async createUnlessStored(entityManager: EntityManager, snapshot: ConfigSnapshot): Promise<void> {
        const storedSnapshot: ConfigSnapshotRecord | null = await ConfigSnapshotRecord.findByHash(
            entityManager,
            snapshot.hash,
        );

        if (storedSnapshot === null) {
            const hashes: string[] = snapshot.files.map((file) => file.sha256);
            const have: Set<string> = await ConfigBlobRecord.storedHashes(entityManager, hashes);

            for (const file of snapshot.files) {
                if (!have.has(file.sha256)) {
                    have.add(file.sha256);
                    ConfigBlobRecord.create(
                        entityManager,
                        {
                            sha256: file.sha256,
                            size: file.size,
                            content: file.content,
                        },
                    );
                }
            }

            entityManager.persist(new ConfigSnapshotRecord({
                hash: snapshot.hash,
                createdAt: new Date(),
                entries: snapshot.files.map((file) => ({
                    path: file.path,
                    sha256: file.sha256,
                    size: file.size,
                })),
            }));
        }
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the hash of the snapshot, which is also its identity
    public readonly hash: string;
    // when the snapshot was first stored
    public readonly createdAt: Date;
    // the files, in the order of their paths
    public readonly entries: ConfigSnapshotEntry[];

    // -----------------------------------------------------------------------------------------------------------------
    constructor(input: ConfigSnapshotRecordInput) {
        this.hash = input.hash;
        this.createdAt = input.createdAt;
        this.entries = input.entries;
    }
}

// =====================================================================================================================
// how a snapshot of the configuration is stored: its hash and the list of its files
export const ConfigSnapshotRecordSchema: EntitySchema<ConfigSnapshotRecord> =
    new EntitySchema<ConfigSnapshotRecord>({
        class: ConfigSnapshotRecord,
        tableName: "config_snapshot",
        properties: {
            hash: {
                type: "string",
                primary: true,
            },
            createdAt: { type: "Date" },
            entries: { type: "json" },
        },
    });

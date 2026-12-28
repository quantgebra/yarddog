import type { EntityManager } from "@mikro-orm/core";
import { EntitySchema } from "@mikro-orm/core";

// =====================================================================================================================
export type ConfigBlobRecordInput = {
    sha256: string;
    size: number;
    content: Buffer;
};

// =====================================================================================================================
// the stored content of a file of a snapshot, named by its hash, so that a file that did not change between releases
// is stored once
export class ConfigBlobRecord {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // makes the stored content of a file in the transaction, which inserts it when it commits; there must be none with
    // the hash yet
    public static create(entityManager: EntityManager, input: ConfigBlobRecordInput): ConfigBlobRecord {
        const result: ConfigBlobRecord = new ConfigBlobRecord(input);

        entityManager.persist(result);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the hashes among the given ones whose content is stored
    public static async storedHashes(entityManager: EntityManager, hashes: string[]): Promise<Set<string>> {
        const blobs: ConfigBlobRecord[] = await entityManager.find(ConfigBlobRecord, { sha256: { $in: hashes } });

        return new Set(blobs.map((blob) => blob.sha256));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the content with the hash, null when none is stored
    public static async contentOf(entityManager: EntityManager, sha256: string): Promise<Buffer | null> {
        const blob: ConfigBlobRecord | null = await entityManager.findOne(ConfigBlobRecord, { sha256 });
        let result: Buffer | null = null;

        if (blob !== null) {
            result = ConfigBlobRecord.asBuffer(blob.content);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the contents with the hashes, by hash, read in one query; a hash that no content has is left out
    public static async contentsOf(entityManager: EntityManager, sha256s: string[]): Promise<Map<string, Buffer>> {
        let blobs: ConfigBlobRecord[] = [];

        if (sha256s.length > 0) {
            blobs = await entityManager.find(ConfigBlobRecord, { sha256: { $in: [...new Set(sha256s)] } });
        }

        const result: Map<string, Buffer> = new Map(
            blobs.map((blob) => [blob.sha256, ConfigBlobRecord.asBuffer(blob.content)]),
        );

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the number of distinct file contents that are stored
    public static async count(entityManager: EntityManager): Promise<number> {
        return entityManager.count(ConfigBlobRecord);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // guarantees a Node Buffer regardless of whether the ORM driver returns Buffer or Uint8Array
    private static asBuffer(raw: Buffer | Uint8Array): Buffer {
        let result: Buffer;

        if (Buffer.isBuffer(raw)) {
            result = raw;
        }
        else {
            result = Buffer.from(raw);
        }

        return result;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the sha256 of the content, in hex, which is also its identity
    public readonly sha256: string;
    // the number of bytes
    public readonly size: number;
    // the content
    public readonly content: Buffer;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(input: ConfigBlobRecordInput) {
        this.sha256 = input.sha256;
        this.size = input.size;
        this.content = input.content;
    }
}

// =====================================================================================================================
// how the content of a file of a snapshot is stored: by its hash
export const ConfigBlobRecordSchema: EntitySchema<ConfigBlobRecord> =
    new EntitySchema<ConfigBlobRecord>({
        class: ConfigBlobRecord,
        tableName: "config_blob",
        properties: {
            sha256: {
                type: "string",
                primary: true,
            },
            size: { type: "integer" },
            content: { type: "blob" },
        },
    });

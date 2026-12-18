import type { EntityManager } from "@mikro-orm/core";
import { EntitySchema } from "@mikro-orm/core";

// =====================================================================================================================
// what a config repository is: a folder on the machine of the server, or a git repository that the server fetches
export type ConfigRepositoryType = "directory" | "git";

// =====================================================================================================================
// how the server proves who it is to the git repository: not at all (a public repository, or a folder), with a key that
// the server made (an ssh url), or with an access token (an https url)
export type GitCredentialKind = "none" | "ssh" | "token";

// =====================================================================================================================
// how the last attempt to read the repository went: not tried yet, went well, or failed
export type ConfigSyncState = "never" | "ok" | "failed";

// =====================================================================================================================
// what a new config repository is made of: what an administrator entered for it, and who did it when
export type ConfigRepositoryRecordInput = {
    id: string;
    name: string;
    type: ConfigRepositoryType;
    location: string;
    path: string;
    ref: string;
    credential: GitCredentialKind;
    sshKey: string;
    pollMinutes: number;
    createdAt: Date;
    createdBy: string;
};

// =====================================================================================================================
// everything that is known about a config repository: what was entered for it and what the server found out when it
// read it. A stored record has it, and so has a builder that a record is made or changed from, which is what a
// configuration is tried with before the record is made or changed.
export type ConfigRepositoryState = ConfigRepositoryRecordInput & {
    commit: string;
    checkoutPath: string;
    fetchedCommit: string;
    syncedAt: Date | null;
    syncState: ConfigSyncState;
    syncMessage: string;
};
// =====================================================================================================================
// the stored definition of a config repository, and how reading it last went. The definition is what an administrator
// entered on the page of config repositories; the rest is what the server found out: which commit of a git repository
// is in use (the last one whose files made a valid configuration), what was fetched last, and when. An access token is
// never in the record: it is kept in a file of its own, and the record only says that there is one (credential).
export class ConfigRepositoryRecord {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // makes the record of a config repository as the state says, in the transaction, which inserts it when it commits
    public static create(entityManager: EntityManager, state: ConfigRepositoryState): ConfigRepositoryRecord {
        const result: ConfigRepositoryRecord = new ConfigRepositoryRecord(state);

        result.change(state);
        entityManager.persist(result);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // every config repository, in the order of their names
    public static async listAll(entityManager: EntityManager): Promise<ConfigRepositoryRecord[]> {
        return entityManager.find(ConfigRepositoryRecord, {}, { orderBy: { name: "asc" } });
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the config repository with the id, null when there is none
    public static async findById(entityManager: EntityManager, id: string): Promise<ConfigRepositoryRecord | null> {
        return entityManager.findOne(ConfigRepositoryRecord, { id });
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the config repository with the exact name, null when there is none
    public static async findByName(entityManager: EntityManager, name: string): Promise<ConfigRepositoryRecord | null> {
        return entityManager.findOne(ConfigRepositoryRecord, { name });
    }

    // -----------------------------------------------------------------------------------------------------------------
    // how many config repositories there are
    public static async count(entityManager: EntityManager): Promise<number> {
        return entityManager.count(ConfigRepositoryRecord);
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // identifier that never changes, so renaming the repository does not lose what is kept for it
    public readonly id: string;
    // what people call it, unique among config repositories; the api and the names of files in snapshots use it
    public name: string;
    // a directory or a git repository
    public type: ConfigRepositoryType;
    // the absolute path of the folder, or the url of the git repository
    public location: string;
    // relative path of the configuration inside the location or git checkout; empty for its root
    public path: string;
    // the branch, tag or commit of a git repository to use; empty for the default branch of the remote
    public ref: string;
    // how the server proves who it is to a git repository
    public credential: GitCredentialKind;
    // the name of the key to log in with, for an ssh url; empty otherwise
    public sshKey: string;
    // how often a git repository is fetched again, in minutes; 0 for only when an administrator asks
    public pollMinutes: number;
    // when it was added
    public readonly createdAt: Date;
    // id of the user who added it
    public readonly createdBy: string;
    // the commit whose files are in use, the last one that made a valid configuration; empty when there is none
    public commit: string;
    // the folder that holds the files of that commit, empty for a directory (whose files are where it says) or a
    // repository that was not read yet
    public checkoutPath: string;
    // the commit that was fetched last, which is not in use when its files were not a valid configuration
    public fetchedCommit: string;
    // when the repository was last read, null when it never was
    public syncedAt: Date | null;
    // how the last attempt went
    public syncState: ConfigSyncState;
    // what went wrong, or empty
    public syncMessage: string;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(input: ConfigRepositoryRecordInput) {
        this.id = input.id;
        this.name = input.name;
        this.type = input.type;
        this.location = input.location;
        this.path = input.path;
        this.ref = input.ref;
        this.credential = input.credential;
        this.sshKey = input.sshKey;
        this.pollMinutes = input.pollMinutes;
        this.createdAt = input.createdAt;
        this.createdBy = input.createdBy;
        this.commit = "";
        this.checkoutPath = "";
        this.fetchedCommit = "";
        this.syncedAt = null;
        this.syncState = "never";
        this.syncMessage = "";
    }

    // -----------------------------------------------------------------------------------------------------------------
    // makes the record what the state says, which a builder that was started from it and checked has
    public change(state: ConfigRepositoryState): void {
        this.name = state.name;
        this.type = state.type;
        this.location = state.location;
        this.path = state.path;
        this.ref = state.ref;
        this.credential = state.credential;
        this.sshKey = state.sshKey;
        this.pollMinutes = state.pollMinutes;
        this.commit = state.commit;
        this.checkoutPath = state.checkoutPath;
        this.fetchedCommit = state.fetchedCommit;
        this.syncedAt = state.syncedAt;
        this.syncState = state.syncState;
        this.syncMessage = state.syncMessage;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // removes the config repository
    public delete(entityManager: EntityManager): void {
        entityManager.remove(this);
    }
}

// =====================================================================================================================
// how a config repository is stored
export const ConfigRepositoryRecordSchema: EntitySchema<ConfigRepositoryRecord> =
    new EntitySchema<ConfigRepositoryRecord>({
        class: ConfigRepositoryRecord,
        tableName: "config_repository",
        properties: {
            id: {
                type: "string",
                primary: true,
            },
            name: {
                type: "string",
                unique: true,
            },
            type: { type: "string" },
            location: { type: "text" },
            path: {
                type: "text",
                default: "",
            },
            ref: {
                type: "string",
                default: "",
            },
            credential: {
                type: "string",
                default: "none",
            },
            sshKey: {
                type: "string",
                default: "",
            },
            pollMinutes: {
                type: "integer",
                default: 0,
            },
            createdAt: { type: "Date" },
            createdBy: {
                type: "string",
                default: "",
            },
            commit: {
                type: "string",
                default: "",
            },
            checkoutPath: {
                type: "text",
                default: "",
            },
            fetchedCommit: {
                type: "string",
                default: "",
            },
            syncedAt: {
                type: "Date",
                nullable: true,
            },
            syncState: {
                type: "string",
                default: "never",
            },
            syncMessage: {
                type: "text",
                default: "",
            },
        },
    });

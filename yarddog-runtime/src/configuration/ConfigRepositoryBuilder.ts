import type { EntityManager } from "@mikro-orm/core";
import { ConfigRepositoryRecord } from "@quantgebra/yarddog-runtime/configuration/ConfigRepositoryRecord.ts";
import type {
    ConfigRepositoryRecordInput,
    ConfigRepositoryState,
    ConfigRepositoryType,
    ConfigSyncState,
    GitCredentialKind,
} from "@quantgebra/yarddog-runtime/configuration/ConfigRepositoryRecord.ts";

// =====================================================================================================================
// a config repository that is being made or changed, over the steps that it takes: what an administrator entered is
// checked, a git repository is fetched, and the configuration is tried with it, before its record is made (create)
// or changed (the record's change). Until then it is what the configuration is tried with, in place of a record.
export class ConfigRepositoryBuilder implements ConfigRepositoryState {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // a builder that starts as the config repository is now, for changing it or reading it again
    public static from(state: ConfigRepositoryState): ConfigRepositoryBuilder {
        const result: ConfigRepositoryBuilder = new ConfigRepositoryBuilder(state);

        result.commit = state.commit;
        result.checkoutPath = state.checkoutPath;
        result.fetchedCommit = state.fetchedCommit;
        result.syncedAt = state.syncedAt;
        result.syncState = state.syncState;
        result.syncMessage = state.syncMessage;

        return result;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // identifier that never changes
    public readonly id: string;
    // what people call it, unique among config repositories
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
    // the commit whose files are in use; empty when there is none
    public commit: string;
    // the folder that holds the files of that commit, empty for a directory or a repository that was not read yet
    public checkoutPath: string;
    // the commit that was fetched last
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
    // another builder as this one is now, which can be changed without changing this one
    public copy(): ConfigRepositoryBuilder {
        return ConfigRepositoryBuilder.from(this);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // makes the record of the config repository as it was built, in the transaction; the last step of adding one
    public create(entityManager: EntityManager): ConfigRepositoryRecord {
        return ConfigRepositoryRecord.create(entityManager, this);
    }
}

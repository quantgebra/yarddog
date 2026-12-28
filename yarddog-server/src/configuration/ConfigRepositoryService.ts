import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import type { EntityManager } from "@mikro-orm/core";
import * as z from "zod";
import type { ConfigRepositorySync } from "@quantgebra/workdog-runtime/git/config-repository-sync.js";
import { GitClient } from "@quantgebra/workdog-runtime/git/git-client.js";
import type { GitCheckout, GitSettings, GitSupport } from "@quantgebra/workdog-runtime/git/git-support.js";
import { ConfigRepositoryBuilder } from "@quantgebra/workdog-runtime/records/config-repository-builder.js";
import { ConfigRepositoryRecord } from "@quantgebra/workdog-runtime/records/config-repository-record.js";
import type {
    ConfigRepositoryState,
    ConfigRepositoryType,
    GitCredentialKind,
} from "@quantgebra/workdog-runtime/records/config-repository-record.js";
import { WorkItemRecord } from "@quantgebra/workdog-runtime/records/work-item-record.js";
import type { HostEndpoint, HostReport } from "@quantgebra/workdog-runtime/ssh/ssh-hosts.js";
import type { ConfigFileKind } from "@quantgebra/yarddog-config/deploy/config/ConfigDirectory.ts";
import type { ConfigurationReport } from "@quantgebra/yarddog-config/deploy/config/Configuration.ts";
import type { Actor } from "@quantgebra/yarddog-runtime/authorization/Actor.ts";
import { ConfigRepositoryError } from "@quantgebra/yarddog-server/configuration/ConfigRepositoryError.ts";
import type { SshService } from "@quantgebra/yarddog-server/ssh/SshService.ts";

// =====================================================================================================================
// the name of a config repository: letters, digits and . _ - , starting with a letter or a digit, since it is part of
// the names of files in snapshots and of addresses
const REPOSITORY_NAME_REGEXP: RegExp = /^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/;

// =====================================================================================================================
// what an administrator enters for a config repository: a directory, or a git repository with the branch, tag or commit
// to use, the relative path of the configuration inside it, the credential to fetch it with (a key of the server for an
// ssh address, an access token for an https address, or none), and how often to fetch it again. An empty path uses the
// root. A token that is left out when a repository is changed is kept.
export type ConfigRepositoryInput = {
    name: string;
    type: ConfigRepositoryType;
    location: string;
    path?: string | undefined;
    ref?: string | undefined;
    credential?: GitCredentialKind | undefined;
    sshKey?: string | undefined;
    token?: string | undefined;
    pollMinutes?: number | undefined;
};

// =====================================================================================================================
// the kind of the work items that change the config repositories
export const CONFIG_REPOSITORY_CHANGE: string = "config-repository.change";

// =====================================================================================================================
// the lock scope of those work items: the config repositories are changed one at a time, since each change is tried
// against the others
const CONFIG_REPOSITORIES_SCOPE: string = "config-repositories";

// =====================================================================================================================
// the settings of a config repository after a change, as a work item carries them: what the administrator entered,
// checked when the change was asked for. A token is never in it: it is kept in its file when the change is asked for.
const ConfigRepositoryDefinitionJsonSchema = z.object({
    type: z.enum(["directory", "git"]),
    location: z.string(),
    path: z.string().default(""),
    ref: z.string(),
    credential: z.enum(["none", "ssh", "token"]),
    sshKey: z.string(),
    pollMinutes: z.number().int().min(0),
});
export type ConfigRepositoryDefinitionJsonType = z.infer<typeof ConfigRepositoryDefinitionJsonSchema>;

// =====================================================================================================================
// the settings of a config repository, or null for a change that gives none
const NullableDefinitionJsonSchema = ConfigRepositoryDefinitionJsonSchema.nullable();

// =====================================================================================================================
// a change to the config repositories that a work item carries: what is done, to which repository (by its id, which a
// repository that is added gets when it is asked for, and its name, which the page shows), the settings that it is
// to have (null for removing and reading again), and whether a new token was given, which fetches it again
export const ConfigRepositoryChangeJsonSchema = z.object({
    action: z.enum(["add", "update", "remove", "sync"]),
    repositoryId: z.string(),
    name: z.string(),
    definition: NullableDefinitionJsonSchema,
    hasNewToken: z.boolean(),
});
export type ConfigRepositoryChangeJsonType = z.infer<typeof ConfigRepositoryChangeJsonSchema>;

// =====================================================================================================================
// a config repository that was read again, and what the reading found
export type RepositoryRead = {
    repository: ConfigRepositoryBuilder;
    report: ConfigurationReport;
};

// =====================================================================================================================
// the work item that will read a config repository again, and whether a sync for it was already waiting in the queue
export type QueuedConfigSync = {
    workItem: WorkItemRecord;
    wasAlreadyQueued: boolean;
};

// =====================================================================================================================
// the config repositories of the server, which administrators add, change and remove, instead of a file that lists
// them. A repository is a folder, or a git repository that the server fetches: the one branch, tag or commit that it is
// set to use, into a folder for each commit. The configuration is made of all of them together, so every change is
// first tried: the configuration that the change would make is read, and the change is only made when that
// configuration is valid, which keeps a mistake out of the server that is running, and a commit that does not make a
// valid configuration is never the one in use: the last good one stays.
//
// A change is asked for and done in two parts, so that the request is answered at once. The request checks what was
// entered, in its transaction, and leaves a work item for the change; the worker does it later, one change at a time:
// it fetches and tries the configuration outside any transaction, with the definitions that its entry point read, and
// its entry point stores what came of it.
export class ConfigRepositoryService {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // reads the configuration again from the definitions
    private readonly configRepositorySync: ConfigRepositorySync<ConfigFileKind, ConfigurationReport>;
    // fetches git repositories, null when the server has no folder to keep them in
    private readonly gitSupport: GitSupport | null;
    // the keys and the trusted machines, null when the server has no ssh directory
    private readonly sshService: SshService | null;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(
        configRepositorySync: ConfigRepositorySync<ConfigFileKind, ConfigurationReport>,
        gitSupport: GitSupport | null,
        sshService: SshService | null,
    ) {
        this.configRepositorySync = configRepositorySync;
        this.gitSupport = gitSupport;
        this.sshService = sshService;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // whether the server can fetch git repositories, which it needs a folder for
    public canUseGit(): boolean {
        return this.gitSupport !== null;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // whether the server has keys to log in to a git repository with
    public canUseSshKeys(): boolean {
        return this.sshService !== null;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // every config repository with how reading it went, in the order of their names
    public async list(entityManager: EntityManager): Promise<ConfigRepositoryRecord[]> {
        const result: ConfigRepositoryRecord[] = await ConfigRepositoryRecord.listAll(entityManager);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the config repository with the id
    public async get(entityManager: EntityManager, id: string): Promise<ConfigRepositoryRecord> {
        const result: ConfigRepositoryRecord | null = await ConfigRepositoryRecord.findById(entityManager, id);

        if (result === null) {
            throw new ConfigRepositoryError("not_found", "There is no such config repository.");
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // finds a config repository by its id or exact name, refusing an empty or unknown reference
    public async findByIdOrName(entityManager: EntityManager, idOrName: string): Promise<ConfigRepositoryRecord> {
        const trimmed: string = idOrName.trim();

        if (trimmed === "") {
            throw new ConfigRepositoryError("invalid_request", "A config repository id or name is required.");
        }

        let foundRecord: ConfigRepositoryRecord | null = await ConfigRepositoryRecord.findById(entityManager, trimmed);

        if (foundRecord === null) {
            foundRecord = await ConfigRepositoryRecord.findByName(entityManager, trimmed);
        }

        if (foundRecord === null) {
            throw new ConfigRepositoryError("not_found", "There is no such config repository.");
        }

        const result: ConfigRepositoryRecord = foundRecord;

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // makes sure every git config repository in the list has a stored webhook secret
    public async ensureWebhookSecrets(records: ConfigRepositoryState[]): Promise<void> {
        if (this.gitSupport !== null) {
            const gitRecords: ConfigRepositoryState[] = records.filter((record) => record.type === "git");

            for (const record of gitRecords) {
                await this.gitSupport.ensureWebhookSecret(record.id);
            }
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // returns the webhook secret of a git config repository, creating one when none exists yet; null for directories
    public async ensureWebhookSecret(record: ConfigRepositoryState): Promise<string | null> {
        let result: string | null = null;

        if (this.gitSupport !== null && record.type === "git") {
            result = await this.gitSupport.ensureWebhookSecret(record.id);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // reads the stored webhook secret of a git config repository, or null when it is a directory or has none
    public async readWebhookSecret(record: ConfigRepositoryState): Promise<string | null> {
        let result: string | null = null;

        if (this.gitSupport !== null && record.type === "git") {
            result = await this.gitSupport.readWebhookSecret(record.id);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // generates and stores a replacement webhook secret for a git config repository
    public async rotateWebhookSecret(record: ConfigRepositoryState): Promise<string> {
        if (this.gitSupport === null || record.type !== "git") {
            throw new ConfigRepositoryError("refused", "Only a git config repository has a webhook secret.");
        }

        const result: string = await this.gitSupport.rotateWebhookSecret(record.id);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the changes to the config repositories that were asked for most recently, the latest first
    public async recentChanges(entityManager: EntityManager, limit: number): Promise<WorkItemRecord[]> {
        const result: WorkItemRecord[] = await WorkItemRecord.listRecent(
            entityManager,
            CONFIG_REPOSITORY_CHANGE,
            limit,
        );

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // whether the repository has an access token, for showing that there is one (the token itself is never shown)
    public async hasToken(id: string): Promise<boolean> {
        return this.gitSupport !== null && (await this.gitSupport.hasToken(id));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // asks for a config repository to be added: what was entered is checked now, and the worker fetches it and adds it
    // when the configuration with it is valid. An access token is kept in its file now, under the id that the
    // repository will have, and forgotten again when the repository is not added.
    public async requestAdd(
        entityManager: EntityManager,
        actor: Actor,
        input: ConfigRepositoryInput,
    ): Promise<WorkItemRecord> {
        const records: ConfigRepositoryRecord[] = await ConfigRepositoryRecord.listAll(entityManager);
        const name: string = this.checkedName(input.name, records);
        let repositoryId: string = crypto.randomUUID();
        let definition: ConfigRepositoryDefinitionJsonType;

        if (input.type === "directory") {
            definition = {
                type: "directory",
                location: await this.checkedFolder(input),
                path: this.checkedPath(input),
                ref: "",
                credential: "none",
                sshKey: "",
                pollMinutes: 0,
            };
        }
        else {
            const settings: GitSettings = await this.checkedGit(input, null);

            repositoryId = settings.id;
            definition = this.gitDefinition(settings, input);

            if (settings.credential === "token") {
                await (this.gitSupport as GitSupport).storeToken(settings.id, input.token ?? "");
            }
        }

        const result: WorkItemRecord = this.requestChange(
            entityManager,
            actor.userId,
            actor.displayName,
            {
                action: "add",
                repositoryId,
                name,
                definition,
                hasNewToken: false,
            },
        );

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // asks for a config repository to be changed: what was entered is checked now, and the worker changes it when the
    // configuration with the change is valid. A new access token is kept in its file now.
    public async requestUpdate(
        entityManager: EntityManager,
        actor: Actor,
        id: string,
        input: ConfigRepositoryInput,
    ): Promise<WorkItemRecord> {
        const currentRepository: ConfigRepositoryRecord = await this.get(entityManager, id);
        const otherRepositories: ConfigRepositoryRecord[] = (await ConfigRepositoryRecord.listAll(entityManager))
            .filter((item) => item.id !== id);
        const name: string = this.checkedName(input.name, otherRepositories);
        const hasNewToken: boolean = (input.token ?? "") !== "";
        let definition: ConfigRepositoryDefinitionJsonType;

        if (currentRepository.type === "directory") {
            definition = {
                type: "directory",
                location: await this.checkedFolder(input),
                path: this.checkedPath(input),
                ref: "",
                credential: "none",
                sshKey: "",
                pollMinutes: currentRepository.pollMinutes,
            };
        }
        else {
            const settings: GitSettings = await this.checkedGit(input, id);

            definition = this.gitDefinition(settings, input);

            if (settings.credential === "token" && hasNewToken) {
                await (this.gitSupport as GitSupport).storeToken(id, input.token ?? "");
            }
        }

        const result: WorkItemRecord = this.requestChange(
            entityManager,
            actor.userId,
            actor.displayName,
            {
                action: "update",
                repositoryId: id,
                name,
                definition,
                hasNewToken,
            },
        );

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // asks for a config repository to be removed, which the worker does when the configuration without it is valid
    public async requestRemove(entityManager: EntityManager, actor: Actor, id: string): Promise<WorkItemRecord> {
        const record: ConfigRepositoryRecord = await this.get(entityManager, id);
        const result: WorkItemRecord = this.requestChange(
            entityManager,
            actor.userId,
            actor.displayName,
            {
                action: "remove",
                repositoryId: id,
                name: record.name,
                definition: null,
                hasNewToken: false,
            },
        );

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // asks for a config repository to be read again, for an administrator
    public async requestSync(entityManager: EntityManager, actor: Actor, id: string): Promise<WorkItemRecord> {
        const record: ConfigRepositoryRecord = await this.get(entityManager, id);
        const result: WorkItemRecord = this.requestChange(
            entityManager,
            actor.userId,
            actor.displayName,
            {
                action: "sync",
                repositoryId: id,
                name: record.name,
                definition: null,
                hasNewToken: false,
            },
        );

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // queues a sync for the config repository, reusing an existing queued sync for the same repository when one is
    // already waiting so bursts of webhook or CI triggers coalesce cleanly
    public async requestCoalescedSync(
        entityManager: EntityManager,
        requestedBy: string,
        requestedByName: string,
        record: ConfigRepositoryRecord,
    ): Promise<QueuedConfigSync> {
        let result: QueuedConfigSync;
        const queuedItems: WorkItemRecord[] = await WorkItemRecord.listQueued(entityManager);
        const existingSyncItem: WorkItemRecord | undefined = queuedItems.find(
            (item) => this.isSyncWorkItemFor(item, record.id),
        );

        if (existingSyncItem !== undefined) {
            result = {
                workItem: existingSyncItem,
                wasAlreadyQueued: true,
            };
        }
        else {
            const workItem: WorkItemRecord = this.requestChange(
                entityManager,
                requestedBy,
                requestedByName,
                {
                    action: "sync",
                    repositoryId: record.id,
                    name: record.name,
                    definition: null,
                    hasNewToken: false,
                },
            );

            result = {
                workItem,
                wasAlreadyQueued: false,
            };
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // asks for every git repository whose interval has passed to be read again, unless a change to it waits or is
    // being done already; says how many were asked for
    public async requestDueSyncs(entityManager: EntityManager, now: Date): Promise<number> {
        const records: ConfigRepositoryRecord[] = await ConfigRepositoryRecord.listAll(entityManager);
        const pendingItems: WorkItemRecord[] = await WorkItemRecord.listPending(
            entityManager,
            CONFIG_REPOSITORY_CHANGE,
        );
        const busyRepositoryIds: Set<string> = new Set(
            pendingItems.map((item) => ConfigRepositoryChangeJsonSchema.parse(item.payload).repositoryId),
        );
        const dueRepositories: ConfigRepositoryRecord[] = records.filter(
            (record) => this.configRepositorySync.isDue(record, now) && !busyRepositoryIds.has(record.id),
        );

        for (const record of dueRepositories) {
            this.requestChange(
                entityManager,
                "schedule",
                "the schedule",
                {
                    action: "sync",
                    repositoryId: record.id,
                    name: record.name,
                    definition: null,
                    hasNewToken: false,
                },
            );
        }

        return dueRepositories.length;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // adds the config repository that the change asks for, to the definitions that were read, when the configuration
    // with it is valid, and returns what its record is to be; the caller makes the record. A git repository is fetched
    // first, and what was fetched for it, and its token, are deleted again when it is refused.
    public async prepareAdd(
        records: ConfigRepositoryState[],
        change: ConfigRepositoryChangeJsonType,
        createdBy: string,
    ): Promise<ConfigRepositoryBuilder> {
        let result: ConfigRepositoryBuilder;
        const definition: ConfigRepositoryDefinitionJsonType = this.definitionOf(change);

        try {
            result = new ConfigRepositoryBuilder({
                id: change.repositoryId,
                name: this.checkedName(change.name, records),
                type: definition.type,
                location: definition.location,
                path: definition.path,
                ref: definition.ref,
                credential: definition.credential,
                sshKey: definition.sshKey,
                pollMinutes: definition.pollMinutes,
                createdAt: new Date(),
                createdBy,
            });

            if (definition.type === "git") {
                const checkout: GitCheckout = await this.fetched(result);

                result.commit = checkout.commit;
                result.checkoutPath = checkout.checkoutPath;
                result.fetchedCommit = checkout.commit;
                await (this.gitSupport as GitSupport).ensureWebhookSecret(change.repositoryId);
            }

            await this.tryConfiguration([...records, result], `Adding "${result.name}"`);
        }
        catch (error) {
            // what was fetched for a git repository, and the token that was kept when it was asked for, go with it
            if (definition.type === "git") {
                await (this.gitSupport as GitSupport).forget(change.repositoryId);
            }

            throw error;
        }

        result.syncState = "ok";
        result.syncedAt = new Date();

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // changes the config repository that the change asks for, among the definitions that were read, when the
    // configuration with the change is valid, and returns what its record is to be; the caller changes the record
    public async prepareUpdate(
        records: ConfigRepositoryState[],
        change: ConfigRepositoryChangeJsonType,
    ): Promise<ConfigRepositoryBuilder> {
        const currentState: ConfigRepositoryState = this.stateOf(records, change.repositoryId);
        const definition: ConfigRepositoryDefinitionJsonType = this.definitionOf(change);
        const result: ConfigRepositoryBuilder = ConfigRepositoryBuilder.from(currentState);
        const otherStates: ConfigRepositoryState[] = records.filter((item) => item.id !== currentState.id);

        result.name = this.checkedName(change.name, otherStates);

        if (currentState.type === "directory") {
            result.location = definition.location;
            result.path = definition.path;
        }
        else {
            await this.updateGit(result, definition, change.hasNewToken);
        }

        await this.tryConfiguration([...otherStates, result], `The change to "${result.name}"`);
        result.syncState = "ok";
        result.syncedAt = new Date();
        result.syncMessage = "";

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // tidies up after a change was stored: a token that the repository no longer uses is forgotten, and the folders of
    // commits that are no longer needed are deleted
    public async finishedChanging(stateAfter: ConfigRepositoryState): Promise<void> {
        if (this.gitSupport !== null && stateAfter.type === "git") {
            if (stateAfter.credential !== "token") {
                await this.gitSupport.removeToken(stateAfter.id);
            }

            await this.gitSupport.prune(stateAfter.id, [stateAfter.commit]);
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // tries the configuration without the config repository, which it is not when something that is defined in it is
    // used by something that is defined elsewhere, and returns the repository, whose record the caller removes
    public async prepareRemove(records: ConfigRepositoryState[], id: string): Promise<ConfigRepositoryState> {
        const result: ConfigRepositoryState = this.stateOf(records, id);

        await this.tryConfiguration(
            records.filter((item) => item.id !== id),
            `Removing "${result.name}"`,
        );

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // deletes what was fetched for a config repository whose record was removed
    public async forgetRemoved(removedState: ConfigRepositoryState): Promise<void> {
        if (this.gitSupport !== null && removedState.type === "git") {
            await this.gitSupport.forget(removedState.id);
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // reads a config repository again, among the definitions that were read; the caller changes its record to how the
    // reading went
    public async readAgain(records: ConfigRepositoryState[], id: string): Promise<RepositoryRead> {
        const repository: ConfigRepositoryBuilder = ConfigRepositoryBuilder.from(this.stateOf(records, id));
        const report: ConfigurationReport = await this.configRepositorySync.read(repository, records);
        const result: RepositoryRead = {
            repository,
            report,
        };

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // asks the machine that an ssh address leads to for its keys, for an administrator to compare with a source they
    // trust. It is done for an address and not for a repository, since the machine has to be trusted before a
    // repository on it can be added.
    public async scanHost(location: string): Promise<HostReport> {
        return (this.sshService as SshService).scanAt(this.endpointOf(location));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // trusts the machine that an ssh address leads to by the fingerprints that the administrator accepted
    public async trustHost(
        location: string,
        acceptedFingerprints: string[],
        shouldReplace: boolean,
    ): Promise<HostReport> {
        const endpoint: HostEndpoint = this.endpointOf(location);
        const sshService: SshService = this.sshService as SshService;
        const result: HostReport = await sshService.trustAt(endpoint, acceptedFingerprints, shouldReplace);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the name that an administrator entered, which must be free
    private checkedName(enteredName: string, others: ConfigRepositoryState[]): string {
        const result: string = enteredName.trim();

        if (!REPOSITORY_NAME_REGEXP.test(result)) {
            throw new ConfigRepositoryError(
                "invalid_request",
                "A config repository is named with letters, digits and . _ - , starting with a letter or a digit, up "
                + "to 63 characters.",
            );
        }

        if (others.some((other) => other.name === result)) {
            throw new ConfigRepositoryError("conflict", `There is already a config repository named "${result}".`);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the folder that an administrator entered, which must be a folder on this machine
    private async checkedFolder(input: ConfigRepositoryInput): Promise<string> {
        const result: string = path.resolve(input.location.trim());
        const root: string = path.resolve(result, this.checkedPath(input));
        const isFolder: boolean = await fs.stat(root).then((stat) => stat.isDirectory(), () => false);

        if (input.location.trim() === "" || !isFolder) {
            throw new ConfigRepositoryError(
                "invalid_request",
                `${root} is not a folder on the machine of the server.`,
            );
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the relative configuration path, normalized to forward slashes, with an empty path meaning the source's root
    private checkedPath(input: ConfigRepositoryInput): string {
        const entered: string = (input.path ?? "").trim().replaceAll("\\", "/");
        const normalized: string = path.posix.normalize(entered);
        const result: string = normalized === "." ? "" : normalized;
        const isAbsolute: boolean = path.posix.isAbsolute(entered) || path.win32.isAbsolute(input.path ?? "");
        const doesEscape: boolean = result === ".." || result.startsWith("../");

        if (isAbsolute || doesEscape) {
            throw new ConfigRepositoryError(
                "invalid_request",
                "The configuration path must be relative and stay inside the selected folder or Git repository.",
            );
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // checks what an administrator entered for a git repository: the address and the branch, tag or commit, and that
    // the credential fits the address (a key for ssh, a token for https, nothing for a file on this machine) and is
    // there
    private async checkedGit(input: ConfigRepositoryInput, existingId: string | null): Promise<GitSettings> {
        const location: string = input.location.trim();
        const ref: string = (input.ref ?? "").trim();
        const kind: string = GitClient.kindOf(location);
        const credential: GitCredentialKind = input.credential ?? "none";
        const sshKey: string = (input.sshKey ?? "").trim();
        const problem: string | null = GitClient.problemWithUrl(location) ?? GitClient.problemWithRef(ref);

        if (this.gitSupport === null) {
            throw new ConfigRepositoryError("refused", "This server has no folder to keep git repositories in.");
        }

        if (problem !== null) {
            throw new ConfigRepositoryError("invalid_request", problem);
        }

        const doesFit: boolean = (kind === "ssh" && credential === "ssh")
            || (kind === "https" && (credential === "none" || credential === "token"))
            || (kind === "local" && credential === "none");

        if (!doesFit) {
            throw new ConfigRepositoryError(
                "invalid_request",
                "An ssh address is fetched with a key of the server, an https address with an access token (or with "
                + "nothing, when it is public), and a file on this machine with nothing.",
            );
        }

        if (credential === "ssh" && sshKey === "") {
            throw new ConfigRepositoryError("invalid_request", "Choose the key to fetch the repository with.");
        }

        const hasToken: boolean = existingId !== null && (await this.gitSupport.hasToken(existingId));

        if (credential === "token" && (input.token ?? "") === "" && !hasToken) {
            throw new ConfigRepositoryError("invalid_request", "Enter the access token to fetch the repository with.");
        }

        return {
            id: existingId ?? crypto.randomUUID(),
            location,
            ref,
            credential,
            sshKey: credential === "ssh" ? sshKey : "",
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the settings of a git repository that were checked, with how often it is to be read again
    private gitDefinition(settings: GitSettings, input: ConfigRepositoryInput): ConfigRepositoryDefinitionJsonType {
        return {
            type: "git",
            location: settings.location,
            path: this.checkedPath(input),
            ref: settings.ref,
            credential: settings.credential,
            sshKey: settings.sshKey,
            pollMinutes: Math.max(0, input.pollMinutes ?? 0),
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // whether a queued work item is a sync request for the given config repository id
    private isSyncWorkItemFor(item: WorkItemRecord, repositoryId: string): boolean {
        let result: boolean = false;

        if (item.kind === CONFIG_REPOSITORY_CHANGE) {
            const parsedChange: z.ZodSafeParseResult<ConfigRepositoryChangeJsonType> =
                ConfigRepositoryChangeJsonSchema.safeParse(item.payload);

            if (parsedChange.success) {
                const isSyncAction: boolean = parsedChange.data.action === "sync";
                const isMatchingRepository: boolean = parsedChange.data.repositoryId === repositoryId;

                result = isSyncAction && isMatchingRepository;
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // leaves a work item for the change, in the caller's transaction, which the worker does after it commits
    private requestChange(
        entityManager: EntityManager,
        requestedBy: string,
        requestedByName: string,
        change: ConfigRepositoryChangeJsonType,
    ): WorkItemRecord {
        const result: WorkItemRecord = WorkItemRecord.create(
            entityManager,
            {
                id: crypto.randomUUID(),
                kind: CONFIG_REPOSITORY_CHANGE,
                payload: change,
                lockScopes: [CONFIG_REPOSITORIES_SCOPE],
                requestedBy,
                requestedByName,
                requestedAt: new Date(),
            },
        );

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the settings that a change to add or change a repository carries
    private definitionOf(change: ConfigRepositoryChangeJsonType): ConfigRepositoryDefinitionJsonType {
        if (change.definition === null) {
            throw new ConfigRepositoryError("invalid_request", `A change to "${change.name}" came without settings.`);
        }

        return change.definition;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // fetches a git repository, and says why it could not be as a refusal
    private async fetched(settings: GitSettings): Promise<GitCheckout> {
        let result: GitCheckout;

        try {
            result = await (this.gitSupport as GitSupport).fetchAndExport(settings);
        }
        catch (error) {
            const reason: string = error instanceof Error ? error.message : String(error);

            throw new ConfigRepositoryError("refused", `The repository could not be read: ${reason}`);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // tries the configuration that the given definitions would make: it becomes the one in use when it is valid, and
    // else the change is refused, with every problem that was found
    private async tryConfiguration(records: ConfigRepositoryState[], what: string): Promise<void> {
        const report: ConfigurationReport = await this.configRepositorySync.reloadFrom(records);

        if (report.problems.length > 0) {
            throw new ConfigRepositoryError(
                "refused",
                `${what} would make a configuration that is not valid, so nothing was changed:`,
                report.problems,
            );
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the repository with the id among the definitions that were read; one that was removed since the change was
    // asked for is a refusal
    private stateOf(records: ConfigRepositoryState[], id: string): ConfigRepositoryState {
        const result: ConfigRepositoryState | undefined = records.find((item) => item.id === id);

        if (result === undefined) {
            throw new ConfigRepositoryError("not_found", "There is no such config repository.");
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the settings that the change gives a git repository: fetched again when something that decides what is fetched
    // changed
    private async updateGit(
        builder: ConfigRepositoryBuilder,
        definition: ConfigRepositoryDefinitionJsonType,
        hasNewToken: boolean,
    ): Promise<void> {
        const shouldRefetch: boolean = definition.location !== builder.location || definition.ref !== builder.ref
            || definition.credential !== builder.credential || definition.sshKey !== builder.sshKey || hasNewToken;

        builder.location = definition.location;
        builder.path = definition.path;
        builder.ref = definition.ref;
        builder.credential = definition.credential;
        builder.sshKey = definition.sshKey;
        builder.pollMinutes = definition.pollMinutes;

        if (shouldRefetch) {
            const checkout: GitCheckout = await this.fetched(builder);

            builder.commit = checkout.commit;
            builder.checkoutPath = checkout.checkoutPath;
            builder.fetchedCommit = checkout.commit;
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the machine that an ssh address leads to, which must be trusted before the server can fetch from it
    private endpointOf(location: string): HostEndpoint {
        const result: HostEndpoint | null = this.gitSupport?.hostEndpointOf(location) ?? null;

        if (result === null || this.sshService === null) {
            throw new ConfigRepositoryError(
                "invalid_request",
                "Only an ssh address has a machine to trust.",
            );
        }

        return result;
    }
}

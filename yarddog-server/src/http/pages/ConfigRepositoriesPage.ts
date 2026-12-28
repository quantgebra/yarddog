import type * as express from "express";
import type * as z from "zod";
import type { EntityManager } from "@mikro-orm/core";
import type { Actor } from "@quantgebra/yarddog-runtime/authorization/Actor.ts";
import type { ConfigSource } from "@quantgebra/yarddog-config/deploy/config/ConfigRepositories.ts";
import { ConfigRepositoryError } from "@quantgebra/yarddog-server/configuration/ConfigRepositoryError.ts";
import type { ConfigRepositoryService } from "@quantgebra/yarddog-server/configuration/ConfigRepositoryService.ts";
import type {
    ConfigRepositoryChangeJsonType,
    ConfigRepositoryInput,
} from "@quantgebra/yarddog-server/configuration/ConfigRepositoryService.ts";
import { ConfigRepositoryChangeJsonSchema } from "@quantgebra/yarddog-server/configuration/ConfigRepositoryService.ts";
import type {
    ConfigRepositoryRecord,
    GitCredentialKind,
} from "@quantgebra/workdog-runtime/records/config-repository-record.js";
import type { WorkItemRecord } from "@quantgebra/workdog-runtime/records/work-item-record.js";
import { SshError } from "@quantgebra/workdog-runtime/ssh/ssh-error.js";
import type { HostReport } from "@quantgebra/workdog-runtime/ssh/ssh-hosts.js";
import type { SshService } from "@quantgebra/yarddog-server/ssh/SshService.ts";
import type { DeployServer } from "@quantgebra/yarddog-server/DeployServer.ts";
import * as actorsModule from "@quantgebra/yarddog-server/http/auth/Actors.ts";
import * as pageFormatModule from "@quantgebra/yarddog-server/http/pages/PageFormat.ts";
import type { TimeView } from "@quantgebra/yarddog-server/http/pages/PageFormat.ts";
import { PageResource } from "@quantgebra/yarddog-server/http/pages/PageResource.ts";
import * as requestEntityManagersModule from "@quantgebra/barnowl-http/RequestEntityManagers.js";
import * as requestOriginModule from "@quantgebra/barnowl-http/RequestOrigin.js";

// =====================================================================================================================
// the status that a refusal is answered with
const HTTP_STATUS_BY_REASON: Record<string, number> = {
    invalid_request: 400,
    forbidden: 403,
    not_found: 404,
    conflict: 409,
    refused: 422,
};

// =====================================================================================================================
// one thing that a config repository defines: what kind of thing it is, its name, the repository it belongs to, the
// file it is in, and where its page lives in the user interface
type ThingView = {
    kind: string;
    name: string;
    repositoryId: string;
    repositoryName: string;
    file: string;
    href: string;
};

// =====================================================================================================================
// a config repository as the page shows it: what an administrator entered, how reading it went, and the things it
// defines
type RepositoryView = {
    id: string;
    name: string;
    type: string;
    location: string;
    path: string;
    isGit: boolean;
    ref: string;
    pollMinutes: number;
    credentialLabel: string;
    hasHostToTrust: boolean;
    encodedLocation: string;
    commit: string;
    fetchedCommit: string;
    syncedAt: TimeView | null;
    syncState: string;
    syncStatus: string;
    isSyncReady: boolean;
    hasSyncFailed: boolean;
    isNeverRead: boolean;
    syncMessages: string[];
    count: number;
    things: ThingView[];
};

// =====================================================================================================================
// one configuration item before it is grouped into its repository
type RawThing = {
    kind: string;
    name: string;
    file: string | null;
    href: string;
};

// =====================================================================================================================
// a change to the config repositories that was asked for, as the page shows it: what it is, who asked when, how it is
// going, and why it was refused
type ChangeView = {
    description: string;
    status: string;
    statusLabel: string;
    requestedByName: string;
    requestedAt: TimeView | null;
    endedAt: TimeView | null;
    errorMessage: string | null;
    errorDetails: string[];
};

// =====================================================================================================================
// how a change is going, as the page shows it: the badge and the words
type ChangeStatus = {
    badge: string;
    label: string;
};

// =====================================================================================================================
// how a change is going, by the status of its work item
const CHANGE_STATUS_VIEW_BY_STATE: Record<string, ChangeStatus> = {
    queued: {
        badge: "queued",
        label: "waiting",
    },
    running: {
        badge: "running",
        label: "going on",
    },
    succeeded: {
        badge: "success",
        label: "done",
    },
    failed: {
        badge: "failure",
        label: "refused",
    },
};

// =====================================================================================================================
// the most recent changes that the page shows
const RECENT_CHANGE_COUNT: number = 10;

// =====================================================================================================================
// what the page of config repositories is shown with: the repositories, all defined resources, the kinds of thing they
// define (for the filter), whether the person may change them, the problems of the configuration that was read last,
// what the last request said or why it was refused, and the changes that were asked for most recently
type ConfigModel = {
    repositories: RepositoryView[];
    repositoryCount: number;
    things: ThingView[];
    thingCount: number;
    kinds: string[];
    canManage: boolean;
    hasNoRepositories: boolean;
    hasProblems: boolean;
    isPartialConfiguration: boolean;
    problems: string[];
    loadedAt: TimeView | null;
    notice: string | null;
    error: string | null;
    errorProblems: string[];
    changes: ChangeView[];
    hasChanges: boolean;
    csrfToken: string;
};

// =====================================================================================================================
// webhook URL, secret, and copy-ready snippets shown to administrators on a git config repository's detail page
type WebhookView = {
    webhookUrl: string;
    webhookSecret: string;
    githubActionsStepSnippet: string;
    githubActionsCurlSnippet: string;
};

// =====================================================================================================================
// what the detail page of one config repository is shown with
type ConfigDetailModel = {
    repository: RepositoryView;
    kinds: string[];
    canManage: boolean;
    notice: string | null;
    error: string | null;
    webhook: WebhookView | null;
    csrfToken: string;
};

// =====================================================================================================================
// what the form for a config repository is shown with: what is entered so far, and why it was refused
type FormModel = {
    heading: string;
    action: string;
    isNew: boolean;
    name: string;
    isDirectory: boolean;
    isGit: boolean;
    location: string;
    path: string;
    ref: string;
    pollMinutes: number;
    canUseGit: boolean;
    isCredentialNone: boolean;
    isCredentialSsh: boolean;
    isCredentialToken: boolean;
    sshKeys: { name: string; isSelected: boolean }[];
    canUseSshKeys: boolean;
    isTokenStored: boolean;
    error: string | null;
    errorProblems: string[];
    csrfToken: string;
};

// =====================================================================================================================
// what the page for trusting the machine of a git repository is shown with: where it is, which fingerprints are trusted
// for it, and what it presents now, for the administrator to compare with a source that they trust
type HostModel = {
    location: string;
    hostSpec: string;
    isUnknown: boolean;
    isTrusted: boolean;
    isChanged: boolean;
    known: string[];
    presented: { type: string; fingerprint: string }[];
    error: string | null;
    csrfToken: string;
};

// =====================================================================================================================
// the config repositories under /config, which tell where the configuration comes from and what each one defines.
// Administrators also add, change, remove and read them again here: the server keeps them, and a change is only made
// when the configuration that it would make is valid.
export class ConfigRepositoriesPage extends PageResource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // where the pages are mounted
    public readonly path: string = "/config";

    // -----------------------------------------------------------------------------------------------------------------
    protected routes(router: express.Router): void {
        router.get("/", this.createRequestHandler((request, response) => this.list(request, response)));
        router.get("/new", this.createRequestHandler((request, response) => this.showForm(request, response)));
        router.post("/", this.createRequestHandler((request, response) => this.add(request, response)));
        router.get(
            "/trust-host",
            this.createRequestHandler((request, response) => this.showHost(request, response, null)),
        );
        router.post("/trust-host", this.createRequestHandler((request, response) => this.trustHost(request, response)));
        router.get(
            "/:repositoryId/edit",
            this.createRequestHandler((request, response) => this.showForm(request, response)),
        );
        router.get("/:repositoryId", this.createRequestHandler((request, response) => this.showOne(request, response)));
        router.post("/:repositoryId", this.createRequestHandler((request, response) => this.update(request, response)));
        router.post(
            "/:repositoryId/delete",
            this.createRequestHandler((request, response) => this.remove(request, response)),
        );
        router.post(
            "/:repositoryId/sync",
            this.createRequestHandler((request, response) => this.sync(request, response)),
        );
        router.post(
            "/:repositoryId/rotate-webhook-secret",
            this.createRequestHandler((request, response) => this.rotateWebhookSecret(request, response)),
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /: every config repository with what it defines
    private async list(_request: express.Request, response: express.Response): Promise<void> {
        await this.show(response, null, null, 200);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // shows the page, with what the last request said or why it was refused; the repositories and the changes are read
    // in a transaction of their own, and the page is shown after it, refreshing itself while a change waits or goes on
    private async show(
        response: express.Response,
        notice: string | null,
        failure: ConfigRepositoryError | null,
        status: number,
    ): Promise<void> {
        const things: RawThing[] = this.allThings();
        const kindSet: Set<string> = new Set();
        const configRepositoryService: ConfigRepositoryService = this.deployServer.configRepositoryService;
        const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
        const records: ConfigRepositoryRecord[] = await requestEntityManager.transactional(
            (entityManager: EntityManager) => configRepositoryService.list(entityManager),
        );
        const items: WorkItemRecord[] = await requestEntityManager.transactional(
            (entityManager: EntityManager) => configRepositoryService.recentChanges(entityManager, RECENT_CHANGE_COUNT),
        );
        const changes: ChangeView[] = items.map((item) => this.changeView(item));
        const isLive: boolean = items.some((item) => !item.hasEnded());
        const repositories: RepositoryView[] = records.map((record) => this.view(record, things, kindSet));
        const allDefined: ThingView[] = repositories.flatMap((repository) => repository.things);
        const actor: Actor | null = actorsModule.actorOf(this.deployServer, response);
        const model: ConfigModel = {
            repositories,
            repositoryCount: repositories.length,
            things: allDefined,
            thingCount: allDefined.length,
            kinds: [...kindSet].sort((left, right) => left.localeCompare(right)),
            canManage: actor !== null && actor.can("admin"),
            hasNoRepositories: records.length === 0,
            hasProblems: this.deployServer.liveConfiguration.problems.length > 0,
            isPartialConfiguration: this.deployServer.liveConfiguration.isPartial,
            problems: this.deployServer.liveConfiguration.problems,
            loadedAt: pageFormatModule.formatTime(this.deployServer.liveConfiguration.loadedAt),
            notice,
            error: failure?.message ?? null,
            errorProblems: failure?.problems ?? [],
            changes,
            hasChanges: changes.length > 0,
            csrfToken: this.csrfToken(response),
        };

        this.send(
            response,
            "config",
            {
                title: "Config repositories",
                section: "config",
                isLive,
            },
            model,
            status,
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // everything that is defined in a file of the configuration: its kind, its name, and the config repository and the
    // path inside it of its file
    private allThings(): RawThing[] {
        const result: RawThing[] = [];
        const server: DeployServer = this.deployServer;

        for (const target of server.automationServer.targets.all()) {
            result.push({
                kind: "target",
                name: target.name,
                file: server.automationServer.targets.sources.fileOf(target.id),
                href: `/targets/${target.id}`,
            });
        }

        for (const repository of server.packageRepositories.all()) {
            result.push({
                kind: "package repository",
                name: repository.name,
                file: server.packageRepositories.sources.fileOf(repository.id),
                href: `/package-repositories/${repository.id}`,
            });
        }

        for (const environment of server.environments.all()) {
            result.push({
                kind: "environment",
                name: environment.name,
                file: server.environments.sources.fileOf(environment.id),
                href: "/environments",
            });
        }

        for (const pipeline of server.pipelines.all()) {
            result.push({
                kind: "pipeline",
                name: pipeline.name,
                file: server.pipelines.sources.fileOf(pipeline.id),
                href: "/pipelines",
            });
        }

        for (const process of server.automationServer.processes.all()) {
            result.push({
                kind: "process",
                name: process.name,
                file: server.automationServer.processes.sources.fileOf(process.id),
                href: "/processes",
            });
        }

        for (const project of server.projects.all()) {
            result.push({
                kind: "project",
                name: project.name,
                file: server.projects.sources.fileOf(project.id),
                href: `/projects/${project.id}`,
            });
        }

        for (const brokenTarget of server.liveConfiguration.broken.targets) {
            result.push({
                kind: "target",
                name: `${brokenTarget.name} (error)`,
                file: brokenTarget.file,
                href: "/targets",
            });
        }

        for (const brokenRepo of server.liveConfiguration.broken.packageRepositories) {
            result.push({
                kind: "package repository",
                name: `${brokenRepo.name} (error)`,
                file: brokenRepo.file,
                href: "/package-repositories",
            });
        }

        for (const brokenEnv of server.liveConfiguration.broken.environments) {
            result.push({
                kind: "environment",
                name: `${brokenEnv.name} (error)`,
                file: brokenEnv.file,
                href: "/environments",
            });
        }

        for (const brokenPipeline of server.liveConfiguration.broken.pipelines) {
            result.push({
                kind: "pipeline",
                name: `${brokenPipeline.name} (error)`,
                file: brokenPipeline.file,
                href: "/pipelines",
            });
        }

        for (const brokenProcess of server.liveConfiguration.broken.processes) {
            result.push({
                kind: "process",
                name: `${brokenProcess.name} (error)`,
                file: brokenProcess.file,
                href: "/processes",
            });
        }

        for (const brokenProject of server.liveConfiguration.broken.projects) {
            result.push({
                kind: "project",
                name: `${brokenProject.name} (error)`,
                file: brokenProject.file,
                href: "/projects",
            });
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // a change as the page shows it
    private changeView(item: WorkItemRecord): ChangeView {
        const status: ChangeStatus = CHANGE_STATUS_VIEW_BY_STATE[item.status] ?? {
            badge: item.status,
            label: item.status,
        };

        return {
            description: this.describe(item),
            status: status.badge,
            statusLabel: status.label,
            requestedByName: item.requestedByName,
            requestedAt: pageFormatModule.formatTime(item.requestedAt),
            endedAt: pageFormatModule.formatTime(item.endedAt),
            errorMessage: item.errorMessage,
            errorDetails: item.errorDetails,
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // what a change does, in words
    private describe(item: WorkItemRecord): string {
        let result: string = "A change that cannot be read";
        const parsedChange: z.ZodSafeParseResult<ConfigRepositoryChangeJsonType> =
            ConfigRepositoryChangeJsonSchema.safeParse(item.payload);

        if (parsedChange.success) {
            const name: string = parsedChange.data.name;
            const descriptions: Record<string, string> = {
                add: `Add "${name}"`,
                update: `Change "${name}"`,
                remove: `Remove "${name}"`,
                sync: `Read "${name}" again`,
            };

            result = descriptions[parsedChange.data.action] ?? result;
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // a config repository as the page shows it, with the things that the configuration in use defines in it
    private view(record: ConfigRepositoryRecord, things: RawThing[], kinds: Set<string>): RepositoryView {
        const matchedThings: ThingView[] = things.flatMap((thing) => {
            const result: ThingView[] = [];
            const origin: ConfigSource | null = this.deployServer.originOf(thing.file);

            if (origin !== null && origin.repositoryName === record.name) {
                kinds.add(thing.kind);
                result.push({
                    kind: thing.kind,
                    name: thing.name,
                    repositoryId: record.id,
                    repositoryName: record.name,
                    file: origin.file,
                    href: thing.href,
                });
            }

            return result;
        });
        const hasSyncFailed: boolean = record.syncState === "failed";
        const isNeverRead: boolean = record.syncState === "never";
        const isSyncReady: boolean = !hasSyncFailed && !isNeverRead;
        let syncStatus: string = "ready";

        if (hasSyncFailed) {
            syncStatus = "failed";
        }
        else if (isNeverRead) {
            syncStatus = "never";
        }

        return {
            id: record.id,
            name: record.name,
            type: record.type,
            location: record.location,
            path: record.path,
            isGit: record.type === "git",
            ref: record.ref,
            pollMinutes: record.pollMinutes,
            credentialLabel: this.credentialLabel(record),
            hasHostToTrust: record.type === "git" && record.credential === "ssh",
            encodedLocation: encodeURIComponent(record.location),
            commit: record.commit.slice(0, 10),
            fetchedCommit: record.fetchedCommit.slice(0, 10),
            syncedAt: pageFormatModule.formatTime(record.syncedAt),
            syncState: record.syncState,
            syncStatus,
            isSyncReady,
            hasSyncFailed,
            isNeverRead,
            syncMessages: record.syncMessage.split("\n").filter((line) => line !== ""),
            count: matchedThings.length,
            things: matchedThings,
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // how the server proves who it is to a repository, in words
    private credentialLabel(record: ConfigRepositoryRecord): string {
        let result: string = "none";

        if (record.credential === "ssh") {
            result = `the key "${record.sshKey}" of the server`;
        }
        else if (record.credential === "token") {
            result = "an access token";
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /new and GET /{id}/edit: the form for a config repository, for administrators
    private async showForm(request: express.Request, response: express.Response): Promise<void> {
        const actor: Actor | null = this.requestingActor(response);

        if (actor !== null) {
            let record: ConfigRepositoryRecord | null = null;

            if (request.params.repositoryId !== undefined) {
                const id: string = String(request.params.repositoryId);

                const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
                record = await requestEntityManager.transactional(
                    (entityManager: EntityManager) => this.deployServer.configRepositoryService.get(entityManager, id),
                );
            }

            await this.form(response, record, null, null);
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the person who is asking, null (after answering that it is not allowed) when nobody is; only administrators get
    // this far, since the server lets only them through to these pages
    private requestingActor(response: express.Response): Actor | null {
        const result: Actor | null = actorsModule.actorOf(this.deployServer, response);

        if (result === null) {
            this.forbidden(response);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // shows the form for a config repository, with what is entered so far and why it was refused
    private async form(
        response: express.Response,
        record: ConfigRepositoryRecord | null,
        enteredInput: ConfigRepositoryInput | null,
        failure: ConfigRepositoryError | null,
    ): Promise<void> {
        const actor: Actor | null = actorsModule.actorOf(this.deployServer, response);
        const sshService: SshService | null = this.deployServer.sshService;
        const configRepositoryService: ConfigRepositoryService = this.deployServer.configRepositoryService;
        const type: string = enteredInput?.type ?? record?.type ?? "directory";
        const credential: string = enteredInput?.credential ?? record?.credential ?? "none";
        const chosenKey: string = enteredInput?.sshKey ?? record?.sshKey ?? "";
        let keyNames: string[] = [];
        let heading: string = "Add a config repository";
        let action: string = "/config";
        let status: number = 200;

        if (sshService !== null && actor !== null) {
            keyNames = await sshService.keyNames();
        }

        if (record !== null) {
            heading = `Change ${record.name}`;
            action = `/config/${record.id}`;
        }

        if (failure !== null) {
            status = HTTP_STATUS_BY_REASON[failure.reason] ?? 400;
        }

        const model: FormModel = {
            heading,
            action,
            isNew: record === null,
            name: enteredInput?.name ?? record?.name ?? "",
            isDirectory: type === "directory",
            isGit: type === "git",
            location: enteredInput?.location ?? record?.location ?? "",
            path: enteredInput?.path ?? record?.path ?? "",
            ref: enteredInput?.ref ?? record?.ref ?? "",
            pollMinutes: enteredInput?.pollMinutes ?? record?.pollMinutes ?? 0,
            canUseGit: configRepositoryService.canUseGit(),
            isCredentialNone: credential === "none",
            isCredentialSsh: credential === "ssh",
            isCredentialToken: credential === "token",
            sshKeys: keyNames.map((name) => ({
                name,
                isSelected: name === chosenKey,
            })),
            canUseSshKeys: configRepositoryService.canUseSshKeys(),
            isTokenStored: record !== null && (await configRepositoryService.hasToken(record.id)),
            error: failure?.message ?? null,
            errorProblems: failure?.problems ?? [],
            csrfToken: this.csrfToken(response),
        };

        this.send(
            response,
            "config-repository",
            {
                title: model.heading,
                section: "config",
                isLive: false,
            },
            model,
            status,
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // POST /: adds a config repository
    private async add(request: express.Request, response: express.Response): Promise<void> {
        await this.act(
            request,
            response,
            async (entityManager, actor) => {
                const input: ConfigRepositoryInput = this.inputOf(request);

                await this.deployServer.configRepositoryService.requestAdd(entityManager, actor, input);

                return `Adding "${input.name.trim()}" was asked for. Its files are in use once it is done below.`;
            },
            null,
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // asks for what an administrator wants, in a transaction, and wakes the worker once it committed; then shows the
    // list with what was asked for and how the changes are going. A refusal shows the form again when there is one to
    // show, with what was entered, and else the list with the reason.
    private async act(
        request: express.Request,
        response: express.Response,
        action: (entityManager: EntityManager, actor: Actor) => Promise<string>,
        formOf: ConfigRepositoryRecord | null | undefined,
    ): Promise<void> {
        const actor: Actor | null = this.requestingActor(response);

        if (actor !== null) {
            try {
                const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
                const notice: string = await requestEntityManager.transactional(
                    (entityManager: EntityManager) => action(entityManager, actor),
                );

                this.deployServer.worker.wake();
                await this.show(response, notice, null, 200);
            }
            catch (error) {
                if (error instanceof ConfigRepositoryError && formOf !== undefined) {
                    await this.form(response, formOf, this.inputOf(request), error);
                }
                else if (error instanceof ConfigRepositoryError) {
                    await this.show(response, null, error, HTTP_STATUS_BY_REASON[error.reason] ?? 400);
                }
                else {
                    throw error;
                }
            }
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // what an administrator entered in the form of a config repository
    private inputOf(request: express.Request): ConfigRepositoryInput {
        const body: Record<string, unknown> = request.body ?? {};
        const type: "directory" | "git" = body.type === "git" ? "git" : "directory";
        const credential: string = String(body.credential ?? "none");
        let kind: GitCredentialKind = "none";

        if (credential === "ssh" || credential === "token") {
            kind = credential;
        }

        const typedLocation: unknown = type === "git" ? body.gitLocation : body.directoryLocation;

        return {
            name: String(body.name ?? ""),
            type,
            location: String(typedLocation ?? body.location ?? ""),
            path: String(body.path ?? ""),
            ref: String(body.ref ?? ""),
            credential: kind,
            sshKey: String(body.sshKey ?? ""),
            token: String(body.token ?? ""),
            pollMinutes: Math.max(0, Math.floor(Number(body.pollMinutes ?? 0)) || 0),
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /trust-host?location=...: what the machine that an ssh address leads to presents, to compare with a source
    // that is trusted before trusting it. It is for an address and not for a repository, since the machine has to be
    // trusted before a repository on it can be added.
    private async showHost(
        request: express.Request,
        response: express.Response,
        failure: string | null,
    ): Promise<void> {
        const actor: Actor | null = this.requestingActor(response);
        const location: string = this.locationOf(request);

        if (actor !== null) {
            try {
                const report: HostReport = await this.deployServer.configRepositoryService.scanHost(location);
                const model: HostModel = {
                    location,
                    hostSpec: report.endpoint.hostSpec,
                    isUnknown: report.state === "unknown",
                    isTrusted: report.state === "trusted",
                    isChanged: report.state === "changed",
                    known: report.trustedFingerprints,
                    presented: report.presentedKeys.map((key) => ({
                        type: key.type,
                        fingerprint: key.fingerprint,
                    })),
                    error: failure,
                    csrfToken: this.csrfToken(response),
                };

                this.send(
                    response,
                    "config-host",
                    {
                        title: `Host key of ${report.endpoint.hostSpec}`,
                        section: "config",
                        isLive: false,
                    },
                    model,
                    failure === null ? 200 : 409,
                );
            }
            catch (error) {
                if (error instanceof ConfigRepositoryError || error instanceof SshError) {
                    await this.show(response, null, new ConfigRepositoryError("refused", error.message), 422);
                }
                else {
                    throw error;
                }
            }
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the address that a request asks about, from the query or the form, trimmed
    private locationOf(request: express.Request): string {
        const fromQuery: unknown = request.query.location;
        const fromBody: unknown = request.body?.location;

        return String(typeof fromQuery === "string" ? fromQuery : fromBody ?? "").trim();
    }

    // -----------------------------------------------------------------------------------------------------------------
    // POST /trust-host: trusts the machine that an ssh address leads to by the fingerprints that the form carries;
    // refused when the machine presents others, which shows what it presents again
    private async trustHost(request: express.Request, response: express.Response): Promise<void> {
        const actor: Actor | null = this.requestingActor(response);

        if (actor !== null) {
            try {
                const report: HostReport = await this.deployServer.configRepositoryService.trustHost(
                    this.locationOf(request),
                    this.fingerprintsIn(request.body?.fingerprint),
                    request.body?.shouldReplace === "on",
                );

                await this.show(response, `${report.endpoint.hostSpec} is trusted now. Add the repository.`, null, 200);
            }
            catch (error) {
                if (error instanceof SshError && error.reason === "conflict") {
                    await this.showHost(request, response, error.message);
                }
                else if (error instanceof SshError || error instanceof ConfigRepositoryError) {
                    await this.show(response, null, new ConfigRepositoryError("refused", error.message), 422);
                }
                else {
                    throw error;
                }
            }
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the fingerprints that a form carries, one or several
    private fingerprintsIn(value: unknown): string[] {
        const values: unknown[] = Array.isArray(value) ? value : [value];

        return values.filter((item): item is string => typeof item === "string" && item !== "");
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /{repositoryId}: one config repository with its connection settings, sync status, and defined resources
    private async showOne(request: express.Request, response: express.Response): Promise<void> {
        await this.renderDetail(request, response, null, null, 200);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // renders the detail page of one config repository, including its webhook setup for administrators on git repos
    private async renderDetail(
        request: express.Request,
        response: express.Response,
        notice: string | null,
        error: string | null,
        status: number,
    ): Promise<void> {
        const id: string = String(request.params.repositoryId);
        const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
        const records: ConfigRepositoryRecord[] = await requestEntityManager.transactional(
            (entityManager: EntityManager) => this.deployServer.configRepositoryService.list(entityManager),
        );
        const record: ConfigRepositoryRecord | undefined = records.find((item) => item.id === id);

        if (record !== undefined) {
            const kindSet: Set<string> = new Set();
            const repository: RepositoryView = this.view(record, this.allThings(), kindSet);
            const actor: Actor | null = actorsModule.actorOf(this.deployServer, response);
            const canManage: boolean = actor !== null && actor.can("admin");
            let webhook: WebhookView | null = null;

            if (canManage && record.type === "git") {
                const secret: string | null = await this.deployServer.configRepositoryService.ensureWebhookSecret(
                    record,
                );

                if (secret !== null) {
                    webhook = this.webhookViewOf(request, record, secret);
                }
            }

            const model: ConfigDetailModel = {
                repository,
                kinds: [...kindSet].sort((left, right) => left.localeCompare(right)),
                canManage,
                notice,
                error,
                webhook,
                csrfToken: this.csrfToken(response),
            };

            this.send(
                response,
                "config-detail",
                {
                    title: repository.name,
                    section: "config",
                    isLive: false,
                },
                model,
                status,
            );
        }
        else {
            this.notFound(response, "config repository");
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // builds the webhook URL and GitHub Actions setup snippets for a git config repository
    private webhookViewOf(request: express.Request, record: ConfigRepositoryRecord, secret: string): WebhookView {
        const origin: string = requestOriginModule.originOf(request);
        const webhookUrl: string = `${origin}/api/webhooks/config-repositories/${record.id}`;
        const waitWebhookUrl: string = `${origin}/api/webhooks/config-repositories/${encodeURIComponent(record.name)}?wait=true`;
        const githubActionsStepSnippet: string = [
            "- name: Sync YardDog config repository",
            "  uses: quantgebra/yarddog/.github/actions/sync-config@main",
            "  with:",
            `    yarddog-url: ${origin}`,
            `    repository: ${record.name}`,
            "    webhook-secret: ${{ secrets.YARDDOG_WEBHOOK_SECRET }}",
        ].join("\n");
        const githubActionsCurlSnippet: string = [
            "curl -fsSL -X POST \\",
            "  -H \"Authorization: Bearer ${{ secrets.YARDDOG_WEBHOOK_SECRET }}\" \\",
            `  "${waitWebhookUrl}"`,
        ].join("\n");

        return {
            webhookUrl,
            webhookSecret: secret,
            githubActionsStepSnippet,
            githubActionsCurlSnippet,
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // POST /{id}: changes a config repository
    private async update(request: express.Request, response: express.Response): Promise<void> {
        const id: string = String(request.params.repositoryId);
        const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
        const records: ConfigRepositoryRecord[] = await requestEntityManager.transactional(
            (entityManager: EntityManager) => this.deployServer.configRepositoryService.list(entityManager),
        );
        const record: ConfigRepositoryRecord | null = records.find((item) => item.id === id) ?? null;

        await this.act(
            request,
            response,
            async (entityManager, actor) => {
                const input: ConfigRepositoryInput = this.inputOf(request);

                await this.deployServer.configRepositoryService.requestUpdate(entityManager, actor, id, input);

                return `The change to "${input.name.trim()}" was asked for. It is made once it is done below.`;
            },
            record,
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // POST /{id}/delete: removes a config repository
    private async remove(request: express.Request, response: express.Response): Promise<void> {
        await this.act(
            request,
            response,
            async (entityManager, actor) => {
                const id: string = String(request.params.repositoryId);
                const item: WorkItemRecord = await this.deployServer.configRepositoryService.requestRemove(
                    entityManager,
                    actor,
                    id,
                );

                return `Removing "${ConfigRepositoryChangeJsonSchema.parse(item.payload).name}" was asked for.`;
            },
            undefined,
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // POST /{id}/sync: reads a config repository again
    private async sync(request: express.Request, response: express.Response): Promise<void> {
        await this.act(
            request,
            response,
            async (entityManager, actor) => {
                const id: string = String(request.params.repositoryId);
                const item: WorkItemRecord = await this.deployServer.configRepositoryService.requestSync(
                    entityManager,
                    actor,
                    id,
                );

                return `Reading "${ConfigRepositoryChangeJsonSchema.parse(item.payload).name}" again was asked for.`;
            },
            undefined,
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // POST /{id}/rotate-webhook-secret: replaces the webhook secret of a git config repository
    private async rotateWebhookSecret(request: express.Request, response: express.Response): Promise<void> {
        const actor: Actor | null = this.requestingActor(response);

        if (actor !== null) {
            const id: string = String(request.params.repositoryId);
            const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);

            try {
                const record: ConfigRepositoryRecord = await requestEntityManager.transactional(
                    (entityManager: EntityManager) => this.deployServer.configRepositoryService.get(entityManager, id),
                );

                await this.deployServer.configRepositoryService.rotateWebhookSecret(record);
                await this.renderDetail(
                    request,
                    response,
                    "A new webhook secret was generated. Update GitHub Webhooks or your GitHub Actions secret.",
                    null,
                    200,
                );
            }
            catch (error) {
                if (error instanceof ConfigRepositoryError && error.reason === "not_found") {
                    this.notFound(response, "config repository");
                }
                else if (error instanceof ConfigRepositoryError) {
                    await this.renderDetail(request, response, null, error.message, 422);
                }
                else {
                    throw error;
                }
            }
        }
    }
}

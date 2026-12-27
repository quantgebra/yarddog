import type { EntityManager } from "@mikro-orm/core";
import type * as express from "express";
import type { Actor } from "@quantgebra/yarddog-runtime/authorization/Actor.ts";
import { AuthorizationTarget } from "@quantgebra/yarddog-runtime/authorization/AuthorizationTarget.ts";
import * as actorsModule from "@quantgebra/yarddog-server/http/auth/Actors.ts";
import type { Environment } from "@quantgebra/yarddog-config/deploy/config/Environment.ts";
import { ConfigSnapshotRecord } from "@quantgebra/yarddog-runtime/deploy/ConfigSnapshotRecord.ts";
import { DeploymentRecord } from "@quantgebra/yarddog-runtime/deploy/DeploymentRecord.ts";
import type { DeploymentParameters } from "@quantgebra/yarddog-runtime/deploy/DeploymentService.ts";
import { DeployError } from "@quantgebra/yarddog-runtime/deploy/DeployError.ts";
import * as pageFormatModule from "@quantgebra/yarddog-server/http/pages/PageFormat.ts";
import type { OptionView, OriginView, TimeView } from "@quantgebra/yarddog-server/http/pages/PageFormat.ts";
import type { PackageRepository } from "@quantgebra/yarddog-config/deploy/config/PackageRepository.ts";
import type { PackageVersions } from "@quantgebra/yarddog-runtime/deploy/PackageCatalog.ts";
import { PageResource } from "@quantgebra/yarddog-server/http/pages/PageResource.ts";
import * as paginationModule from "@quantgebra/yarddog-server/http/pages/Pagination.ts";
import type { PaginationInput, PaginationView, PaginationWindow } from "@quantgebra/yarddog-server/http/pages/Pagination.ts";
import type { Project } from "@quantgebra/yarddog-config/deploy/config/Project.ts";
import type { Release } from "@quantgebra/yarddog-runtime/deploy/Release.ts";
import * as releaseProgressModule from "@quantgebra/yarddog-server/http/pages/ReleaseProgress.ts";
import type { ReleaseProgressView } from "@quantgebra/yarddog-server/http/pages/ReleaseProgress.ts";
import { ReleaseRecord } from "@quantgebra/yarddog-runtime/deploy/ReleaseRecord.ts";
import type { ReleaseParameters } from "@quantgebra/yarddog-runtime/deploy/ReleaseService.ts";
import type { RunStatus } from "@quantgebra/yarddog-runtime/automation/RunStatus.ts";
import * as requestEntityManagersModule from "@quantgebra/barnowl-http/RequestEntityManagers.js";

// =====================================================================================================================
// the status that a refusal is shown with
const HTTP_STATUS_BY_REASON: Record<string, number> = {
    invalid_request: 400,
    not_found: 404,
    forbidden: 403,
    conflict: 409,
    refused: 422,
};

// =====================================================================================================================
// a package of a release as a page shows it, with the page of the package's versions when its package repository is in
// the configuration
type PackageRowView = {
    alias: string;
    name: string;
    version: string;
    digest: string | null;
    shortDigest: string | null;
    repositoryId: string | null;
    repositoryName: string | null;
    versionsPath: string | null;
    packageWebUrl: string | null;
    versionWebUrl: string | null;
};

// =====================================================================================================================
// one row of the list of releases
type ReleaseRowView = {
    id: string;
    version: string;
    projectName: string | null;
    projectId: string;
    isProjectConfigured: boolean;
    packages: {
        alias: string;
        name: string;
        version: string;
        digest: string | null;
        shortDigest: string | null;
    }[];
    progress: ReleaseProgressView | null;
    created: TimeView | null;
    createdByName: string;
};

// =====================================================================================================================
// what the list of releases is shown with
type ReleaseListModel = {
    projects: OptionView[];
    releases: ReleaseRowView[];
    canMakeReleases: boolean;
    query: string;
    pagination: PaginationView;
};

// =====================================================================================================================
// the rows and pagination of one release-list request
type ReleaseListData = {
    rows: ReleaseRowView[];
    pagination: PaginationView;
};

// =====================================================================================================================
// a package that the form for a new release asks a version of: the versions that its package repository has, newest
// first with the latest chosen, or why they could not be read, in which case the version is typed
type PackageChoiceView = {
    alias: string;
    name: string;
    repositoryName: string;
    problem: string | null;
    hasVersions: boolean;
    options: { version: string; isSelected: boolean; label: string }[];
    typed: string;
};

// =====================================================================================================================
// what the form for a new release is shown with: the project, its packages, and, when the project is not chosen yet,
// the projects to choose from
type NewReleaseModel = {
    mustChooseProject: boolean;
    projects: { id: string; name: string }[];
    projectId: string;
    projectName: string;
    version: string;
    note: string;
    packages: PackageChoiceView[];
    error: string | null;
    existingReleaseId: string | null;
    csrfToken: string;
};

// =====================================================================================================================
// an environment that a release can be deployed to, and whether the pipeline of the project and the person allow it
type EnvironmentChoiceView = {
    releaseId: string;
    id: string;
    name: string;
    stage: string;
    isOpen: boolean;
    waitsFor: string;
    isAllowed: boolean;
    isSelected: boolean;
    lastStatus: RunStatus | null;
    lastDeploymentId: string | null;
    lastRequested: TimeView | null;
    lastRequestedByName: string;
    lastTook: string;
};

// =====================================================================================================================
// one deployment of a release, as the page of the release lists it
type ReleaseDeploymentView = {
    id: string;
    status: RunStatus;
    environmentName: string;
    stage: string;
    requested: TimeView | null;
    requestedByName: string;
    took: string;
    isOutOfOrder: boolean;
};

// =====================================================================================================================
// what the page of one release is shown with
type ReleaseModel = {
    id: string;
    version: string;
    projectId: string;
    projectName: string | null;
    created: TimeView | null;
    createdByName: string;
    note: string | null;
    packages: PackageRowView[];
    progress: ReleaseProgressView | null;
    configHash: string | null;
    origins: OriginView[];
    areOriginsRecorded: boolean;
    isConfigChanged: boolean;
    configSummary: string;
    configFiles: { path: string; sha256: string; size: number }[];
    deployments: ReleaseDeploymentView[];
    environments: EnvironmentChoiceView[];
    canDeploy: boolean;
    isProjectConfigured: boolean;
    error: string | null;
    csrfToken: string;
};

// =====================================================================================================================
// what the dedicated deploy-a-release page is shown with
type DeployReleaseModel = {
    id: string;
    version: string;
    projectId: string;
    projectName: string | null;
    progress: ReleaseProgressView | null;
    environments: EnvironmentChoiceView[];
    canDeploy: boolean;
    isProjectConfigured: boolean;
    isConfigChanged: boolean;
    note: string;
    isOutOfOrder: boolean;
    isCurrentConfig: boolean;
    error: string | null;
    csrfToken: string;
};

// =====================================================================================================================
// what the pages of a release show from the database, read in one transaction
type ReleaseReads = {
    releaseRecord: ReleaseRecord;
    deployments: DeploymentRecord[];
    environments: EnvironmentChoiceView[];
    progress: ReleaseProgressView | null;
    snapshot: ConfigSnapshotRecord | null;
};

// =====================================================================================================================
// the releases under /releases: the list of them, the form for making one, and the page of one with its packages, its
// deployments, and the form for deploying it to an environment. Making a release and deploying it are the two things
// that the user interface starts; both are done for the person who is logged in, and refused with the reason when they
// may not.
export class ReleasesPage extends PageResource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // where the pages are mounted
    public readonly path: string = "/releases";

    // -----------------------------------------------------------------------------------------------------------------
    protected routes(router: express.Router): void {
        router.get("/", this.createRequestHandler((request, response) => this.list(request, response)));
        router.get("/new", this.createRequestHandler((request, response) => this.newForm(request, response)));
        router.post("/", this.createRequestHandler((request, response) => this.create(request, response)));
        router.get("/:releaseId", this.createRequestHandler((request, response) => this.show(request, response)));
        router.get(
            "/:releaseId/deploy",
            this.createRequestHandler((request, response) => this.deployForm(request, response)),
        );
        router.post(
            "/:releaseId/deployments",
            this.createRequestHandler((request, response) => this.deploy(request, response)),
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /: one page of releases, narrowed by project and search text
    private async list(request: express.Request, response: express.Response): Promise<void> {
        const actor: Actor | null = actorsModule.actorOf(this.deployServer, response);
        const projectId: string | undefined = this.queryText(request, "projectId");
        const query: string = this.queryText(request, "q")?.trim() ?? "";
        const input: PaginationInput = paginationModule.paginationInputOf(
            this.queryText(request, "page"),
            this.queryText(request, "pageSize"),
        );
        const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
        const listData: ReleaseListData = await requestEntityManager.transactional(
            (entityManager: EntityManager) => this.listDataOf(entityManager, projectId, query, input),
        );
        const isLive: boolean = listData.rows.some((row) => row.progress !== null && row.progress.hasActive);
        const model: ReleaseListModel = {
            projects: pageFormatModule.optionsFor(
                this.deployServer.projects.all().map((project) => ({
                    value: project.id,
                    label: project.name,
                })),
                projectId,
            ),
            releases: listData.rows,
            canMakeReleases: actor !== null && this.projectsOf(actor).length > 0,
            query,
            pagination: listData.pagination,
        };

        this.send(
            response,
            "releases",
            {
                title: "Releases",
                section: "releases",
                isLive,
            },
            model,
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // counts and reads one page, then builds links that retain the project and search filters
    private async listDataOf(
        entityManager: EntityManager,
        projectId: string | undefined,
        query: string,
        input: PaginationInput,
    ): Promise<ReleaseListData> {
        const search: string | undefined = query === "" ? undefined : query;
        const totalCount: number = await ReleaseRecord.countRecent(entityManager, projectId, search);
        const window: PaginationWindow = paginationModule.paginationWindowOf(input, totalCount);
        const rows: ReleaseRowView[] = await this.rowsOf(entityManager, projectId, search, window);
        const filters: URLSearchParams = paginationModule.paginationParametersOf({
            projectId,
            q: query,
        });
        const pagination: PaginationView = paginationModule.paginationViewOf(window, "/releases", filters);
        const result: ReleaseListData = {
            rows,
            pagination,
        };

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the most recent matching releases as the list shows them, read in the transaction of the request
    private async rowsOf(
        entityManager: EntityManager,
        projectId: string | undefined,
        search: string | undefined,
        window: PaginationWindow,
    ): Promise<ReleaseRowView[]> {
        const releases: ReleaseRecord[] = await ReleaseRecord.listRecent(
            entityManager,
            projectId,
            window.pageSize,
            window.offset,
            search,
        );
        const releaseIds: string[] = releases.map((item) => item.id);
        const releaseDeployments: DeploymentRecord[] =
            await DeploymentRecord.listByReleases(entityManager, releaseIds);
        const deploymentsByRelease: Map<string, DeploymentRecord[]> =
            releaseProgressModule.groupDeploymentsByRelease(releaseDeployments);
        const result: ReleaseRowView[] = releases.map((releaseRecord) => {
            let progress: ReleaseProgressView | null = null;

            if (this.deployServer.projects.has(releaseRecord.projectId)) {
                const project: Project<Release> = this.deployServer.projects.get(releaseRecord.projectId);

                progress = releaseProgressModule.describeReleaseProgress(
                    project,
                    releaseRecord.id,
                    deploymentsByRelease.get(releaseRecord.id) ?? [],
                );
            }

            return {
                id: releaseRecord.id,
                version: releaseRecord.version,
                projectName: this.deployServer.projectNameOf(releaseRecord.projectId, releaseRecord.projectName),
                projectId: releaseRecord.projectId,
                isProjectConfigured: this.deployServer.projects.has(releaseRecord.projectId),
                packages: releaseRecord.packages.map((item) => ({
                    alias: item.alias,
                    name: item.packageName,
                    version: item.packageVersion,
                    digest: item.packageDigest,
                    shortDigest: this.shortenDigest(item.packageDigest),
                })),
                progress,
                created: pageFormatModule.formatTime(releaseRecord.createdAt),
                createdByName: releaseRecord.createdByName,
            };
        });

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the projects that the person may make releases of
    private projectsOf(actor: Actor): Project<Release>[] {
        return this.deployServer.projects.all()
            .filter((project) => actor.can("deploy", AuthorizationTarget.fromProject(project)));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /new: the form for a new release
    private async newForm(request: express.Request, response: express.Response): Promise<void> {
        const actor: Actor | null = actorsModule.actorOf(this.deployServer, response);
        const projectId: string | undefined = this.queryText(request, "projectId");
        const emptyEntry: { version: string; note: string; versions: Map<string, string> } = {
            version: "",
            note: "",
            versions: new Map(),
        };

        if (actor === null) {
            this.forbidden(response);
        }
        else if (projectId === undefined) {
            await this.showNewForm(response, actor, null, emptyEntry, null, 200);
        }
        else if (!this.deployServer.projects.has(projectId)) {
            this.notFound(response, "project");
        }
        else {
            const project: Project<Release> = this.deployServer.projects.get(projectId);

            if (actor.can("deploy", AuthorizationTarget.fromProject(project))) {
                await this.showNewForm(response, actor, project, emptyEntry, null, 200);
            }
            else {
                this.forbidden(response);
            }
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // shows the form for a new release: of the project when it is chosen, else the projects to choose from; with what
    // went wrong and what the person had chosen when it is shown again after a refusal
    private async showNewForm(
        response: express.Response,
        actor: Actor,
        project: Project<Release> | null,
        enteredRelease: { version: string; note: string; versions: Map<string, string> },
        refusal: DeployError | null,
        status: number,
    ): Promise<void> {
        let packages: PackageChoiceView[] = [];

        if (project !== null) {
            packages = await this.choicesFor(project, enteredRelease.versions);
        }

        const model: NewReleaseModel = {
            mustChooseProject: project === null,
            projects: this.projectsOf(actor).map((item) => ({
                id: item.id,
                name: item.name,
            })),
            projectId: project?.id ?? "",
            projectName: project?.name ?? "",
            version: enteredRelease.version,
            note: enteredRelease.note,
            packages,
            error: refusal?.message ?? null,
            existingReleaseId: refusal?.relatedId ?? null,
            csrfToken: this.csrfToken(response),
        };

        this.send(
            response,
            "release-new",
            {
                title: "New release",
                section: "releases",
                isLive: false,
            },
            model,
            status,
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // what the form for a new release asks of each package of the project: the versions its package repository has,
    // asked for all packages at the same time, with the one that was chosen, or the latest, selected
    private async choicesFor(
        project: Project<Release>,
        chosenVersions: Map<string, string>,
    ): Promise<PackageChoiceView[]> {
        return Promise.all([...project.packages].map(async ([alias, projectPackage]): Promise<PackageChoiceView> => {
            const result: PackageVersions = await this.deployServer.packageCatalog.versionsOf(
                projectPackage.packageRepository,
                projectPackage.name,
            );
            const pickedVersion: string | undefined = chosenVersions.get(alias) ?? result.latest ?? undefined;

            return {
                alias,
                name: projectPackage.name,
                repositoryName: projectPackage.packageRepository.name,
                problem: result.problem,
                hasVersions: result.problem === null && result.versions.length > 0,
                options: [...result.versions].reverse().map((version) => ({
                    version,
                    isSelected: version === pickedVersion,
                    label: version === result.latest ? `${version} (latest)` : version,
                })),
                typed: chosenVersions.get(alias) ?? "",
            };
        }));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // POST /: makes the release that the form asks for, and leads to it; a refusal shows the form again with the reason
    private async create(request: express.Request, response: express.Response): Promise<void> {
        const actor: Actor | null = actorsModule.actorOf(this.deployServer, response);
        const body: Record<string, unknown> = request.body ?? {};
        const projectId: string = String(body.projectId ?? "");

        if (actor === null || !this.deployServer.projects.has(projectId)) {
            this.forbidden(response);
        }
        else {
            const project: Project<Release> = this.deployServer.projects.get(projectId);
            const enteredRelease: { version: string; note: string; versions: Map<string, string> } = {
                version: String(body.version ?? "").trim(),
                note: String(body.note ?? ""),
                versions: this.versionsIn(body),
            };

            try {
                const rawParameters: ReleaseParameters = {
                    projectId,
                    version: enteredRelease.version,
                    packageVersions: Object.fromEntries(enteredRelease.versions),
                    note: enteredRelease.note,
                };
                // resolve any omitted manifest digests (e.g. OCI tags selected in the UI) outside the transaction
                const resolvedParameters: ReleaseParameters =
                    await this.deployServer.releaseService.resolveMissingDigests(actor, rawParameters);
                const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
                const releaseRecord: ReleaseRecord = await requestEntityManager.transactional(
                    (entityManager: EntityManager) => this.deployServer.releaseService.createRelease(
                        entityManager,
                        actor,
                        resolvedParameters,
                    ),
                );

                response.redirect(303, `/releases/${releaseRecord.id}`);
            }
            catch (error) {
                if (error instanceof DeployError) {
                    const status: number = HTTP_STATUS_BY_REASON[error.reason] ?? 400;

                    await this.showNewForm(response, actor, project, enteredRelease, error, status);
                }
                else {
                    throw error;
                }
            }
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the versions that the form for a new release was filled in with, by the logical name of the package
    private versionsIn(body: Record<string, unknown>): Map<string, string> {
        const result: Map<string, string> = new Map();

        for (const [key, value] of Object.entries(body)) {
            if (key.startsWith("package.") && typeof value === "string" && value.trim() !== "") {
                result.set(key.slice("package.".length), value.trim());
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /{releaseId}: the page of a release
    private async show(request: express.Request, response: express.Response): Promise<void> {
        const actor: Actor | null = actorsModule.actorOf(this.deployServer, response);
        const releaseId: string = String(request.params.releaseId);
        const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
        const reads: ReleaseReads | null = await requestEntityManager.transactional(
            (entityManager: EntityManager) => this.releaseReadsOf(entityManager, releaseId, actor, undefined),
        );

        if (reads === null) {
            this.notFound(response, "release");
        }
        else if (actor !== null) {
            this.showRelease(response, reads, null, 200);
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // what the pages of a release show from the database: the release, its deployments, its pipeline progress, the
    // environments it can go to (with the one that was asked for chosen), and the snapshot of its configuration, read
    // in the transaction of the request; null for an id that no release has
    private async releaseReadsOf(
        entityManager: EntityManager,
        releaseId: string,
        actor: Actor | null,
        selectedEnvironmentId: string | undefined,
    ): Promise<ReleaseReads | null> {
        let result: ReleaseReads | null = null;
        const releaseRecord: ReleaseRecord | null = await ReleaseRecord.findById(entityManager, releaseId);

        if (releaseRecord !== null) {
            const deployments: DeploymentRecord[] = await DeploymentRecord.listByRelease(
                entityManager,
                releaseRecord.id,
            );
            let environments: EnvironmentChoiceView[] = [];
            let progress: ReleaseProgressView | null = null;

            if (this.deployServer.projects.has(releaseRecord.projectId)) {
                const project: Project<Release> = this.deployServer.projects.get(releaseRecord.projectId);

                if (actor !== null) {
                    environments = await this.environmentChoices(
                        entityManager,
                        project,
                        releaseRecord,
                        deployments,
                        actor,
                        selectedEnvironmentId,
                    );
                }

                progress = releaseProgressModule.describeReleaseProgress(project, releaseRecord.id, deployments);
            }

            result = {
                releaseRecord,
                deployments,
                environments,
                progress,
                snapshot: await ConfigSnapshotRecord.findByHash(entityManager, releaseRecord.configHash),
            };
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the environments that the release can be deployed to, which are the environments of the stages of its project's
    // pipeline: each with whether the pipeline allows it now (the release has a path of successful deployments to a
    // stage before it), what it waits for when not, whether the person may deploy there, and how the last deployment
    // went
    private async environmentChoices(
        entityManager: EntityManager,
        project: Project<Release>,
        releaseRecord: ReleaseRecord,
        deployments: DeploymentRecord[],
        actor: Actor,
        selectedEnvironmentId: string | undefined = undefined,
    ): Promise<EnvironmentChoiceView[]> {
        const succeededStageNames: Set<string> = await DeploymentRecord.succeededStages(
            entityManager,
            releaseRecord.id,
        );
        const canDeployProject: boolean = actor.can("deploy", AuthorizationTarget.fromProject(project));
        const result: EnvironmentChoiceView[] = project.pipeline.stageNames().map((stage) => {
            const environment: Environment = project.environmentOf(stage);
            const latestDeployment: DeploymentRecord | undefined =
                deployments.find((item) => item.environmentId === environment.id);
            let lastRequested: TimeView | null = null;
            let lastTook: string = "";

            if (latestDeployment !== undefined) {
                lastRequested = pageFormatModule.formatTime(latestDeployment.requestedAt);
                lastTook = pageFormatModule.formatDuration(latestDeployment.startedAt, latestDeployment.endedAt);
            }

            return {
                releaseId: releaseRecord.id,
                id: environment.id,
                name: environment.name,
                stage,
                isOpen: project.pipeline.isDeployable(stage, succeededStageNames),
                waitsFor: project.pipeline.stageOf(stage).after.join(", "),
                isAllowed: canDeployProject && actor.can("deploy-to", AuthorizationTarget.fromEnvironment(environment)),
                isSelected: selectedEnvironmentId !== undefined && environment.id === selectedEnvironmentId,
                lastStatus: latestDeployment?.status ?? null,
                lastDeploymentId: latestDeployment?.id ?? null,
                lastRequested,
                lastRequestedByName: latestDeployment?.requestedByName ?? "",
                lastTook,
            };
        });

        // when no environment was explicitly requested, pre-select the first open allowed stage not yet succeeded
        const hasSelection: boolean = result.some((item) => item.isAllowed && item.isSelected);

        if (!hasSelection) {
            const nextOpen: EnvironmentChoiceView | undefined = result.find(
                (item) => item.isAllowed && item.isOpen && !succeededStageNames.has(item.stage),
            );

            if (nextOpen !== undefined) {
                nextOpen.isSelected = true;
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // shows the page of a release, with its pipeline progress, packages, configuration snapshot, and deployment history
    private showRelease(
        response: express.Response,
        reads: ReleaseReads,
        refusal: DeployError | null,
        status: number,
    ): void {
        const releaseRecord: ReleaseRecord = reads.releaseRecord;
        const origins: OriginView[] = pageFormatModule.originViews(releaseRecord.configOrigins) ?? [];
        let configSummary: string = "not kept";

        if (reads.snapshot !== null) {
            const fileLabel: string = reads.snapshot.entries.length === 1 ? "file" : "files";
            const sourceLabel: string = origins.length === 1 ? "repository" : "repositories";
            configSummary = `${reads.snapshot.entries.length} ${fileLabel} · ${origins.length} ${sourceLabel}`;
        }

        const model: ReleaseModel = {
            id: releaseRecord.id,
            version: releaseRecord.version,
            projectId: releaseRecord.projectId,
            projectName: this.deployServer.projectNameOf(releaseRecord.projectId, releaseRecord.projectName),
            created: pageFormatModule.formatTime(releaseRecord.createdAt),
            createdByName: releaseRecord.createdByName,
            note: releaseRecord.note,
            packages: releaseRecord.packages.map((item) => this.packageRow(item)),
            progress: reads.progress,
            configHash: reads.snapshot === null ? null : reads.snapshot.hash,
            origins,
            areOriginsRecorded: releaseRecord.configOrigins !== null,
            isConfigChanged: this.isConfigChanged(releaseRecord),
            configSummary,
            configFiles: reads.snapshot?.entries ?? [],
            deployments: reads.deployments.map((deployment) => ({
                id: deployment.id,
                status: deployment.status,
                environmentName: this.environmentName(deployment.environmentId, deployment.environmentName),
                stage: deployment.stage,
                requested: pageFormatModule.formatTime(deployment.requestedAt),
                requestedByName: deployment.requestedByName,
                took: pageFormatModule.formatDuration(deployment.startedAt, deployment.endedAt),
                isOutOfOrder: deployment.isOutOfOrder,
            })),
            environments: reads.environments,
            canDeploy: reads.environments.some((item) => item.isAllowed),
            isProjectConfigured: this.deployServer.projects.has(releaseRecord.projectId),
            error: refusal?.message ?? null,
            csrfToken: this.csrfToken(response),
        };

        this.send(
            response,
            "release",
            {
                title: `Release ${releaseRecord.version}`,
                section: "releases",
                isLive: reads.deployments.some((item) => item.status === "queued" || item.status === "running"),
            },
            model,
            status,
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // a package of a release as the page shows it
    private packageRow(item: ReleaseRecord["packages"][number]): PackageRowView {
        let repositoryId: string | null = null;
        let repositoryName: string | null = null;
        let versionsPath: string | null = null;
        let packageWebUrl: string | null = null;
        let versionWebUrl: string | null = null;

        if (this.deployServer.packageRepositories.hasById(item.packageRepositoryId)) {
            const repository: PackageRepository = this.deployServer.packageRepositories.getById(
                item.packageRepositoryId,
            );
            repositoryId = repository.id;
            repositoryName = repository.name;
            versionsPath = `/package-repositories/${item.packageRepositoryId}/packages/`
                + encodeURIComponent(item.packageName);
            packageWebUrl = repository.packageWebUrl(item.packageName);
            versionWebUrl = repository.packageVersionWebUrl(item.packageName, item.packageVersion);
        }

        return {
            alias: item.alias,
            name: item.packageName,
            version: item.packageVersion,
            digest: item.packageDigest,
            shortDigest: this.shortenDigest(item.packageDigest),
            repositoryId,
            repositoryName,
            versionsPath,
            packageWebUrl,
            versionWebUrl,
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // shortens a sha256:<64 hex> digest to sha256:<12 hex>… for compact UI badges
    private shortenDigest(digest: string | null): string | null {
        let result: string | null = null;

        if (digest !== null) {
            result = digest.length > 19 ? `${digest.slice(0, 19)}…` : digest;
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // whether the files that the project runs with now are not the ones the release was made with, false when that
    // cannot be told
    private isConfigChanged(releaseRecord: ReleaseRecord): boolean {
        let result: boolean = false;

        if (releaseRecord.configHash !== "" && this.deployServer.projects.has(releaseRecord.projectId)) {
            const currentHash: string | null = this.deployServer.releaseConfiguration.currentHashOf(
                this.deployServer.projects.get(releaseRecord.projectId),
            );

            result = currentHash !== null && currentHash !== releaseRecord.configHash;
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the name that the environment with the id has in configuration or stored history, or the id when there is none
    private environmentName(environmentId: string, storedName: string = ""): string {
        return this.deployServer.environmentNameOf(environmentId, storedName) ?? environmentId;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /{releaseId}/deploy: the dedicated page for deploying a release to an environment
    private async deployForm(request: express.Request, response: express.Response): Promise<void> {
        const actor: Actor | null = actorsModule.actorOf(this.deployServer, response);
        const releaseId: string = String(request.params.releaseId);
        const environmentId: string | undefined = this.queryText(request, "environmentId");
        const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
        const reads: ReleaseReads | null = await requestEntityManager.transactional(
            (entityManager: EntityManager) => this.releaseReadsOf(entityManager, releaseId, actor, environmentId),
        );

        if (reads === null) {
            this.notFound(response, "release");
        }
        else if (actor !== null) {
            this.showDeployPage(
                response,
                reads,
                {
                    environmentId,
                    note: "",
                    isOutOfOrder: false,
                    isCurrentConfig: false,
                },
                null,
                200,
            );
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // shows the dedicated page for deploying a release to an environment, preserving safe inputs when refused
    private showDeployPage(
        response: express.Response,
        reads: ReleaseReads,
        enteredDeployment: {
            environmentId: string | undefined;
            note: string;
            isOutOfOrder: boolean;
            isCurrentConfig: boolean;
        },
        refusal: DeployError | null,
        status: number,
    ): void {
        const releaseRecord: ReleaseRecord = reads.releaseRecord;
        const model: DeployReleaseModel = {
            id: releaseRecord.id,
            version: releaseRecord.version,
            projectId: releaseRecord.projectId,
            projectName: this.deployServer.projectNameOf(releaseRecord.projectId, releaseRecord.projectName),
            progress: reads.progress,
            environments: reads.environments,
            canDeploy: reads.environments.some((item) => item.isAllowed),
            isProjectConfigured: this.deployServer.projects.has(releaseRecord.projectId),
            isConfigChanged: this.isConfigChanged(releaseRecord),
            note: enteredDeployment.note,
            isOutOfOrder: enteredDeployment.isOutOfOrder,
            isCurrentConfig: enteredDeployment.isCurrentConfig,
            error: refusal?.message ?? null,
            csrfToken: this.csrfToken(response),
        };

        this.send(
            response,
            "release-deploy",
            {
                title: `Deploy ${releaseRecord.version}`,
                section: "releases",
                isLive: false,
            },
            model,
            status,
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // POST /{releaseId}/deployments: deploys the release to the environment that the form names, and leads to the
    // deployment, which waits for its turn or goes on in the background; a refusal shows the deploy form again with the
    // reason
    private async deploy(request: express.Request, response: express.Response): Promise<void> {
        const actor: Actor | null = actorsModule.actorOf(this.deployServer, response);
        const releaseId: string = String(request.params.releaseId);

        // the release is read in a transaction of its own, and the deployment is started after it, outside any, so
        // that what goes on in the background is not part of the transaction of the request
        const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
        const releaseRecord: ReleaseRecord | null = await requestEntityManager.transactional(
            (entityManager: EntityManager) => ReleaseRecord.findById(entityManager, releaseId),
        );
        const body: Record<string, unknown> = request.body ?? {};

        if (releaseRecord === null) {
            this.notFound(response, "release");
        }
        else if (actor === null) {
            this.forbidden(response);
        }
        else {
            const environmentId: string = String(body.environmentId ?? "");
            const note: string = String(body.note ?? "");
            const isOutOfOrder: boolean = body.isOutOfOrder === "on";
            const isCurrentConfig: boolean = body.isCurrentConfig === "on";
            const enteredDeployment: {
                environmentId: string | undefined;
                note: string;
                isOutOfOrder: boolean;
                isCurrentConfig: boolean;
            } = {
                environmentId: environmentId === "" ? undefined : environmentId,
                note,
                isOutOfOrder,
                isCurrentConfig,
            };

            try {
                const parameters: DeploymentParameters = {
                    releaseId: releaseRecord.id,
                    environmentId,
                    actor,
                    source: "ui",
                    note,
                    isOutOfOrderAllowed: isOutOfOrder,
                    shouldUseCurrentConfig: isCurrentConfig,
                };

                // the deployment is asked for in a transaction, and the worker carries it out once it committed
                const deployment: DeploymentRecord = await requestEntityManager.transactional(
                    (entityManager: EntityManager) => this.deployServer.deploymentService.requestDeployment(
                        entityManager,
                        parameters,
                    ),
                );

                this.deployServer.worker.wake();
                response.redirect(303, `/deployments/${deployment.id}`);
            }
            catch (error) {
                if (error instanceof DeployError) {
                    const status: number = HTTP_STATUS_BY_REASON[error.reason] ?? 400;

                    await this.showRefusedDeploy(response, actor, releaseRecord, enteredDeployment, error, status);
                }
                else if (error instanceof Error && error.message.startsWith("Unknown environment id")) {
                    const refusal: DeployError = new DeployError("not_found", "Choose an environment.");

                    await this.showRefusedDeploy(response, actor, releaseRecord, enteredDeployment, refusal, 400);
                }
                else {
                    throw error;
                }
            }
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // shows the deploy form again with what was entered and why the deployment was refused, read in a transaction of
    // its own
    private async showRefusedDeploy(
        response: express.Response,
        actor: Actor,
        releaseRecord: ReleaseRecord,
        enteredDeployment: {
            environmentId: string | undefined;
            note: string;
            isOutOfOrder: boolean;
            isCurrentConfig: boolean;
        },
        refusal: DeployError,
        status: number,
    ): Promise<void> {
        const selectedEnvironmentId: string | undefined = enteredDeployment.environmentId;
        const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
        const reads: ReleaseReads | null = await requestEntityManager.transactional(
            (entityManager: EntityManager) => this.releaseReadsOf(
                entityManager,
                releaseRecord.id,
                actor,
                selectedEnvironmentId,
            ),
        );

        if (reads === null) {
            this.notFound(response, "release");
        }
        else {
            this.showDeployPage(response, reads, enteredDeployment, refusal, status);
        }
    }
}

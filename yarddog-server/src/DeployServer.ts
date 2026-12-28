import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { EntityManager } from "@mikro-orm/core";
import * as z from "zod";
import { AuthService } from "@quantgebra/barnowl-auth/AuthService.js";
import { ApiKeyAuthentication } from "@quantgebra/barnowl-auth/apikey/ApiKeyAuthentication.js";
import { LocalAuthentication } from "@quantgebra/barnowl-auth/local/LocalAuthentication.js";
import { OidcAuthentication } from "@quantgebra/barnowl-auth/oidc/OidcAuthentication.js";
import { RoleService } from "@quantgebra/barnowl-rbac/RoleService.js";
import type { Target } from "@quantgebra/workdog-config/targets/target.js";
import { ActionResolver } from "@quantgebra/workdog-runtime/actions/action-resolver.js";
import type { GitSshKeyResolver } from "@quantgebra/workdog-runtime/actions/action-resolver.js";
import { AutomationServer } from "@quantgebra/workdog-runtime/automation/automation-server.js";
import { ProcessRunRecorder } from "@quantgebra/workdog-runtime/automation/process-run-recorder.js";
import { ProcessRunner } from "@quantgebra/workdog-runtime/automation/process-runner.js";
import { CredentialStore } from "@quantgebra/workdog-runtime/credentials/credential-store.js";
import { ConfigRepositorySync } from "@quantgebra/workdog-runtime/git/config-repository-sync.js";
import { GitSupport } from "@quantgebra/workdog-runtime/git/git-support.js";
import { ConfigRepositoryRecord } from "@quantgebra/workdog-runtime/records/config-repository-record.js";
import { ProcessRun } from "@quantgebra/workdog-runtime/records/process-run.js";
import { WorkerStepLeaseRecord } from "@quantgebra/workdog-runtime/records/worker-step-lease-record.js";
import { SshDirectory } from "@quantgebra/workdog-runtime/ssh/ssh-directory.js";
import { SshHosts } from "@quantgebra/workdog-runtime/ssh/ssh-hosts.js";
import { SshKeyStore } from "@quantgebra/workdog-runtime/ssh/ssh-key-store.js";
import { Worker } from "@quantgebra/workdog-runtime/work/worker.js";
import { TargetExecutors } from "@quantgebra/workdog-runtime/workers/target-executors.js";
import { WorkerHub } from "@quantgebra/workdog-runtime/workers/worker-hub.js";
import { ConfigDirectory } from "@quantgebra/yarddog-config/deploy/config/ConfigDirectory.ts";
import type { ConfigFileKind } from "@quantgebra/yarddog-config/deploy/config/ConfigDirectory.ts";
import { ConfigRepositories } from "@quantgebra/yarddog-config/deploy/config/ConfigRepositories.ts";
import type { ConfigSource } from "@quantgebra/yarddog-config/deploy/config/ConfigRepositories.ts";
import { Configuration } from "@quantgebra/yarddog-config/deploy/config/Configuration.ts";
import type { ConfigurationReport } from "@quantgebra/yarddog-config/deploy/config/Configuration.ts";
import type { EnvironmentRegistry } from "@quantgebra/yarddog-config/deploy/config/EnvironmentRegistry.ts";
import type { PackageRepositoryRegistry } from "@quantgebra/yarddog-config/deploy/config/PackageRepositoryRegistry.ts";
import type { PipelineRegistry } from "@quantgebra/yarddog-config/deploy/config/PipelineRegistry.ts";
import type { ProjectRegistry } from "@quantgebra/yarddog-config/deploy/config/ProjectRegistry.ts";
import { PERMISSION_DEFINITIONS } from "@quantgebra/yarddog-runtime/authorization/Permission.ts";
import { ConfigBlobRecord } from "@quantgebra/yarddog-runtime/deploy/ConfigBlobRecord.ts";
import { ConfigSnapshotRecord } from "@quantgebra/yarddog-runtime/deploy/ConfigSnapshotRecord.ts";
import { DeploymentRecord } from "@quantgebra/yarddog-runtime/deploy/DeploymentRecord.ts";
import { DeploymentRunHandler } from "@quantgebra/yarddog-runtime/deploy/DeploymentRunHandler.ts";
import { DeploymentService } from "@quantgebra/yarddog-runtime/deploy/DeploymentService.ts";
import { PackageCatalog } from "@quantgebra/yarddog-runtime/deploy/PackageCatalog.ts";
import type { Release } from "@quantgebra/yarddog-runtime/deploy/Release.ts";
import { ReleaseConfiguration } from "@quantgebra/yarddog-runtime/deploy/ReleaseConfiguration.ts";
import { ReleaseRecord } from "@quantgebra/yarddog-runtime/deploy/ReleaseRecord.ts";
import { ReleaseService } from "@quantgebra/yarddog-runtime/deploy/ReleaseService.ts";
import type { TargetReadiness } from "@quantgebra/yarddog-runtime/deploy/TargetReadiness.ts";
import { Database } from "@quantgebra/yarddog-server/Database.ts";
import type { DeployServerConfig } from "@quantgebra/yarddog-server/DeployServerConfig.ts";
import { LiveConfiguration } from "@quantgebra/yarddog-server/LiveConfiguration.ts";
import {
    ConfigRepositoryChangeHandler,
} from "@quantgebra/yarddog-server/configuration/ConfigRepositoryChangeHandler.ts";
import { ConfigRepositoryService } from "@quantgebra/yarddog-server/configuration/ConfigRepositoryService.ts";
import { LiveSubjectDirectory } from "@quantgebra/yarddog-server/configuration/LiveSubjectDirectory.ts";
import { CredentialService } from "@quantgebra/yarddog-server/credentials/CredentialService.ts";
import { GeneratedRoles } from "@quantgebra/yarddog-server/permissions/GeneratedRoles.ts";
import type { GrantRuleJsonType } from "@quantgebra/yarddog-server/permissions/GrantRule.ts";
import { PermissionRecord } from "@quantgebra/yarddog-server/permissions/PermissionRecord.ts";
import { Permissions } from "@quantgebra/yarddog-server/permissions/Permissions.ts";
import { RuleService } from "@quantgebra/yarddog-server/permissions/RuleService.ts";
import { SshService } from "@quantgebra/yarddog-server/ssh/SshService.ts";
import { WorkerTokenService } from "@quantgebra/yarddog-server/workers/WorkerTokenService.ts";

const LEASE_REAPER_INTERVAL_MILLISECONDS: number = 15_000;

const SnapshotEntityHeaderJsonSchema = z.looseObject({
    id: z.string().trim().min(1),
    name: z.string().trim().min(1),
    stages: z.record(z.string(), z.string()).optional(),
});

type SnapshotEntityHeaderJsonType = z.infer<typeof SnapshotEntityHeaderJsonSchema>;

// =====================================================================================================================
// the assembled collaborators that a DeployServer holds once startup checks and migrations have completed
type DeployServerParts = {
    automationServer: AutomationServer<Release>;
    liveConfiguration: LiveConfiguration;
    packageCatalog: PackageCatalog;
    releaseService: ReleaseService;
    deploymentService: DeploymentService;
    releaseConfiguration: ReleaseConfiguration;
    configRepositoryService: ConfigRepositoryService;
    worker: Worker;
    workerHub: WorkerHub;
    workerTokenService: WorkerTokenService;
    actionResolver: ActionResolver;
    temporaryActionCacheDirectory: string | null;
    publicUrl: string | null;
    sshService: SshService | null;
    credentialService: CredentialService | null;
    authService: AuthService | null;
    localAuthentication: LocalAuthentication | null;
    oidcAuthentication: OidcAuthentication | null;
    apiKeyAuthentication: ApiKeyAuthentication | null;
    roleService: RoleService | null;
    permissions: Permissions | null;
    ruleService: RuleService | null;
    database: Database;
};

// =====================================================================================================================
// the deploy domain on top of an automation server: projects, packages and their package repositories, outbound
// workdog workers, reusable actions, environments, and the service that deploys a release to an environment
export class DeployServer {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // how long a login lasts
    public static readonly SESSION_DURATION_MINUTES: number = 480;

    // -----------------------------------------------------------------------------------------------------------------
    // opens the database, then assembles the server on it; a server that cannot be assembled closes the database again
    public static async create(config: DeployServerConfig): Promise<DeployServer> {
        let result: DeployServer;
        const database: Database = await Database.open(config.databasePath);

        try {
            result = await DeployServer.assemble(config, database);
        }
        catch (error) {
            await database.close();
            throw error;
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // reads the whole configuration, then wires the runner, worker hub, action resolver, records and deployment service
    private static async assemble(
        config: DeployServerConfig,
        database: Database,
    ): Promise<DeployServer> {
        const entityManager: EntityManager = database.entityManager();
        const emptyConfiguration: Configuration<Release> = await Configuration.load<Release>(
            config.pluginsDirectory,
            new ConfigRepositories([]),
        );

        let credentialStore: CredentialStore | null = null;

        if (config.credentialsDirectory !== null) {
            credentialStore = new CredentialStore(config.credentialsDirectory);
        }

        const liveConfiguration: LiveConfiguration = new LiveConfiguration(
            emptyConfiguration,
            config.pluginsDirectory,
            credentialStore,
        );

        let credentialService: CredentialService | null = null;

        if (credentialStore !== null) {
            credentialService = new CredentialService(credentialStore, liveConfiguration);
        }

        let sshDirectory: SshDirectory | null = null;
        let sshKeys: SshKeyStore | null = null;
        let sshService: SshService | null = null;

        if (config.sshDirectory !== null) {
            sshDirectory = new SshDirectory(config.sshDirectory);
            sshKeys = new SshKeyStore(sshDirectory);
            sshService = new SshService(sshDirectory, sshKeys, new SshHosts(sshDirectory), liveConfiguration);
        }

        let gitSupport: GitSupport | null = null;

        if (config.gitDirectory !== null) {
            gitSupport = new GitSupport(config.gitDirectory, sshDirectory, sshKeys);
        }

        const configRepositorySync: ConfigRepositorySync<ConfigFileKind, ConfigurationReport> =
            new ConfigRepositorySync<ConfigFileKind, ConfigurationReport>(
                liveConfiguration,
                gitSupport,
                ConfigDirectory.KINDS,
                () => Configuration.emptyReport(),
            );
        const configRepositoryService: ConfigRepositoryService = new ConfigRepositoryService(
            configRepositorySync,
            gitSupport,
            sshService,
        );

        const repositories: ConfigRepositoryRecord[] = await entityManager.transactional(
            async (inner: EntityManager): Promise<ConfigRepositoryRecord[]> => {
                await configRepositorySync.importFrom(inner, config.configRepositories.toWorkDogRepositories());

                return ConfigRepositoryRecord.listAll(inner);
            },
        );

        await configRepositoryService.ensureWebhookSecrets(repositories);
        await configRepositorySync.loadAvailableFrom(repositories);

        const backfillNames: () => Promise<void> = async () => entityManager.transactional(
            (inner: EntityManager) => DeployServer.backfillRecordedNames(inner, liveConfiguration),
        );
        await backfillNames();
        liveConfiguration.onReloaded(backfillNames);

        let temporaryActionCacheDirectory: string | null = null;
        let actionCacheDirectory: string;

        if (config.actionCacheDirectory === null) {
            temporaryActionCacheDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "yarddog-actions-"));
            actionCacheDirectory = temporaryActionCacheDirectory;
        }
        else {
            actionCacheDirectory = config.actionCacheDirectory;
        }

        let sshKeyResolver: GitSshKeyResolver | null = null;

        if (sshDirectory !== null && sshKeys !== null) {
            const activeSshDirectory: SshDirectory = sshDirectory;
            const activeSshKeys: SshKeyStore = sshKeys;
            sshKeyResolver = {
                async resolveSshAuthentication(credentialName: string): Promise<{
                    keyFile: string;
                    knownHostsFile: string;
                } | null> {
                    let resolvedFiles: { keyFile: string; knownHostsFile: string } | null = null;
                    const doesKeyExist: boolean = await activeSshKeys.has(credentialName);

                    if (doesKeyExist) {
                        resolvedFiles = {
                            keyFile: activeSshDirectory.keyFile(credentialName),
                            knownHostsFile: activeSshDirectory.knownHostsFile(),
                        };
                    }

                    return resolvedFiles;
                },
            };
        }

        const actionResolver: ActionResolver = new ActionResolver({
            cacheRootDirectory: actionCacheDirectory,
            sshKeyResolver,
        });
        const workerHub: WorkerHub = new WorkerHub(entityManager);
        const workerTokenService: WorkerTokenService = new WorkerTokenService(liveConfiguration);
        const executors: TargetExecutors = TargetExecutors.builtIn({
            workerHub,
            localBaseDirectory: config.logDirectory ?? os.tmpdir(),
        });
        const processRunRecorder: ProcessRunRecorder = new ProcessRunRecorder(entityManager);
        const automationServer: AutomationServer<Release> = new AutomationServer(
            liveConfiguration,
            new ProcessRunner(
                processRunRecorder,
                config.logDirectory ?? path.resolve("yarddog-logs"),
                config.sshDirectory ?? undefined,
                executors,
            ),
        );

        let releaseConfiguration: ReleaseConfiguration;

        if (config.snapshotDirectory === null) {
            releaseConfiguration = await ReleaseConfiguration.temporary(liveConfiguration);
        }
        else {
            releaseConfiguration = new ReleaseConfiguration(config.snapshotDirectory, liveConfiguration);
        }

        const packageCatalog: PackageCatalog = new PackageCatalog(liveConfiguration);
        const targetReadiness: TargetReadiness = new ServerTargetReadiness(
            sshService,
            workerTokenService,
            workerHub,
        );
        const deploymentService: DeploymentService = new DeploymentService(
            liveConfiguration,
            entityManager,
            releaseConfiguration,
            automationServer.processRunner,
            targetReadiness,
            credentialService,
            credentialService,
            credentialStore,
            packageCatalog,
            actionResolver,
        );
        const releaseService: ReleaseService = new ReleaseService(
            liveConfiguration,
            releaseConfiguration,
            credentialService,
        );
        const worker: Worker = new Worker(
            entityManager,
            [
                new ConfigRepositoryChangeHandler(configRepositoryService),
                new DeploymentRunHandler(deploymentService),
            ],
        );

        const interruptedMessage: string = "The server stopped while this was going on.";
        const interruptedAt: Date = new Date();

        await entityManager.transactional(async (inner: EntityManager): Promise<void> => {
            await ProcessRun.failInterrupted(inner, interruptedMessage);
            await worker.failInterrupted(inner, interruptedMessage, interruptedAt);

            const activeLeases: WorkerStepLeaseRecord[] = await WorkerStepLeaseRecord.listActive(inner);

            for (const lease of activeLeases) {
                lease.complete({
                    status: "failed",
                    exitCode: null,
                    outputs: {},
                    summaryMarkdown: null,
                    errorMessage: interruptedMessage,
                    endedAt: interruptedAt,
                });
            }
        });

        let authService: AuthService | null = null;
        let localAuthentication: LocalAuthentication | null = null;
        let oidcAuthentication: OidcAuthentication | null = null;
        let apiKeyAuthentication: ApiKeyAuthentication | null = null;
        let roleService: RoleService | null = null;
        let permissions: Permissions | null = null;
        let ruleService: RuleService | null = null;

        if (config.isAuthEnabled) {
            permissions = new Permissions();
            authService = new AuthService(DeployServer.SESSION_DURATION_MINUTES);
            localAuthentication = new LocalAuthentication(authService);
            oidcAuthentication = new OidcAuthentication(authService);
            apiKeyAuthentication = new ApiKeyAuthentication("yd_");
            roleService = new RoleService(permissions);

            await DeployServer.startAuthIn(entityManager, config.startingRules);

            const subjects: LiveSubjectDirectory = new LiveSubjectDirectory(liveConfiguration);
            const generatedRoles: GeneratedRoles = new GeneratedRoles();
            const syncGeneratedRoles: () => Promise<void> = async () => entityManager.transactional(
                (inner: EntityManager) => generatedRoles.sync(inner, subjects),
            );

            await syncGeneratedRoles();
            liveConfiguration.onReloaded(syncGeneratedRoles);
            ruleService = new RuleService(subjects);
        }

        const result: DeployServer = new DeployServer({
            automationServer,
            liveConfiguration,
            packageCatalog,
            releaseService,
            deploymentService,
            releaseConfiguration,
            configRepositoryService,
            worker,
            workerHub,
            workerTokenService,
            actionResolver,
            temporaryActionCacheDirectory,
            publicUrl: config.publicUrl,
            sshService,
            credentialService,
            authService,
            localAuthentication,
            oidcAuthentication,
            apiKeyAuthentication,
            roleService,
            permissions,
            ruleService,
            database,
        });

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // fills in missing projectName and environmentName columns on pre-upgrade releases and deployments
    private static async backfillRecordedNames(
        entityManager: EntityManager,
        liveConfiguration: LiveConfiguration,
    ): Promise<void> {
        const missingReleases: ReleaseRecord[] = await ReleaseRecord.listMissingProjectNames(entityManager);
        const missingDeployments: DeploymentRecord[] = await DeploymentRecord.listMissingNames(entityManager);

        if (missingReleases.length > 0 || missingDeployments.length > 0) {
            const projectNames: Map<string, string> = new Map();
            const environmentNames: Map<string, string> = new Map();

            for (const project of liveConfiguration.projects.all()) {
                projectNames.set(project.id, project.name);
            }

            for (const brokenProject of liveConfiguration.broken.projects) {
                if (brokenProject.id !== null && !projectNames.has(brokenProject.id)) {
                    projectNames.set(brokenProject.id, brokenProject.name);
                }
            }

            for (const environment of liveConfiguration.environments.all()) {
                environmentNames.set(environment.id, environment.name);
            }

            for (const brokenEnvironment of liveConfiguration.broken.environments) {
                if (brokenEnvironment.id !== null && !environmentNames.has(brokenEnvironment.id)) {
                    environmentNames.set(brokenEnvironment.id, brokenEnvironment.name);
                }
            }

            const unresolvedSnapshotHashes: Set<string> = new Set();
            const stageEnvironmentNames: Map<string, string> = new Map();

            for (const releaseRecord of missingReleases) {
                if (!projectNames.has(releaseRecord.projectId) && releaseRecord.configHash !== "") {
                    unresolvedSnapshotHashes.add(releaseRecord.configHash);
                }
            }

            for (const deployment of missingDeployments) {
                const needsProject: boolean = deployment.projectName === ""
                    && !projectNames.has(deployment.projectId);
                const needsEnvironment: boolean = deployment.environmentName === ""
                    && !environmentNames.has(deployment.environmentId);

                if ((needsProject || needsEnvironment) && deployment.configHash !== "") {
                    unresolvedSnapshotHashes.add(deployment.configHash);
                }
            }

            for (const snapshotHash of unresolvedSnapshotHashes) {
                await DeployServer.collectNamesFromSnapshot(
                    entityManager,
                    snapshotHash,
                    projectNames,
                    environmentNames,
                    stageEnvironmentNames,
                );
            }

            for (const releaseRecord of missingReleases) {
                const resolvedProjectName: string | undefined = projectNames.get(releaseRecord.projectId);

                if (resolvedProjectName !== undefined) {
                    releaseRecord.projectName = resolvedProjectName;
                }
            }

            for (const deployment of missingDeployments) {
                if (deployment.projectName === "") {
                    const resolvedProjectName: string | undefined = projectNames.get(deployment.projectId);

                    if (resolvedProjectName !== undefined) {
                        deployment.projectName = resolvedProjectName;
                    }
                }

                if (deployment.environmentName === "") {
                    const resolvedEnvName: string | undefined = environmentNames.get(deployment.environmentId)
                        ?? stageEnvironmentNames.get(`${deployment.projectId}::${deployment.stage}`);

                    if (resolvedEnvName !== undefined) {
                        deployment.environmentName = resolvedEnvName;
                    }
                }
            }
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // reads *.project.json and *.environment.json blobs from a stored snapshot to recover historical entity names
    private static async collectNamesFromSnapshot(
        entityManager: EntityManager,
        snapshotHash: string,
        projectNames: Map<string, string>,
        environmentNames: Map<string, string>,
        stageEnvironmentNames: Map<string, string>,
    ): Promise<void> {
        const snapshot: ConfigSnapshotRecord | null = await ConfigSnapshotRecord.findByHash(
            entityManager,
            snapshotHash,
        );

        if (snapshot !== null) {
            for (const entry of snapshot.entries) {
                const isProjectFile: boolean = entry.path.endsWith(".project.json");
                const isEnvironmentFile: boolean = entry.path.endsWith(".environment.json");

                if (isProjectFile || isEnvironmentFile) {
                    const content: Buffer | null = await ConfigBlobRecord.contentOf(entityManager, entry.sha256);

                    if (content !== null) {
                        const header: SnapshotEntityHeaderJsonType | null = DeployServer.parseSnapshotHeader(content);

                        if (header !== null) {
                            if (isProjectFile) {
                                if (!projectNames.has(header.id)) {
                                    projectNames.set(header.id, header.name);
                                }

                                if (header.stages !== undefined) {
                                    for (const [stageName, envName] of Object.entries(header.stages)) {
                                        const trimmedEnv: string = envName.trim();
                                        const key: string = `${header.id}::${stageName.trim()}`;

                                        if (trimmedEnv !== "" && !stageEnvironmentNames.has(key)) {
                                            stageEnvironmentNames.set(key, trimmedEnv);
                                        }
                                    }
                                }
                            }
                            else if (!environmentNames.has(header.id)) {
                                environmentNames.set(header.id, header.name);
                            }
                        }
                    }
                }
            }
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    private static parseSnapshotHeader(content: Buffer): SnapshotEntityHeaderJsonType | null {
        let result: SnapshotEntityHeaderJsonType | null = null;

        try {
            const parsedJson: unknown = JSON.parse(content.toString("utf8"));
            const safeHeader: z.ZodSafeParseResult<SnapshotEntityHeaderJsonType> =
                SnapshotEntityHeaderJsonSchema.safeParse(parsedJson);

            if (safeHeader.success) {
                result = safeHeader.data;
            }
        }
        catch {
            result = null;
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // starts the permissions and the rules of a server in one transaction
    private static async startAuthIn(entityManager: EntityManager, startingRules: GrantRuleJsonType[]): Promise<void> {
        await entityManager.transactional(async (inner: EntityManager): Promise<void> => {
            await PermissionRecord.syncWith(inner, PERMISSION_DEFINITIONS);

            const isNew: boolean = await RoleService.startUp(inner);

            await RuleService.startUp(inner, isNew, startingRules);
        });
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the automation server the deployments run on
    public readonly automationServer: AutomationServer<Release>;
    // the configuration in use, which is replaced when a new one has been read and found valid
    public readonly liveConfiguration: LiveConfiguration;
    // what is known about the packages that the projects take from them, and their versions
    public readonly packageCatalog: PackageCatalog;
    // makes releases
    public readonly releaseService: ReleaseService;
    // turns a deployment into a request and runs it
    public readonly deploymentService: DeploymentService;
    // the files that releases run with, written from their snapshots
    public readonly releaseConfiguration: ReleaseConfiguration;
    // the config repositories that the configuration is read from, which administrators change
    public readonly configRepositoryService: ConfigRepositoryService;
    // does the work that requests leave behind
    public readonly worker: Worker;
    // coordinates outbound workdog agents, long-poll leases, heartbeats, and step outputs
    public readonly workerHub: WorkerHub;
    // manages wd_... worker tokens and aggregates worker fleet presence
    public readonly workerTokenService: WorkerTokenService;
    // resolves local, directory, npm, and git reusable action bundles
    public readonly actionResolver: ActionResolver;
    // optional configured external server URL (YARDDOG_PUBLIC_URL)
    public readonly publicUrl: string | null;
    // the keys that targets log in with and the machines that are trusted
    public readonly sshService: SshService | null;
    // the credentials that package repositories log in with
    public readonly credentialService: CredentialService | null;
    // logging in, null when the server has no authentication
    public readonly authService: AuthService | null;
    // logging in with an account of this server, null when the server has no authentication
    public readonly localAuthentication: LocalAuthentication | null;
    // logging in through an OIDC provider, null when the server has no authentication
    public readonly oidcAuthentication: OidcAuthentication | null;
    // acting with api keys, null when the server has no authentication
    public readonly apiKeyAuthentication: ApiKeyAuthentication | null;
    // the roles that users are put in and rules name, null when the server has no authentication
    public readonly roleService: RoleService | null;
    // what people may do, which turns who they are into an actor
    public readonly permissions: Permissions | null;
    // the rules that give roles what they may do
    public readonly ruleService: RuleService | null;
    // the entity manager of the database, which the pages fork once for each request to read the records with
    public readonly entityManager: EntityManager;
    // the database that holds the records, closed with the server
    private readonly database: Database;
    // temporary action cache directory removed on close when none was configured
    private readonly temporaryActionCacheDirectory: string | null;
    // reads git config repositories again when their interval has passed
    private pollTimer: NodeJS.Timeout | null = null;
    // reaps expired worker leases and stale presence snapshots
    private leaseReaperTimer: NodeJS.Timeout | null = null;

    // -----------------------------------------------------------------------------------------------------------------
    private constructor(parts: DeployServerParts) {
        this.automationServer = parts.automationServer;
        this.liveConfiguration = parts.liveConfiguration;
        this.packageCatalog = parts.packageCatalog;
        this.releaseService = parts.releaseService;
        this.deploymentService = parts.deploymentService;
        this.releaseConfiguration = parts.releaseConfiguration;
        this.configRepositoryService = parts.configRepositoryService;
        this.worker = parts.worker;
        this.workerHub = parts.workerHub;
        this.workerTokenService = parts.workerTokenService;
        this.actionResolver = parts.actionResolver;
        this.temporaryActionCacheDirectory = parts.temporaryActionCacheDirectory;
        this.publicUrl = parts.publicUrl;
        this.sshService = parts.sshService;
        this.credentialService = parts.credentialService;
        this.authService = parts.authService;
        this.localAuthentication = parts.localAuthentication;
        this.oidcAuthentication = parts.oidcAuthentication;
        this.apiKeyAuthentication = parts.apiKeyAuthentication;
        this.roleService = parts.roleService;
        this.permissions = parts.permissions;
        this.ruleService = parts.ruleService;
        this.database = parts.database;
        this.entityManager = parts.database.entityManager();
        this.worker.start();
        this.leaseReaperTimer = setInterval(() => {
            this.workerHub.reapExpiredLeasesAndPresence().catch((error: unknown) => {
                console.error(error instanceof Error ? error.message : String(error));
            });
        }, LEASE_REAPER_INTERVAL_MILLISECONDS);
        this.leaseReaperTimer.unref();
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the config repositories whose files the configuration in use was read from
    public get repositories(): ConfigRepositories {
        return this.liveConfiguration.repositories;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the package repositories that projects take their packages from
    public get packageRepositories(): PackageRepositoryRegistry {
        return this.liveConfiguration.packageRepositories;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the projects
    public get projects(): ProjectRegistry<Release> {
        return this.liveConfiguration.projects;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the environments, each with the targets in it
    public get environments(): EnvironmentRegistry {
        return this.liveConfiguration.environments;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the pipelines, which the projects name
    public get pipelines(): PipelineRegistry {
        return this.liveConfiguration.pipelines;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // which config repository a configuration file is in and where inside it; null when there is no file
    public originOf(file: string | null): ConfigSource | null {
        let result: ConfigSource | null = null;

        if (file !== null) {
            result = this.repositories.locate(file);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // resolves a project's display name from active configuration, broken definitions, or a stored historical name
    public projectNameOf(projectId: string, storedName: string = ""): string | null {
        let result: string | null = null;

        if (this.projects.has(projectId)) {
            result = this.projects.get(projectId).name;
        }
        else {
            const brokenProjectName: string | undefined = this.liveConfiguration.brokenProjectById(projectId)?.name;

            if (brokenProjectName !== undefined) {
                result = brokenProjectName;
            }
            else if (storedName !== "") {
                result = storedName;
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // resolves an environment's display name from active configuration, broken definitions, or a stored historical name
    public environmentNameOf(environmentId: string, storedName: string = ""): string | null {
        let result: string | null = null;

        if (this.environments.hasById(environmentId)) {
            result = this.environments.getById(environmentId).name;
        }
        else {
            const brokenEnvName: string | undefined =
                this.liveConfiguration.brokenEnvironmentById(environmentId)?.name;

            if (brokenEnvName !== undefined) {
                result = brokenEnvName;
            }
            else if (storedName !== "") {
                result = storedName;
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // starts reading the git config repositories again on their configured poll interval
    public startPollingConfigRepositories(intervalMilliseconds: number = 60000): void {
        if (this.pollTimer === null) {
            this.pollTimer = setInterval(() => {
                this.requestDueSyncs().catch((error: unknown) => {
                    console.error(error instanceof Error ? error.message : String(error));
                });
            }, intervalMilliseconds);
            this.pollTimer.unref();
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // asks for the git config repositories whose interval has passed to be read again
    public async requestDueSyncs(): Promise<number> {
        const result: number = await this.entityManager.transactional(
            (inner: EntityManager) => this.configRepositoryService.requestDueSyncs(inner, new Date()),
        );

        if (result > 0) {
            this.worker.wake();
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    public async close(): Promise<void> {
        if (this.pollTimer !== null) {
            clearInterval(this.pollTimer);
            this.pollTimer = null;
        }

        if (this.leaseReaperTimer !== null) {
            clearInterval(this.leaseReaperTimer);
            this.leaseReaperTimer = null;
        }

        const activeLeases: WorkerStepLeaseRecord[] = await this.entityManager.transactional(
            (inner: EntityManager) => WorkerStepLeaseRecord.listActive(inner),
        );

        for (const lease of activeLeases) {
            await this.workerHub.requestCancelForRun(lease.processRunId);
        }

        this.workerHub.closeAllWaiters();
        await this.worker.stop();
        await this.releaseConfiguration.close();

        if (this.temporaryActionCacheDirectory !== null) {
            await fs.rm(this.temporaryActionCacheDirectory, {
                recursive: true,
                force: true,
            });
        }

        await this.database.close();
    }
}

// =====================================================================================================================
// combines SshService host/key readiness for SSH targets with live WorkerHub online presence for worker targets
class ServerTargetReadiness implements TargetReadiness {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // SSH target readiness when the server has an SSH directory, otherwise null
    private readonly sshService: SshService | null;
    // worker token and fleet service checking WorkerTarget online status
    private readonly workerTokenService: WorkerTokenService;
    // hub tracking live workdog daemon heartbeats
    private readonly workerHub: WorkerHub;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(
        sshService: SshService | null,
        workerTokenService: WorkerTokenService,
        workerHub: WorkerHub,
    ) {
        this.sshService = sshService;
        this.workerTokenService = workerTokenService;
        this.workerHub = workerHub;
    }

    // -----------------------------------------------------------------------------------------------------------------
    public async problemOf(target: Target): Promise<string | null> {
        let result: string | null = this.workerTokenService.problemOfWorkerTarget(target, this.workerHub);

        if (result === null && this.sshService !== null) {
            result = await this.sshService.problemOf(target);
        }

        return result;
    }
}

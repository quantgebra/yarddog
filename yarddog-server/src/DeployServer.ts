import * as z from "zod";
import { AutomationServer } from "@quantgebra/yarddog-runtime/automation/AutomationServer.ts";
import type { EntityManager } from "@mikro-orm/core";
import { ConfigBlobRecord } from "@quantgebra/yarddog-runtime/deploy/ConfigBlobRecord.ts";
import { ConfigSnapshotRecord } from "@quantgebra/yarddog-runtime/deploy/ConfigSnapshotRecord.ts";
import { DeploymentRecord } from "@quantgebra/yarddog-runtime/deploy/DeploymentRecord.ts";
import { ReleaseRecord } from "@quantgebra/yarddog-runtime/deploy/ReleaseRecord.ts";
import type { GrantRuleJsonType } from "@quantgebra/yarddog-server/permissions/GrantRule.ts";
import { GitSupport } from "@quantgebra/yarddog-runtime/configuration/GitSupport.ts";
import { ConfigRepositorySync } from "@quantgebra/yarddog-runtime/configuration/ConfigRepositorySync.ts";
import { ConfigRepositoryService } from "@quantgebra/yarddog-server/configuration/ConfigRepositoryService.ts";
import {
    ConfigRepositoryChangeHandler,
} from "@quantgebra/yarddog-server/configuration/ConfigRepositoryChangeHandler.ts";
import { Worker } from "@quantgebra/yarddog-runtime/work/Worker.ts";
import { DeploymentRunHandler } from "@quantgebra/yarddog-runtime/deploy/DeploymentRunHandler.ts";
import { SshDirectory } from "@quantgebra/yarddog-runtime/ssh/SshDirectory.ts";
import { SshHosts } from "@quantgebra/yarddog-runtime/ssh/SshHosts.ts";
import { SshKeyStore } from "@quantgebra/yarddog-runtime/ssh/SshKeyStore.ts";
import { SshService } from "@quantgebra/yarddog-server/ssh/SshService.ts";
import { CredentialService } from "@quantgebra/yarddog-server/credentials/CredentialService.ts";
import { CredentialStore } from "@quantgebra/yarddog-runtime/credentials/CredentialStore.ts";
import { ApiKeyAuthentication } from "@quantgebra/barnowl-auth/apikey/ApiKeyAuthentication.js";
import { AuthService } from "@quantgebra/barnowl-auth/AuthService.js";
import { PERMISSION_DEFINITIONS } from "@quantgebra/yarddog-runtime/authorization/Permission.ts";
import { GeneratedRoles } from "@quantgebra/yarddog-server/permissions/GeneratedRoles.ts";
import { PermissionRecord } from "@quantgebra/yarddog-server/permissions/PermissionRecord.ts";
import { Permissions } from "@quantgebra/yarddog-server/permissions/Permissions.ts";
import { RuleService } from "@quantgebra/yarddog-server/permissions/RuleService.ts";
import { LiveSubjectDirectory } from "@quantgebra/yarddog-server/configuration/LiveSubjectDirectory.ts";
import { RoleService } from "@quantgebra/barnowl-rbac/RoleService.js";
import { LocalAuthentication } from "@quantgebra/barnowl-auth/local/LocalAuthentication.js";
import { OidcAuthentication } from "@quantgebra/barnowl-auth/oidc/OidcAuthentication.js";
import type { PackageRepositoryRegistry } from "@quantgebra/yarddog-config/deploy/config/PackageRepositoryRegistry.ts";
import { ReleaseConfiguration } from "@quantgebra/yarddog-runtime/deploy/ReleaseConfiguration.ts";
import { ReleaseService } from "@quantgebra/yarddog-runtime/deploy/ReleaseService.ts";
import { PackageCatalog } from "@quantgebra/yarddog-runtime/deploy/PackageCatalog.ts";
import { ConfigRepositoryRecord } from "@quantgebra/yarddog-runtime/configuration/ConfigRepositoryRecord.ts";
import { ConfigRepositories } from "@quantgebra/yarddog-config/deploy/config/ConfigRepositories.ts";
import type { ConfigSource } from "@quantgebra/yarddog-config/deploy/config/ConfigRepositories.ts";
import { Configuration } from "@quantgebra/yarddog-config/deploy/config/Configuration.ts";
import { LiveConfiguration } from "@quantgebra/yarddog-server/LiveConfiguration.ts";
import { Database } from "@quantgebra/yarddog-server/Database.ts";
import type { DeployServerConfig } from "@quantgebra/yarddog-server/DeployServerConfig.ts";
import { DeploymentService } from "@quantgebra/yarddog-runtime/deploy/DeploymentService.ts";
import { ProcessRun } from "@quantgebra/yarddog-runtime/automation/ProcessRun.ts";
import { ProcessRunRecorder } from "@quantgebra/yarddog-runtime/automation/ProcessRunRecorder.ts";
import { ProcessRunner } from "@quantgebra/yarddog-runtime/automation/ProcessRunner.ts";
import type { EnvironmentRegistry } from "@quantgebra/yarddog-config/deploy/config/EnvironmentRegistry.ts";
import type { PipelineRegistry } from "@quantgebra/yarddog-config/deploy/config/PipelineRegistry.ts";
import type { ProjectRegistry } from "@quantgebra/yarddog-config/deploy/config/ProjectRegistry.ts";
import type { Release } from "@quantgebra/yarddog-runtime/deploy/Release.ts";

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
// the deploy domain on top of an automation server: projects, packages and their package repositories,
// environments, and the service that deploys a release to an environment. It opens the records database and creates
// its automation server for the Release subject, and closing it closes the database.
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
    // reads the whole configuration, which fails with every problem found if it is not valid, then puts the runner, the
    // records and the deployment service on top of it
    private static async assemble(
        config: DeployServerConfig,
        database: Database,
    ): Promise<DeployServer> {
        const entityManager: EntityManager = database.entityManager();

        // the configuration starts as an empty one, and is read from the config repositories that the server has: a
        // configuration that is not valid does not stop the server, so that it can be put right on the page of config
        // repositories, and its problems are kept to be shown there
        const emptyConfiguration: Configuration<Release> = await Configuration.load<Release>(
            config.pluginsDirectory,
            new ConfigRepositories([]),
        );

        // CredentialStore
        let credentialStore: CredentialStore | null = null;
        if (config.credentialsDirectory !== null) {
            credentialStore = new CredentialStore(config.credentialsDirectory);
        }

        const liveConfiguration: LiveConfiguration = new LiveConfiguration(
            emptyConfiguration,
            config.pluginsDirectory,
            credentialStore,
        );

        // CredentialService
        let credentialService: CredentialService | null = null;
        if (credentialStore !== null) {
            credentialService = new CredentialService(credentialStore, liveConfiguration);
        }

        // Ssh
        let sshDirectory: SshDirectory | null = null;
        let sshKeys: SshKeyStore | null = null;
        let sshService: SshService | null = null;
        if (config.sshDirectory !== null) {
            sshDirectory = new SshDirectory(config.sshDirectory);
            sshKeys = new SshKeyStore(sshDirectory);
            sshService = new SshService(sshDirectory, sshKeys, new SshHosts(sshDirectory), liveConfiguration);
        }

        // GitSupport
        let gitSupport: GitSupport | null = null;
        if (config.gitDirectory !== null) {
            gitSupport = new GitSupport(config.gitDirectory, sshDirectory, sshKeys);
        }

        const configRepositorySync: ConfigRepositorySync = new ConfigRepositorySync(liveConfiguration, gitSupport);
        const configRepositoryService: ConfigRepositoryService = new ConfigRepositoryService(
            configRepositorySync,
            gitSupport,
            sshService,
        );

        // a server that has no config repositories yet starts with those of the list, in the startup's transaction
        const repositories: ConfigRepositoryRecord[] = await entityManager.transactional(
            async (inner: EntityManager): Promise<ConfigRepositoryRecord[]> => {
                await configRepositorySync.importFrom(inner, config.configRepositories);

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

        // ProcessRunRecorder & AutomationServer
        const processRunRecorder: ProcessRunRecorder = new ProcessRunRecorder(entityManager);
        const automationServer: AutomationServer<Release> =
            new AutomationServer(
                liveConfiguration,
                new ProcessRunner(
                    processRunRecorder,
                    config.logDirectory ?? undefined,
                    config.sshDirectory ?? undefined,
                ),
            );

        // ReleaseConfiguration
        let releaseConfiguration: ReleaseConfiguration;
        if (config.snapshotDirectory === null) {
            releaseConfiguration = await ReleaseConfiguration.temporary(liveConfiguration);
        }
        else {
            releaseConfiguration = new ReleaseConfiguration(config.snapshotDirectory, liveConfiguration);
        }

        // PackageCatalog
        const packageCatalog: PackageCatalog = new PackageCatalog(liveConfiguration);

        // DeploymentService
        const deploymentService: DeploymentService =
            new DeploymentService(
                liveConfiguration,
                entityManager,
                releaseConfiguration,
                automationServer.processRunner,
                sshService,
                credentialService,
                credentialService,
                credentialStore,
                packageCatalog,
            );

        // ReleaseService
        const releaseService: ReleaseService = new ReleaseService(
            liveConfiguration,
            releaseConfiguration,
            credentialService,
        );

        // Worker
        const worker: Worker = new Worker(
            entityManager,
            [
                new ConfigRepositoryChangeHandler(configRepositoryService),
                new DeploymentRunHandler(deploymentService),
            ],
        );

        // what was going on when the server last stopped is not going on now, and fails: the runs, and the work items
        // with what they were doing, such as their deployments. A work item that was waiting still waits, so a
        // deployment that waited for its turn is carried out when its turn comes.
        const interruptedMessage: string = "The server stopped while this was going on.";

        await entityManager.transactional(async (inner: EntityManager): Promise<void> => {
            await ProcessRun.failInterrupted(inner, interruptedMessage);
            await worker.failInterrupted(inner, interruptedMessage, new Date());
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

            // the permissions and the rules are started in one transaction: a new server keeps the rules that it
            // starts with
            await DeployServer.startAuthIn(entityManager, config.startingRules);

            // the roles for what the configuration holds are made now, and again each time that it is replaced
            const subjects: LiveSubjectDirectory = new LiveSubjectDirectory(liveConfiguration);
            const generatedRoles: GeneratedRoles = new GeneratedRoles();
            const syncGeneratedRoles: () => Promise<void> = async () => entityManager.transactional(
                (inner: EntityManager) => generatedRoles.sync(inner, subjects),
            );

            // the startup and each reload of the configuration are entry points, each with a transaction of its own
            await syncGeneratedRoles();
            liveConfiguration.onReloaded(syncGeneratedRoles);
            ruleService = new RuleService(subjects);
        }

        return new DeployServer({
            automationServer,
            liveConfiguration,
            packageCatalog,
            releaseService,
            deploymentService,
            releaseConfiguration,
            configRepositoryService,
            worker,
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
    }

    // -----------------------------------------------------------------------------------------------------------------
    // fills in missing projectName and environmentName columns on pre-upgrade releases and deployments from loaded or
    // broken definitions and stored config snapshot blobs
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
    // starts the permissions and the rules of a server in one transaction, its entry point at startup: a new server
    // keeps the rules that it starts with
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
    // does the work that requests leave behind, such as the changes to the config repositories; started with the
    // server and stopped when it closes
    public readonly worker: Worker;
    // the keys that targets log in with and the machines that are trusted, null when the server has no ssh directory,
    // as in tests
    public readonly sshService: SshService | null;
    // the credentials that package repositories log in with, null when the server has no folder to keep them in
    public readonly credentialService: CredentialService | null;
    // logging in, null when the server has no authentication, as in tests
    public readonly authService: AuthService | null;
    // logging in with an account of this server, null when the server has no authentication
    public readonly localAuthentication: LocalAuthentication | null;
    // logging in through an OIDC provider, null when the server has no authentication
    public readonly oidcAuthentication: OidcAuthentication | null;
    // acting with api keys, null when the server has no authentication
    public readonly apiKeyAuthentication: ApiKeyAuthentication | null;
    // the roles that users are put in and rules name, null when the server has no authentication
    public readonly roleService: RoleService | null;
    // what people may do, which turns who they are into an actor; null when the server has no authentication
    public readonly permissions: Permissions | null;
    // the rules that give roles what they may do, which administrators change; null when the server has no
    // authentication
    public readonly ruleService: RuleService | null;
    // the database that holds the records, closed with the server
    private readonly database: Database;
    // the entity manager of the database, which the pages fork once for each request to read the records with
    public readonly entityManager: EntityManager;
    // reads git config repositories again when their interval has passed, null while it is not started
    private pollTimer: NodeJS.Timeout | null = null;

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
    // starts reading the git config repositories again on the interval that each is set to (those set to 0 only when an
    // administrator asks), checking which are due once in the interval, which is a minute unless a test asks for less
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
    // asks for the git config repositories whose interval has passed to be read again, which the worker then does: a
    // tick of the timer is an entry point, with a transaction of its own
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

        await this.worker.stop();

        await this.releaseConfiguration.close();
        await this.database.close();
    }
}

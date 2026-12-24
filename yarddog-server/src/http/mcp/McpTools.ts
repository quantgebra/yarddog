import type { EntityManager } from "@mikro-orm/core";
import * as z from "zod";
import { StepExecution } from "@quantgebra/yarddog-runtime/automation/StepExecution.ts";
import type { StepExecutionJsonType } from "@quantgebra/yarddog-runtime/automation/StepExecution.ts";
import { StepLogWriter } from "@quantgebra/yarddog-runtime/automation/StepLogWriter.ts";
import type { StepLogTail } from "@quantgebra/yarddog-runtime/automation/StepLogWriter.ts";
import type { Actor } from "@quantgebra/yarddog-runtime/authorization/Actor.ts";
import { DeployError } from "@quantgebra/yarddog-runtime/deploy/DeployError.ts";
import type { DeploymentFilter } from "@quantgebra/yarddog-runtime/deploy/DeploymentRecord.ts";
import type { DeploymentParameters } from "@quantgebra/yarddog-runtime/deploy/DeploymentService.ts";
import type { ReleaseParameters } from "@quantgebra/yarddog-runtime/deploy/ReleaseService.ts";
import type { DeployServer } from "@quantgebra/yarddog-server/DeployServer.ts";
import type {
    AuthenticatedConfigSyncAttempt,
    ConfigRepositoriesResource,
} from "@quantgebra/yarddog-server/http/ConfigRepositoriesResource.ts";
import type {
    DeploymentListResponse,
    DeploymentResponse,
    DeploymentsResource,
} from "@quantgebra/yarddog-server/http/DeploymentsResource.ts";
import type { EnvironmentsResource } from "@quantgebra/yarddog-server/http/EnvironmentsResource.ts";
import type {
    PackageRepositoriesResource,
    PackageVersionsOutcome,
} from "@quantgebra/yarddog-server/http/PackageRepositoriesResource.ts";
import type { PipelinesResource } from "@quantgebra/yarddog-server/http/PipelinesResource.ts";
import type { ProcessesResource } from "@quantgebra/yarddog-server/http/ProcessesResource.ts";
import type {
    ProcessRunResponse,
    ProcessRunsResource,
    StepOutputPaths,
} from "@quantgebra/yarddog-server/http/ProcessRunsResource.ts";
import type { ProjectResponse, ProjectsResource } from "@quantgebra/yarddog-server/http/ProjectsResource.ts";
import type {
    ReleaseListResponse,
    ReleaseResponse,
    ReleasesResource,
} from "@quantgebra/yarddog-server/http/ReleasesResource.ts";
import type { TargetsResource } from "@quantgebra/yarddog-server/http/TargetsResource.ts";

// =====================================================================================================================
// one property inside a tool's JSON Schema input specification
export type McpSchemaProperty = {
    type: "string" | "integer" | "boolean" | "object";
    description: string;
    enum?: readonly string[];
    minimum?: number;
    maximum?: number;
    additionalProperties?: {
        type: "string";
    };
};

// =====================================================================================================================
// the JSON Schema object describing the arguments accepted by an MCP tool
export type McpToolInputSchema = {
    type: "object";
    properties: Record<string, McpSchemaProperty>;
    required?: readonly string[];
    additionalProperties: false;
};

// =====================================================================================================================
// behavioral hints advertised to MCP clients for each tool
export type McpToolAnnotations = {
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
};

// =====================================================================================================================
// an MCP tool definition returned by tools/list
export type McpToolDefinition = {
    name: string;
    description: string;
    inputSchema: McpToolInputSchema;
    annotations: McpToolAnnotations;
};

// =====================================================================================================================
// a text block inside an MCP tool call result
export type McpTextContent = {
    type: "text";
    text: string;
};

// =====================================================================================================================
// the result returned by tools/call for a known tool
export type McpToolCallResult = {
    content: McpTextContent[];
    isError?: boolean;
};

// =====================================================================================================================
// the API resource collaborators whose domain queries and formatting MCP tools share with the REST endpoints
export type McpResources = {
    configRepositoriesResource: ConfigRepositoriesResource;
    targetsResource: TargetsResource;
    packageRepositoriesResource: PackageRepositoriesResource;
    environmentsResource: EnvironmentsResource;
    pipelinesResource: PipelinesResource;
    processesResource: ProcessesResource;
    projectsResource: ProjectsResource;
    releasesResource: ReleasesResource;
    deploymentsResource: DeploymentsResource;
    processRunsResource: ProcessRunsResource;
};

// =====================================================================================================================
// default number of records returned by list_releases and list_deployments when limit is omitted
const DEFAULT_LIST_LIMIT_COUNT: number = 20;

// =====================================================================================================================
// maximum trailing bytes returned per stream by get_step_output so large step logs stay bounded in memory
const MAXIMUM_STEP_OUTPUT_TAIL_BYTES: number = 200_000;

// =====================================================================================================================
// shared annotations for read-only inspection tools vs. state-changing release/deployment tools
const READ_ONLY_ANNOTATIONS: McpToolAnnotations = {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
};

const WRITE_ANNOTATIONS: McpToolAnnotations = {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
};

// =====================================================================================================================
// zod schemas validating incoming MCP tool arguments
const EmptyArgumentsSchema = z.strictObject({});

const GetProjectArgumentsSchema = z.strictObject({
    projectId: z.string().trim().min(1).optional(),
    name: z.string().trim().min(1).optional(),
});
type GetProjectArguments = z.infer<typeof GetProjectArgumentsSchema>;

const ListPackageVersionsArgumentsSchema = z.strictObject({
    repositoryId: z.string().trim().min(1),
    packageName: z.string().trim().min(1),
});
type ListPackageVersionsArguments = z.infer<typeof ListPackageVersionsArgumentsSchema>;

const ListLimitSchema = z.number().int().min(1).max(200);

const ListReleasesArgumentsSchema = z.strictObject({
    projectId: z.string().trim().min(1).optional(),
    limit: ListLimitSchema.optional(),
});
type ListReleasesArguments = z.infer<typeof ListReleasesArgumentsSchema>;

const GetReleaseArgumentsSchema = z.strictObject({
    releaseId: z.string().trim().min(1),
});
type GetReleaseArguments = z.infer<typeof GetReleaseArgumentsSchema>;

const RunStatusSchema = z.enum(["queued", "running", "success", "failure"]);

const ListDeploymentsArgumentsSchema = z.strictObject({
    projectId: z.string().trim().min(1).optional(),
    environmentId: z.string().trim().min(1).optional(),
    status: RunStatusSchema.optional(),
    limit: ListLimitSchema.optional(),
});
type ListDeploymentsArguments = z.infer<typeof ListDeploymentsArgumentsSchema>;

const GetDeploymentArgumentsSchema = z.strictObject({
    deploymentId: z.string().trim().min(1),
});
type GetDeploymentArguments = z.infer<typeof GetDeploymentArgumentsSchema>;

const GetProcessRunArgumentsSchema = z.strictObject({
    runId: z.string().trim().min(1),
});
type GetProcessRunArguments = z.infer<typeof GetProcessRunArgumentsSchema>;

const OutputStreamSchema = z.enum(["stdout", "stderr", "execution"]);

const GetStepOutputArgumentsSchema = z.strictObject({
    runId: z.string().trim().min(1),
    stepId: z.string().trim().min(1),
    stream: OutputStreamSchema.optional(),
});
type GetStepOutputArguments = z.infer<typeof GetStepOutputArgumentsSchema>;

const PackageVersionsMapSchema = z.record(z.string().trim().min(1), z.string().trim().min(1));

const CreateReleaseArgumentsSchema = z.strictObject({
    projectId: z.string().trim().min(1).optional(),
    project: z.string().trim().min(1).optional(),
    version: z.string().optional(),
    packageVersions: PackageVersionsMapSchema,
    packageDigests: PackageVersionsMapSchema.optional(),
    note: z.string().optional(),
});
type CreateReleaseArguments = z.infer<typeof CreateReleaseArgumentsSchema>;

const DeployReleaseArgumentsSchema = z.strictObject({
    releaseId: z.string().trim().min(1),
    environmentId: z.string().trim().min(1).optional(),
    environment: z.string().trim().min(1).optional(),
    note: z.string().optional(),
    isOutOfOrderAllowed: z.boolean().optional(),
    shouldUseCurrentConfig: z.boolean().optional(),
});
type DeployReleaseArguments = z.infer<typeof DeployReleaseArgumentsSchema>;

const SyncConfigRepositoryArgumentsSchema = z.strictObject({
    repository: z.string().trim().min(1),
    shouldWait: z.boolean().optional(),
});
type SyncConfigRepositoryArguments = z.infer<typeof SyncConfigRepositoryArgumentsSchema>;

// =====================================================================================================================
// the tools exposed over YardDog's MCP endpoint: read tools for inspecting configuration, package versions, releases,
// deployments, process runs, and masked step logs, plus write tools for creating releases and queueing deployments
// under the caller's RBAC permissions
export class McpTools {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // the catalog of every MCP tool advertised by tools/list
    private static readonly DEFINITIONS: readonly McpToolDefinition[] = [
        {
            name: "list_projects",
            description:
                "List every configured YardDog project with its packages, processes, pipeline stages, and mapped "
                + "environments.",
            inputSchema: {
                type: "object",
                properties: {},
                additionalProperties: false,
            },
            annotations: READ_ONLY_ANNOTATIONS,
        },
        {
            name: "get_project",
            description: "Inspect a single configured project by its UUID (projectId) or its name.",
            inputSchema: {
                type: "object",
                properties: {
                    projectId: {
                        type: "string",
                        description: "Immutable UUID of the project.",
                    },
                    name: {
                        type: "string",
                        description: "Human-readable name of the project when projectId is not known.",
                    },
                },
                additionalProperties: false,
            },
            annotations: READ_ONLY_ANNOTATIONS,
        },
        {
            name: "list_environments",
            description: "List every configured deployment environment and its member targets (variables stay hidden).",
            inputSchema: {
                type: "object",
                properties: {},
                additionalProperties: false,
            },
            annotations: READ_ONLY_ANNOTATIONS,
        },
        {
            name: "list_targets",
            description:
                "List every configured target with its type, workDirectory, tags, and origin (SSH host/user stay "
                + "hidden).",
            inputSchema: {
                type: "object",
                properties: {},
                additionalProperties: false,
            },
            annotations: READ_ONLY_ANNOTATIONS,
        },
        {
            name: "list_pipelines",
            description: "List every promotion pipeline and its stage dependency DAG.",
            inputSchema: {
                type: "object",
                properties: {},
                additionalProperties: false,
            },
            annotations: READ_ONLY_ANNOTATIONS,
        },
        {
            name: "list_processes",
            description: "List every automation/deployment process, its ordered step target filters, and projects.",
            inputSchema: {
                type: "object",
                properties: {},
                additionalProperties: false,
            },
            annotations: READ_ONLY_ANNOTATIONS,
        },
        {
            name: "list_package_repositories",
            description: "List every configured package repository and the packages projects draw from each.",
            inputSchema: {
                type: "object",
                properties: {},
                additionalProperties: false,
            },
            annotations: READ_ONLY_ANNOTATIONS,
        },
        {
            name: "list_package_versions",
            description: "Query a package repository for all available versions and the latest version of a package.",
            inputSchema: {
                type: "object",
                properties: {
                    repositoryId: {
                        type: "string",
                        description: "UUID of the package repository.",
                    },
                    packageName: {
                        type: "string",
                        description: "Exact package or OCI repository name (for example quantgebra/packrat).",
                    },
                },
                required: ["repositoryId", "packageName"],
                additionalProperties: false,
            },
            annotations: READ_ONLY_ANNOTATIONS,
        },
        {
            name: "list_releases",
            description: "List recent releases (newest first), optionally filtered to one project.",
            inputSchema: {
                type: "object",
                properties: {
                    projectId: {
                        type: "string",
                        description: "Optional project UUID filter.",
                    },
                    limit: {
                        type: "integer",
                        description: "Maximum number of releases to return (1 to 200, default 20).",
                        minimum: 1,
                        maximum: 200,
                    },
                },
                additionalProperties: false,
            },
            annotations: READ_ONLY_ANNOTATIONS,
        },
        {
            name: "get_release",
            description:
                "Inspect one release, including package versions, pinned snapshot files, whether project config "
                + "files changed since the release was created, and its deployments.",
            inputSchema: {
                type: "object",
                properties: {
                    releaseId: {
                        type: "string",
                        description: "UUID of the release.",
                    },
                },
                required: ["releaseId"],
                additionalProperties: false,
            },
            annotations: READ_ONLY_ANNOTATIONS,
        },
        {
            name: "list_deployments",
            description:
                "List recent deployments (newest first), optionally filtered by projectId, environmentId, and status.",
            inputSchema: {
                type: "object",
                properties: {
                    projectId: {
                        type: "string",
                        description: "Optional project UUID filter.",
                    },
                    environmentId: {
                        type: "string",
                        description: "Optional environment UUID filter.",
                    },
                    status: {
                        type: "string",
                        description: "Optional run status filter.",
                        enum: ["queued", "running", "success", "failure"],
                    },
                    limit: {
                        type: "integer",
                        description: "Maximum number of deployments to return (1 to 200, default 20).",
                        minimum: 1,
                        maximum: 200,
                    },
                },
                additionalProperties: false,
            },
            annotations: READ_ONLY_ANNOTATIONS,
        },
        {
            name: "get_deployment",
            description:
                "Inspect one deployment, including its status, stage, release packages, snapshot metadata, error "
                + "message, and processRunId.",
            inputSchema: {
                type: "object",
                properties: {
                    deploymentId: {
                        type: "string",
                        description: "UUID of the deployment.",
                    },
                },
                required: ["deploymentId"],
                additionalProperties: false,
            },
            annotations: READ_ONLY_ANNOTATIONS,
        },
        {
            name: "get_process_run",
            description:
                "Inspect a process run and all of its ordered per-target step runs (use processRunId from a "
                + "deployment).",
            inputSchema: {
                type: "object",
                properties: {
                    runId: {
                        type: "string",
                        description: "ID of the process run.",
                    },
                },
                required: ["runId"],
                additionalProperties: false,
            },
            annotations: READ_ONLY_ANNOTATIONS,
        },
        {
            name: "get_step_output",
            description:
                "Read the secret-masked command, environment variables, uploaded files, stdout, and/or stderr log "
                + "output for one step of a process run.",
            inputSchema: {
                type: "object",
                properties: {
                    runId: {
                        type: "string",
                        description: "ID of the process run.",
                    },
                    stepId: {
                        type: "string",
                        description: "ID of the step run inside the process run.",
                    },
                    stream: {
                        type: "string",
                        description:
                            "Optional selector (stdout, stderr, or execution); omit to retrieve stdout, stderr, and "
                            + "recorded command/environment execution details together.",
                        enum: ["stdout", "stderr", "execution"],
                    },
                },
                required: ["runId", "stepId"],
                additionalProperties: false,
            },
            annotations: READ_ONLY_ANNOTATIONS,
        },
        {
            name: "create_release",
            description:
                "Create a new release for a project (requires deploy permission on the project). Pins package "
                + "versions (and optional sha256 OCI digests, resolved automatically when omitted) and snapshots "
                + "the project's process and step files.",
            inputSchema: {
                type: "object",
                properties: {
                    projectId: {
                        type: "string",
                        description: "UUID of the project (provide projectId or project).",
                    },
                    project: {
                        type: "string",
                        description: "Exact name or UUID of the project when projectId is not provided.",
                    },
                    version: {
                        type: "string",
                        description: "Optional release version label; defaults to the primary package's version.",
                    },
                    packageVersions: {
                        type: "object",
                        description:
                            "Map of every project package alias to its exact version tag (or tag@sha256:<digest>).",
                        additionalProperties: {
                            type: "string",
                        },
                    },
                    packageDigests: {
                        type: "object",
                        description:
                            "Optional map of package alias to immutable sha256:<64 hex> content digest.",
                        additionalProperties: {
                            type: "string",
                        },
                    },
                    note: {
                        type: "string",
                        description: "Optional release note.",
                    },
                },
                required: ["packageVersions"],
                additionalProperties: false,
            },
            annotations: WRITE_ANNOTATIONS,
        },
        {
            name: "deploy_release",
            description:
                "Queue a deployment of a release to an environment (requires deploy on the project and deploy-to on "
                + "the environment). Returns immediately while the worker runs the deployment asynchronously.",
            inputSchema: {
                type: "object",
                properties: {
                    releaseId: {
                        type: "string",
                        description: "UUID of the release to deploy.",
                    },
                    environmentId: {
                        type: "string",
                        description: "UUID of the target environment (provide environmentId or environment).",
                    },
                    environment: {
                        type: "string",
                        description:
                            "Target environment name, pipeline stage name, or UUID when environmentId is not provided.",
                    },
                    note: {
                        type: "string",
                        description:
                            "Deployment note; required when isOutOfOrderAllowed or shouldUseCurrentConfig is true.",
                    },
                    isOutOfOrderAllowed: {
                        type: "boolean",
                        description: "Set true (with a note) to bypass pipeline stage gating.",
                    },
                    shouldUseCurrentConfig: {
                        type: "boolean",
                        description:
                            "Set true (with a note) to snapshot and run the project's current config files instead "
                            + "of the release's pinned snapshot.",
                    },
                },
                required: ["releaseId"],
                additionalProperties: false,
            },
            annotations: WRITE_ANNOTATIONS,
        },
        {
            name: "list_config_repositories",
            description:
                "List every configured config repository (directory or git) with its active commit and sync status.",
            inputSchema: {
                type: "object",
                properties: {},
                additionalProperties: false,
            },
            annotations: READ_ONLY_ANNOTATIONS,
        },
        {
            name: "sync_config_repository",
            description:
                "Trigger a coalesced reload (git fetch or directory re-read) of a config repository by name or UUID "
                + "(requires sync-config on the config repository).",
            inputSchema: {
                type: "object",
                properties: {
                    repository: {
                        type: "string",
                        description: "Name or UUID of the config repository to reload.",
                    },
                    shouldWait: {
                        type: "boolean",
                        description:
                            "Wait for the reload to finish and report validation problems if any (defaults to true).",
                    },
                },
                required: ["repository"],
                additionalProperties: false,
            },
            annotations: WRITE_ANNOTATIONS,
        },
    ];

    // -----------------------------------------------------------------------------------------------------------------
    // formats a structured value as a successful JSON text tool result
    private static jsonResult(value: unknown): McpToolCallResult {
        return {
            content: [
                {
                    type: "text",
                    text: JSON.stringify(value, null, 2),
                },
            ],
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // formats plain text (such as step logs) as a successful text tool result
    private static textResult(text: string): McpToolCallResult {
        return {
            content: [
                {
                    type: "text",
                    text,
                },
            ],
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // formats a domain, permission, or argument failure as an actionable MCP tool error result
    private static errorResult(message: string): McpToolCallResult {
        return {
            isError: true,
            content: [
                {
                    type: "text",
                    text: message,
                },
            ],
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // reads a bounded tail of a step output file from disk, returning empty text when the step produced no file yet
    private static async readOptionalFile(filePath: string): Promise<string> {
        let result: string = "";

        try {
            const tail: StepLogTail = await StepLogWriter.readTail(filePath, MAXIMUM_STEP_OUTPUT_TAIL_BYTES);

            if (tail.isTruncated) {
                result = `(showing last ${MAXIMUM_STEP_OUTPUT_TAIL_BYTES} of ${tail.totalBytes} bytes)\n${tail.text}`;
            }
            else {
                result = tail.text;
            }
        }
        catch (error) {
            const code: string | undefined = (error as NodeJS.ErrnoException).code;

            if (code !== "ENOENT") {
                throw error;
            }
        }

        return result;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the deploy server whose worker is woken when a deployment is queued
    private readonly deployServer: DeployServer;
    // the HTTP resource collaborators providing shared queries and response shapes
    private readonly resources: McpResources;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(deployServer: DeployServer, resources: McpResources) {
        this.deployServer = deployServer;
        this.resources = resources;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // every tool definition advertised by tools/list
    public definitions(): McpToolDefinition[] {
        return [...McpTools.DEFINITIONS];
    }

    // -----------------------------------------------------------------------------------------------------------------
    // executes a named tool on the request's entity manager as the authenticated actor; returns null when toolName is
    // not a registered tool
    public async callTool(
        requestEntityManager: EntityManager,
        actor: Actor | null,
        toolName: string,
        rawArguments: unknown,
    ): Promise<McpToolCallResult | null> {
        let result: McpToolCallResult | null = null;
        const normalizedArguments: unknown = rawArguments ?? {};

        try {
            if (toolName === "list_projects") {
                EmptyArgumentsSchema.parse(normalizedArguments);
                result = McpTools.jsonResult(this.resources.projectsResource.listProjects());
            }
            else if (toolName === "get_project") {
                result = this.getProject(GetProjectArgumentsSchema.parse(normalizedArguments));
            }
            else if (toolName === "list_environments") {
                EmptyArgumentsSchema.parse(normalizedArguments);
                result = McpTools.jsonResult(this.resources.environmentsResource.listEnvironments());
            }
            else if (toolName === "list_targets") {
                EmptyArgumentsSchema.parse(normalizedArguments);
                result = McpTools.jsonResult(this.resources.targetsResource.listTargets());
            }
            else if (toolName === "list_pipelines") {
                EmptyArgumentsSchema.parse(normalizedArguments);
                result = McpTools.jsonResult(this.resources.pipelinesResource.listPipelines());
            }
            else if (toolName === "list_processes") {
                EmptyArgumentsSchema.parse(normalizedArguments);
                result = McpTools.jsonResult(this.resources.processesResource.listProcesses());
            }
            else if (toolName === "list_package_repositories") {
                EmptyArgumentsSchema.parse(normalizedArguments);
                result = McpTools.jsonResult(this.resources.packageRepositoriesResource.listRepositories());
            }
            else if (toolName === "list_package_versions") {
                result = await this.listPackageVersions(
                    ListPackageVersionsArgumentsSchema.parse(normalizedArguments),
                );
            }
            else if (toolName === "list_releases") {
                result = await this.listReleases(
                    requestEntityManager,
                    ListReleasesArgumentsSchema.parse(normalizedArguments),
                );
            }
            else if (toolName === "get_release") {
                result = await this.getRelease(
                    requestEntityManager,
                    GetReleaseArgumentsSchema.parse(normalizedArguments),
                );
            }
            else if (toolName === "list_deployments") {
                result = await this.listDeployments(
                    requestEntityManager,
                    ListDeploymentsArgumentsSchema.parse(normalizedArguments),
                );
            }
            else if (toolName === "get_deployment") {
                result = await this.getDeployment(
                    requestEntityManager,
                    GetDeploymentArgumentsSchema.parse(normalizedArguments),
                );
            }
            else if (toolName === "get_process_run") {
                result = await this.getProcessRun(
                    requestEntityManager,
                    GetProcessRunArgumentsSchema.parse(normalizedArguments),
                );
            }
            else if (toolName === "get_step_output") {
                result = await this.getStepOutput(
                    requestEntityManager,
                    GetStepOutputArgumentsSchema.parse(normalizedArguments),
                );
            }
            else if (toolName === "create_release") {
                result = await this.createRelease(
                    requestEntityManager,
                    actor,
                    CreateReleaseArgumentsSchema.parse(normalizedArguments),
                );
            }
            else if (toolName === "deploy_release") {
                result = await this.deployRelease(
                    requestEntityManager,
                    actor,
                    DeployReleaseArgumentsSchema.parse(normalizedArguments),
                );
            }
            else if (toolName === "list_config_repositories") {
                EmptyArgumentsSchema.parse(normalizedArguments);
                result = McpTools.jsonResult(
                    await this.resources.configRepositoriesResource.listDetailedRepositories(requestEntityManager),
                );
            }
            else if (toolName === "sync_config_repository") {
                result = await this.syncConfigRepository(
                    requestEntityManager,
                    actor,
                    SyncConfigRepositoryArgumentsSchema.parse(normalizedArguments),
                );
            }
        }
        catch (error) {
            result = this.translateError(error);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // finds one project by projectId or by human-readable name
    private getProject(args: GetProjectArguments): McpToolCallResult {
        let result: McpToolCallResult;

        if (args.projectId !== undefined) {
            const project: ProjectResponse | null = this.resources.projectsResource.findProjectById(args.projectId);

            if (project !== null) {
                result = McpTools.jsonResult(project);
            }
            else {
                result = McpTools.errorResult(`No project found with id "${args.projectId}".`);
            }
        }
        else if (args.name !== undefined) {
            const allProjects: ProjectResponse[] = this.resources.projectsResource.listProjects().projects;
            const matchingProject: ProjectResponse | undefined = allProjects.find(
                (project) => project.name === args.name,
            );

            if (matchingProject !== undefined) {
                result = McpTools.jsonResult(matchingProject);
            }
            else {
                result = McpTools.errorResult(`No project found with name "${args.name}".`);
            }
        }
        else {
            result = McpTools.errorResult("Provide either projectId or name.");
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // lists the available versions and latest tag of a configured package
    private async listPackageVersions(args: ListPackageVersionsArguments): Promise<McpToolCallResult> {
        let result: McpToolCallResult;
        const outcome: PackageVersionsOutcome = await this.resources.packageRepositoriesResource.findPackageVersions(
            args.repositoryId,
            args.packageName,
        );

        if (outcome.kind === "ok") {
            result = McpTools.jsonResult(outcome.body);
        }
        else if (outcome.kind === "unavailable") {
            result = McpTools.errorResult(`Package versions unavailable: ${outcome.message}`);
        }
        else {
            result = McpTools.errorResult(
                `Package "${args.packageName}" was not found in package repository "${args.repositoryId}".`,
            );
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // lists recent releases in one request transaction
    private async listReleases(
        requestEntityManager: EntityManager,
        args: ListReleasesArguments,
    ): Promise<McpToolCallResult> {
        const limit: number = args.limit ?? DEFAULT_LIST_LIMIT_COUNT;
        const body: ReleaseListResponse = await requestEntityManager.transactional(
            (entityManager: EntityManager) => this.resources.releasesResource.listReleases(
                entityManager,
                args.projectId,
                limit,
            ),
        );

        return McpTools.jsonResult(body);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // shows one release in one request transaction
    private async getRelease(
        requestEntityManager: EntityManager,
        args: GetReleaseArguments,
    ): Promise<McpToolCallResult> {
        let result: McpToolCallResult;
        const release: ReleaseResponse | null = await requestEntityManager.transactional(
            (entityManager: EntityManager) => this.resources.releasesResource.findRelease(
                entityManager,
                args.releaseId,
            ),
        );

        if (release !== null) {
            result = McpTools.jsonResult(release);
        }
        else {
            result = McpTools.errorResult(`No release found with id "${args.releaseId}".`);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // lists recent deployments in one request transaction
    private async listDeployments(
        requestEntityManager: EntityManager,
        args: ListDeploymentsArguments,
    ): Promise<McpToolCallResult> {
        const filter: DeploymentFilter = {
            projectId: args.projectId,
            environmentId: args.environmentId,
            status: args.status,
            limit: args.limit ?? DEFAULT_LIST_LIMIT_COUNT,
        };
        const body: DeploymentListResponse = await requestEntityManager.transactional(
            (entityManager: EntityManager) => this.resources.deploymentsResource.listDeployments(entityManager, filter),
        );

        return McpTools.jsonResult(body);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // shows one deployment in one request transaction
    private async getDeployment(
        requestEntityManager: EntityManager,
        args: GetDeploymentArguments,
    ): Promise<McpToolCallResult> {
        let result: McpToolCallResult;
        const deployment: DeploymentResponse | null = await requestEntityManager.transactional(
            (entityManager: EntityManager) => this.resources.deploymentsResource.findDeployment(
                entityManager,
                args.deploymentId,
            ),
        );

        if (deployment !== null) {
            result = McpTools.jsonResult(deployment);
        }
        else {
            result = McpTools.errorResult(`No deployment found with id "${args.deploymentId}".`);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // shows one process run and its per-target step runs in one request transaction
    private async getProcessRun(
        requestEntityManager: EntityManager,
        args: GetProcessRunArguments,
    ): Promise<McpToolCallResult> {
        let result: McpToolCallResult;
        const run: ProcessRunResponse | null = await requestEntityManager.transactional(
            (entityManager: EntityManager) => this.resources.processRunsResource.findRun(entityManager, args.runId),
        );

        if (run !== null) {
            result = McpTools.jsonResult(run);
        }
        else {
            result = McpTools.errorResult(`No process run found with id "${args.runId}".`);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // looks up the step's log file paths in one transaction, then reads disk files outside the transaction
    private async getStepOutput(
        requestEntityManager: EntityManager,
        args: GetStepOutputArguments,
    ): Promise<McpToolCallResult> {
        let result: McpToolCallResult;
        const outputPaths: StepOutputPaths | null = await requestEntityManager.transactional(
            (entityManager: EntityManager) => this.resources.processRunsResource.findStepOutputPaths(
                entityManager,
                args.runId,
                args.stepId,
            ),
        );

        if (outputPaths !== null) {
            if (args.stream === "stdout") {
                result = McpTools.textResult(await McpTools.readOptionalFile(outputPaths.stdoutPath));
            }
            else if (args.stream === "stderr") {
                result = McpTools.textResult(await McpTools.readOptionalFile(outputPaths.stderrPath));
            }
            else if (args.stream === "execution") {
                const execution: StepExecutionJsonType | null = await StepExecution.read(outputPaths.stdoutPath);
                result = McpTools.jsonResult({
                    runId: args.runId,
                    stepId: args.stepId,
                    execution,
                });
            }
            else {
                const [stdoutText, stderrText, execution]: [string, string, StepExecutionJsonType | null] =
                    await Promise.all([
                        McpTools.readOptionalFile(outputPaths.stdoutPath),
                        McpTools.readOptionalFile(outputPaths.stderrPath),
                        StepExecution.read(outputPaths.stdoutPath),
                    ]);
                result = McpTools.jsonResult({
                    runId: args.runId,
                    stepId: args.stepId,
                    execution,
                    stdout: stdoutText,
                    stderr: stderrText,
                });
            }
        }
        else {
            result = McpTools.errorResult(`No step "${args.stepId}" found in process run "${args.runId}".`);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // creates a release in one request transaction as the authenticated actor (resolving missing digests outside it)
    private async createRelease(
        requestEntityManager: EntityManager,
        actor: Actor | null,
        args: CreateReleaseArguments,
    ): Promise<McpToolCallResult> {
        if (actor === null) {
            throw new DeployError("forbidden", "Authenticate with an API key to create a release.");
        }

        const rawParameters: ReleaseParameters = {
            projectId: args.projectId,
            project: args.project,
            version: args.version,
            packageVersions: args.packageVersions,
            packageDigests: args.packageDigests,
            note: args.note,
        };
        const resolvedParameters: ReleaseParameters = await this.deployServer.releaseService.resolveMissingDigests(
            actor,
            rawParameters,
        );
        const createdRelease: ReleaseResponse = await requestEntityManager.transactional(
            (entityManager: EntityManager) => this.resources.releasesResource.createRelease(
                entityManager,
                actor,
                resolvedParameters,
            ),
        );

        return McpTools.jsonResult(createdRelease);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // queues a deployment in one request transaction, then wakes the background worker once committed
    private async deployRelease(
        requestEntityManager: EntityManager,
        actor: Actor | null,
        args: DeployReleaseArguments,
    ): Promise<McpToolCallResult> {
        if (actor === null) {
            throw new DeployError("forbidden", "Authenticate with an API key to deploy a release.");
        }

        const environmentRef: string = (args.environmentId ?? args.environment ?? "").trim();

        if (environmentRef === "") {
            throw new DeployError("invalid_request", "Provide environmentId or environment.");
        }

        const parameters: DeploymentParameters = {
            releaseId: args.releaseId,
            environmentId: environmentRef,
            actor,
            source: "mcp",
            note: args.note,
            isOutOfOrderAllowed: args.isOutOfOrderAllowed,
            shouldUseCurrentConfig: args.shouldUseCurrentConfig,
        };
        const deployment: DeploymentResponse = await requestEntityManager.transactional(
            (entityManager: EntityManager) => this.resources.deploymentsResource.requestDeployment(
                entityManager,
                parameters,
            ),
        );

        this.deployServer.worker.wake();

        return McpTools.jsonResult(deployment);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // queues a coalesced reload of a config repository and optionally waits for completion
    private async syncConfigRepository(
        requestEntityManager: EntityManager,
        actor: Actor | null,
        args: SyncConfigRepositoryArguments,
    ): Promise<McpToolCallResult> {
        let result: McpToolCallResult;

        if (actor === null) {
            throw new DeployError("forbidden", "Authenticate with an API key to sync a config repository.");
        }

        const shouldWait: boolean = args.shouldWait ?? true;
        const attempt: AuthenticatedConfigSyncAttempt = await this.resources.configRepositoriesResource.triggerSync(
            requestEntityManager,
            actor,
            args.repository,
            shouldWait,
        );

        if (attempt.kind === "ok") {
            if (attempt.outcome.kind === "failed") {
                const detailSuffix: string = attempt.outcome.body.problems.length > 0
                    ? `\n${attempt.outcome.body.problems.join("\n")}`
                    : "";

                result = McpTools.errorResult(
                    `invalid_configuration: ${attempt.outcome.body.message}${detailSuffix}`,
                );
            }
            else {
                result = McpTools.jsonResult(attempt.outcome.body);
            }
        }
        else {
            result = McpTools.errorResult(`${attempt.kind}: ${attempt.message}`);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // turns Zod argument errors and domain refusals into readable tool error results, rethrowing unexpected faults
    private translateError(error: unknown): McpToolCallResult {
        let result: McpToolCallResult;

        if (error instanceof z.ZodError) {
            const messages: string[] = error.issues.map((issue) => {
                const fieldPath: string = issue.path.join(".");
                const prefix: string = fieldPath === "" ? "" : `${fieldPath}: `;

                return `${prefix}${issue.message}`;
            });
            result = McpTools.errorResult(`Invalid tool arguments: ${messages.join("; ")}`);
        }
        else if (error instanceof DeployError) {
            const suffix: string = error.relatedId === null ? "" : ` (releaseId: ${error.relatedId})`;
            result = McpTools.errorResult(`${error.reason}: ${error.message}${suffix}`);
        }
        else if (error instanceof Error && error.message.startsWith("Unknown environment id")) {
            result = McpTools.errorResult(`not_found: ${error.message}`);
        }
        else {
            throw error;
        }

        return result;
    }
}

import type * as express from "express";
import type { ConfigSource } from "@quantgebra/yarddog-config/loading/ConfigRepositories.ts";
import { ApiResource } from "./ApiResource.js";
import type { EntityReadmeResponse } from "./ApiResource.js";
import type { Project } from "@quantgebra/yarddog-config/projects/Project.ts";
import type { Release } from "@quantgebra/yarddog-runtime/deploy/Release.ts";

// =====================================================================================================================
// a reference to an environment as the api shows it inside a pipeline: its id and its name, and nothing about its
// targets or its variables
type EnvironmentReferenceResponse = {
    id: string;
    name: string;
};

// =====================================================================================================================
// a stage of the pipeline of a project: its name, the names of the stages that a release goes through directly before
// it (none for a stage where a release starts), and the environment that the project has for it
type PipelineStageResponse = {
    name: string;
    after: string[];
    environment: EnvironmentReferenceResponse;
};

// =====================================================================================================================
// the pipeline of a project as the api shows it: which one, and its stages, each after the ones it follows
type ProjectPipelineResponse = {
    id: string;
    name: string;
    stages: PipelineStageResponse[];
};

// =====================================================================================================================
// a reference to a package repository as the api shows it: its id, which never changes, and its name. Where the
// package repository is, and which environment variables hold its credentials, are not part of it.
type PackageRepositoryReferenceResponse = {
    id: string;
    name: string;
};

// =====================================================================================================================
// a package of a project as the api shows it: the logical name that the project and its steps use for it, its name,
// and a reference to its package repository
type ProjectPackageResponse = {
    alias: string;
    name: string;
    packageRepository: PackageRepositoryReferenceResponse;
};

// =====================================================================================================================
// a process of a project as the api shows it: the role it has in the project, such as deploy, and which process it is
type ProjectProcessResponse = {
    role: string;
    id: string;
    name: string;
};

// =====================================================================================================================
// what the api says about one project: what it is, what it deploys, the processes that it uses, each for a role, and
// its pipeline, whose stages tell the environments it can be deployed to and the order of them
export type ProjectResponse = {
    id: string;
    name: string;
    packages: ProjectPackageResponse[];
    processes: ProjectProcessResponse[];
    pipeline: ProjectPipelineResponse;
    origin: ConfigSource | null;
    readme: EntityReadmeResponse | null;
};

// =====================================================================================================================
// the response to a request for the list of projects, an object around the list so that more can be added beside it
export type ProjectListResponse = {
    projects: ProjectResponse[];
};

// =====================================================================================================================
// the projects under /api/projects, which tell what can be deployed: GET / lists every project in the order of their
// folders, and GET /{id} shows one, or answers 404 for an id that no project has
export class ProjectsResource extends ApiResource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // where the resource is mounted
    public readonly path: string = "/api/projects";

    // -----------------------------------------------------------------------------------------------------------------
    protected routes(router: express.Router): void {
        router.get("/", (request: express.Request, response: express.Response) => this.list(request, response));
        router.get("/:projectId", (request: express.Request, response: express.Response) => {
            this.show(request, response);
        });
    }

    // -----------------------------------------------------------------------------------------------------------------
    // every project in the configuration, in folder order
    public listProjects(): ProjectListResponse {
        return {
            projects: this.deployServer.projects.all().map((project) => this.describeProject(project)),
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // one project by its id; null when no project has that id
    public findProjectById(projectId: string): ProjectResponse | null {
        let result: ProjectResponse | null = null;

        if (this.deployServer.projects.has(projectId)) {
            result = this.describeProject(this.deployServer.projects.get(projectId));
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /: every project, in the order of their folders
    private list(_request: express.Request, response: express.Response): void {
        response.json(this.listProjects());
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the fields of a project that the api shows
    private describeProject(project: Project<Release>): ProjectResponse {
        return {
            id: project.id,
            name: project.name,
            origin: this.deployServer.originOf(this.deployServer.projects.sources.fileOf(project.id)),
            readme: this.readmeResponseOf(project.readme),
            packages: [...project.packages.entries()].map(([alias, projectPackage]) => ({
                alias,
                name: projectPackage.name,
                packageRepository: {
                    id: projectPackage.packageRepository.id,
                    name: projectPackage.packageRepository.name,
                },
            })),
            processes: [...project.processes.entries()].map(([role, process]) => ({
                role,
                id: process.id,
                name: process.name,
            })),
            pipeline: {
                id: project.pipeline.id,
                name: project.pipeline.name,
                stages: project.pipeline.stages.map((stage) => ({
                    name: stage.name,
                    after: [...stage.after],
                    environment: {
                        id: project.environmentOf(stage.name).id,
                        name: project.environmentOf(stage.name).name,
                    },
                })),
            },
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /{projectId}: one project, or 404 for an id that no project has
    private show(request: express.Request, response: express.Response): void {
        const projectId: string = String(request.params.projectId);
        const body: ProjectResponse | null = this.findProjectById(projectId);

        if (body !== null) {
            response.json(body);
        }
        else {
            ApiResource.notFound(response);
        }
    }
}

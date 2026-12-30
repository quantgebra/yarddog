import type * as express from "express";
import type { ConfigSource } from "@quantgebra/yarddog-config/loading/ConfigRepositories.ts";
import { ApiResource } from "./ApiResource.js";
import type { EntityReadmeResponse } from "./ApiResource.js";
import type { Pipeline } from "@quantgebra/yarddog-config/pipelines/Pipeline.ts";

// =====================================================================================================================
// a stage of a pipeline as the api shows it: its name and the names of the stages that a release goes through directly
// before it (none for a stage where a release starts). Which environment a stage is belongs to the project.
type PipelineStageResponse = {
    name: string;
    after: string[];
};

// =====================================================================================================================
// what the api says about one pipeline: which one, and its stages, each after the ones it follows
export type PipelineResponse = {
    id: string;
    name: string;
    stages: PipelineStageResponse[];
    origin: ConfigSource | null;
    readme: EntityReadmeResponse | null;
};

// =====================================================================================================================
// the response to a request for the list of pipelines, an object around the list so that more can be added beside it
export type PipelineListResponse = {
    pipelines: PipelineResponse[];
};

// =====================================================================================================================
// the pipelines under /api/pipelines, which tell the path that releases take: GET / lists every pipeline sorted by
// name, and GET /{id} shows one, or answers 404 for an id that no pipeline has
export class PipelinesResource extends ApiResource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // where the resource is mounted
    public readonly path: string = "/api/pipelines";

    // -----------------------------------------------------------------------------------------------------------------
    protected routes(router: express.Router): void {
        router.get("/", (request: express.Request, response: express.Response) => this.list(request, response));
        router.get("/:pipelineId", (request: express.Request, response: express.Response) => {
            this.show(request, response);
        });
    }

    // -----------------------------------------------------------------------------------------------------------------
    // every pipeline in the configuration, sorted by name
    public listPipelines(): PipelineListResponse {
        return {
            pipelines: this.deployServer.pipelines.all().map((pipeline) => this.describePipeline(pipeline)),
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /: every pipeline, sorted by name
    private list(_request: express.Request, response: express.Response): void {
        response.json(this.listPipelines());
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the fields of a pipeline that the api shows
    private describePipeline(pipeline: Pipeline): PipelineResponse {
        return {
            id: pipeline.id,
            name: pipeline.name,
            origin: this.deployServer.originOf(this.deployServer.pipelines.sources.fileOf(pipeline.id)),
            readme: this.readmeResponseOf(pipeline.readme),
            stages: pipeline.stages.map((stage) => ({
                name: stage.name,
                after: [...stage.after],
            })),
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /{pipelineId}: one pipeline, or 404 for an id that no pipeline has
    private show(request: express.Request, response: express.Response): void {
        const pipelineId: string = String(request.params.pipelineId);

        if (this.deployServer.pipelines.hasById(pipelineId)) {
            const body: PipelineResponse = this.describePipeline(this.deployServer.pipelines.getById(pipelineId));

            response.json(body);
        }
        else {
            ApiResource.notFound(response);
        }
    }
}

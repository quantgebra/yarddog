import { ConfigSources } from "@quantgebra/yarddog-config/utils/ConfigSources.ts";
import * as checkIdentitiesModule from "@quantgebra/yarddog-config/utils/checkIdentities.ts";
import type { IdentifiedEntry } from "@quantgebra/yarddog-config/utils/checkIdentities.ts";
import { ConfigError } from "@quantgebra/yarddog-config/ConfigError.ts";
import { Pipeline } from "@quantgebra/yarddog-config/deploy/config/Pipeline.ts";

// =====================================================================================================================
// the pipelines, held in name order and looked up by name or by id
export class PipelineRegistry {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // reads the given pipeline files into a registry. A failure names the file, and no two pipelines may share an id or
    // a name.
    public static async read(files: string[]): Promise<PipelineRegistry> {
        const pipelines: Pipeline[] = [];
        const entries: IdentifiedEntry[] = [];

        for (const file of files) {
            const pipeline: Pipeline = await Pipeline.read(file);

            entries.push({
                id: pipeline.id,
                name: pipeline.name,
                source: file,
            });
            pipelines.push(pipeline);
        }

        checkIdentitiesModule.checkIdentities("Pipeline", entries);

        return new PipelineRegistry(pipelines, new ConfigSources(entries));
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // every pipeline, sorted by name
    private readonly pipelines: Pipeline[];
    // the files that the things were read from
    public readonly sources: ConfigSources;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(pipelines: Pipeline[], sources: ConfigSources = new ConfigSources()) {
        this.pipelines = [...pipelines].sort((a, b) => a.name.localeCompare(b.name));
        this.sources = sources;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // every pipeline, sorted by name
    public all(): Pipeline[] {
        return [...this.pipelines];
    }

    // -----------------------------------------------------------------------------------------------------------------
    public hasByName(pipelineName: string): boolean {
        return this.pipelines.some((pipeline) => pipeline.name === pipelineName);
    }

    // -----------------------------------------------------------------------------------------------------------------
    public hasById(pipelineId: string): boolean {
        return this.pipelines.some((pipeline) => pipeline.id === pipelineId);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the pipeline with the given name, which is how a project refers to its pipeline; a name that no pipeline has
    // fails, listing the pipelines there are
    public getByName(pipelineName: string): Pipeline {
        const result: Pipeline | undefined = this.pipelines.find((item) => item.name === pipelineName);

        if (result === undefined) {
            throw new ConfigError(
                "missing",
                `Unknown pipeline "${pipelineName}". Known pipelines: ${this.describeNames()}.`,
            );
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the pipeline with the given id; an id that no pipeline has fails, listing the pipelines there are
    public getById(pipelineId: string): Pipeline {
        const result: Pipeline | undefined = this.pipelines.find((item) => item.id === pipelineId);

        if (result === undefined) {
            throw new ConfigError(
                "missing",
                `Unknown pipeline id "${pipelineId}". Known pipelines: ${this.describeAll()}.`,
            );
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the names of the pipelines, for error messages about a name
    public describeNames(): string {
        return this.pipelines.map((pipeline) => pipeline.name).join(", ") || "none";
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the pipelines as name (id), for error messages about an id
    public describeAll(): string {
        return this.pipelines.map((pipeline) => `${pipeline.name} (${pipeline.id})`).join(", ") || "none";
    }
}

import * as checkIdentitiesModule from "@quantgebra/workdog-config/utils/check-identities.js";
import type {
    IdentifiedEntry,
    IdentifiedItem,
    IdentityPartition,
} from "@quantgebra/workdog-config/utils/check-identities.js";
import { ConfigError } from "@quantgebra/workdog-config/utils/config-error.js";
import { ConfigSources } from "@quantgebra/workdog-config/loading/config-sources.js";
import * as inspectBrokenFileModule from "@quantgebra/workdog-config/utils/inspect-broken-file.js";
import type { BrokenFileSummary } from "@quantgebra/workdog-config/utils/inspect-broken-file.js";
import { Pipeline } from "./Pipeline.js";

// =====================================================================================================================
// a pipeline file that failed validation or conflicted with another, kept so the UI can show it as disabled
export type BrokenPipeline = {
    id: string | null;
    name: string;
    file: string;
    stageCount: number;
    problem: string;
};

// =====================================================================================================================
// the valid pipelines alongside any broken pipeline definitions and their error messages
export type PipelineRegistryReading = {
    registry: PipelineRegistry;
    broken: BrokenPipeline[];
    problems: string[];
};

// =====================================================================================================================
// the pipelines, held in name order and looked up by name or by id
export class PipelineRegistry {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // reads the given pipeline files into a registry. A failure names the file, and no two pipelines may share an id or
    // a name.
    public static async read(
        files: string[],
        rootOf: (file: string) => string | null = () => null,
    ): Promise<PipelineRegistry> {
        const pipelines: Pipeline[] = [];
        const entries: IdentifiedEntry[] = [];

        for (const file of files) {
            const pipeline: Pipeline = await Pipeline.read(file, rootOf(file));

            entries.push({
                id: pipeline.id,
                name: pipeline.name,
                source: file,
            });
            pipelines.push(pipeline);
        }

        checkIdentitiesModule.checkIdentities("Pipeline", entries);

        const result: PipelineRegistry = new PipelineRegistry(pipelines, new ConfigSources(entries));

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // reads every valid pipeline file and isolates broken or colliding pipeline files
    public static async readAvailable(
        files: string[],
        rootOf: (file: string) => string | null = () => null,
    ): Promise<PipelineRegistryReading> {
        const candidates: IdentifiedItem<Pipeline>[] = [];
        const broken: BrokenPipeline[] = [];
        const problems: string[] = [];

        for (const file of files) {
            try {
                const pipeline: Pipeline = await Pipeline.read(file, rootOf(file));

                candidates.push({
                    item: pipeline,
                    entry: {
                        id: pipeline.id,
                        name: pipeline.name,
                        source: file,
                    },
                });
            }
            catch (error) {
                const rawProblem: string = error instanceof Error ? error.message : String(error);
                const summary: BrokenFileSummary = await inspectBrokenFileModule.inspectBrokenFile(file, "pipeline");

                problems.push(`pipelines: ${rawProblem}`);
                broken.push({
                    id: summary.id,
                    name: summary.name,
                    file,
                    stageCount: summary.stageCount,
                    problem: inspectBrokenFileModule.describeEntityProblem(file, error),
                });
            }
        }

        const partition: IdentityPartition<Pipeline> = checkIdentitiesModule.partitionIdentities(
            "Pipeline",
            candidates,
        );

        for (const conflictProblem of partition.problems) {
            problems.push(`pipelines: ${conflictProblem}`);
        }

        for (const conflict of partition.conflicts) {
            broken.push({
                id: conflict.item.id,
                name: conflict.item.name,
                file: conflict.entry.source,
                stageCount: conflict.item.stages.length,
                problem: conflict.problem,
            });
        }

        broken.sort((left, right) => left.name.localeCompare(right.name));

        const registry: PipelineRegistry = new PipelineRegistry(
            partition.valid.map((validItem) => validItem.item),
            new ConfigSources(partition.valid.map((validItem) => validItem.entry)),
        );
        const result: PipelineRegistryReading = {
            registry,
            broken,
            problems,
        };

        return result;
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

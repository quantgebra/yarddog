import * as z from "zod";
import * as entityReadmeModule from "@quantgebra/workdog-config/loading/entity-readme.js";
import { OptionalReadmePathJsonSchema } from "@quantgebra/workdog-config/loading/entity-readme.js";
import type { EntityReadme } from "@quantgebra/workdog-config/loading/entity-readme.js";
import { ConfigError } from "@quantgebra/workdog-config/utils/config-error.js";
import * as readJsonFileModule from "@quantgebra/workdog-config/utils/read-json-file.js";

// =====================================================================================================================
// one stage of a pipeline as written in a pipeline file: the name of the stage, and the names of the stages that a
// release has to go through before this one
const PipelineStageJsonSchema = z.strictObject({
    stage: z.string().trim().min(1),
    after: z.array(z.string().trim().min(1)).default([]),
});

// =====================================================================================================================
// a pipeline file: its id, its name, and the stages that a release is promoted through, each with the stages that come
// before it. The stages and the order between them form a directed acyclic graph. A stage is not an environment: each
// project says which of its environments is which stage.
export const PipelineJsonSchema = z.strictObject({
    id: z.uuid(),
    name: z.string().trim().min(1),
    readme: OptionalReadmePathJsonSchema,
    stages: z.array(PipelineStageJsonSchema).min(1),
});

export type PipelineJsonType = z.infer<typeof PipelineJsonSchema>;

// =====================================================================================================================
// a stage of a pipeline, with the stages that come directly before it. A stage with none before it is where a release
// starts.
export class PipelineStage {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the name of the stage, unique within its pipeline
    public readonly name: string;
    // the names of the stages that come directly before it
    public readonly after: readonly string[];

    // -----------------------------------------------------------------------------------------------------------------
    constructor(name: string, after: readonly string[]) {
        this.name = name;
        this.after = after;
    }
}

// =====================================================================================================================
// the path that releases of a project take through its stages: a directed acyclic graph, so a release can be promoted
// from one stage to several, and a stage can come after several. A stage can be deployed to when it is a first stage,
// or when a release has gone through at least one path from a first stage up to the one before it, with a successful
// deployment in every stage on the way.
export class Pipeline {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // reads a pipeline file
    public static async read(filePath: string, repositoryRootDirectory: string | null = null): Promise<Pipeline> {
        const pipelineJson: PipelineJsonType = await readJsonFileModule.readJsonFile(filePath, PipelineJsonSchema);
        const readme: EntityReadme | null = await entityReadmeModule.resolveEntityReadme(
            filePath,
            "pipeline",
            pipelineJson.readme,
            repositoryRootDirectory,
        );
        let stages: PipelineStage[];

        try {
            stages = Pipeline.orderStages(pipelineJson);
        }
        catch (error) {
            const reason: string = error instanceof Error ? error.message : String(error);

            throw new ConfigError("invalid", `${filePath}: ${reason}`);
        }

        const result: Pipeline = new Pipeline(pipelineJson.id, pipelineJson.name, filePath, stages, readme);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the stages of a pipeline file in an order in which each comes after the ones it follows, the order of the file
    // wherever that is possible. A stage is in the pipeline once, comes after stages that are in the pipeline, and not
    // after itself; stages that come after each other in a circle are an error naming them.
    private static orderStages(pipelineJson: PipelineJsonType): PipelineStage[] {
        const result: PipelineStage[] = [];
        const placed: Set<string> = new Set();
        const names: Set<string> = new Set();
        let remainingStages: PipelineJsonType["stages"] = pipelineJson.stages;

        for (const entry of remainingStages) {
            if (names.has(entry.stage)) {
                throw new ConfigError(
                    "conflict",
                    `Pipeline "${pipelineJson.name}" has the stage "${entry.stage}" twice.`,
                );
            }

            names.add(entry.stage);
        }

        for (const entry of remainingStages) {
            for (const earlier of entry.after) {
                if (!names.has(earlier)) {
                    throw new ConfigError(
                        "invalid",
                        `Pipeline "${pipelineJson.name}": the stage "${entry.stage}" comes after `
                        + `"${earlier}", which is not in the pipeline.`,
                    );
                }

                if (earlier === entry.stage) {
                    throw new ConfigError(
                        "conflict",
                        `Pipeline "${pipelineJson.name}": the stage "${entry.stage}" comes after itself.`,
                    );
                }
            }
        }

        while (remainingStages.length > 0) {
            const readyStages: PipelineJsonType["stages"] =
                remainingStages.filter((entry) => entry.after.every((earlier) => placed.has(earlier)));

            if (readyStages.length === 0) {
                throw new ConfigError(
                    "conflict",
                    `Pipeline "${pipelineJson.name}" has stages that come after each other in a circle: `
                    + `${remainingStages.map((entry) => entry.stage).join(", ")}.`,
                );
            }

            for (const entry of readyStages) {
                result.push(new PipelineStage(entry.stage, entry.after));
                placed.add(entry.stage);
            }

            remainingStages = remainingStages.filter((entry) => !placed.has(entry.stage));
        }

        return result;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // identifier that never changes, so renaming the pipeline does not lose its history
    public readonly id: string;
    // human-readable name, unique among pipelines, which projects use to refer to it
    public readonly name: string;
    // absolute path of the pipeline file the pipeline was read from
    public readonly path: string;
    // the stages, each after the ones it follows
    public readonly stages: readonly PipelineStage[];
    // optional attached Markdown documentation read from <stem>.pipeline.md or an explicit "readme" path
    public readonly readme: EntityReadme | null;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(
        id: string,
        name: string,
        path: string,
        stages: readonly PipelineStage[],
        readme: EntityReadme | null = null,
    ) {
        this.id = id;
        this.name = name;
        this.path = path;
        this.stages = stages;
        this.readme = readme;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the names of the stages, each after the ones it follows
    public stageNames(): string[] {
        return this.stages.map((stage) => stage.name);
    }

    // -----------------------------------------------------------------------------------------------------------------
    public hasStage(stageName: string): boolean {
        return this.stages.some((stage) => stage.name === stageName);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the stage with the given name
    public stageOf(stageName: string): PipelineStage {
        const result: PipelineStage | undefined = this.stages.find((item) => item.name === stageName);

        if (result === undefined) {
            throw new ConfigError("missing", `The stage "${stageName}" is not in the pipeline "${this.name}".`);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // whether a release can be deployed to the stage, given the names of the stages that it was deployed to
    // successfully: it is a first stage, or at least one of the stages directly before it ends a path of successful
    // deployments that starts in a first stage
    public isDeployable(stageName: string, succeededStageNames: ReadonlySet<string>): boolean {
        const stage: PipelineStage = this.stageOf(stageName);
        const knownAnswers: Map<string, boolean> = new Map();
        let result: boolean = stage.after.length === 0;

        for (const earlier of stage.after) {
            if (this.hasSuccessfulPathTo(this.stageOf(earlier), succeededStageNames, knownAnswers)) {
                result = true;
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // whether a release has a path of successful deployments from a first stage up to and including this one, given the
    // stages that it was deployed to successfully
    private hasSuccessfulPathTo(
        stage: PipelineStage,
        succeededStageNames: ReadonlySet<string>,
        knownAnswers: Map<string, boolean>,
    ): boolean {
        let result: boolean | undefined = knownAnswers.get(stage.name);

        if (result === undefined) {
            const isSuccessful: boolean = succeededStageNames.has(stage.name);
            const isFirst: boolean = stage.after.length === 0;
            let isPathBefore: boolean = isFirst;

            for (const earlier of stage.after) {
                if (this.hasSuccessfulPathTo(this.stageOf(earlier), succeededStageNames, knownAnswers)) {
                    isPathBefore = true;
                }
            }

            result = isSuccessful && isPathBefore;
            knownAnswers.set(stage.name, result);
        }

        return result;
    }
}

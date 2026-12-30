import type * as express from "express";
import type { ConfigSource } from "@quantgebra/yarddog-config/loading/ConfigRepositories.ts";
import { PageResource } from "../ui/PageResource.js";
import type { EntityReadmeView } from "../ui/PageResource.js";
import type { Pipeline, PipelineStage } from "@quantgebra/yarddog-config/pipelines/Pipeline.ts";

// =====================================================================================================================
// geometry constants for the server-rendered svg pipeline dag
const NODE_WIDTH: number = 224;
const NODE_HEIGHT: number = 66;
const COLUMN_GAP: number = 84;
const ROW_GAP: number = 24;
const PADDING_X: number = 18;
const PADDING_Y: number = 18;

// =====================================================================================================================
// one stage node positioned inside the pipeline svg graph
type GraphNodeView = {
    name: string;
    label: string;
    subtitle: string;
    fullSubtitle: string;
    isFirst: boolean;
    after: string;
    tone: string;
    x: number;
    y: number;
    width: number;
    height: number;
};

// =====================================================================================================================
// one directed bezier edge between a prerequisite stage and the stage that follows it
type GraphEdgeView = {
    path: string;
    arrowPoints: string;
    tone: string;
};

// =====================================================================================================================
// a pipeline as the page shows it, including its computed svg dag nodes and connector edges
type PipelineView = {
    id: string | null;
    name: string;
    isBroken: boolean;
    problem: string | null;
    stageCount: number;
    isBranching: boolean;
    origin: ConfigSource | null;
    readme: EntityReadmeView | null;
    svgWidth: number;
    svgHeight: number;
    nodes: GraphNodeView[];
    edges: GraphEdgeView[];
};

// =====================================================================================================================
// internal layout record for a stage while its column and row are computed
type PlacedStage = {
    stage: PipelineStage;
    column: number;
    row: number;
    x: number;
    y: number;
    tone: string;
};

// =====================================================================================================================
// the pipelines under /pipelines, which tell the stages that a release goes through; each project says which of its
// environments is each stage
export class PipelinesPage extends PageResource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // truncates a label inside an svg box so long names stay tidy, while keeping the full text in a tooltip
    private static clipText(text: string, maxLength: number): string {
        let result: string = text;

        if (text.length > maxLength) {
            result = `${text.slice(0, maxLength - 1)}…`;
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // picks a visual tone for a stage based on its role in the pipeline (blue/green lanes, terminal gate, etc.)
    private static toneOf(stageName: string, isTerminal: boolean): string {
        let result: string = "default";
        const lowerStageName: string = stageName.toLowerCase();

        if (isTerminal) {
            result = "terminal";
        }
        else if (lowerStageName.includes("blue")) {
            result = "blue";
        }
        else if (lowerStageName.includes("green")) {
            result = "green";
        }
        else if (lowerStageName.includes("canary")) {
            result = "canary";
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // builds a smooth cubic bezier path and arrowhead connecting two placed stage boxes
    private static buildEdge(source: PlacedStage, target: PlacedStage): GraphEdgeView {
        const startX: number = source.x + NODE_WIDTH;
        const startY: number = source.y + NODE_HEIGHT / 2;
        const tipX: number = target.x;
        const endX: number = tipX - 6;
        const endY: number = target.y + NODE_HEIGHT / 2;
        const columnSpan: number = target.column - source.column;
        let path: string;

        if (startY === endY && columnSpan === 1) {
            path = `M ${startX} ${startY} L ${endX} ${endY}`;
        }
        else if (startY === endY && columnSpan > 1) {
            const arcY: number = Math.max(8, source.y - 14);
            const midX: number = (startX + endX) / 2;

            path = `M ${startX} ${startY} C ${startX + 42} ${arcY}, ${midX} ${arcY}, ${endX} ${endY}`;
        }
        else {
            const controlOffset: number = Math.max(40, (endX - startX) * 0.5);
            const c1x: number = startX + controlOffset;
            const c2x: number = endX - controlOffset;

            path = `M ${startX} ${startY} C ${c1x} ${startY}, ${c2x} ${endY}, ${endX} ${endY}`;
        }

        const arrowPoints: string = `${tipX},${endY} ${tipX - 8},${endY - 4.5} ${tipX - 8},${endY + 4.5}`;

        return {
            path,
            arrowPoints,
            tone: source.tone,
        };
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // where the pages are mounted
    public readonly path: string = "/pipelines";

    // -----------------------------------------------------------------------------------------------------------------
    protected routes(router: express.Router): void {
        router.get("/", (request: express.Request, response: express.Response) => this.list(request, response));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /: every pipeline, sorted by name
    private list(_request: express.Request, response: express.Response): void {
        const pipelines: PipelineView[] = this.deployServer.pipelines.all().map(
            (pipeline: Pipeline) => this.describePipeline(pipeline),
        );

        for (const brokenPipeline of this.deployServer.liveConfiguration.broken.pipelines) {
            pipelines.push({
                id: brokenPipeline.id,
                name: brokenPipeline.name,
                isBroken: true,
                problem: brokenPipeline.problem,
                stageCount: brokenPipeline.stageCount,
                isBranching: false,
                origin: this.deployServer.originOf(brokenPipeline.file),
                readme: null,
                svgWidth: 0,
                svgHeight: 0,
                nodes: [],
                edges: [],
            });
        }

        pipelines.sort((left, right) => left.name.localeCompare(right.name));

        this.send(
            response,
            "pipelines",
            {
                title: "Pipelines",
                section: "pipelines",
                isLive: false,
            },
            { pipelines },
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // computes a topological left-to-right svg dag for a pipeline, centering columns vertically and ordering rows by
    // their prerequisites to avoid crossing lines
    private describePipeline(pipeline: Pipeline): PipelineView {
        const depths: Map<string, number> = new Map();
        const stagesByName: Map<string, PipelineStage> = new Map();
        const hasDependents: Set<string> = new Set();

        for (const stage of pipeline.stages) {
            stagesByName.set(stage.name, stage);

            for (const prerequisite of stage.after) {
                hasDependents.add(prerequisite);
            }
        }

        const depthOf = (stageName: string, visiting: Set<string>): number => {
            let result: number = 0;
            const cachedDepth: number | undefined = depths.get(stageName);

            if (cachedDepth !== undefined) {
                result = cachedDepth;
            }
            else if (!visiting.has(stageName)) {
                visiting.add(stageName);

                const stage: PipelineStage | undefined = stagesByName.get(stageName);

                if (stage !== undefined && stage.after.length > 0) {
                    let deepestDepth: number = 0;

                    for (const prerequisite of stage.after) {
                        const parentDepth: number = depthOf(prerequisite, visiting);

                        if (parentDepth + 1 > deepestDepth) {
                            deepestDepth = parentDepth + 1;
                        }
                    }

                    result = deepestDepth;
                }

                visiting.delete(stageName);
                depths.set(stageName, result);
            }

            return result;
        };

        const stagesByDepth: Map<number, PipelineStage[]> = new Map();

        for (const stage of pipeline.stages) {
            const column: number = depthOf(stage.name, new Set());
            const bucket: PipelineStage[] = stagesByDepth.get(column) ?? [];

            bucket.push(stage);
            stagesByDepth.set(column, bucket);
        }

        const sortedColumns: number[] = [...stagesByDepth.keys()].sort((left, right) => left - right);
        const maxRows: number = Math.max(
            1,
            ...sortedColumns.map((column: number) => (stagesByDepth.get(column) ?? []).length),
        );
        const svgWidth: number = sortedColumns.length * NODE_WIDTH
            + Math.max(0, sortedColumns.length - 1) * COLUMN_GAP
            + PADDING_X * 2;
        const svgHeight: number = maxRows * NODE_HEIGHT
            + Math.max(0, maxRows - 1) * ROW_GAP
            + PADDING_Y * 2;
        const placedByName: Map<string, PlacedStage> = new Map();
        const placedAll: PlacedStage[] = [];

        for (let colIndex: number = 0; colIndex < sortedColumns.length; colIndex++) {
            const columnKey: number | undefined = sortedColumns[colIndex];

            if (columnKey === undefined) {
                continue;
            }

            const bucket: PipelineStage[] = [...(stagesByDepth.get(columnKey) ?? [])];

            // align each stage vertically with the average row of its prerequisites
            if (colIndex > 0) {
                bucket.sort((left: PipelineStage, right: PipelineStage) => {
                    const leftRows: number[] = left.after
                        .map((name: string) => placedByName.get(name)?.row)
                        .filter((value): value is number => value !== undefined);
                    const rightRows: number[] = right.after
                        .map((name: string) => placedByName.get(name)?.row)
                        .filter((value): value is number => value !== undefined);
                    const leftAvg: number = leftRows.length === 0
                        ? 0
                        : leftRows.reduce((sum, value) => sum + value, 0) / leftRows.length;
                    const rightAvg: number = rightRows.length === 0
                        ? 0
                        : rightRows.reduce((sum, value) => sum + value, 0) / rightRows.length;

                    return leftAvg - rightAvg;
                });
            }

            const columnHeight: number = bucket.length * NODE_HEIGHT + Math.max(0, bucket.length - 1) * ROW_GAP;
            const offsetY: number = Math.round((svgHeight - columnHeight) / 2);
            const x: number = PADDING_X + colIndex * (NODE_WIDTH + COLUMN_GAP);

            for (let rowIndex: number = 0; rowIndex < bucket.length; rowIndex++) {
                const stage: PipelineStage | undefined = bucket[rowIndex];

                if (stage === undefined) {
                    continue;
                }

                const isTerminal: boolean = !hasDependents.has(stage.name);
                const placed: PlacedStage = {
                    stage,
                    column: colIndex,
                    row: rowIndex,
                    x,
                    y: offsetY + rowIndex * (NODE_HEIGHT + ROW_GAP),
                    tone: PipelinesPage.toneOf(stage.name, isTerminal),
                };

                placedByName.set(stage.name, placed);
                placedAll.push(placed);
            }
        }

        const edges: GraphEdgeView[] = [];

        for (const placed of placedAll) {
            for (const prerequisite of placed.stage.after) {
                const source: PlacedStage | undefined = placedByName.get(prerequisite);

                if (source !== undefined) {
                    edges.push(PipelinesPage.buildEdge(source, placed));
                }
            }
        }

        const nodes: GraphNodeView[] = placedAll.map((placed: PlacedStage) => {
            const isFirst: boolean = placed.stage.after.length === 0;
            const earlierStageNames: string = placed.stage.after.join(", ");
            const fullSubtitle: string = isFirst ? "first stage" : `after ${earlierStageNames}`;

            return {
                name: placed.stage.name,
                label: PipelinesPage.clipText(placed.stage.name, 22),
                subtitle: PipelinesPage.clipText(fullSubtitle, 26),
                fullSubtitle,
                isFirst,
                after: earlierStageNames,
                tone: placed.tone,
                x: placed.x,
                y: placed.y,
                width: NODE_WIDTH,
                height: NODE_HEIGHT,
            };
        });

        return {
            id: pipeline.id,
            name: pipeline.name,
            isBroken: false,
            problem: null,
            stageCount: pipeline.stages.length,
            isBranching: maxRows > 1,
            origin: this.deployServer.originOf(this.deployServer.pipelines.sources.fileOf(pipeline.id)),
            readme: this.readmeViewOf(pipeline.readme),
            svgWidth,
            svgHeight,
            nodes,
            edges,
        };
    }
}

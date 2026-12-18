import { afterAll, beforeAll, test } from "vitest";
import * as assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { Pipeline } from "@quantgebra/yarddog-config/deploy/config/Pipeline.ts";

let directory: string = "";

beforeAll(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), "pipeline-test-"));
});

afterAll(async () => {
    if (directory !== "") {
        await fs.rm(directory, {
            recursive: true,
            force: true,
        });
    }
});

test("stages are ordered after the ones they follow", () => stagesAreOrderedAfterTheOnesTheyFollow(directory));
test("bad graphs are refused naming the file", () => badGraphsAreRefusedNamingTheFile(directory));
test("first environments are always deployable", () => firstEnvironmentsAreAlwaysDeployable(directory));
test("a line of stages is walked in order", () => aLineIsWalkedInOrder(directory));
test(
    "a skipped environment does not count as a path",
    () => aSkippedEnvironmentDoesNotCountAsAPath(directory),
);
test("any one successful path is enough", () => anyOnePathIsEnough(directory));

// =====================================================================================================================
type PipelineEntry = {
    stage: string;
    after?: string[];
};

// =====================================================================================================================
type PipelineFile = {
    id: string;
    name: string;
    stages: PipelineEntry[];
};

// =====================================================================================================================
// writes a pipeline file and reads it
async function pipelineOf(
    directory: string,
    entries: PipelineEntry[],
): Promise<Pipeline> {
    const file: string = path.join(directory, "test.pipeline.json");
    const content: PipelineFile = {
        id: "f0000000-0000-4000-8000-0000000000aa",
        name: "test",
        stages: entries,
    };

    await fs.writeFile(file, JSON.stringify(content));

    return Pipeline.read(file);
}

// =====================================================================================================================
async function stagesAreOrderedAfterTheOnesTheyFollow(
    directory: string,
): Promise<void> {
    const pipeline: Pipeline = await pipelineOf(directory, [
        { stage: "prod", after: ["canary"] },
        { stage: "canary", after: ["dev"] },
        { stage: "dev" },
    ]);

    assert.deepEqual(pipeline.stageNames(), ["dev", "canary", "prod"]);
    assert.equal(pipeline.hasStage("prod"), true);
    assert.equal(pipeline.hasStage("nowhere"), false);
    assert.deepEqual(pipeline.stageOf("prod").after, ["canary"]);
    assert.throws(() => pipeline.stageOf("nowhere"), /The stage "nowhere" is not in the pipeline "test"/);
}

// =====================================================================================================================
async function badGraphsAreRefusedNamingTheFile(
    directory: string,
): Promise<void> {
    await assert.rejects(
        pipelineOf(directory, [{ stage: "dev" }, { stage: "dev" }]),
        /test\.pipeline\.json: Pipeline "test" has the stage "dev" twice/,
    );
    await assert.rejects(
        pipelineOf(directory, [{ stage: "dev", after: ["prod"] }]),
        /"dev" comes after "prod", which is not in the pipeline/,
    );
    await assert.rejects(
        pipelineOf(directory, [{ stage: "dev", after: ["dev"] }]),
        /the stage "dev" comes after itself/,
    );
    await assert.rejects(
        pipelineOf(directory, [
            { stage: "dev", after: ["prod"] },
            { stage: "prod", after: ["dev"] },
        ]),
        /come after each other in a circle: dev, prod/,
    );
}

// =====================================================================================================================
async function firstEnvironmentsAreAlwaysDeployable(
    directory: string,
): Promise<void> {
    const pipeline: Pipeline = await pipelineOf(directory, [
        { stage: "dev" },
        { stage: "canary" },
        { stage: "prod", after: ["dev"] },
    ]);

    assert.equal(pipeline.isDeployable("dev", new Set()), true);
    assert.equal(pipeline.isDeployable("canary", new Set()), true);
    assert.equal(pipeline.isDeployable("prod", new Set()), false);
}

// =====================================================================================================================
async function aLineIsWalkedInOrder(
    directory: string,
): Promise<void> {
    const pipeline: Pipeline = await pipelineOf(directory, [
        { stage: "dev" },
        { stage: "canary", after: ["dev"] },
        { stage: "prod", after: ["canary"] },
    ]);

    assert.equal(pipeline.isDeployable("canary", new Set()), false);
    assert.equal(pipeline.isDeployable("canary", new Set(["dev"])), true);
    assert.equal(pipeline.isDeployable("prod", new Set(["dev"])), false);
    assert.equal(pipeline.isDeployable("prod", new Set(["dev", "canary"])), true);
}

// =====================================================================================================================
async function aSkippedEnvironmentDoesNotCountAsAPath(
    directory: string,
): Promise<void> {
    const pipeline: Pipeline = await pipelineOf(directory, [
        { stage: "dev" },
        { stage: "canary", after: ["dev"] },
        { stage: "prod", after: ["canary"] },
    ]);

    // Canary succeeded once, out of order, but Dev never did: so Prod is still not open
    assert.equal(pipeline.isDeployable("prod", new Set(["canary"])), false);
}

// =====================================================================================================================
async function anyOnePathIsEnough(
    directory: string,
): Promise<void> {
    const pipeline: Pipeline = await pipelineOf(directory, [
        { stage: "dev" },
        { stage: "canary" },
        { stage: "prod", after: ["dev", "canary"] },
    ]);

    assert.equal(pipeline.isDeployable("prod", new Set()), false);
    assert.equal(pipeline.isDeployable("prod", new Set(["dev"])), true);
    assert.equal(pipeline.isDeployable("prod", new Set(["canary"])), true);
}

import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import * as url from "node:url";
import { ScriptStepPlugin } from "@quantgebra/yarddog-plugins/quantgebra/step/script/ScriptStepPlugin.ts";
import { StepLogWriter } from "@quantgebra/yarddog-runtime/automation/StepLogWriter.ts";
import type { Step } from "@quantgebra/yarddog-config/automation/config/Step.ts";
import { LocalTarget } from "@quantgebra/yarddog-config/automation/config/LocalTarget.ts";
import { LocalTargetExecutor } from "@quantgebra/yarddog-runtime/automation/targets/LocalTargetExecutor.ts";

const projectDirectory: string = path.join(
    path.dirname(url.fileURLToPath(import.meta.url)),
    "fixtures",
    "project",
);

// =====================================================================================================================
async function runScenarios(): Promise<void> {
    await scriptAtThePathIsRun();
    await anyRelativeLocationWorksAndTheStepNameDoesNotMatter();
    await failingScriptFailsTheStep();
    await missingScriptIsReportedWhenTheConfigIsLoaded();
    await absoluteAndRelativePathsAreBothAccepted();
    await scriptPathIsRequiredAndNothingElseIsAccepted();

    console.log("All script step scenarios passed.");
}

// =====================================================================================================================
function createStep(stepName: string, instance: Record<string, unknown>): Step<string> {
    const plugin: ScriptStepPlugin<string> = new ScriptStepPlugin<string>();

    return plugin.createStepFromJson(
        { name: stepName, targets: { allOf: [], anyOf: [], noneOf: [] }, plugin: "script", instance },
        { name: "Fixture process", path: path.join(projectDirectory, "process.json") },
    );
}

// =====================================================================================================================
// creates the step, runs its command on a local target, and returns what the script printed
async function runStep(stepName: string, instance: Record<string, unknown>): Promise<string> {
    let result: string;
    const root: string = await fs.mkdtemp(path.join(os.tmpdir(), "script-step-test-"));

    try {
        const step: Step<string> = createStep(stepName, instance);
        const target: LocalTarget = new LocalTarget(
            {
                id: crypto.randomUUID(),
                name: "local",
                type: "local",
                workDirectory: path.join(root, "work"),
                tags: [],
            },
        );
        const logWriter: StepLogWriter = await StepLogWriter.create({
            rootDirectory: root,
            deploymentId: "run",
            stepRunId: "01-step",
        });

        await new LocalTargetExecutor().run(
            target,
            step.command("subject"),
            {
                runDirectory: "run-1",
                output: logWriter,
            },
        );
        result = await fs.readFile(logWriter.stdoutPath, "utf8");
    }
    finally {
        await fs.rm(root, { recursive: true, force: true });
    }

    return result;
}

// =====================================================================================================================
async function scriptAtThePathIsRun(): Promise<void> {
    console.log("1. a script step runs the script file at its scriptPath, relative to the process file's folder");

    assert.equal(await runStep("Say hello", { scriptPath: "steps/say-hello/step.sh" }), "hello world\n");
    console.log("PASS\n");
}

// =====================================================================================================================
async function anyRelativeLocationWorksAndTheStepNameDoesNotMatter(): Promise<void> {
    console.log("2. the script can live anywhere below the config folder, and renaming a step does not orphan it");

    assert.equal(await runStep("Dire bonjour", { scriptPath: "scripts/nested/bonjour.sh" }), "bonjour\n");
    assert.equal(
        await runStep("A name that matches nothing", { scriptPath: "./steps/say-hello/step.sh" }),
        "hello world\n",
    );
    console.log("PASS\n");
}

// =====================================================================================================================
async function failingScriptFailsTheStep(): Promise<void> {
    console.log("3. a script that exits with an error fails the step");

    await assert.rejects(runStep("Fail loudly", { scriptPath: "steps/fail-loudly/step.sh" }), /exited with code 3/);
    console.log("PASS\n");
}

// =====================================================================================================================
async function missingScriptIsReportedWhenTheConfigIsLoaded(): Promise<void> {
    console.log("4. a script file that does not exist is reported when the config is loaded, with its full path");

    assert.throws(
        () => createStep("Typo", { scriptPath: "steps/say-helo/step.sh" }),
        /Step "Typo": script file not found: .*steps[\\/]say-helo[\\/]step\.sh/,
    );
    console.log("PASS\n");
}

// =====================================================================================================================
async function absoluteAndRelativePathsAreBothAccepted(): Promise<void> {
    console.log("5. an absolute scriptPath is used as it is, and a relative one is taken from the config folder");

    const absolutePath: string = path.join(projectDirectory, "steps", "say-hello", "step.sh");

    assert.equal(await runStep("Absolute", { scriptPath: absolutePath }), "hello world\n");
    assert.equal(await runStep("Climbing", { scriptPath: "../project/steps/say-hello/step.sh" }), "hello world\n");
    assert.equal(await runStep("Winding", { scriptPath: "scripts/../steps/say-hello/step.sh" }), "hello world\n");

    assert.throws(
        () => createStep("Absolute typo", { scriptPath: `${absolutePath}.missing` }),
        /Step "Absolute typo": script file not found: .*step\.sh\.missing/,
    );
    console.log("PASS\n");
}

// =====================================================================================================================
async function scriptPathIsRequiredAndNothingElseIsAccepted(): Promise<void> {
    console.log("6. scriptPath is required, and unknown settings are rejected");

    assert.throws(() => createStep("Say hello", {}), /Step "Say hello" \(plugin script\): scriptPath: /);
    assert.throws(
        () => createStep("Say hello", { scriptPath: "steps/say-hello/step.sh", script: "hello" }),
        /Unrecognized key/,
    );
    console.log("PASS\n");
}

// the whole run of the package's behaviors is one test until its scenarios are split
// into tests of their own
test("all scenarios", async () => {
    await runScenarios();
});

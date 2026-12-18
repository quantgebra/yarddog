import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import * as url from "node:url";
import { ScriptStepPlugin } from "@quantgebra/yarddog-plugins/quantgebra/step/script/ScriptStepPlugin.ts";
import { StepLogWriter } from "@quantgebra/yarddog-runtime/automation/StepLogWriter.ts";
import type { Step, StepOwner } from "@quantgebra/yarddog-config/automation/config/Step.ts";
import * as runStepCommandLocallyModule from "@quantgebra/yarddog-server/tests/support/RunStepCommandLocally.ts";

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
    await relativePathsStayInsideTheConfigRepositoryAndEscapesAreRefused();
    await scriptPathIsRequiredAndNothingElseIsAccepted();

    console.log("All script step scenarios passed.");
}

// =====================================================================================================================
function createStep(
    stepName: string,
    instance: Record<string, unknown>,
    owner: StepOwner = {
        name: "Fixture process",
        path: path.join(projectDirectory, "process.json"),
        rootDirectory: projectDirectory,
    },
): Step<string> {
    const plugin: ScriptStepPlugin<string> = new ScriptStepPlugin<string>();

    return plugin.createStepFromJson(
        {
            name: stepName,
            targets: {
                allOf: [],
                anyOf: [],
                noneOf: [],
            },
            plugin: "script",
            instance,
        },
        owner,
    );
}

// =====================================================================================================================
// creates the step, runs its command in an isolated temporary folder, and returns what the script printed
async function runStep(
    stepName: string,
    instance: Record<string, unknown>,
    owner?: StepOwner,
): Promise<string> {
    let result: string;
    const root: string = await fs.mkdtemp(path.join(os.tmpdir(), "script-step-test-"));

    try {
        const step: Step<string> = createStep(stepName, instance, owner);
        const logWriter: StepLogWriter = await StepLogWriter.create({
            rootDirectory: root,
            deploymentId: "run",
            stepRunId: "01-step",
        });

        await runStepCommandLocallyModule.runStepCommandLocally(
            step.command("subject"),
            path.join(root, "work", "run-1"),
            logWriter,
        );
        result = await fs.readFile(logWriter.stdoutPath, "utf8");
    }
    finally {
        await fs.rm(
            root,
            {
                recursive: true,
                force: true,
            },
        );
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
async function relativePathsStayInsideTheConfigRepositoryAndEscapesAreRefused(): Promise<void> {
    console.log("5. relative paths inside rootDirectory work, while absolute paths, .. escapes and symlinks are refused");

    assert.equal(await runStep("Winding", { scriptPath: "scripts/../steps/say-hello/step.sh" }), "hello world\n");

    const absolutePath: string = path.join(projectDirectory, "steps", "say-hello", "step.sh");

    assert.throws(
        () => createStep("Absolute", { scriptPath: absolutePath }),
        /Step "Absolute": scriptPath must be a relative path inside the config repository/,
    );
    assert.throws(
        () => createStep("Parent escape", { scriptPath: "../../outside.sh" }),
        /Step "Parent escape": scriptPath "\.\.\/\.\.\/outside\.sh" resolves outside the config repository\./,
    );

    const tempRoot: string = await fs.mkdtemp(path.join(os.tmpdir(), "script-step-confine-"));

    try {
        const repoRoot: string = path.join(tempRoot, "repo");
        const outsideDirectory: string = path.join(tempRoot, "outside");
        const processDirectory: string = path.join(repoRoot, "projects", "app", "processes");
        const sharedDirectory: string = path.join(repoRoot, "shared");

        await fs.mkdir(processDirectory, { recursive: true });
        await fs.mkdir(sharedDirectory, { recursive: true });
        await fs.mkdir(outsideDirectory, { recursive: true });
        await fs.writeFile(path.join(sharedDirectory, "run.sh"), "#!/usr/bin/env bash\necho shared-ok\n");
        await fs.writeFile(path.join(repoRoot, "root-script.sh"), "#!/usr/bin/env bash\necho root-ok\n");
        await fs.writeFile(path.join(outsideDirectory, "escape.sh"), "#!/usr/bin/env bash\necho escaped\n");

        const nestedOwner: StepOwner = {
            name: "Deploy app",
            path: path.join(processDirectory, "deploy.process.json"),
            rootDirectory: repoRoot,
        };

        // sibling folder inside rootDirectory works and tracks that sibling folder
        const sharedStep: Step<string> = createStep("Shared", { scriptPath: "../../../shared/run.sh" }, nestedOwner);

        assert.deepEqual(sharedStep.files(), [sharedDirectory]);
        assert.equal(await runStep("Shared", { scriptPath: "../../../shared/run.sh" }, nestedOwner), "shared-ok\n");

        // script directly at repoRoot works and tracks only the file itself, not the whole repoRoot
        const rootStep: Step<string> = createStep("At root", { scriptPath: "../../../root-script.sh" }, nestedOwner);

        assert.deepEqual(rootStep.files(), [path.join(repoRoot, "root-script.sh")]);

        // climbing past repoRoot is refused
        assert.throws(
            () => createStep("Climb out", { scriptPath: "../../../../outside/escape.sh" }, nestedOwner),
            /resolves outside the config repository\./,
        );

        // direct symlink file is refused
        const directLink: string = path.join(processDirectory, "link.sh");
        await fs.symlink(path.join(outsideDirectory, "escape.sh"), directLink);
        assert.throws(
            () => createStep("Direct symlink", { scriptPath: "link.sh" }, nestedOwner),
            /must not be a symbolic link\./,
        );

        // intermediate symlinked directory escaping repoRoot is refused
        await fs.symlink(outsideDirectory, path.join(processDirectory, "escaped-dir"));
        assert.throws(
            () => createStep("Symlinked directory", { scriptPath: "escaped-dir/escape.sh" }, nestedOwner),
            /resolves outside the config repository\./,
        );
    }
    finally {
        await fs.rm(
            tempRoot,
            {
                recursive: true,
                force: true,
            },
        );
    }

    console.log("PASS\n");
}

// =====================================================================================================================
async function scriptPathIsRequiredAndNothingElseIsAccepted(): Promise<void> {
    console.log("6. scriptPath is required, and unknown settings are rejected");

    assert.throws(() => createStep("Say hello", {}), /Step "Say hello" \(plugin script\): scriptPath: /);
    assert.throws(
        () => createStep(
            "Say hello",
            {
                scriptPath: "steps/say-hello/step.sh",
                script: "hello",
            },
        ),
        /Unrecognized key/,
    );
    console.log("PASS\n");
}

// the whole run of the package's behaviors is one test until its scenarios are split
// into tests of their own
test("all scenarios", async () => {
    await runScenarios();
});

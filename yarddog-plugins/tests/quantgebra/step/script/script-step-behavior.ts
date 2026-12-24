import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { Command } from "@quantgebra/yarddog-config/automation/config/Command.ts";
import { StepJsonSchema } from "@quantgebra/yarddog-config/automation/config/Step.ts";
import type { Step, StepOwner } from "@quantgebra/yarddog-config/automation/config/Step.ts";
import { ScriptStepPlugin } from "@quantgebra/yarddog-plugins/quantgebra/step/script/ScriptStepPlugin.ts";

test("script step passes configured literal env parameters and rejects reserved names", async () => {
    const root: string = await fs.mkdtemp(path.join(os.tmpdir(), "yarddog-script-step-"));

    try {
        const sharedStepsDir: string = path.join(root, "steps", "prepare-host");
        const processDir: string = path.join(root, "projects", "packrat", "processes");
        const scriptFile: string = path.join(sharedStepsDir, "prepare-host.sh");

        await fs.mkdir(sharedStepsDir, { recursive: true });
        await fs.mkdir(processDir, { recursive: true });
        await fs.writeFile(scriptFile, "#!/usr/bin/env bash\necho ok\n");

        const owner: StepOwner = {
            name: "Deploy PackRat",
            path: path.join(processDir, "deploy.process.json"),
            rootDirectory: root,
        };
        const plugin: ScriptStepPlugin<null> = new ScriptStepPlugin<null>();

        const plainStep: Step<null> = plugin.createStepFromJson(
            StepJsonSchema.parse({
                name: "Plain script",
                plugin: "quantgebra.step.script.ScriptStepPlugin",
                instance: {
                    scriptPath: "../../../steps/prepare-host/prepare-host.sh",
                },
            }),
            owner,
        );
        const plainCommand: Command = plainStep.command(null);
        assert.deepEqual(plainCommand.env, {});
        assert.deepEqual(plainStep.files(), [sharedStepsDir]);

        const parameterizedStep: Step<null> = plugin.createStepFromJson(
            StepJsonSchema.parse({
                name: "Parameterized script",
                plugin: "quantgebra.step.script.ScriptStepPlugin",
                instance: {
                    scriptPath: "../../../steps/prepare-host/prepare-host.sh",
                    env: {
                        APP_NAME: "PackRat",
                        APP_ENV_PREFIX: "PACKRAT",
                        APP_SQLITE_FILES: "packrat.db",
                    },
                },
            }),
            owner,
        );
        const parameterizedCommand: Command = parameterizedStep.command(null);
        assert.deepEqual(parameterizedCommand.env, {
            APP_NAME: "PackRat",
            APP_ENV_PREFIX: "PACKRAT",
            APP_SQLITE_FILES: "packrat.db",
        });

        assert.throws(
            () => plugin.createStepFromJson(
                StepJsonSchema.parse({
                    name: "Reserved variable",
                    plugin: "quantgebra.step.script.ScriptStepPlugin",
                    instance: {
                        scriptPath: "../../../steps/prepare-host/prepare-host.sh",
                        env: {
                            LD_PRELOAD: "/tmp/evil.so",
                        },
                    },
                }),
                owner,
            ),
            /env\.LD_PRELOAD/,
        );

        assert.throws(
            () => plugin.createStepFromJson(
                StepJsonSchema.parse({
                    name: "Invalid variable name",
                    plugin: "quantgebra.step.script.ScriptStepPlugin",
                    instance: {
                        scriptPath: "../../../steps/prepare-host/prepare-host.sh",
                        env: {
                            "123-BAD": "value",
                        },
                    },
                }),
                owner,
            ),
            /env\.123-BAD/,
        );
    }
    finally {
        await fs.rm(root, {
            recursive: true,
            force: true,
        });
    }
});

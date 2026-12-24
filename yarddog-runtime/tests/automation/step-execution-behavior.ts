import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { Command } from "@quantgebra/yarddog-config/automation/config/Command.ts";
import { SshTarget } from "@quantgebra/yarddog-config/automation/config/SshTarget.ts";
import type { ResolvedVariables } from "@quantgebra/yarddog-config/automation/config/Variables.ts";
import { StepExecution } from "@quantgebra/yarddog-runtime/automation/StepExecution.ts";
import type {
    StepExecutionJsonType,
    StepVariableEntryJsonType,
} from "@quantgebra/yarddog-runtime/automation/StepExecution.ts";

test("records SSH step command, environment variables, uploaded files, and masks all secrets", async () => {
    const root: string = await fs.mkdtemp(path.join(os.tmpdir(), "yarddog-step-execution-"));

    try {
        const logDir: string = path.join(root, "logs");
        const stdoutPath: string = path.join(logDir, "stdout.log");
        const scriptPath: string = path.join(root, "prepare-host.sh");
        const composePath: string = path.join(root, "compose.yaml");

        await fs.mkdir(logDir, { recursive: true });
        await fs.writeFile(stdoutPath, "");
        await fs.writeFile(scriptPath, "#!/usr/bin/env bash\necho \"checking $BEARPOND_DATA_DIR\"\n");
        await fs.writeFile(composePath, "services:\n  bearpond:\n    user: \"${BEARPOND_UID}:${BEARPOND_GID}\"\n");

        const target: SshTarget = new SshTarget(
            {
                id: "ea40c020-9319-442b-8e9d-8aa3aa7bd086",
                name: "docker-containers-ssh",
                type: "ssh",
                workDirectory: "yarddog-work",
                tags: ["docker", "bearpond"],
                variables: {},
            },
            "yarddog-deployer",
            "192.168.2.191",
            22,
            "yarddog-deployer",
        );

        const resolvedVariables: ResolvedVariables = {
            values: {
                BEARPOND_DATA_DIR: "/srv/bearpond",
                BEARPOND_UID: "10003",
                BEARPOND_GID: "10003",
                SHORT_SECRET: "xy",
                API_SECRET: "pr_super_secret_token_value",
            },
            secrets: ["xy", "pr_super_secret_token_value"],
            secretNames: ["SHORT_SECRET", "API_SECRET"],
        };

        const command: Command = new Command(
            "bash",
            [scriptPath],
            {
                APP_NAME: "BearPond",
                APP_ENV_PREFIX: "BEARPOND",
                DEPLOYMENT_PASSWORD: "oci_registry_password_secret",
            },
            ["DEPLOYMENT_PASSWORD"],
            [
                {
                    source: composePath,
                    destination: "compose.yaml",
                },
            ],
        );

        await StepExecution.record({
            stdoutPath,
            target,
            command,
            resolvedVariables,
            runDirectory: "2026-12-23t22-30-00-000z-a1b2c3d4",
        });

        const rawJsonOnDisk: string = await fs.readFile(StepExecution.pathFor(stdoutPath), "utf8");
        assert.equal(rawJsonOnDisk.includes("pr_super_secret_token_value"), false);
        assert.equal(rawJsonOnDisk.includes("oci_registry_password_secret"), false);
        assert.equal(rawJsonOnDisk.includes("\"xy\""), false);

        const loaded: StepExecutionJsonType | null = await StepExecution.read(stdoutPath);
        assert.notEqual(loaded, null);
        assert.equal(loaded?.destination, "ssh yarddog-deployer@192.168.2.191");
        assert.equal(loaded?.workingDirectory, "yarddog-work/2026-12-23t22-30-00-000z-a1b2c3d4");
        assert.equal(loaded?.commandLine, "bash '.yarddog/scripts/prepare-host.sh'");
        assert.match(loaded?.shellPreview ?? "", /export BEARPOND_UID='10003'/);
        assert.match(loaded?.shellPreview ?? "", /export DEPLOYMENT_PASSWORD='\*\*\*'/);
        assert.match(loaded?.shellPreview ?? "", /export SHORT_SECRET='\*\*\*'/);
        assert.match(loaded?.shellPreview ?? "", /bash '\.yarddog\/scripts\/prepare-host\.sh'/);

        const byName: Map<string, StepVariableEntryJsonType> = new Map(
            (loaded?.variables ?? []).map((entry) => [entry.name, entry]),
        );
        assert.deepEqual(byName.get("BEARPOND_UID"), {
            name: "BEARPOND_UID",
            value: "10003",
            isSecret: false,
        });
        assert.deepEqual(byName.get("APP_ENV_PREFIX"), {
            name: "APP_ENV_PREFIX",
            value: "BEARPOND",
            isSecret: false,
        });
        assert.deepEqual(byName.get("SHORT_SECRET"), {
            name: "SHORT_SECRET",
            value: "***",
            isSecret: true,
        });
        assert.deepEqual(byName.get("API_SECRET"), {
            name: "API_SECRET",
            value: "***",
            isSecret: true,
        });
        assert.deepEqual(byName.get("DEPLOYMENT_PASSWORD"), {
            name: "DEPLOYMENT_PASSWORD",
            value: "***",
            isSecret: true,
        });

        assert.equal(loaded?.files.length, 2);
        assert.equal(loaded?.files[0]?.remotePath, ".yarddog/scripts/prepare-host.sh");
        assert.match(loaded?.files[0]?.content ?? "", /checking \$BEARPOND_DATA_DIR/);
        assert.equal(loaded?.files[1]?.remotePath, "compose.yaml");
        assert.match(loaded?.files[1]?.content ?? "", /BEARPOND_UID/);
    }
    finally {
        await fs.rm(root, {
            recursive: true,
            force: true,
        });
    }
});

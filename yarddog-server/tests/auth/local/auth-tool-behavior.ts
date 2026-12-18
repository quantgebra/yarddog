import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { AuthTool } from "@quantgebra/barnowl-auth/local/AuthTool.js";
import * as authToolMainModule from "@quantgebra/yarddog-server/AuthToolMain.ts";

// =====================================================================================================================
// what a run of the tool printed, and how it ended
type ToolRun = {
    info: string[];
    errors: string[];
    exitCode: number;
};

// =====================================================================================================================
async function runScenarios(): Promise<void> {
    const folder: string = await fs.mkdtemp(path.join(os.tmpdir(), "auth-tool-test-"));

    try {
        await firstAdministratorIsInvitedAndALinkResetsAPassword(folder);
        await commandsAreChecked(folder);
    }
    finally {
        await fs.rm(folder, { recursive: true, force: true });
    }

    console.log("All auth tool scenarios passed.");
}

// =====================================================================================================================
async function runTool(args: string[], environment: NodeJS.ProcessEnv): Promise<ToolRun> {
    const info: string[] = [];
    const errors: string[] = [];
    const exitCode: number = await new AuthTool(
        {
            info: (line: string) => info.push(line),
            error: (line: string) => errors.push(line),
        },
        async () => authToolMainModule.openAuth(environment),
        "",
    ).run(args);

    return {
        info,
        errors,
        exitCode,
    };
}

// =====================================================================================================================
// the settings that the tool and the server share: the port that the server listens on, which links are shown at, and
// a database file
function sharedSettings(folder: string): NodeJS.ProcessEnv {
    return {
        YARDDOG_PORT: "9100",
        YARDDOG_DATABASE: path.join(folder, "records.sqlite"),
    };
}

// =====================================================================================================================
async function firstAdministratorIsInvitedAndALinkResetsAPassword(folder: string): Promise<void> {
    console.log("1. the tool invites a person, refuses a name that is taken, and makes reset links");

    const environment: NodeJS.ProcessEnv = sharedSettings(folder);
    const invitedToolRun: ToolRun = await runTool(["create-invite", "Root", "--name", "The Root"], environment);
    const link: string = invitedToolRun.info.find((line) => line.startsWith("http://127.0.0.1:9100/invite/")) ?? "";

    assert.equal(invitedToolRun.exitCode, 0);
    assert.match(invitedToolRun.info[0] ?? "", /Give this link to Root\. It works once, and until /);
    assert.match(link, /^http:\/\/127\.0\.0\.1:9100\/invite\/[A-Za-z0-9_-]{43}$/);

    // the name is taken now, and there is no reset for an account that does not exist
    const toolRunAgain: ToolRun = await runTool(["create-invite", "root"], environment);
    const missingToolRun: ToolRun = await runTool(["reset-link", "nobody"], environment);

    assert.equal(toolRunAgain.exitCode, 1);
    assert.match(toolRunAgain.errors[0] ?? "", /already an account named "root"/);
    assert.equal(missingToolRun.exitCode, 1);
    assert.match(missingToolRun.errors[0] ?? "", /no account named "nobody"/);

    const reset: ToolRun = await runTool(["reset-link", "ROOT"], environment);

    assert.equal(reset.exitCode, 0);
    assert.match(reset.info[1] ?? "", /\/invite\/[A-Za-z0-9_-]{43}$/);
    console.log("PASS\n");
}

// =====================================================================================================================
async function commandsAreChecked(folder: string): Promise<void> {
    console.log("2. help is shown, and a command that is not used correctly shows the usage and exits 2");

    const environment: NodeJS.ProcessEnv = sharedSettings(folder);
    const help: ToolRun = await runTool(["help"], environment);

    assert.equal(help.exitCode, 0);
    assert.match(help.info.join("\n"), /create-invite <user name>/);

    const wrongArgumentLists: string[][] = [
        ["create-invite"],
        ["create-invite", "a", "b"],
        ["create-invite", "a", "--nope"],
        ["nothing", "x"],
        ["reset-link"],
        // the tool knows nothing of roles
        ["create-invite", "a", "--role", "administrators"],
        ["make-admin", "a"],
    ];

    for (const args of wrongArgumentLists) {
        const run: ToolRun = await runTool(args, environment);

        assert.equal(run.exitCode, 2, args.join(" "));
        assert.match(run.errors.join("\n"), /Usage: auth-tool/);
    }
    console.log("PASS\n");
}

// the whole run of the package's behaviors is one test until its scenarios are split
// into tests of their own
test("all scenarios", async () => {
    await runScenarios();
});

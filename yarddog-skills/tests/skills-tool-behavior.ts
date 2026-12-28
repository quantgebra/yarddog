import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import * as skillsDirectoryModule from "@quantgebra/yarddog-skills/catalog/skillsDirectory.ts";
import { SkillsTool } from "@quantgebra/yarddog-skills/SkillsTool.ts";

// =====================================================================================================================
// captures stdout and stderr lines written by SkillsTool during a single command invocation
type CapturedRun = {
    exitCode: number;
    infoLines: string[];
    errorLines: string[];
};

// =====================================================================================================================
// runs SkillsTool against the shipped skills directory with a custom default destination and returns captured output
function runTool(args: string[], defaultDestination: string): CapturedRun {
    const infoLines: string[] = [];
    const errorLines: string[] = [];
    const tool: SkillsTool = new SkillsTool(
        {
            info: (line: string) => infoLines.push(line),
            error: (line: string) => errorLines.push(line),
        },
        skillsDirectoryModule.SKILLS_DIRECTORY,
        defaultDestination,
    );
    const exitCode: number = tool.run(args);
    const result: CapturedRun = {
        exitCode,
        infoLines,
        errorLines,
    };

    return result;
}

test("SkillsTool lists, locates, and installs yarddog-config and yarddog-server skills", async () => {
    const tempRoot: string = await fs.mkdtemp(path.join(os.tmpdir(), "yarddog-skills-tool-"));

    try {
        const defaultTarget: string = path.join(tempRoot, "default-skills");
        const explicitTarget: string = path.join(tempRoot, "custom-skills");

        const listed: CapturedRun = runTool(["list"], defaultTarget);
        assert.equal(listed.exitCode, 0);
        assert.deepEqual(listed.infoLines, ["yarddog-config", "yarddog-server"]);
        assert.deepEqual(listed.errorLines, []);

        const printedPath: CapturedRun = runTool(["path"], defaultTarget);
        assert.equal(printedPath.exitCode, 0);
        assert.deepEqual(printedPath.infoLines, [skillsDirectoryModule.SKILLS_DIRECTORY]);

        const installedDefault: CapturedRun = runTool([], defaultTarget);
        assert.equal(installedDefault.exitCode, 0);
        assert.equal(installedDefault.errorLines.length, 0);

        const configSkillMd: string = await fs.readFile(
            path.join(defaultTarget, "yarddog-config", "SKILL.md"),
            "utf8",
        );
        const serverApiRef: string = await fs.readFile(
            path.join(defaultTarget, "yarddog-server", "references", "api-and-mcp.md"),
            "utf8",
        );
        assert.match(configSkillMd, /name:\s*yarddog-config/);
        assert.match(serverApiRef, /\/api\/releases/);

        const installedCustom: CapturedRun = runTool(["install", explicitTarget], defaultTarget);
        assert.equal(installedCustom.exitCode, 0);
        const serverSkillMd: string = await fs.readFile(
            path.join(explicitTarget, "yarddog-server", "SKILL.md"),
            "utf8",
        );
        assert.match(serverSkillMd, /name:\s*yarddog-server/);

        const helpOut: CapturedRun = runTool(["help"], defaultTarget);
        assert.equal(helpOut.exitCode, 0);
        assert.match(helpOut.infoLines.join("\n"), /Usage: yarddog-skills/);

        const badCommand: CapturedRun = runTool(["bogus"], defaultTarget);
        assert.equal(badCommand.exitCode, 2);
        assert.match(badCommand.errorLines.join("\n"), /Unknown command "bogus"/);
    }
    finally {
        await fs.rm(tempRoot, { recursive: true, force: true });
    }
});

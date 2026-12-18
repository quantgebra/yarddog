import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as childProcess from "node:child_process";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import * as util from "node:util";
import { StepPlugin } from "@quantgebra/yarddog-config/automation/config/StepPlugin.ts";
import { PackageRepositoryPlugin } from "@quantgebra/yarddog-config/deploy/config/PackageRepositoryPlugin.ts";
import { PluginRegistry } from "@quantgebra/yarddog-config/plugins/PluginRegistry.ts";
import * as pathsModule from "@quantgebra/yarddog-config/tests/support/Paths.ts";
import { HttpServerConfig } from "@quantgebra/yarddog-server/http/HttpServerConfig.ts";
import { McpTools } from "@quantgebra/yarddog-server/http/mcp/McpTools.ts";
import type { McpResources, McpToolDefinition } from "@quantgebra/yarddog-server/http/mcp/McpTools.ts";
import { SkillsArchive } from "@quantgebra/yarddog-server/http/skills/SkillsArchive.ts";
import type { SkillSummary } from "@quantgebra/yarddog-server/http/skills/SkillsArchive.ts";
import * as authServersModule from "@quantgebra/yarddog-server/tests/support/AuthServers.ts";
import type { AuthenticatedServer } from "@quantgebra/yarddog-server/tests/support/AuthServers.ts";
import { TestBrowser } from "@quantgebra/yarddog-server/tests/support/TestBrowser.ts";
import type { Answer } from "@quantgebra/yarddog-server/tests/support/TestBrowser.ts";

const execFileAsync: (
    file: string,
    args: readonly string[],
) => Promise<{ stdout: string; stderr: string }> = util.promisify(childProcess.execFile);

const PASSWORD: string = "correct horse battery staple";
const RELATIVE_LINK_REGEXP: RegExp = /\]\((\.\/[^)#]+)(?:#[^)]+)?\)/g;

test("shipped skills have frontmatter, valid relative links, and stay in sync with plugins and MCP tools", async () => {
    const skillsDirectory: string = HttpServerConfig.DEFAULT_SKILLS_DIRECTORY;
    const archive: SkillsArchive = SkillsArchive.fromDirectory(skillsDirectory);
    const summaries: SkillSummary[] = archive.summaries();

    assert.deepEqual(
        summaries.map((item) => item.name),
        ["yarddog-config", "yarddog-server"],
    );

    for (const summary of summaries) {
        assert.ok(summary.description.length > 30, `Skill ${summary.name} needs a clear trigger description.`);
        assert.ok(summary.files.includes("SKILL.md"), `Skill ${summary.name} must include SKILL.md.`);

        const skillRoot: string = path.join(skillsDirectory, summary.name);
        const skillMarkdown: string = await fs.readFile(path.join(skillRoot, "SKILL.md"), "utf8");
        const matches: RegExpExecArray[] = [...skillMarkdown.matchAll(RELATIVE_LINK_REGEXP)];

        assert.ok(matches.length > 0, `Skill ${summary.name} should link to progressive-disclosure references.`);

        for (const match of matches) {
            const linkedRelativePath: string = match[1] ?? "";
            const resolvedTarget: string = path.resolve(skillRoot, linkedRelativePath);
            const statResult: Awaited<ReturnType<typeof fs.stat>> = await fs.stat(resolvedTarget);

            assert.ok(statResult.isFile(), `Broken reference link ${linkedRelativePath} in ${summary.name}/SKILL.md`);
        }
    }

    // every shipped step plugin and package repository plugin must be documented in yarddog-config
    const stepPlugins: PluginRegistry<StepPlugin<unknown, unknown>> = await PluginRegistry.load(
        pathsModule.PLUGINS_DIRECTORY,
        "step",
        StepPlugin,
    );
    const packageRepositoryPlugins: PluginRegistry<PackageRepositoryPlugin<unknown>> = await PluginRegistry.load(
        pathsModule.PLUGINS_DIRECTORY,
        "package-repository",
        PackageRepositoryPlugin,
    );
    const pluginsReferenceText: string = await fs.readFile(
        path.join(skillsDirectory, "yarddog-config", "references", "plugins-and-steps.md"),
        "utf8",
    );

    for (const pluginName of [...stepPlugins.pluginNames(), ...packageRepositoryPlugins.pluginNames()]) {
        assert.ok(
            pluginsReferenceText.includes(pluginName),
            `Shipped plugin "${pluginName}" is missing from yarddog-config/references/plugins-and-steps.md`,
        );
    }

    // every MCP tool definition must be documented in yarddog-server
    const apiAndMcpReferenceText: string = await fs.readFile(
        path.join(skillsDirectory, "yarddog-server", "references", "api-and-mcp.md"),
        "utf8",
    );
    const dummyTools: McpTools = new McpTools({} as never, {} as McpResources);
    const definitions: McpToolDefinition[] = dummyTools.definitions();

    for (const definition of definitions) {
        assert.ok(
            apiAndMcpReferenceText.includes(`\`${definition.name}\``),
            `MCP tool "${definition.name}" is missing from yarddog-server/references/api-and-mcp.md`,
        );
    }
});

test("skills and MCP setup are available from the API and the logged-in LLM tools page", async () => {
    const server: AuthenticatedServer = await authServersModule.startAuthenticatedServer({});
    const tempRoot: string = await fs.mkdtemp(path.join(os.tmpdir(), "yarddog-skills-test-"));

    try {
        await authServersModule.createLocalUser(server, "viewer", ["global-viewers"], PASSWORD);
        const apiKey: string = await authServersModule.createApiKey(server, "viewer");
        const unauthenticated: TestBrowser = new TestBrowser(server.baseUrl);
        const browser: TestBrowser = new TestBrowser(server.baseUrl);

        // unauthenticated requests are rejected on both the API and the web UI
        assert.equal((await unauthenticated.get("/api/skills")).status, 401);
        assert.equal((await unauthenticated.get("/api/skills.tar.gz")).status, 401);
        assert.equal((await unauthenticated.get("/llm-tools")).status, 303);
        assert.equal((await unauthenticated.get("/llm-tools/skills.tar.gz")).status, 303);
        assert.equal((await unauthenticated.get("/account/keys/skills.tar.gz")).status, 303);

        // API key lists the shipped skills
        const listResponse: Response = await fetch(`${server.baseUrl}/api/skills`, {
            headers: { authorization: `Bearer ${apiKey}` },
        });
        assert.equal(listResponse.status, 200);
        const listedBody: { skills: SkillSummary[] } = await listResponse.json() as { skills: SkillSummary[] };
        const listedSkills: SkillSummary[] = listedBody.skills;
        assert.deepEqual(
            listedSkills.map((skill) => skill.name),
            ["yarddog-config", "yarddog-server"],
        );

        // API key downloads the .tar.gz archive, which extracts cleanly with system tar and matches source files
        const apiArchiveResponse: Response = await fetch(`${server.baseUrl}/api/skills.tar.gz`, {
            headers: { authorization: `Bearer ${apiKey}` },
        });
        assert.equal(apiArchiveResponse.status, 200);
        assert.match(String(apiArchiveResponse.headers.get("content-type")), /application\/gzip/);
        assert.match(
            String(apiArchiveResponse.headers.get("content-disposition")),
            /attachment; filename="yarddog-skills\.tar\.gz"/,
        );

        const apiArchiveBytes: Buffer = Buffer.from(await apiArchiveResponse.arrayBuffer());
        const archiveFilePath: string = path.join(tempRoot, "skills.tar.gz");
        const extractDirectory: string = path.join(tempRoot, "extracted");
        await fs.mkdir(extractDirectory, { recursive: true });
        await fs.writeFile(archiveFilePath, apiArchiveBytes);
        await execFileAsync("tar", ["-xzf", archiveFilePath, "-C", extractDirectory]);

        for (const skill of listedSkills) {
            for (const relativeFile of skill.files) {
                const expectedBytes: Buffer = await fs.readFile(
                    path.join(HttpServerConfig.DEFAULT_SKILLS_DIRECTORY, skill.name, relativeFile),
                );
                const extractedBytes: Buffer = await fs.readFile(
                    path.join(extractDirectory, skill.name, relativeFile),
                );
                assert.deepEqual(extractedBytes, expectedBytes);
            }
        }

        // logged-in user sees the dedicated /llm-tools page in the sidebar, with skills, MCP tools, and downloads
        assert.equal((await browser.login("viewer", PASSWORD)).status, 303);
        const llmToolsPage: Answer = await browser.get("/llm-tools");
        assert.equal(llmToolsPage.status, 200);
        assert.match(llmToolsPage.text, /<a href="\/llm-tools" class="current">LLM tools<\/a>/);
        assert.match(llmToolsPage.text, /yarddog-config/);
        assert.match(llmToolsPage.text, /yarddog-server/);
        assert.match(llmToolsPage.text, /\/llm-tools\/skills\.tar\.gz/);
        assert.match(llmToolsPage.text, /\/api\/skills\.tar\.gz/);
        assert.match(llmToolsPage.text, /\/mcp/);
        assert.match(llmToolsPage.text, /~\/\.config\/yarddog\/credentials\.env/);
        assert.match(llmToolsPage.text, /~\/\.kimi-code\/mcp\.json/);
        assert.match(llmToolsPage.text, /bearerTokenEnvVar/);
        assert.match(llmToolsPage.text, /YARDDOG_API_KEY/);
        assert.doesNotMatch(llmToolsPage.text, /~\/\.kimi\/skills/);

        const expectedToolDefinitions: McpToolDefinition[] = new McpTools({} as never, {} as McpResources).definitions();

        for (const definition of expectedToolDefinitions) {
            assert.ok(
                llmToolsPage.text.includes(definition.name),
                `MCP tool "${definition.name}" is missing from the LLM tools page`,
            );
        }

        const llmToolsDownload: Answer = await browser.get("/llm-tools/skills.tar.gz");
        assert.equal(llmToolsDownload.status, 200);

        const keysPage: Answer = await browser.get("/account/keys");
        assert.equal(keysPage.status, 200);
        assert.match(keysPage.text, /\/llm-tools/);
        assert.match(keysPage.text, /\/account\/keys\/skills\.tar\.gz/);

        const browserDownload: Answer = await browser.get("/account/keys/skills.tar.gz");
        assert.equal(browserDownload.status, 200);
    }
    finally {
        await server.stop();
        await fs.rm(tempRoot, {
            recursive: true,
            force: true,
        });
    }
});

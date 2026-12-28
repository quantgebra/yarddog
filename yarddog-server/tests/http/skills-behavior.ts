import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as childProcess from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import * as util from "node:util";
import type { AutomationContext } from "@quantgebra/workdog-config/automation/automation-context.js";
import { PluginRegistry } from "@quantgebra/workdog-config/core/plugin-registry.js";
import { Configuration } from "@quantgebra/yarddog-config/deploy/config/Configuration.ts";
import { PackageRepositoryPlugin } from "@quantgebra/yarddog-config/deploy/config/PackageRepositoryPlugin.ts";
import * as pathsModule from "@quantgebra/yarddog-config/tests/support/Paths.ts";
import { HttpServerConfig } from "@quantgebra/yarddog-server/http/HttpServerConfig.ts";
import { McpTools } from "@quantgebra/yarddog-server/http/mcp/McpTools.ts";
import type { McpResources, McpToolDefinition } from "@quantgebra/yarddog-server/http/mcp/McpTools.ts";
import { SkillsArchive } from "@quantgebra/yarddog-server/http/skills/SkillsArchive.ts";
import type {
    SkillDiscoveryEntryJsonType,
    SkillDiscoveryIndexJsonType,
    SkillSummary,
} from "@quantgebra/yarddog-server/http/skills/SkillsArchive.ts";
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
        assert.ok(summary.description.length <= 1024, `Skill ${summary.name} description exceeds 1024-char v0.2.0 cap.`);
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
    const automationContext: AutomationContext<unknown> =
        await Configuration.loadAutomationContext<unknown>(pathsModule.PLUGINS_DIRECTORY);
    const stepPlugins: typeof automationContext.stepPluginRegistry = automationContext.stepPluginRegistry;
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

test("well-known agent-skills discovery index, per-skill archives, and LLM tools page work end to end", async () => {
    const server: AuthenticatedServer = await authServersModule.startAuthenticatedServer({});
    const tempRoot: string = await fs.mkdtemp(path.join(os.tmpdir(), "yarddog-skills-test-"));

    try {
        await authServersModule.createLocalUser(server, "viewer", ["global-viewers"], PASSWORD);
        const apiKey: string = await authServersModule.createApiKey(server, "viewer");
        const unauthenticated: TestBrowser = new TestBrowser(server.baseUrl);
        const browser: TestBrowser = new TestBrowser(server.baseUrl);

        // API and UI pages remain protected, and the old combined skills.tar.gz download endpoints are gone
        assert.equal((await unauthenticated.get("/api/skills")).status, 401);
        assert.equal((await unauthenticated.get("/llm-tools")).status, 303);
        assert.equal(
            (await fetch(`${server.baseUrl}/api/skills.tar.gz`, {
                headers: { authorization: `Bearer ${apiKey}` },
            })).status,
            404,
        );

        // /.well-known/agent-skills/index.json and /.well-known/skills/index.json are publicly discoverable for npx skills
        for (const wellKnownPrefix of ["/.well-known/agent-skills", "/.well-known/skills"]) {
            const indexResponse: Response = await fetch(`${server.baseUrl}${wellKnownPrefix}/index.json`);
            assert.equal(indexResponse.status, 200);
            const indexJson: SkillDiscoveryIndexJsonType =
                (await indexResponse.json()) as SkillDiscoveryIndexJsonType;
            assert.equal(indexJson.$schema, SkillsArchive.DISCOVERY_SCHEMA_URL);
            assert.deepEqual(
                indexJson.skills.map((entry: SkillDiscoveryEntryJsonType) => entry.name),
                ["yarddog-config", "yarddog-server"],
            );

            for (const entry of indexJson.skills) {
                assert.equal(entry.type, "archive");
                assert.equal(entry.url, `${wellKnownPrefix}/${entry.name}.tar.gz`);
                assert.match(entry.digest, /^sha256:[0-9a-f]{64}$/);

                const bundleResponse: Response = await fetch(`${server.baseUrl}${entry.url}`);
                assert.equal(bundleResponse.status, 200);
                assert.match(String(bundleResponse.headers.get("content-type")), /application\/gzip/);
                const bundleBytes: Buffer = Buffer.from(await bundleResponse.arrayBuffer());
                const actualDigest: string = `sha256:${crypto.createHash("sha256").update(bundleBytes).digest("hex")}`;
                assert.equal(actualDigest, entry.digest);

                // each per-skill .tar.gz unpacks with SKILL.md at its archive root, as Agent Skills Discovery v0.2.0 requires
                const extractDir: string = path.join(tempRoot, `${wellKnownPrefix.replace(/\W+/g, "_")}-${entry.name}`);
                const archivePath: string = `${extractDir}.tar.gz`;
                await fs.mkdir(extractDir, { recursive: true });
                await fs.writeFile(archivePath, bundleBytes);
                await execFileAsync("tar", ["-xzf", archivePath, "-C", extractDir]);

                const expectedMarkdown: Buffer = await fs.readFile(
                    path.join(HttpServerConfig.DEFAULT_SKILLS_DIRECTORY, entry.name, "SKILL.md"),
                );
                const extractedMarkdown: Buffer = await fs.readFile(path.join(extractDir, "SKILL.md"));
                assert.deepEqual(extractedMarkdown, expectedMarkdown);

                // direct raw-file fetch under the well-known prefix also serves SKILL.md and references/*.md
                const rawMarkdownResponse: Response = await fetch(
                    `${server.baseUrl}${wellKnownPrefix}/${entry.name}/SKILL.md`,
                );
                assert.equal(rawMarkdownResponse.status, 200);
                assert.match(String(rawMarkdownResponse.headers.get("content-type")), /text\/markdown/);
                assert.deepEqual(Buffer.from(await rawMarkdownResponse.arrayBuffer()), expectedMarkdown);
            }

            // unknown paths under well-known prefixes return JSON 404 rather than HTML
            const missingWellKnown: Response = await fetch(`${server.baseUrl}${wellKnownPrefix}/nonexistent.tar.gz`);
            assert.equal(missingWellKnown.status, 404);
            assert.deepEqual(await missingWellKnown.json(), { error: "not_found" });
        }

        // GET /api/skills still lists the shipped skills for API key callers
        const listResponse: Response = await fetch(`${server.baseUrl}/api/skills`, {
            headers: { authorization: `Bearer ${apiKey}` },
        });
        assert.equal(listResponse.status, 200);
        const listedBody: { skills: SkillSummary[] } = (await listResponse.json()) as { skills: SkillSummary[] };
        assert.deepEqual(
            listedBody.skills.map((skill) => skill.name),
            ["yarddog-config", "yarddog-server"],
        );

        // logged-in user sees npx skills instructions and well-known index on /llm-tools, with old tar.gz links removed
        assert.equal((await browser.login("viewer", PASSWORD)).status, 303);
        const llmToolsPage: Answer = await browser.get("/llm-tools");
        assert.equal(llmToolsPage.status, 200);
        assert.match(llmToolsPage.text, /<a href="\/llm-tools" class="current">LLM tools<\/a>/);
        assert.match(llmToolsPage.text, /yarddog-config/);
        assert.match(llmToolsPage.text, /yarddog-server/);
        assert.match(llmToolsPage.text, /\/\.well-known\/agent-skills\/index\.json/);
        assert.match(llmToolsPage.text, /npx skills add /);
        assert.match(llmToolsPage.text, /\/mcp/);
        assert.match(llmToolsPage.text, /~\/\.config\/yarddog\/credentials\.env/);
        assert.match(llmToolsPage.text, /~\/\.kimi-code\/mcp\.json/);
        assert.match(llmToolsPage.text, /bearerTokenEnvVar/);
        assert.match(llmToolsPage.text, /YARDDOG_API_KEY/);
        assert.doesNotMatch(llmToolsPage.text, /skills\.tar\.gz/);

        const expectedToolDefinitions: McpToolDefinition[] =
            new McpTools({} as never, {} as McpResources).definitions();

        for (const definition of expectedToolDefinitions) {
            assert.ok(
                llmToolsPage.text.includes(definition.name),
                `MCP tool "${definition.name}" is missing from the LLM tools page`,
            );
        }

        assert.equal((await browser.get("/llm-tools/skills.tar.gz")).status, 404);
        assert.equal((await browser.get("/account/keys/skills.tar.gz")).status, 404);

        const keysPage: Answer = await browser.get("/account/keys");
        assert.equal(keysPage.status, 200);
        assert.match(keysPage.text, /\/llm-tools/);
        assert.doesNotMatch(keysPage.text, /skills\.tar\.gz/);
    }
    finally {
        await server.stop();
        await fs.rm(tempRoot, {
            recursive: true,
            force: true,
        });
    }
});

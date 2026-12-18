import type * as express from "express";
import * as requestOriginModule from "@quantgebra/barnowl-http/RequestOrigin.js";
import type { DeployServer } from "@quantgebra/yarddog-server/DeployServer.ts";
import { SkillsResource } from "@quantgebra/yarddog-server/http/SkillsResource.ts";
import type { McpToolDefinition, McpTools } from "@quantgebra/yarddog-server/http/mcp/McpTools.ts";
import type { PageRenderer } from "@quantgebra/yarddog-server/http/pages/PageRenderer.ts";
import { PageResource } from "@quantgebra/yarddog-server/http/pages/PageResource.ts";
import type { SkillsArchive, SkillSummary } from "@quantgebra/yarddog-server/http/skills/SkillsArchive.ts";

// =====================================================================================================================
// one shipped skill as shown on the LLM tools page
type SkillView = {
    name: string;
    description: string;
    archiveFiles: string[];
    fileCount: number;
};

// =====================================================================================================================
// JSON snippet shape for Streamable HTTP MCP clients, with the authentication field each client supports
type McpClientConfigJsonType = {
    mcpServers: {
        yarddog: {
            type?: "http";
            url: string;
            headers?: {
                Authorization: string;
            };
            bearerTokenEnvVar?: string;
        };
    };
};

// =====================================================================================================================
// one MCP tool row in the filterable tools catalog table
type McpToolRowView = {
    name: string;
    description: string;
    modeAttr: "read" | "write";
    isReadOnly: boolean;
    permissionLabel: string;
};

// =====================================================================================================================
// what the LLM tools page renders: the server's external origin, its shipped skills, copy-ready install and client
// configuration snippets, and the full catalog of MCP tools
type LlmToolsModel = {
    address: string;
    mcpUrl: string;
    isAuthenticationEnabled: boolean;
    skills: SkillView[];
    hasSkills: boolean;
    skillCount: number;
    credentialsFileSnippet: string;
    curlInstallSnippet: string;
    tarExtractSnippet: string;
    symlinkSnippet: string;
    claudeCliSnippet: string;
    claudeJsonSnippet: string;
    kimiEnvSnippet: string;
    kimiJsonSnippet: string;
    streamableHttpJsonSnippet: string;
    mcpTools: McpToolRowView[];
    mcpToolCount: number;
};

// =====================================================================================================================
// well-known workstation file holding YARDDOG_API_KEY so curl and CLI commands keep secrets out of shell history
const CREDENTIALS_ENV_PATH: string = "~/.config/yarddog/credentials.env";
const REQUIRED_API_KEY_EXPANSION: string =
    "${YARDDOG_API_KEY:?Set YARDDOG_API_KEY in ~/.config/yarddog/credentials.env}";

// =====================================================================================================================
// permissions required by write tools; every other MCP tool requires view
const PERMISSION_BY_TOOL_NAME: Readonly<Record<string, string>> = {
    create_release: "deploy (project)",
    deploy_release: "deploy (project) + deploy-to (environment)",
    sync_config_repository: "sync-config (config repository)",
};

// =====================================================================================================================
// dedicated guide and download page at /llm-tools: explains how YardDog's shipped Agent Skills and built-in Streamable
// HTTP MCP server complement each other, offers the version-matched skills archive for download, and gives copy-ready
// setup snippets for Claude Code, Antigravity, and Kimi Code
export class LlmToolsPage extends PageResource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // builds the one-time setup snippet creating ~/.config/yarddog/credentials.env with owner-only permissions
    private static buildCredentialsFileSnippet(): string {
        return [
            "mkdir -p ~/.config/yarddog && chmod 700 ~/.config/yarddog",
            `cat > ${CREDENTIALS_ENV_PATH} <<'EOF'`,
            "YARDDOG_API_KEY=yd_…",
            "EOF",
            `chmod 600 ${CREDENTIALS_ENV_PATH}`,
        ].join("\n");
    }

    // -----------------------------------------------------------------------------------------------------------------
    // builds the curl command that downloads and extracts this server's skills into ~/.agents/skills
    private static buildCurlInstallSnippet(address: string, isAuthenticationEnabled: boolean): string {
        let result: string;

        if (isAuthenticationEnabled) {
            result = [
                "mkdir -p ~/.agents/skills",
                "(",
                `  . ${CREDENTIALS_ENV_PATH}`,
                `  curl -fsSL -H "Authorization: Bearer ${REQUIRED_API_KEY_EXPANSION}" ${address}/api/skills.tar.gz`,
                ") | tar -xz -C ~/.agents/skills",
            ].join("\n");
        }
        else {
            result = [
                "mkdir -p ~/.agents/skills",
                `curl -fsSL ${address}/api/skills.tar.gz | tar -xz -C ~/.agents/skills`,
            ].join("\n");
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // builds the command for unpacking a browser-downloaded yarddog-skills.tar.gz archive
    private static buildTarExtractSnippet(): string {
        return [
            "mkdir -p ~/.agents/skills",
            `tar -xzf ~/Downloads/${SkillsResource.ARCHIVE_FILE_NAME} -C ~/.agents/skills`,
        ].join("\n");
    }

    // -----------------------------------------------------------------------------------------------------------------
    // builds the symlink commands linking every shipped skill from ~/.agents/skills into Claude Code and Antigravity
    private static buildSymlinkSnippet(skills: SkillSummary[]): string {
        const lines: string[] = [
            "mkdir -p ~/.claude/skills ~/.gemini/config/skills",
        ];

        for (const skill of skills) {
            lines.push(`ln -sfn ~/.agents/skills/${skill.name} ~/.claude/skills/${skill.name}`);
            lines.push(`ln -sfn ~/.agents/skills/${skill.name} ~/.gemini/config/skills/${skill.name}`);
        }

        return lines.join("\n");
    }

    // -----------------------------------------------------------------------------------------------------------------
    // builds the Claude Code CLI command registering this server's Streamable HTTP MCP endpoint
    private static buildClaudeCliSnippet(mcpUrl: string, isAuthenticationEnabled: boolean): string {
        let result: string;

        if (isAuthenticationEnabled) {
            result = [
                "(",
                `  . ${CREDENTIALS_ENV_PATH}`,
                `  claude mcp add --transport http yarddog ${mcpUrl} --header "Authorization: Bearer ${REQUIRED_API_KEY_EXPANSION}"`,
                ")",
            ].join("\n");
        }
        else {
            result = `claude mcp add --transport http yarddog ${mcpUrl}`;
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // builds the .mcp.json / ~/.claude.json configuration block for Claude Code
    private static buildClaudeJsonSnippet(mcpUrl: string, isAuthenticationEnabled: boolean): string {
        const configObject: McpClientConfigJsonType = {
            mcpServers: {
                yarddog: {
                    type: "http",
                    url: mcpUrl,
                },
            },
        };

        if (isAuthenticationEnabled) {
            configObject.mcpServers.yarddog.headers = {
                Authorization: "Bearer yd_…",
            };
        }

        return JSON.stringify(configObject, null, 2);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // builds the shell command exporting YARDDOG_API_KEY from ~/.config/yarddog/credentials.env for Kimi Code
    private static buildKimiEnvSnippet(): string {
        return `set -a && . ${CREDENTIALS_ENV_PATH} && set +a`;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // builds the ~/.kimi-code/mcp.json block for Kimi Code, reading its bearer token from the environment
    private static buildKimiJsonSnippet(mcpUrl: string, isAuthenticationEnabled: boolean): string {
        const configObject: McpClientConfigJsonType = {
            mcpServers: {
                yarddog: {
                    url: mcpUrl,
                },
            },
        };

        if (isAuthenticationEnabled) {
            configObject.mcpServers.yarddog.bearerTokenEnvVar = "YARDDOG_API_KEY";
        }

        return JSON.stringify(configObject, null, 2);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // builds the Streamable HTTP mcp_config.json block used by Antigravity and compatible clients
    private static buildStreamableHttpJsonSnippet(mcpUrl: string, isAuthenticationEnabled: boolean): string {
        const configObject: McpClientConfigJsonType = {
            mcpServers: {
                yarddog: {
                    url: mcpUrl,
                },
            },
        };

        if (isAuthenticationEnabled) {
            configObject.mcpServers.yarddog.headers = {
                Authorization: "Bearer yd_…",
            };
        }

        return JSON.stringify(configObject, null, 2);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // converts a tool definition into a row for the MCP tools table
    private static toolRowOf(definition: McpToolDefinition): McpToolRowView {
        const isReadOnly: boolean = definition.annotations.readOnlyHint;
        const modeAttr: "read" | "write" = isReadOnly ? "read" : "write";
        const permissionLabel: string = PERMISSION_BY_TOOL_NAME[definition.name] ?? "view";

        return {
            name: definition.name,
            description: definition.description,
            modeAttr,
            isReadOnly,
            permissionLabel,
        };
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // where the page and its archive download route are mounted
    public readonly path: string = "/llm-tools";
    // the pre-built archive of skills shipped with this server
    private readonly skillsArchive: SkillsArchive;
    // the MCP tool registry advertised by this server
    private readonly mcpTools: McpTools;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(
        deployServer: DeployServer,
        renderer: PageRenderer,
        skillsArchive: SkillsArchive,
        mcpTools: McpTools,
    ) {
        super(deployServer, renderer);
        this.skillsArchive = skillsArchive;
        this.mcpTools = mcpTools;
    }

    // -----------------------------------------------------------------------------------------------------------------
    protected routes(router: express.Router): void {
        router.get("/", (request: express.Request, response: express.Response) => this.view(request, response));
        router.get(
            "/skills.tar.gz",
            (request: express.Request, response: express.Response) => this.downloadSkills(request, response),
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /: renders the LLM tools guide with URLs matching the incoming request's origin
    private view(request: express.Request, response: express.Response): void {
        const address: string = requestOriginModule.originOf(request);
        const mcpUrl: string = `${address}/mcp`;
        const isAuthenticationEnabled: boolean = this.deployServer.authService !== null;
        const summaries: SkillSummary[] = this.skillsArchive.summaries();
        const skillViews: SkillView[] = summaries.map((summary) => ({
            name: summary.name,
            description: summary.description,
            archiveFiles: summary.files.map((relativeFile) => `${summary.name}/${relativeFile}`),
            fileCount: summary.files.length,
        }));
        const toolDefinitions: McpToolDefinition[] = this.mcpTools.definitions();
        const toolRows: McpToolRowView[] = toolDefinitions.map((definition) => LlmToolsPage.toolRowOf(definition));
        const model: LlmToolsModel = {
            address,
            mcpUrl,
            isAuthenticationEnabled,
            skills: skillViews,
            hasSkills: skillViews.length > 0,
            skillCount: skillViews.length,
            credentialsFileSnippet: LlmToolsPage.buildCredentialsFileSnippet(),
            curlInstallSnippet: LlmToolsPage.buildCurlInstallSnippet(address, isAuthenticationEnabled),
            tarExtractSnippet: LlmToolsPage.buildTarExtractSnippet(),
            symlinkSnippet: LlmToolsPage.buildSymlinkSnippet(summaries),
            claudeCliSnippet: LlmToolsPage.buildClaudeCliSnippet(mcpUrl, isAuthenticationEnabled),
            claudeJsonSnippet: LlmToolsPage.buildClaudeJsonSnippet(mcpUrl, isAuthenticationEnabled),
            kimiEnvSnippet: LlmToolsPage.buildKimiEnvSnippet(),
            kimiJsonSnippet: LlmToolsPage.buildKimiJsonSnippet(mcpUrl, isAuthenticationEnabled),
            streamableHttpJsonSnippet: LlmToolsPage.buildStreamableHttpJsonSnippet(
                mcpUrl,
                isAuthenticationEnabled,
            ),
            mcpTools: toolRows,
            mcpToolCount: toolRows.length,
        };

        this.send(
            response,
            "llm-tools",
            {
                title: "LLM tools",
                section: "llm-tools",
                isLive: false,
            },
            model,
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /skills.tar.gz: downloads the shipped agent skills archive directly in the browser
    private downloadSkills(_request: express.Request, response: express.Response): void {
        SkillsResource.sendArchive(response, this.skillsArchive);
    }
}

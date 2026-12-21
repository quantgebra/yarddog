import type * as express from "express";
import * as requestOriginModule from "@quantgebra/barnowl-http/RequestOrigin.js";
import type { DeployServer } from "@quantgebra/yarddog-server/DeployServer.ts";
import type { McpToolDefinition, McpTools } from "@quantgebra/yarddog-server/http/mcp/McpTools.ts";
import type { PageRenderer } from "@quantgebra/yarddog-server/http/pages/PageRenderer.ts";
import { PageResource } from "@quantgebra/yarddog-server/http/pages/PageResource.ts";
import type { SkillsArchive, SkillSummary } from "@quantgebra/yarddog-server/http/skills/SkillsArchive.ts";
import { WellKnownSkillsEndpoint } from "@quantgebra/yarddog-server/http/skills/WellKnownSkillsEndpoint.ts";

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
// what the LLM tools page renders: the server's external origin, its well-known skills discovery URL, its shipped
// skills, copy-ready `npx skills` and MCP client configuration snippets, and the full catalog of MCP tools
type LlmToolsModel = {
    address: string;
    wellKnownIndexUrl: string;
    mcpUrl: string;
    isAuthenticationEnabled: boolean;
    skills: SkillView[];
    hasSkills: boolean;
    skillCount: number;
    credentialsFileSnippet: string;
    npxGlobalInstallSnippet: string;
    npxProjectInstallSnippet: string;
    npxAgentsInstallSnippet: string;
    npxUpdateSnippet: string;
    claudeCliSnippet: string;
    claudeJsonSnippet: string;
    kimiEnvSnippet: string;
    kimiJsonSnippet: string;
    streamableHttpJsonSnippet: string;
    mcpTools: McpToolRowView[];
    mcpToolCount: number;
};

// =====================================================================================================================
// well-known workstation file holding YARDDOG_API_KEY so CLI commands keep secrets out of shell history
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
// dedicated guide page at /llm-tools: explains how YardDog's shipped Agent Skills (published at
// /.well-known/agent-skills/index.json for `npx skills`) and built-in Streamable HTTP MCP server complement each
// other, and gives copy-ready setup snippets for Claude Code, Antigravity, and Kimi Code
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
    // builds the interactive global `npx skills` command (auto-detects installed coding agents)
    private static buildNpxGlobalInstallSnippet(address: string): string {
        return `npx skills add ${address} -g`;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // builds the project-scoped `npx skills` command (records digests in skills-lock.json)
    private static buildNpxProjectInstallSnippet(address: string): string {
        return `npx skills add ${address}`;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // builds the non-interactive global command targeting Claude Code, Antigravity CLI, and Kimi Code
    private static buildNpxAgentsInstallSnippet(address: string): string {
        return `npx skills add ${address} -g --skill '*' -a claude-code -a antigravity-cli -a kimi-code-cli -y`;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // builds the command to check and update installed skills after upgrading the YardDog server
    private static buildNpxUpdateSnippet(): string {
        return "npx skills update -g";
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
    // where the page is mounted
    public readonly path: string = "/llm-tools";
    // the pre-built catalog of skills shipped with this server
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
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /: renders the LLM tools guide with URLs matching the incoming request's origin
    private view(request: express.Request, response: express.Response): void {
        const address: string = requestOriginModule.originOf(request);
        const wellKnownIndexUrl: string = `${address}${WellKnownSkillsEndpoint.AGENT_SKILLS_PATH}/index.json`;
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
            wellKnownIndexUrl,
            mcpUrl,
            isAuthenticationEnabled,
            skills: skillViews,
            hasSkills: skillViews.length > 0,
            skillCount: skillViews.length,
            credentialsFileSnippet: LlmToolsPage.buildCredentialsFileSnippet(),
            npxGlobalInstallSnippet: LlmToolsPage.buildNpxGlobalInstallSnippet(address),
            npxProjectInstallSnippet: LlmToolsPage.buildNpxProjectInstallSnippet(address),
            npxAgentsInstallSnippet: LlmToolsPage.buildNpxAgentsInstallSnippet(address),
            npxUpdateSnippet: LlmToolsPage.buildNpxUpdateSnippet(),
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
}

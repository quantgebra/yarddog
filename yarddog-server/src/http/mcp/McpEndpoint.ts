import type { EntityManager } from "@mikro-orm/core";
import * as express from "express";
import * as requestEntityManagersModule from "@quantgebra/barnowl-http/RequestEntityManagers.js";
import type { Actor } from "@quantgebra/yarddog-runtime/authorization/Actor.ts";
import type { DeployServer } from "@quantgebra/yarddog-server/DeployServer.ts";
import { ServerVersion } from "@quantgebra/yarddog-server/ServerVersion.ts";
import * as actorsModule from "@quantgebra/yarddog-server/http/auth/Actors.ts";
import type { McpToolCallResult, McpToolDefinition, McpTools } from "@quantgebra/yarddog-server/http/mcp/McpTools.ts";

// =====================================================================================================================
// a JSON-RPC 2.0 request identifier
type JsonRpcId = string | number | null;

// =====================================================================================================================
// a JSON-RPC 2.0 error payload
type JsonRpcErrorPayload = {
    code: number;
    message: string;
};

// =====================================================================================================================
// a JSON-RPC 2.0 response envelope carrying either a result or an error
type JsonRpcResponse =
    | {
        jsonrpc: "2.0";
        id: JsonRpcId;
        result: unknown;
    }
    | {
        jsonrpc: "2.0";
        id: JsonRpcId;
        error: JsonRpcErrorPayload;
    };

// =====================================================================================================================
// the answer returned for MCP initialize requests
type McpInitializeResult = {
    protocolVersion: string;
    capabilities: {
        tools: Record<string, never>;
    };
    serverInfo: {
        name: string;
        version: string;
    };
    instructions: string;
};

// =====================================================================================================================
// the answer returned for MCP tools/list requests
type McpToolsListResult = {
    tools: McpToolDefinition[];
};

// =====================================================================================================================
// JSON-RPC 2.0 standard error codes
const PARSE_ERROR_CODE: number = -32700;
const INVALID_REQUEST_CODE: number = -32600;
const METHOD_NOT_FOUND_CODE: number = -32601;
const INVALID_PARAMS_CODE: number = -32602;
const INTERNAL_ERROR_CODE: number = -32603;

// =====================================================================================================================
// MCP protocol versions supported by this stateless Streamable HTTP endpoint, newest first
const SUPPORTED_PROTOCOL_VERSIONS: readonly string[] = [
    "2025-06-18",
    "2025-03-26",
    "2024-11-05",
];
const DEFAULT_PROTOCOL_VERSION: string = "2025-03-26";
const SERVER_NAME: string = "yarddog-server";
const SERVER_INSTRUCTIONS: string =
    "YardDog deployment automation server. Use read tools to inspect projects, environments, pipelines, processes, "
    + "targets, package versions, releases, deployments, and secret-masked step logs. Use create_release and "
    + "deploy_release when permitted by the API key owner's RBAC roles.";

// =====================================================================================================================
// stateless Streamable HTTP Model Context Protocol endpoint mounted at /mcp (and /api/mcp): accepts JSON-RPC 2.0
// requests and notifications over POST, and answers GET/DELETE with 405 Method Not Allowed as specified for stateless
// Streamable HTTP servers
export class McpEndpoint {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // whether an HTTP path targets the MCP endpoint
    public static isMcpPath(requestPath: string): boolean {
        const isRootMcp: boolean = requestPath === "/mcp" || requestPath.startsWith("/mcp/");
        const isApiMcp: boolean = requestPath === "/api/mcp" || requestPath.startsWith("/api/mcp/");
        const result: boolean = isRootMcp || isApiMcp;

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // writes a JSON-RPC 2.0 parse error when malformed raw JSON was posted to /mcp
    public static sendParseError(response: express.Response): void {
        const payload: JsonRpcResponse = McpEndpoint.errorResponse(null, PARSE_ERROR_CODE, "Parse error.");
        response.status(400).json(payload);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // builds a JSON-RPC 2.0 success response object
    private static successResponse(id: JsonRpcId, value: unknown): JsonRpcResponse {
        return {
            jsonrpc: "2.0",
            id,
            result: value,
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // builds a JSON-RPC 2.0 error response object
    private static errorResponse(id: JsonRpcId, code: number, message: string): JsonRpcResponse {
        return {
            jsonrpc: "2.0",
            id,
            error: {
                code,
                message,
            },
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // whether a parsed JSON value is a non-null plain object
    private static isPlainObject(value: unknown): value is Record<string, unknown> {
        const isObjectType: boolean = typeof value === "object" && value !== null;
        const result: boolean = isObjectType && !Array.isArray(value);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // whether a value is a valid JSON-RPC 2.0 request id (string, finite number, or null)
    private static isValidId(value: unknown): value is JsonRpcId {
        const isStringOrNull: boolean = typeof value === "string" || value === null;
        const isFiniteNumber: boolean = typeof value === "number" && Number.isFinite(value);
        const result: boolean = isStringOrNull || isFiniteNumber;

        return result;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the deploy server used to resolve the authenticated actor
    private readonly deployServer: DeployServer;
    // the MCP tool catalog and dispatcher
    private readonly mcpTools: McpTools;
    // the server build version metadata reported during MCP initialize
    private readonly serverVersion: ServerVersion;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(
        deployServer: DeployServer,
        mcpTools: McpTools,
        serverVersion: ServerVersion = ServerVersion.load(),
    ) {
        this.deployServer = deployServer;
        this.mcpTools = mcpTools;
        this.serverVersion = serverVersion;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // builds the Express router handling Streamable HTTP POST, GET, and DELETE requests
    public createRouter(): express.Router {
        const result: express.Router = express.Router();

        result.post("/", (request: express.Request, response: express.Response, next: express.NextFunction) => {
            this.handlePost(request, response).catch(next);
        });
        result.get("/", (_request: express.Request, response: express.Response) => {
            this.methodNotAllowed(response);
        });
        result.delete("/", (_request: express.Request, response: express.Response) => {
            this.methodNotAllowed(response);
        });

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // POST /: processes a single JSON-RPC 2.0 message or a batch array; notifications alone receive 202 Accepted
    private async handlePost(request: express.Request, response: express.Response): Promise<void> {
        const body: unknown = request.body;

        if (Array.isArray(body)) {
            if (body.length === 0) {
                response
                    .status(400)
                    .json(McpEndpoint.errorResponse(null, INVALID_REQUEST_CODE, "Empty JSON-RPC batch."));
            }
            else {
                const answers: JsonRpcResponse[] = [];

                for (const item of body) {
                    const answer: JsonRpcResponse | null = await this.handleMessage(item, response);

                    if (answer !== null) {
                        answers.push(answer);
                    }
                }

                if (answers.length === 0) {
                    response.status(202).end();
                }
                else {
                    response.status(200).json(answers);
                }
            }
        }
        else if (McpEndpoint.isPlainObject(body)) {
            const answer: JsonRpcResponse | null = await this.handleMessage(body, response);

            if (answer === null) {
                response.status(202).end();
            }
            else {
                response.status(200).json(answer);
            }
        }
        else {
            response
                .status(400)
                .json(McpEndpoint.errorResponse(null, INVALID_REQUEST_CODE, "Invalid JSON-RPC request body."));
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // processes one JSON-RPC 2.0 message; returns null for notifications (messages without an id property)
    private async handleMessage(
        rawMessage: unknown,
        response: express.Response,
    ): Promise<JsonRpcResponse | null> {
        let result: JsonRpcResponse | null = null;

        if (McpEndpoint.isPlainObject(rawMessage)) {
            const hasIdProperty: boolean = Object.prototype.hasOwnProperty.call(rawMessage, "id");
            const rawId: unknown = rawMessage.id;
            const isVersionTwo: boolean = rawMessage.jsonrpc === "2.0";
            const methodValue: unknown = rawMessage.method;
            const hasMethod: boolean = typeof methodValue === "string" && methodValue !== "";
            const hasValidEnvelope: boolean = isVersionTwo && hasMethod;

            if (hasValidEnvelope) {
                if (hasIdProperty) {
                    if (McpEndpoint.isValidId(rawId)) {
                        result = await this.dispatchRequest(
                            rawId,
                            methodValue as string,
                            rawMessage.params,
                            response,
                        );
                    }
                    else {
                        result = McpEndpoint.errorResponse(
                            null,
                            INVALID_REQUEST_CODE,
                            "JSON-RPC id must be a string, number, or null.",
                        );
                    }
                }
            }
            else {
                let fallbackId: JsonRpcId = null;

                if (McpEndpoint.isValidId(rawId)) {
                    fallbackId = rawId;
                }

                result = McpEndpoint.errorResponse(
                    fallbackId,
                    INVALID_REQUEST_CODE,
                    "Expected jsonrpc \"2.0\" and a non-empty method name.",
                );
            }
        }
        else {
            result = McpEndpoint.errorResponse(null, INVALID_REQUEST_CODE, "JSON-RPC message must be an object.");
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // dispatches a validated JSON-RPC 2.0 request to initialize, ping, tools/list, or tools/call
    private async dispatchRequest(
        id: JsonRpcId,
        method: string,
        params: unknown,
        response: express.Response,
    ): Promise<JsonRpcResponse> {
        let result: JsonRpcResponse;

        try {
            if (method === "initialize") {
                result = McpEndpoint.successResponse(id, this.initialize(params));
            }
            else if (method === "ping") {
                result = McpEndpoint.successResponse(id, {});
            }
            else if (method === "tools/list") {
                const listResult: McpToolsListResult = {
                    tools: this.mcpTools.definitions(),
                };
                result = McpEndpoint.successResponse(id, listResult);
            }
            else if (method === "tools/call") {
                result = await this.callTool(id, params, response);
            }
            else {
                result = McpEndpoint.errorResponse(id, METHOD_NOT_FOUND_CODE, `Method not found: ${method}`);
            }
        }
        catch (error) {
            console.error(error);
            result = McpEndpoint.errorResponse(id, INTERNAL_ERROR_CODE, "Internal server error.");
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // negotiates the MCP protocol version and reports server tool capabilities
    private initialize(params: unknown): McpInitializeResult {
        let protocolVersion: string = DEFAULT_PROTOCOL_VERSION;

        if (McpEndpoint.isPlainObject(params)) {
            const requestedVersion: unknown = params.protocolVersion;
            const isRequestedSupported: boolean = typeof requestedVersion === "string"
                && SUPPORTED_PROTOCOL_VERSIONS.includes(requestedVersion);

            if (isRequestedSupported) {
                protocolVersion = requestedVersion as string;
            }
        }

        return {
            protocolVersion,
            capabilities: {
                tools: {},
            },
            serverInfo: {
                name: SERVER_NAME,
                version: this.serverVersion.version,
            },
            instructions: SERVER_INSTRUCTIONS,
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // validates tools/call parameters and executes the requested tool on the request's entity manager
    private async callTool(
        id: JsonRpcId,
        params: unknown,
        response: express.Response,
    ): Promise<JsonRpcResponse> {
        let result: JsonRpcResponse;

        if (McpEndpoint.isPlainObject(params)) {
            const toolName: unknown = params.name;
            const rawArguments: unknown = params.arguments;
            const hasValidName: boolean = typeof toolName === "string" && toolName.trim() !== "";
            const hasValidArguments: boolean = rawArguments === undefined || McpEndpoint.isPlainObject(rawArguments);

            if (hasValidName) {
                if (hasValidArguments) {
                    const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
                    const actor: Actor | null = actorsModule.actorOf(this.deployServer, response);
                    const toolCallResult: McpToolCallResult | null = await this.mcpTools.callTool(
                        requestEntityManager,
                        actor,
                        toolName as string,
                        rawArguments,
                    );

                    if (toolCallResult !== null) {
                        result = McpEndpoint.successResponse(id, toolCallResult);
                    }
                    else {
                        result = McpEndpoint.errorResponse(
                            id,
                            INVALID_PARAMS_CODE,
                            `Unknown tool: ${toolName as string}`,
                        );
                    }
                }
                else {
                    result = McpEndpoint.errorResponse(
                        id,
                        INVALID_PARAMS_CODE,
                        "tools/call arguments must be an object when provided.",
                    );
                }
            }
            else {
                result = McpEndpoint.errorResponse(id, INVALID_PARAMS_CODE, "tools/call requires a string tool name.");
            }
        }
        else {
            result = McpEndpoint.errorResponse(id, INVALID_PARAMS_CODE, "tools/call requires a params object.");
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // stateless Streamable HTTP servers reject standalone GET SSE streams and DELETE session teardown with 405
    private methodNotAllowed(response: express.Response): void {
        response
            .status(405)
            .setHeader("Allow", "POST")
            .json({ error: "method_not_allowed" });
    }
}

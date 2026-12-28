import type { Server } from "node:http";
import * as path from "node:path";
import type { AddressInfo } from "node:net";
import * as express from "express";
import type { NextFunction } from "express";
import { ApiResource } from "@quantgebra/yarddog-server/http/ApiResource.ts";
import { ReleasesResource } from "@quantgebra/yarddog-server/http/ReleasesResource.ts";
import { PackageRepositoriesResource } from "@quantgebra/yarddog-server/http/PackageRepositoriesResource.ts";
import { ConfigRepositoriesResource } from "@quantgebra/yarddog-server/http/ConfigRepositoriesResource.ts";
import {
    ConfigRepositoryWebhooksResource,
} from "@quantgebra/yarddog-server/http/ConfigRepositoryWebhooksResource.ts";
import * as webhookRawBodiesModule from "@quantgebra/yarddog-server/http/WebhookRawBodies.ts";
import { DeploymentsResource } from "@quantgebra/yarddog-server/http/DeploymentsResource.ts";
import { ProcessRunsResource } from "@quantgebra/yarddog-server/http/ProcessRunsResource.ts";
import { EnvironmentsResource } from "@quantgebra/yarddog-server/http/EnvironmentsResource.ts";
import { ProcessesResource } from "@quantgebra/yarddog-server/http/ProcessesResource.ts";
import { PipelinesResource } from "@quantgebra/yarddog-server/http/PipelinesResource.ts";
import { ProjectsResource } from "@quantgebra/yarddog-server/http/ProjectsResource.ts";
import { SkillsResource } from "@quantgebra/yarddog-server/http/SkillsResource.ts";
import { TargetsResource } from "@quantgebra/yarddog-server/http/TargetsResource.ts";
import { WorkersResource } from "@quantgebra/yarddog-server/http/WorkersResource.ts";
import { WorkerTokensResource } from "@quantgebra/yarddog-server/http/WorkerTokensResource.ts";
import * as workerApiRouterModule from "@quantgebra/workdog-http/router/worker-api-router.js";
import { McpEndpoint } from "@quantgebra/yarddog-server/http/mcp/McpEndpoint.ts";
import { McpTools } from "@quantgebra/yarddog-server/http/mcp/McpTools.ts";
import type { McpResources } from "@quantgebra/yarddog-server/http/mcp/McpTools.ts";
import { SkillsArchive } from "@quantgebra/yarddog-server/http/skills/SkillsArchive.ts";
import { WellKnownSkillsEndpoint } from "@quantgebra/yarddog-server/http/skills/WellKnownSkillsEndpoint.ts";
import { AccountPage } from "@quantgebra/yarddog-server/http/auth/AccountPage.ts";
import { ApiKeysPage } from "@quantgebra/yarddog-server/http/auth/apikey/ApiKeysPage.ts";
import { ApiKeyGate } from "@quantgebra/barnowl-http/ApiKeyGate.js";
import { LoginSessionGate } from "@quantgebra/barnowl-http/LoginSessionGate.js";
import type { SessionCookie } from "@quantgebra/barnowl-http/SessionCookie.js";
import type { ApiKeyAuthentication } from "@quantgebra/barnowl-auth/apikey/ApiKeyAuthentication.js";
import type { ApiKeyRecord } from "@quantgebra/barnowl-auth/apikey/ApiKeyRecord.js";
import * as requestEntityManagersModule from "@quantgebra/barnowl-http/RequestEntityManagers.js";
import type { Permissions } from "@quantgebra/yarddog-server/permissions/Permissions.ts";
import { InvitePage } from "@quantgebra/yarddog-server/http/auth/local/InvitePage.ts";
import { LoginPage } from "@quantgebra/yarddog-server/http/auth/LoginPage.ts";
import { LogoutPage } from "@quantgebra/yarddog-server/http/auth/LogoutPage.ts";
import { OidcRedirects } from "@quantgebra/yarddog-server/http/auth/oidc/OidcRedirects.ts";
import { OidcProviders } from "@quantgebra/barnowl-auth/oidc/OidcProviders.js";
import { OidcLoginFlow } from "@quantgebra/barnowl-http/OidcLoginFlow.js";
import type { OidcAuthentication } from "@quantgebra/barnowl-auth/oidc/OidcAuthentication.js";
import { CredentialsPage } from "@quantgebra/yarddog-server/http/pages/CredentialsPage.ts";
import { AuthSettingsPage } from "@quantgebra/yarddog-server/http/auth/AuthSettingsPage.ts";
import { SshPage } from "@quantgebra/yarddog-server/http/pages/SshPage.ts";
import { RolesPage } from "@quantgebra/yarddog-server/http/auth/RolesPage.ts";
import { UsersPage } from "@quantgebra/yarddog-server/http/auth/UsersPage.ts";
import { BoardPage } from "@quantgebra/yarddog-server/http/pages/BoardPage.ts";
import { ConfigRepositoriesPage } from "@quantgebra/yarddog-server/http/pages/ConfigRepositoriesPage.ts";
import { DeploymentsPage } from "@quantgebra/yarddog-server/http/pages/DeploymentsPage.ts";
import { EnvironmentsPage } from "@quantgebra/yarddog-server/http/pages/EnvironmentsPage.ts";
import { LlmToolsPage } from "@quantgebra/yarddog-server/http/pages/LlmToolsPage.ts";
import { ReleasesPage } from "@quantgebra/yarddog-server/http/pages/ReleasesPage.ts";
import { PackageRepositoriesPage } from "@quantgebra/yarddog-server/http/pages/PackageRepositoriesPage.ts";
import { PageRenderer } from "@quantgebra/yarddog-server/http/pages/PageRenderer.ts";
import type { PageResource } from "@quantgebra/yarddog-server/http/pages/PageResource.ts";
import { PipelinesPage } from "@quantgebra/yarddog-server/http/pages/PipelinesPage.ts";
import { ProcessesPage } from "@quantgebra/yarddog-server/http/pages/ProcessesPage.ts";
import { ProcessRunsPage } from "@quantgebra/yarddog-server/http/pages/ProcessRunsPage.ts";
import { ProjectsPage } from "@quantgebra/yarddog-server/http/pages/ProjectsPage.ts";
import { TargetsPage } from "@quantgebra/yarddog-server/http/pages/TargetsPage.ts";
import { WorkersPage } from "@quantgebra/yarddog-server/http/pages/WorkersPage.ts";
import { WorkerTokensPage } from "@quantgebra/yarddog-server/http/pages/WorkerTokensPage.ts";
import type { AuthService } from "@quantgebra/barnowl-auth/AuthService.js";
import type { UserRecord } from "@quantgebra/barnowl-auth/UserRecord.js";
import type { LoginSessionRecord } from "@quantgebra/barnowl-auth/LoginSessionRecord.js";
import type { EntityManager } from "@mikro-orm/core";
import type { Actor } from "@quantgebra/yarddog-runtime/authorization/Actor.ts";
import * as yardDogSessionCookieModule from "@quantgebra/yarddog-server/http/auth/YardDogSessionCookie.ts";
import type { DeployServer } from "@quantgebra/yarddog-server/DeployServer.ts";
import type { ServerVersion } from "@quantgebra/yarddog-server/ServerVersion.ts";
import type { HttpServerConfig, HttpThrottleSettings } from "@quantgebra/yarddog-server/http/HttpServerConfig.ts";
import { RequestThrottle } from "@quantgebra/yarddog-server/http/RequestThrottle.ts";

// =====================================================================================================================
// the http face of a deploy server: it listens on a port and answers requests by calling the deploy server. It only
// translates between http and the deploy server and holds no deployment logic of its own.
export class HttpServer {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // baseline Content-Security-Policy applied to every response; inline styles remain allowed for template style=""
    // attributes while all scripts are loaded from same-origin static files
    private static readonly CONTENT_SECURITY_POLICY: string = [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data:",
        "font-src 'self'",
        "connect-src 'self'",
        "object-src 'none'",
        "base-uri 'self'",
        "frame-ancestors 'none'",
    ].join("; ");

    // -----------------------------------------------------------------------------------------------------------------
    // whether requestPath equals prefix or starts with prefix followed by "/", avoiding prefix collisions such as
    // "/api-docs" matching "/api"
    public static hasPathSegmentPrefix(requestPath: string, prefix: string): boolean {
        return requestPath === prefix || requestPath.startsWith(`${prefix}/`);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // whether an HTTP path belongs to the API-key-protected surface (non-webhook, non-worker, non-health /api routes and /mcp)
    private static isApiKeyProtectedPath(requestPath: string): boolean {
        const isPublicWebhook: boolean = HttpServer.hasPathSegmentPrefix(
            requestPath,
            ConfigRepositoryWebhooksResource.PATH,
        );
        const isWorkerProtocolRoute: boolean = HttpServer.hasPathSegmentPrefix(requestPath, "/api/worker");
        const isApiRoute: boolean = HttpServer.hasPathSegmentPrefix(requestPath, "/api");
        const isExemptApiRoute: boolean = isPublicWebhook || isWorkerProtocolRoute || requestPath === "/api/health";
        const isProtectedApiRoute: boolean = isApiRoute && !isExemptApiRoute;
        const result: boolean = isProtectedApiRoute || McpEndpoint.isMcpPath(requestPath);

        return result;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the deploy server the requests are answered with
    private readonly deployServer: DeployServer;
    // where to listen
    private readonly config: HttpServerConfig;
    // the node server while it is listening, null before start and after stop
    private listeningServer: Server | null = null;
    // logs an error emitted by the node server after it starts listening, so a post-bind socket error does not crash
    private readonly onRuntimeError: (error: Error) => void = (error: Error) => {
        console.error("The http server reported an error:", error);
    };

    // -----------------------------------------------------------------------------------------------------------------
    constructor(
        deployServer: DeployServer,
        config: HttpServerConfig,
    ) {
        this.deployServer = deployServer;
        this.config = config;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the port actually bound, which differs from the configured one when that was 0
    public listeningPort(): number {
        const address: string | AddressInfo | null | undefined = this.listeningServer?.address();

        if (address === null || address === undefined || typeof address === "string") {
            throw new Error("The http server is not listening.");
        }

        return address.port;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // starts listening and settles once the port is bound, or fails when it cannot be, such as when it is in use
    public async start(): Promise<void> {
        if (this.listeningServer !== null) {
            throw new Error("The http server is already started.");
        }

        const app: express.Express = this.createApp();

        await new Promise<void>((resolve, reject) => {
            const server: Server = app.listen(this.config.port, this.config.host);
            const onListening: () => void = () => {
                server.off("error", onStartupError);
                server.on("error", this.onRuntimeError);
                this.listeningServer = server;
                resolve();
            };
            const onStartupError: (error: NodeJS.ErrnoException) => void = (error: NodeJS.ErrnoException) => {
                server.off("listening", onListening);

                if (error.code === "EADDRINUSE") {
                    reject(new Error(`Port ${this.config.port} on ${this.config.host} is already in use.`));
                }
                else {
                    reject(error);
                }
            };

            server.once("listening", onListening);
            server.once("error", onStartupError);
        });
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the routes: the health check, the resources under /api, a json 404 for any other path, and a json 500 that never
    // shows the error
    private createApp(): express.Express {
        const result: express.Express = express.default();

        // no need to tell clients which framework answers, and configure reverse-proxy trust for request.ip
        result.disable("x-powered-by");
        result.set("trust proxy", this.config.trustProxy);
        result.use((_request: express.Request, response: express.Response, next: NextFunction) => {
            response.setHeader("X-Content-Type-Options", "nosniff");
            response.setHeader("X-Frame-Options", "DENY");
            response.setHeader("Referrer-Policy", "same-origin");
            response.setHeader("Content-Security-Policy", HttpServer.CONTENT_SECURITY_POLICY);
            next();
        });

        result.get("/api/health", (_request: express.Request, response: express.Response) => {
            const serverVersion: ServerVersion = this.config.serverVersion;
            response.json({
                status: "ok",
                version: serverVersion.version,
                commit: serverVersion.shortCommit(),
                builtAt: serverVersion.builtAt,
            });
        });

        // the files of the user interface that are served as they are, which need no login since they say nothing, and
        // the pages of the user interface, which are made on the server from the templates in views
        const authService: AuthService | null = this.deployServer.authService;
        const skillsArchive: SkillsArchive = SkillsArchive.fromDirectory(this.config.skillsDirectory);
        let renderer: PageRenderer | null = null;

        if (this.config.uiDirectory !== null) {
            renderer = new PageRenderer(path.join(this.config.uiDirectory, "views"), this.config.serverVersion);
            result.use(express.static(path.join(this.config.uiDirectory, "public")));
        }

        // each request gets an entity manager of its own before any gate or route runs, so that the user whom the gate
        // recognized is the same object in the transactions of the handler
        result.use(requestEntityManagersModule.createRequestHandler(this.deployServer.entityManager));

        const throttleSettings: HttpThrottleSettings = this.config.throttleSettings;
        const webhookThrottle: RequestThrottle = new RequestThrottle({
            maximumCount: throttleSettings.webhookMaximumCount,
            windowMilliseconds: throttleSettings.windowMilliseconds,
        });
        const inviteThrottle: RequestThrottle = new RequestThrottle({
            maximumCount: throttleSettings.inviteMaximumCount,
            windowMilliseconds: throttleSettings.windowMilliseconds,
        });
        const webhookThrottleHandler: express.RequestHandler = webhookThrottle.createRequestHandler(
            (_request: express.Request, response: express.Response, retryAfterSeconds: number) => {
                RequestThrottle.sendJsonRefusal(
                    response,
                    retryAfterSeconds,
                    "Too many webhook requests; try again shortly.",
                );
            },
        );
        const inviteThrottleHandler: express.RequestHandler = inviteThrottle.createRequestHandler(
            (_request: express.Request, response: express.Response, retryAfterSeconds: number) => {
                if (renderer !== null) {
                    response
                        .status(429)
                        .setHeader("Retry-After", String(retryAfterSeconds))
                        .type("html")
                        .send(renderer.renderRefusal(429, "too_many_requests"));
                }
                else {
                    RequestThrottle.sendJsonRefusal(
                        response,
                        retryAfterSeconds,
                        "Too many requests; try again shortly.",
                    );
                }
            },
        );

        result.use((request: express.Request, response: express.Response, next: NextFunction) => {
            if (HttpServer.hasPathSegmentPrefix(request.path, ConfigRepositoryWebhooksResource.PATH)) {
                webhookThrottleHandler(request, response, next);
            }
            else if (HttpServer.hasPathSegmentPrefix(request.path, "/invite")) {
                inviteThrottleHandler(request, response, next);
            }
            else {
                next();
            }
        });

        // with authentication, API keys are verified before body parsing so unauthenticated /api and /mcp requests are
        // rejected without parsing JSON payloads, while login sessions run after form parsing so _csrf can be read
        const permissions: Permissions | null = this.deployServer.permissions;
        const sessionCookie: SessionCookie = yardDogSessionCookieModule.createYardDogSessionCookie(
            this.config.isInsecureHttpAllowed,
        );
        let loginSessionGate: LoginSessionGate<Actor> | null = null;
        let loginSessionRequestHandler: express.RequestHandler | null = null;

        if (authService !== null && permissions !== null) {
            const apiKeyAuthentication: ApiKeyAuthentication | null = this.deployServer.apiKeyAuthentication;

            if (apiKeyAuthentication === null) {
                throw new Error("The server has authentication but no api-key authentication.");
            }

            loginSessionGate = this.createLoginSessionGate(
                authService,
                permissions,
                renderer,
                sessionCookie,
            );
            loginSessionRequestHandler = loginSessionGate.createRequestHandler();

            const apiKeyGate: ApiKeyGate<Actor> = this.createApiKeyGate(apiKeyAuthentication, permissions);
            const apiKeyRequestHandler: express.RequestHandler = apiKeyGate.createRequestHandler();
            const failedApiAuthThrottle: RequestThrottle = new RequestThrottle({
                maximumCount: throttleSettings.failedApiAuthMaximumCount,
                windowMilliseconds: throttleSettings.windowMilliseconds,
            });
            const failedApiAuthThrottleHandler: express.RequestHandler =
                failedApiAuthThrottle.createFailureRequestHandler(
                    401,
                    "Too many failed authentication attempts; try again shortly.",
                );

            result.use((request: express.Request, response: express.Response, next: NextFunction) => {
                if (HttpServer.isApiKeyProtectedPath(request.path)) {
                    failedApiAuthThrottleHandler(
                        request,
                        response,
                        () => apiKeyRequestHandler(request, response, next),
                    );
                }
                else {
                    next();
                }
            });
        }

        // form and JSON bodies are bounded in size; raw bytes on /api/webhooks/* are kept for GitHub HMAC verification
        result.use(
            express.urlencoded({
                extended: false,
                limit: "256kb",
                verify: (request, _response, buffer) => webhookRawBodiesModule.recordIfWebhook(request, buffer),
            }),
        );
        result.use(
            express.json({
                limit: "1mb",
                verify: (request, _response, buffer) => webhookRawBodiesModule.recordIfWebhook(request, buffer),
            }),
        );

        if (loginSessionGate !== null && loginSessionRequestHandler !== null) {
            const activeLoginSessionHandler: express.RequestHandler = loginSessionRequestHandler;

            result.use((request: express.Request, response: express.Response, next: NextFunction) => {
                const isPublicWebhook: boolean = HttpServer.hasPathSegmentPrefix(
                    request.path,
                    ConfigRepositoryWebhooksResource.PATH,
                );
                const isWorkerProtocolRoute: boolean = HttpServer.hasPathSegmentPrefix(request.path, "/api/worker");
                const isWellKnownSkills: boolean = WellKnownSkillsEndpoint.isWellKnownPath(request.path);
                const isHandledOutsideLoginGate: boolean = isPublicWebhook
                    || isWorkerProtocolRoute
                    || isWellKnownSkills
                    || HttpServer.isApiKeyProtectedPath(request.path);

                if (isHandledOutsideLoginGate) {
                    next();
                }
                else {
                    activeLoginSessionHandler(request, response, next);
                }
            });
            this.guardAdministration(result, loginSessionGate.createAdministratorRequestHandler());
        }

        // outbound workdog agent protocol (/api/worker/*) authenticates exclusively with Bearer wd_... tokens
        result.use(
            "/api/worker",
            workerApiRouterModule.createWorkerApiRouter({
                entityManager: (_request: express.Request, response: express.Response) =>
                    requestEntityManagersModule.entityManagerOf(response),
                getTargetRegistry: () => this.deployServer.liveConfiguration.targets,
                workerHub: this.deployServer.workerHub,
                hasFileWatches: false,
            }),
        );

        // each resource of the api is mounted at its own path, and the MCP endpoint shares the same domain resources
        const mcpResources: McpResources = this.createMcpResources();
        const mcpTools: McpTools = new McpTools(this.deployServer, mcpResources);

        for (const resource of this.createResources(mcpResources, skillsArchive)) {
            result.use(resource.path, resource.createRouter());
        }

        const wellKnownSkillsEndpoint: WellKnownSkillsEndpoint = new WellKnownSkillsEndpoint(skillsArchive);
        result.use(
            WellKnownSkillsEndpoint.AGENT_SKILLS_PATH,
            wellKnownSkillsEndpoint.createRouter(WellKnownSkillsEndpoint.AGENT_SKILLS_PATH),
        );
        result.use(
            WellKnownSkillsEndpoint.LEGACY_SKILLS_PATH,
            wellKnownSkillsEndpoint.createRouter(WellKnownSkillsEndpoint.LEGACY_SKILLS_PATH),
        );

        const mcpEndpoint: McpEndpoint = new McpEndpoint(this.deployServer, mcpTools, this.config.serverVersion);
        const mcpRouter: express.Router = mcpEndpoint.createRouter();
        result.use("/mcp", mcpRouter);
        result.use("/api/mcp", mcpRouter);

        if (renderer !== null) {
            result.get("/", (_request: express.Request, response: express.Response) => {
                response.redirect("/board");
            });

            for (const pages of this.createPages(renderer, skillsArchive, mcpTools)) {
                result.use(pages.path, pages.createRouter());
            }

            if (this.deployServer.authService !== null) {
                for (const pages of this.createAuthPages(renderer, sessionCookie)) {
                    result.use(pages.path, pages.createRouter());
                }
            }
        }

        // anything else is not found: a page for a path that is not under /api, /mcp, or /.well-known skills when there
        // is a user interface, and a json answer otherwise
        result.use((request: express.Request, response: express.Response) => {
            const isJsonEndpoint: boolean = HttpServer.hasPathSegmentPrefix(request.path, "/api")
                || McpEndpoint.isMcpPath(request.path)
                || WellKnownSkillsEndpoint.isWellKnownPath(request.path);

            if (renderer !== null && !isJsonEndpoint) {
                response.status(404).type("html").send(renderer.renderNotFound("page"));
            }
            else {
                ApiResource.notFound(response);
            }
        });
        result.use((
            error: unknown,
            request: express.Request,
            response: express.Response,
            _next: NextFunction,
        ) => {
            const status: number | undefined = (error as { status?: number }).status;
            const isClientError: boolean = status !== undefined && status >= 400 && status < 500;

            if (isClientError) {
                if (McpEndpoint.isMcpPath(request.path)) {
                    McpEndpoint.sendParseError(response);
                }
                else if (status === 413) {
                    response.status(413).json({ error: "payload_too_large" });
                }
                else {
                    response.status(status as number).json({ error: "bad_request" });
                }
            }
            else {
                console.error(error);
                response.status(500).json({ error: "internal_error" });
            }
        });

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // makes the gate for the pages, with what YardDog decides: who someone is as an actor, who may come in (whoever may
    // view), and the pages that are open without a login
    private createLoginSessionGate(
        authService: AuthService,
        permissions: Permissions,
        renderer: PageRenderer | null,
        sessionCookie: SessionCookie,
    ): LoginSessionGate<Actor> {
        let renderRefusal: ((status: number, error: string) => string) | null = null;

        if (renderer !== null) {
            renderRefusal = (status: number, error: string) => renderer.renderRefusal(status, error);
        }

        const result: LoginSessionGate<Actor> = new LoginSessionGate<Actor>(
            authService,
            sessionCookie,
            {
                publicPrefixes: ["/login", "/auth/oidc/", "/invite/"],
                loginPath: "/login",
                actorOf: (
                    entityManager: EntityManager,
                    user: UserRecord,
                    loginSession: LoginSessionRecord,
                ) => permissions.actorOfLogin(entityManager, user, loginSession),
                canEnter: (actor: Actor) => actor.can("view"),
                isAdministrator: (actor: Actor) => actor.can("admin"),
                renderRefusal,
            },
        );

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // makes the gate for the api, whose keys act as their user with their assigned and mapped provider roles
    private createApiKeyGate(
        apiKeyAuthentication: ApiKeyAuthentication,
        permissions: Permissions,
    ): ApiKeyGate<Actor> {
        const result: ApiKeyGate<Actor> = new ApiKeyGate<Actor>(
            apiKeyAuthentication,
            {
                actorOf: (
                    entityManager: EntityManager,
                    user: UserRecord,
                    key: ApiKeyRecord,
                ) => permissions.actorOfUser(
                    entityManager,
                    user,
                    key.isReadOnly,
                ),
                canEnter: (actor: Actor) => actor.can("view"),
            },
        );

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // puts the handler that lets only administrators through in front of everything that only they may use: the pages
    // under /admin, the forms and changes of the config repositories, whose list and pages everyone sees, and making
    // service accounts, on the page of the keys where everyone makes their own. This is
    // the one place where the server decides who administers it; the services behind it trust their callers.
    private guardAdministration(app: express.Express, administratorHandler: express.RequestHandler): void {
        app.use("/admin", administratorHandler);
        app.get(["/config/new", "/config/trust-host", "/config/:repositoryId/edit"], administratorHandler);
        app.post(["/config", "/config/*rest"], administratorHandler);
        app.post("/account/keys/service-accounts", administratorHandler);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the domain resources shared between the REST /api/* routes and the /mcp tool handlers
    private createMcpResources(): McpResources {
        return {
            configRepositoriesResource: new ConfigRepositoriesResource(this.deployServer),
            targetsResource: new TargetsResource(this.deployServer),
            packageRepositoriesResource: new PackageRepositoriesResource(this.deployServer),
            environmentsResource: new EnvironmentsResource(this.deployServer),
            pipelinesResource: new PipelinesResource(this.deployServer),
            processesResource: new ProcessesResource(this.deployServer),
            projectsResource: new ProjectsResource(this.deployServer),
            releasesResource: new ReleasesResource(this.deployServer),
            deploymentsResource: new DeploymentsResource(this.deployServer),
            processRunsResource: new ProcessRunsResource(this.deployServer),
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the resources of the api, each of which answers the requests under its own path
    private createResources(mcpResources: McpResources, skillsArchive: SkillsArchive): ApiResource[] {
        return [
            mcpResources.configRepositoriesResource,
            new ConfigRepositoryWebhooksResource(this.deployServer),
            new SkillsResource(this.deployServer, skillsArchive),
            mcpResources.targetsResource,
            new WorkersResource(this.deployServer),
            new WorkerTokensResource(this.deployServer, "/api/worker-tokens"),
            new WorkerTokensResource(this.deployServer, "/api/admin/worker-tokens"),
            mcpResources.packageRepositoriesResource,
            mcpResources.environmentsResource,
            mcpResources.pipelinesResource,
            mcpResources.processesResource,
            mcpResources.projectsResource,
            mcpResources.releasesResource,
            mcpResources.deploymentsResource,
            mcpResources.processRunsResource,
        ];
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the pages of the user interface, each group of which answers the requests under its own path
    private createPages(
        renderer: PageRenderer,
        skillsArchive: SkillsArchive,
        mcpTools: McpTools,
    ): PageResource[] {
        return [
            new BoardPage(this.deployServer, renderer),
            new DeploymentsPage(this.deployServer, renderer),
            new ProcessRunsPage(this.deployServer, renderer),
            new ProjectsPage(this.deployServer, renderer),
            new ReleasesPage(this.deployServer, renderer),
            new PipelinesPage(this.deployServer, renderer),
            new EnvironmentsPage(this.deployServer, renderer),
            new PackageRepositoriesPage(this.deployServer, renderer),
            new TargetsPage(this.deployServer, renderer),
            new WorkersPage(this.deployServer, renderer),
            new WorkerTokensPage(this.deployServer, renderer),
            new ProcessesPage(this.deployServer, renderer),
            new ConfigRepositoriesPage(this.deployServer, renderer),
            new LlmToolsPage(this.deployServer, renderer, skillsArchive, mcpTools),
        ];
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the pages for logging in and out, the invitations, the account and the users, which there are only when there is
    // authentication
    private createAuthPages(
        renderer: PageRenderer,
        sessionCookie: SessionCookie,
    ): PageResource[] {
        const providers: OidcProviders = new OidcProviders();
        const result: PageResource[] = [
            new LoginPage(this.deployServer, renderer, sessionCookie),
            new LogoutPage(this.deployServer, renderer, providers, sessionCookie),
        ];
        const oidcAuthentication: OidcAuthentication | null = this.deployServer.oidcAuthentication;

        if (oidcAuthentication !== null) {
            const oidcLoginFlow: OidcLoginFlow = new OidcLoginFlow(
                providers,
                oidcAuthentication,
                sessionCookie,
                OidcRedirects.PATH,
            );

            result.push(new OidcRedirects(this.deployServer, renderer, oidcLoginFlow));
        }

        result.push(
            new InvitePage(this.deployServer, renderer, sessionCookie),
            new ApiKeysPage(this.deployServer, renderer),
            new AccountPage(this.deployServer, renderer),
            new UsersPage(this.deployServer, renderer),
            new RolesPage(this.deployServer, renderer),
            new SshPage(this.deployServer, renderer),
            new AuthSettingsPage(this.deployServer, renderer),
            new CredentialsPage(this.deployServer, renderer),
        );

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // stops accepting connections and drops idle ones; requests already being answered finish first
    public async stop(): Promise<void> {
        this.deployServer.workerHub.closeAllWaiters();
        const server: Server | null = this.listeningServer;

        // clear the reference before closing so a second stop() is a harmless no-op
        this.listeningServer = null;

        if (server !== null) {
            try {
                await new Promise<void>((resolve, reject) => {
                    server.close((error?: Error) => {
                        if (error !== undefined) {
                            reject(error);
                        }
                        else {
                            resolve();
                        }
                    });
                    server.closeIdleConnections();
                });
            }
            finally {
                server.off("error", this.onRuntimeError);
            }
        }
    }
}

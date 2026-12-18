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
import { McpEndpoint } from "@quantgebra/yarddog-server/http/mcp/McpEndpoint.ts";
import { McpTools } from "@quantgebra/yarddog-server/http/mcp/McpTools.ts";
import type { McpResources } from "@quantgebra/yarddog-server/http/mcp/McpTools.ts";
import { SkillsArchive } from "@quantgebra/yarddog-server/http/skills/SkillsArchive.ts";
import { AccountPage } from "@quantgebra/yarddog-server/http/auth/AccountPage.ts";
import { ApiKeysPage } from "@quantgebra/yarddog-server/http/auth/apikey/ApiKeysPage.ts";
import { ApiKeyGate } from "@quantgebra/barnowl-http/ApiKeyGate.js";
import { LoginSessionGate } from "@quantgebra/barnowl-http/LoginSessionGate.js";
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
import type { AuthService } from "@quantgebra/barnowl-auth/AuthService.js";
import type { UserRecord } from "@quantgebra/barnowl-auth/UserRecord.js";
import type { LoginSessionRecord } from "@quantgebra/barnowl-auth/LoginSessionRecord.js";
import type { EntityManager } from "@mikro-orm/core";
import type { Actor } from "@quantgebra/yarddog-runtime/authorization/Actor.ts";
import * as yardDogSessionCookieModule from "@quantgebra/yarddog-server/http/auth/YardDogSessionCookie.ts";
import type { DeployServer } from "@quantgebra/yarddog-server/DeployServer.ts";
import type { ServerVersion } from "@quantgebra/yarddog-server/ServerVersion.ts";
import type { HttpServerConfig } from "@quantgebra/yarddog-server/http/HttpServerConfig.ts";

// =====================================================================================================================
// the http face of a deploy server: it listens on a port and answers requests by calling the deploy server. It only
// translates between http and the deploy server and holds no deployment logic of its own.
export class HttpServer {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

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

        // no need to tell clients which framework answers
        result.disable("x-powered-by");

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

        // what a request carries is read before the gate looks at it, since the secret of a login is in a form or a
        // header; raw bytes on /api/webhooks/* are kept for GitHub HMAC signature verification
        result.use(
            express.urlencoded({
                extended: false,
                verify: (request, _response, buffer) => webhookRawBodiesModule.recordIfWebhook(request, buffer),
            }),
        );
        result.use(
            express.json({
                verify: (request, _response, buffer) => webhookRawBodiesModule.recordIfWebhook(request, buffer),
            }),
        );

        // each request gets an entity manager of its own, which the gate and the pages open their transactions on, so
        // that the user whom the gate recognized is the same object in the transactions of the page
        result.use(requestEntityManagersModule.createRequestHandler(this.deployServer.entityManager));

        // with authentication, everything below is behind the gate for its credential: api keys on the api, login
        // sessions everywhere else
        const permissions: Permissions | null = this.deployServer.permissions;

        if (authService !== null && permissions !== null) {
            const apiKeyAuthentication: ApiKeyAuthentication | null = this.deployServer.apiKeyAuthentication;

            if (apiKeyAuthentication === null) {
                throw new Error("The server has authentication but no api-key authentication.");
            }

            const loginSessionGate: LoginSessionGate<Actor> = this.createLoginSessionGate(
                authService,
                permissions,
                renderer,
            );
            const apiKeyGate: ApiKeyGate<Actor> = this.createApiKeyGate(apiKeyAuthentication, permissions);
            const loginSessionRequestHandler: express.RequestHandler = loginSessionGate.createRequestHandler();
            const apiKeyRequestHandler: express.RequestHandler = apiKeyGate.createRequestHandler();

            result.use((request: express.Request, response: express.Response, next: NextFunction) => {
                const isPublicWebhook: boolean = request.path.startsWith(ConfigRepositoryWebhooksResource.PATH);
                const isApiKeyProtected: boolean = request.path.startsWith("/api")
                    || McpEndpoint.isMcpPath(request.path);

                if (isPublicWebhook) {
                    next();
                }
                else if (isApiKeyProtected) {
                    apiKeyRequestHandler(request, response, next);
                }
                else {
                    loginSessionRequestHandler(request, response, next);
                }
            });
            this.guardAdministration(result, loginSessionGate.createAdministratorRequestHandler());
        }

        // each resource of the api is mounted at its own path, and the MCP endpoint shares the same domain resources
        const mcpResources: McpResources = this.createMcpResources();
        const mcpTools: McpTools = new McpTools(this.deployServer, mcpResources);

        for (const resource of this.createResources(mcpResources, skillsArchive)) {
            result.use(resource.path, resource.createRouter());
        }

        const mcpEndpoint: McpEndpoint = new McpEndpoint(this.deployServer, mcpTools, this.config.serverVersion);
        const mcpRouter: express.Router = mcpEndpoint.createRouter();
        result.use("/mcp", mcpRouter);
        result.use("/api/mcp", mcpRouter);

        if (renderer !== null) {
            result.get("/", (_request: express.Request, response: express.Response) => {
                response.redirect("/deployments");
            });

            for (const pages of this.createPages(renderer, skillsArchive, mcpTools)) {
                result.use(pages.path, pages.createRouter());
            }

            if (this.deployServer.authService !== null) {
                for (const pages of this.createAuthPages(renderer, skillsArchive)) {
                    result.use(pages.path, pages.createRouter());
                }
            }
        }

        // anything else is not found: a page for a path that is not under /api or /mcp when there is a user interface,
        // and a json answer otherwise
        result.use((request: express.Request, response: express.Response) => {
            const isJsonEndpoint: boolean = request.path.startsWith("/api") || McpEndpoint.isMcpPath(request.path);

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
    ): LoginSessionGate<Actor> {
        let renderRefusal: ((status: number, error: string) => string) | null = null;

        if (renderer !== null) {
            renderRefusal = (status: number, error: string) => renderer.renderRefusal(status, error);
        }

        const result: LoginSessionGate<Actor> = new LoginSessionGate<Actor>(
            authService,
            yardDogSessionCookieModule.YARDDOG_SESSION_COOKIE,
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
            new ProcessesPage(this.deployServer, renderer),
            new ConfigRepositoriesPage(this.deployServer, renderer),
            new LlmToolsPage(this.deployServer, renderer, skillsArchive, mcpTools),
        ];
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the pages for logging in and out, the invitations, the account and the users, which there are only when there is
    // authentication
    private createAuthPages(renderer: PageRenderer, skillsArchive: SkillsArchive): PageResource[] {
        const providers: OidcProviders = new OidcProviders();
        const result: PageResource[] = [
            new LoginPage(this.deployServer, renderer),
            new LogoutPage(this.deployServer, renderer, providers),
        ];
        const oidcAuthentication: OidcAuthentication | null = this.deployServer.oidcAuthentication;

        if (oidcAuthentication !== null) {
            const oidcLoginFlow: OidcLoginFlow = new OidcLoginFlow(
                providers,
                oidcAuthentication,
                yardDogSessionCookieModule.YARDDOG_SESSION_COOKIE,
                OidcRedirects.PATH,
            );

            result.push(new OidcRedirects(this.deployServer, renderer, oidcLoginFlow));
        }

        result.push(
            new InvitePage(this.deployServer, renderer),
            new ApiKeysPage(this.deployServer, renderer, skillsArchive),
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

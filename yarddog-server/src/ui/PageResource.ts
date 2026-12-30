import * as express from "express";
import type { EntityReadme } from "@quantgebra/workdog-config/loading/entity-readme.js";
import * as stepSummaryMarkdownModule from "@quantgebra/workdog-http/ui/step-summary-markdown.js";
import type { RunStatus } from "@quantgebra/workdog-runtime/records/run-status.js";
import type { ConfigSource } from "@quantgebra/yarddog-config/loading/ConfigRepositories.ts";
import type { DeployServer } from "../server/DeployServer.js";
import type { RoleService } from "@quantgebra/barnowl-rbac/RoleService.js";
import type { ApiKeyAuthentication } from "@quantgebra/barnowl-auth/apikey/ApiKeyAuthentication.js";
import type { LocalAuthentication } from "@quantgebra/barnowl-auth/local/LocalAuthentication.js";
import type { OidcAuthentication } from "@quantgebra/barnowl-auth/oidc/OidcAuthentication.js";
import type { AuthService } from "@quantgebra/barnowl-auth/AuthService.js";
import type { PageHead, PageRenderer, UserMenu } from "./PageRenderer.js";
import * as userLoginSessionAndActorsModule from "@quantgebra/barnowl-http/UserLoginSessionAndActors.js";
import type { UserLoginSessionAndActor } from "@quantgebra/barnowl-http/UserLoginSessionAndActors.js";
import type { Actor } from "@quantgebra/yarddog-runtime/authorization/Actor.ts";

// =====================================================================================================================
// rendered XSS-safe HTML and config origin for an entity's attached Markdown README
export type EntityReadmeView = {
    html: string;
    origin: ConfigSource | null;
};

// =====================================================================================================================
// one group of pages of the user interface, such as the deployments: the routes under one path, answered by reading
// from the deploy server and rendering a template. The pages are made on the server, so the http server holds a list of
// them like it does of the resources of the api.
export abstract class PageResource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // where the pages are mounted, such as /deployments
    public abstract readonly path: string;
    // the deploy server that the pages show
    protected readonly deployServer: DeployServer;
    // makes html of a template and a model
    protected readonly renderer: PageRenderer;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(deployServer: DeployServer, renderer: PageRenderer) {
        this.deployServer = deployServer;
        this.renderer = renderer;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // adds the routes of the pages to a router, whose paths are relative to the path of the pages
    protected abstract routes(router: express.Router): void;

    // -----------------------------------------------------------------------------------------------------------------
    // the router with the routes of the pages, to be mounted at their path
    public createRouter(): express.Router {
        const result: express.Router = express.Router();

        this.routes(result);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // makes the handler of a route that runs an async function, whose failure is passed on to the error handler of the
    // http server
    protected createRequestHandler(
        work: (request: express.Request, response: express.Response) => Promise<void>,
    ): express.RequestHandler {
        const result: express.RequestHandler = (
            request: express.Request,
            response: express.Response,
            next: express.NextFunction,
        ): void => {
            work(request, response).catch(next);
        };

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the text of a query parameter; undefined when it is left out, empty, or not a single piece of text
    protected queryText(request: express.Request, name: string): string | undefined {
        let result: string | undefined = undefined;
        const value: unknown = request.query[name];

        if (typeof value === "string" && value !== "") {
            result = value;
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the status in the query; undefined when it is left out or is not a status
    protected queryStatus(request: express.Request): RunStatus | undefined {
        let result: RunStatus | undefined = undefined;
        const text: string | undefined = this.queryText(request, "status");

        if (text === "queued" || text === "running" || text === "success" || text === "failure") {
            result = text;
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // renders an entity's attached Markdown README to XSS-safe HTML alongside its config origin; null when absent
    protected readmeViewOf(readme: EntityReadme | null): EntityReadmeView | null {
        let result: EntityReadmeView | null = null;

        if (readme !== null) {
            result = {
                html: stepSummaryMarkdownModule.renderMarkdownHtml(readme.markdown),
                origin: this.deployServer.originOf(readme.path),
            };
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // whether ?tab=readme was requested for an entity that has a README attached
    protected isReadmeTabSelected(request: express.Request, hasReadme: boolean): boolean {
        const requestedTab: string | undefined = this.queryText(request, "tab");
        const result: boolean = hasReadme && requestedTab === "readme";

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the authentication of the server; the pages that need it are only made when there is one
    protected get authService(): AuthService {
        const result: AuthService | null = this.deployServer.authService;

        if (result === null) {
            throw new Error("There is no authentication on this server.");
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // logging in with an account of this server; the pages that need it are only made when there is authentication
    protected get localAuthentication(): LocalAuthentication {
        const result: LocalAuthentication | null = this.deployServer.localAuthentication;

        if (result === null) {
            throw new Error("There is no authentication on this server.");
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // acting with api keys; the pages that need it are only made when there is authentication
    protected get apiKeyAuthentication(): ApiKeyAuthentication {
        const result: ApiKeyAuthentication | null = this.deployServer.apiKeyAuthentication;

        if (result === null) {
            throw new Error("There is no authentication on this server.");
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the roles of users; the pages that need it are only made when there is authentication
    protected get roleService(): RoleService {
        const result: RoleService | null = this.deployServer.roleService;

        if (result === null) {
            throw new Error("There is no authentication on this server.");
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // logging in through an OIDC provider; the pages that need it are only made when there is authentication
    protected get oidcAuthentication(): OidcAuthentication {
        const result: OidcAuthentication | null = this.deployServer.oidcAuthentication;

        if (result === null) {
            throw new Error("There is no authentication on this server.");
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the secret that forms of the login carry, empty when there is no login
    protected csrfToken(response: express.Response): string {
        return userLoginSessionAndActorsModule.userLoginSessionAndActorOf(response)?.loginSession.csrfToken ?? "";
    }

    // -----------------------------------------------------------------------------------------------------------------
    // what the shell shows about the person who is logged in, null when nobody is
    protected userMenu(response: express.Response): UserMenu | null {
        let result: UserMenu | null = null;
        const userLoginSessionAndActor: UserLoginSessionAndActor<Actor> | null =
            userLoginSessionAndActorsModule.userLoginSessionAndActorOf(response);

        if (userLoginSessionAndActor !== null) {
            const isAdministrator: boolean = userLoginSessionAndActor.actor.can("admin");
            const sourceLabel: string = userLoginSessionAndActor.user.issuer === "local" ? "local" : "sso";
            const roleSuffix: string = isAdministrator ? " · admin" : "";
            result = {
                displayName: userLoginSessionAndActor.user.displayName,
                subtitle: `${sourceLabel}${roleSuffix}`,
                csrfToken: userLoginSessionAndActor.loginSession.csrfToken,
                isAdministrator,
            };
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // answers with the page that a template makes of a model, with the person who is logged in in its shell
    protected send<TModel extends object>(
        response: express.Response,
        view: string,
        head: PageHead,
        model: TModel,
        status: number = 200,
    ): void {
        const shellHead: PageHead = {
            ...head,
            user: head.user ?? this.userMenu(response),
        };

        response.status(status).type("html").send(this.renderer.render(view, shellHead, model));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // answers with the page that says the request is refused, because the person may not do it
    protected forbidden(response: express.Response): void {
        response.status(403).type("html").send(this.renderer.renderRefusal(403, "forbidden"));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the address that is safe to send a person to after they log in: a path of this server and nothing else, so that a
    // link cannot make someone log in and then land on another site
    protected safeNext(value: unknown): string {
        let result: string = "/";

        if (typeof value === "string" && value.startsWith("/") && !value.startsWith("//") && !value.includes("\\")) {
            result = value;
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // answers with the page for something that is not there, with the status 404
    protected notFound(response: express.Response, what: string): void {
        response.status(404).type("html").send(this.renderer.renderNotFound(what));
    }
}

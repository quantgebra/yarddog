import type * as express from "express";
import type { EntityManager } from "@mikro-orm/core";
import { OidcProviderRecord } from "@quantgebra/barnowl-auth/oidc/OidcProviderRecord.js";
import type { LocalLoginOutcome } from "@quantgebra/barnowl-auth/local/LocalAuthentication.js";
import type { SessionCookie } from "@quantgebra/barnowl-http/SessionCookie.js";
import type { DeployServer } from "@quantgebra/yarddog-server/DeployServer.ts";
import type { PageRenderer } from "@quantgebra/yarddog-server/http/pages/PageRenderer.ts";
import { PageResource } from "@quantgebra/yarddog-server/http/pages/PageResource.ts";
import * as userLoginSessionAndActorsModule from "@quantgebra/barnowl-http/UserLoginSessionAndActors.js";
import * as requestEntityManagersModule from "@quantgebra/barnowl-http/RequestEntityManagers.js";

// =====================================================================================================================
// what the page for logging in is shown with
type LoginModel = {
    hasLocalAccounts: boolean;
    hasProviders: boolean;
    hasBothWays: boolean;
    providers: { name: string; label: string }[];
    next: string;
    nextEncoded: string;
    error: string | null;
};

// =====================================================================================================================
// the one page for logging in, under /login, whichever way people log in: the user name and password of an account of
// this server, when there are any, and a button for each OIDC provider, which leads to its redirects (OidcRedirects)
export class LoginPage extends PageResource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // where the pages are mounted
    public readonly path: string = "/login";
    // the session cookie helper configured for this HTTP server
    private readonly sessionCookie: SessionCookie;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(deployServer: DeployServer, renderer: PageRenderer, sessionCookie: SessionCookie) {
        super(deployServer, renderer);
        this.sessionCookie = sessionCookie;
    }

    // -----------------------------------------------------------------------------------------------------------------
    protected routes(router: express.Router): void {
        router.get("/", this.createRequestHandler((request, response) => this.view(request, response)));
        router.post("/", this.createRequestHandler((request, response) => this.submit(request, response)));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /: the page, or the page that the person came for when they are logged in already
    private async view(request: express.Request, response: express.Response): Promise<void> {
        const nextPath: string = this.safeNext(request.query.next);

        if (userLoginSessionAndActorsModule.userLoginSessionAndActorOf(response) === null) {
            await this.show(response, nextPath, null, 200);
        }
        else {
            response.redirect(303, nextPath);
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // shows the page, with what went wrong with the last attempt when there was one, read in a transaction of its own
    private async show(
        response: express.Response,
        nextPath: string,
        error: string | null,
        status: number,
    ): Promise<void> {
        const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
        const model: LoginModel = await requestEntityManager.transactional(
            (entityManager: EntityManager) => this.modelOf(entityManager, nextPath, error),
        );

        this.send(
            response,
            "login",
            {
                title: "Log in",
                section: "",
                isLive: false,
                user: null,
                isBare: true,
            },
            model,
            status,
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // what the page shows, read in the caller's transaction: the ways of logging in that it offers, which are the
    // providers, and the password form when there are accounts of this server
    private async modelOf(entityManager: EntityManager, nextPath: string, error: string | null): Promise<LoginModel> {
        const providers: OidcProviderRecord[] = await OidcProviderRecord.listAll(entityManager);
        const hasLocalAccounts: boolean = await this.localAuthentication.hasAccounts(entityManager);
        const hasProviders: boolean = providers.length > 0;
        const result: LoginModel = {
            hasLocalAccounts,
            hasProviders,
            hasBothWays: hasLocalAccounts && hasProviders,
            providers: providers.map((provider) => ({
                name: provider.name,
                label: provider.label,
            })),
            next: nextPath,
            nextEncoded: encodeURIComponent(nextPath),
            error,
        };

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // POST /: logs in with the user name and password, and sends the person where they were going
    private async submit(request: express.Request, response: express.Response): Promise<void> {
        const nextPath: string = this.safeNext(request.body?.next);
        const username: string = String(request.body?.username ?? "");
        const password: string = String(request.body?.password ?? "");
        const address: string = request.ip ?? "unknown";
        const userAgent: string | null = request.get("user-agent") ?? null;
        const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
        const outcome: LocalLoginOutcome = await requestEntityManager.transactional(
            (entityManager: EntityManager) => this.localAuthentication.login(
                entityManager,
                username,
                password,
                address,
                userAgent,
            ),
        );

        if (outcome.kind === "logged-in") {
            this.sessionCookie.set(response, outcome.loginSession);
            response.redirect(303, nextPath);
        }
        else if (outcome.kind === "throttled") {
            response.setHeader("Retry-After", String(outcome.retryAfterSeconds));
            await this.show(response, nextPath, outcome.message, 429);
        }
        else {
            await this.show(response, nextPath, outcome.message, 401);
        }
    }
}

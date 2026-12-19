import type * as express from "express";
import type { EntityManager } from "@mikro-orm/core";
import * as requestOriginModule from "@quantgebra/barnowl-http/RequestOrigin.js";
import type { SessionCookie } from "@quantgebra/barnowl-http/SessionCookie.js";
import type { OidcProvider } from "@quantgebra/barnowl-auth/oidc/OidcProvider.js";
import type { OidcProviders } from "@quantgebra/barnowl-auth/oidc/OidcProviders.js";
import { PageResource } from "@quantgebra/yarddog-server/http/pages/PageResource.ts";
import type { DeployServer } from "@quantgebra/yarddog-server/DeployServer.ts";
import type { PageRenderer } from "@quantgebra/yarddog-server/http/pages/PageRenderer.ts";
import * as userLoginSessionAndActorsModule from "@quantgebra/barnowl-http/UserLoginSessionAndActors.js";
import * as requestEntityManagersModule from "@quantgebra/barnowl-http/RequestEntityManagers.js";

// =====================================================================================================================
// logging out, at /logout: the login ends, and, for a person who logged in through a provider that is set to end its
// own login too, they are sent there next
export class LogoutPage extends PageResource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // where the pages are mounted
    public readonly path: string = "/logout";
    // the providers, for ending their login too
    private readonly providers: OidcProviders;
    // the session cookie helper configured for this HTTP server
    private readonly sessionCookie: SessionCookie;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(
        deployServer: DeployServer,
        renderer: PageRenderer,
        providers: OidcProviders,
        sessionCookie: SessionCookie,
    ) {
        super(deployServer, renderer);
        this.providers = providers;
        this.sessionCookie = sessionCookie;
    }

    // -----------------------------------------------------------------------------------------------------------------
    protected routes(router: express.Router): void {
        router.post("/", this.createRequestHandler((request, response) => this.submit(request, response)));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // POST /: ends the login of the cookie
    private async submit(request: express.Request, response: express.Response): Promise<void> {
        const token: string | undefined = this.sessionCookie.tokenOf(request);
        const providerId: string | undefined =
            userLoginSessionAndActorsModule.userLoginSessionAndActorOf(response)?.loginSession.providerId;
        const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
        let destination: string = "/login";

        if (token !== undefined) {
            await requestEntityManager.transactional(
                (entityManager: EntityManager) => this.authService.endLoginSession(entityManager, token),
            );
        }

        this.sessionCookie.clear(response);

        if (providerId !== undefined) {
            const foundProvider: OidcProvider | undefined = await requestEntityManager.transactional(
                (entityManager: EntityManager) => this.providers.findById(entityManager, providerId),
            );

            if (foundProvider !== undefined) {
                const loginAddress: string = `${requestOriginModule.originOf(request)}/login`;
                const address: string | null = await foundProvider.logoutUrl(loginAddress);

                if (address !== null) {
                    destination = address;
                }
            }
        }

        response.redirect(303, destination);
    }
}

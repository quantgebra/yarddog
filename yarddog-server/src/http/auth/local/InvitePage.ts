import type * as express from "express";
import type { EntityManager } from "@mikro-orm/core";
import { AuthError } from "@quantgebra/barnowl-auth/AuthError.js";
import type { LoginSessionRecord } from "@quantgebra/barnowl-auth/LoginSessionRecord.js";
import type { InviteInfo } from "@quantgebra/barnowl-auth/local/LocalAuthentication.js";
import type { SessionCookie } from "@quantgebra/barnowl-http/SessionCookie.js";
import type { DeployServer } from "@quantgebra/yarddog-server/DeployServer.ts";
import type { PageRenderer } from "@quantgebra/yarddog-server/http/pages/PageRenderer.ts";
import { PageResource } from "@quantgebra/yarddog-server/http/pages/PageResource.ts";
import * as requestEntityManagersModule from "@quantgebra/barnowl-http/RequestEntityManagers.js";

// =====================================================================================================================
// what the page of an invitation is shown with
type InviteModel = {
    isValid: boolean;
    isReset: boolean;
    token: string;
    username: string;
    displayName: string;
    error: string | null;
};

// =====================================================================================================================
// the pages of the links under /invite that administrators give to people: the person chooses the password of their
// account of this server, which logs them in
export class InvitePage extends PageResource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // where the pages are mounted
    public readonly path: string = "/invite";
    // the session cookie helper configured for this HTTP server
    private readonly sessionCookie: SessionCookie;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(deployServer: DeployServer, renderer: PageRenderer, sessionCookie: SessionCookie) {
        super(deployServer, renderer);
        this.sessionCookie = sessionCookie;
    }

    // -----------------------------------------------------------------------------------------------------------------
    protected routes(router: express.Router): void {
        router.get("/:token", this.createRequestHandler((request, response) => this.view(request, response)));
        router.post("/:token", this.createRequestHandler((request, response) => this.submit(request, response)));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /{token}: the page
    private async view(request: express.Request, response: express.Response): Promise<void> {
        await this.show(response, String(request.params.token), null, 200);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // shows the page of a link, with what went wrong with the last attempt when there was one
    private async show(
        response: express.Response,
        token: string,
        error: string | null,
        status: number,
    ): Promise<void> {
        const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
        const info: InviteInfo | null = await requestEntityManager.transactional(
            (entityManager: EntityManager) => this.localAuthentication.inviteInfo(entityManager, token),
        );
        const model: InviteModel = {
            isValid: info !== null,
            isReset: info?.purpose === "reset",
            token,
            username: info?.username ?? "",
            displayName: info?.displayName ?? "",
            error,
        };

        this.send(
            response,
            "invite",
            {
                title: "Choose a password",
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
    // POST /{token}: chooses the password, which logs the person in
    private async submit(request: express.Request, response: express.Response): Promise<void> {
        const token: string = String(request.params.token);
        const password: string = String(request.body?.password ?? "");

        if (password !== String(request.body?.confirm ?? "")) {
            await this.show(response, token, "The two passwords are not the same.", 400);
        }
        else {
            try {
                const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
                const loginSession: LoginSessionRecord = await requestEntityManager.transactional(
                    (entityManager: EntityManager) => this.localAuthentication.acceptInvite(
                        entityManager,
                        token,
                        password,
                        {
                            address: request.ip ?? null,
                            userAgent: request.get("user-agent") ?? null,
                        },
                    ),
                );

                this.sessionCookie.set(response, loginSession);
                response.redirect(303, "/");
            }
            catch (error) {
                if (error instanceof AuthError) {
                    await this.show(response, token, error.message, 400);
                }
                else {
                    throw error;
                }
            }
        }
    }
}

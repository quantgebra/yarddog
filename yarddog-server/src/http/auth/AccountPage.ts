import type * as express from "express";
import type { EntityManager } from "@mikro-orm/core";
import type { LoginSessionRecord } from "@quantgebra/barnowl-auth/LoginSessionRecord.js";
import { AuthError } from "@quantgebra/barnowl-auth/AuthError.js";
import { AuthService } from "@quantgebra/barnowl-auth/AuthService.js";
import { OidcProviderRecord } from "@quantgebra/barnowl-auth/oidc/OidcProviderRecord.js";
import { RoleMappingRecord } from "@quantgebra/barnowl-rbac/RoleMappingRecord.js";
import { UserRoleRecord } from "@quantgebra/barnowl-rbac/UserRoleRecord.js";
import { PageResource } from "@quantgebra/yarddog-server/http/pages/PageResource.ts";
import type { UserLoginSessionAndActor } from "@quantgebra/barnowl-http/UserLoginSessionAndActors.js";
import type { Actor } from "@quantgebra/yarddog-runtime/authorization/Actor.ts";
import * as userLoginSessionAndActorsModule from "@quantgebra/barnowl-http/UserLoginSessionAndActors.js";
import * as requestEntityManagersModule from "@quantgebra/barnowl-http/RequestEntityManagers.js";

// =====================================================================================================================
// one row explaining how the signed-in user obtained a role (or saw an unmapped provider group)
type AccountAccessTraceView = {
    sourceLabel: string;
    isOidc: boolean;
    groupName: string | null;
    mappedRoleNames: string[];
    isUnmapped: boolean;
};

// =====================================================================================================================
// what the page of the account is shown with
type AccountModel = {
    displayName: string;
    username: string;
    email: string | null;
    providerName: string;
    isLocalLogin: boolean;
    roleNames: string[];
    traces: AccountAccessTraceView[];
    hasTraces: boolean;
    canChangePassword: boolean;
    csrfToken: string;
    error: string | null;
    isChanged: boolean;
};

// =====================================================================================================================
// the account of the person who is logged in, at /account: who they are, their effective roles and access trace, and,
// for an account of this server, changing the password
export class AccountPage extends PageResource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // where the pages are mounted
    public readonly path: string = "/account";

    // -----------------------------------------------------------------------------------------------------------------
    protected routes(router: express.Router): void {
        router.get("/", this.createRequestHandler((request, response) => this.view(request, response)));
        router.post(
            "/password",
            this.createRequestHandler((request, response) => this.changePassword(request, response)),
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /: the page
    private async view(_request: express.Request, response: express.Response): Promise<void> {
        const userLoginSessionAndActor: UserLoginSessionAndActor<Actor> | null =
            userLoginSessionAndActorsModule.userLoginSessionAndActorOf(response);

        if (userLoginSessionAndActor !== null) {
            await this.show(response, userLoginSessionAndActor, null, false, 200);
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // shows the page
    private async show(
        response: express.Response,
        userLoginSessionAndActor: UserLoginSessionAndActor<Actor>,
        error: string | null,
        isChanged: boolean,
        status: number,
    ): Promise<void> {
        const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
        const model: AccountModel = await requestEntityManager.transactional(
            (entityManager: EntityManager) => this.modelOf(
                entityManager,
                userLoginSessionAndActor,
                error,
                isChanged,
            ),
        );

        this.send(
            response,
            "account",
            {
                title: "Your account",
                section: "",
                isLive: false,
            },
            model,
            status,
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // reads the signed-in user's provider details and effective role traces in one transaction
    private async modelOf(
        entityManager: EntityManager,
        userLoginSessionAndActor: UserLoginSessionAndActor<Actor>,
        error: string | null,
        isChanged: boolean,
    ): Promise<AccountModel> {
        const providerId: string = userLoginSessionAndActor.loginSession.providerId;
        const isLocalLogin: boolean = providerId === AuthService.LOCAL;
        let providerName: string = "local";

        if (!isLocalLogin) {
            const provider: OidcProviderRecord | null = await OidcProviderRecord.findById(entityManager, providerId);
            providerName = provider?.name ?? "a provider that has been removed";
        }

        const directRoles: string[] = (
            await UserRoleRecord.roleNamesByUser(entityManager, userLoginSessionAndActor.user.id)
        ).sort();
        const traces: AccountAccessTraceView[] = [];

        if (!isLocalLogin) {
            for (const groupName of userLoginSessionAndActor.loginSession.providerGroupNames) {
                const mappedRoles: string[] = await RoleMappingRecord.mappedRoleNames(
                    entityManager,
                    providerId,
                    [groupName],
                );
                traces.push({
                    sourceLabel: providerName,
                    isOidc: true,
                    groupName,
                    mappedRoleNames: mappedRoles,
                    isUnmapped: mappedRoles.length === 0,
                });
            }
        }

        for (const roleName of directRoles) {
            traces.push({
                sourceLabel: "direct assignment",
                isOidc: false,
                groupName: null,
                mappedRoleNames: [roleName],
                isUnmapped: false,
            });
        }

        const result: AccountModel = {
            displayName: userLoginSessionAndActor.user.displayName,
            username: userLoginSessionAndActor.user.username,
            email: userLoginSessionAndActor.user.email,
            providerName,
            isLocalLogin,
            roleNames: userLoginSessionAndActor.actor.roleNames,
            traces,
            hasTraces: traces.length > 0,
            canChangePassword: isLocalLogin,
            csrfToken: userLoginSessionAndActor.loginSession.csrfToken,
            error,
            isChanged,
        };

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // POST /password: changes the password
    private async changePassword(request: express.Request, response: express.Response): Promise<void> {
        const userLoginSessionAndActor: UserLoginSessionAndActor<Actor> | null =
            userLoginSessionAndActorsModule.userLoginSessionAndActorOf(response);

        if (userLoginSessionAndActor !== null) {
            const password: string = String(request.body?.password ?? "");

            if (password !== String(request.body?.confirm ?? "")) {
                await this.show(response, userLoginSessionAndActor, "The two passwords are not the same.", false, 400);
            }
            else {
                try {
                    const loginSession: LoginSessionRecord = userLoginSessionAndActor.loginSession;
                    const currentPassword: string = String(request.body?.current ?? "");
                    const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);

                    await requestEntityManager.transactional(
                        (entityManager: EntityManager) => this.localAuthentication.changePassword(
                            entityManager,
                            loginSession,
                            currentPassword,
                            password,
                        ),
                    );
                    await this.show(response, userLoginSessionAndActor, null, true, 200);
                }
                catch (error) {
                    if (error instanceof AuthError) {
                        await this.show(response, userLoginSessionAndActor, error.message, false, 400);
                    }
                    else {
                        throw error;
                    }
                }
            }
        }
    }
}

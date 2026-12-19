import type * as express from "express";
import type { EntityManager } from "@mikro-orm/core";
import { ApiKeyRecord } from "@quantgebra/barnowl-auth/apikey/ApiKeyRecord.js";
import { AuthService } from "@quantgebra/barnowl-auth/AuthService.js";
import { AuthError } from "@quantgebra/barnowl-auth/AuthError.js";
import { OidcProviderRecord } from "@quantgebra/barnowl-auth/oidc/OidcProviderRecord.js";
import type { InviteLink, UserAndInviteLink } from "@quantgebra/barnowl-auth/local/LocalAuthentication.js";
import { UserRecord } from "@quantgebra/barnowl-auth/UserRecord.js";
import type { ServiceAccountInput } from "@quantgebra/barnowl-auth/UserRecord.js";
import { RoleMappingRecord } from "@quantgebra/barnowl-rbac/RoleMappingRecord.js";
import { RoleRecord } from "@quantgebra/barnowl-rbac/RoleRecord.js";
import type { RoleView } from "@quantgebra/barnowl-rbac/RoleService.js";
import { UserRoleRecord } from "@quantgebra/barnowl-rbac/UserRoleRecord.js";
import * as requestEntityManagersModule from "@quantgebra/barnowl-http/RequestEntityManagers.js";
import * as requestOriginModule from "@quantgebra/barnowl-http/RequestOrigin.js";
import type { UserLoginSessionAndActor } from "@quantgebra/barnowl-http/UserLoginSessionAndActors.js";
import * as userLoginSessionAndActorsModule from "@quantgebra/barnowl-http/UserLoginSessionAndActors.js";
import type { Actor } from "@quantgebra/yarddog-runtime/authorization/Actor.ts";
import * as pageFormatModule from "@quantgebra/yarddog-server/http/pages/PageFormat.ts";
import type { TimeView } from "@quantgebra/yarddog-server/http/pages/PageFormat.ts";
import { PageResource } from "@quantgebra/yarddog-server/http/pages/PageResource.ts";
import type { RuleService, RulesView } from "@quantgebra/yarddog-server/permissions/RuleService.ts";

// =====================================================================================================================
// one checkbox item in a grouped role picker
type RoleCheckboxView = {
    name: string;
    description: string;
    isChecked: boolean;
    isViaOidc: boolean;
};

// =====================================================================================================================
// a user row in the filterable /admin/users directory
type UserRowView = {
    id: string;
    username: string;
    displayName: string;
    issuer: string;
    providerName: string | null;
    kindAttr: string;
    statusAttr: string;
    isLocal: boolean;
    isServiceAccount: boolean;
    isDisabled: boolean;
    hasPassword: boolean;
    oidcRoleNames: string[];
    directRoleNames: string[];
    hasAnyRoles: boolean;
    unmappedGroupCount: number;
    hasUnmappedGroups: boolean;
    keyCount: number;
    lastLogin: TimeView | null;
    csrfToken: string;
};

// =====================================================================================================================
// a one-time invitation or password-reset link banner
type LinkView = {
    url: string;
    expiresAt: string;
    linkFor: string;
};

// =====================================================================================================================
// what the /admin/users directory page is shown with
type UsersModel = {
    users: UserRowView[];
    csrfToken: string;
    notice: string | null;
    error: string | null;
    link: LinkView | null;
};

// =====================================================================================================================
// one OIDC group -> role trace line on the user detail workbench
type OidcGroupTraceView = {
    groupName: string;
    mappedRoles: string[];
    isMapped: boolean;
};

// =====================================================================================================================
// one effective role -> grants trace line on the user detail workbench
type EffectiveRoleTraceView = {
    roleName: string;
    sourceLabel: string;
    grantsSummary: string;
};

// =====================================================================================================================
// an API key acting as the inspected user
type UserKeySummaryView = {
    name: string;
    prefix: string;
    isReadOnly: boolean;
    lastUsed: TimeView | null;
};

// =====================================================================================================================
// what the full-width two-column /admin/users/:userId(/roles) workbench is shown with
type UserDetailModel = {
    id: string;
    username: string;
    displayName: string;
    email: string;
    issuer: string;
    providerName: string | null;
    isLocal: boolean;
    isServiceAccount: boolean;
    isOidc: boolean;
    isDisabled: boolean;
    customRoles: RoleCheckboxView[];
    generatedRoles: RoleCheckboxView[];
    hasGeneratedRoles: boolean;
    oidcGroups: OidcGroupTraceView[];
    hasOidcGroups: boolean;
    effectiveRoles: EffectiveRoleTraceView[];
    hasEffectiveRoles: boolean;
    keys: UserKeySummaryView[];
    hasKeys: boolean;
    canIssueKeyForUser: boolean;
    csrfToken: string;
    notice: string | null;
    error: string | null;
};

// =====================================================================================================================
// what the two-column Invite Local User or New Service Account workbench is shown with
type NewAccountFormModel = {
    username: string;
    displayName: string;
    customRoles: RoleCheckboxView[];
    generatedRoles: RoleCheckboxView[];
    hasGeneratedRoles: boolean;
    csrfToken: string;
    error: string | null;
};

// =====================================================================================================================
// users and service accounts under /admin/users, with safe grouped-checkbox role assignment and effective access traces
export class UsersPage extends PageResource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // where the pages are mounted
    public readonly path: string = "/admin/users";

    // -----------------------------------------------------------------------------------------------------------------
    protected routes(router: express.Router): void {
        router.get("/", this.createRequestHandler((_request, response) => this.act(response, async () => null)));
        router.get("/invite", this.createRequestHandler((_request, response) => this.inviteForm(response)));
        router.post(
            "/invite",
            this.createRequestHandler((request, response) => this.act(
                response,
                async (entityManager, userLoginSessionAndActor) => {
                    const username: string = String(request.body?.username ?? "");
                    const roleNames: string[] = RoleRecord.sanitizeRoleNames(this.roleNamesIn(request.body?.roleNames));
                    const roles: RoleRecord[] = await RoleRecord.listByNamesOrRefuse(entityManager, roleNames);
                    const userAndInviteLink: UserAndInviteLink = await this.localAuthentication.invite(
                        entityManager,
                        userLoginSessionAndActor.user,
                        {
                            username,
                            displayName: String(request.body?.displayName ?? ""),
                        },
                    );

                    await UserRoleRecord.setUserRoles(entityManager, userAndInviteLink.user, roles);

                    return {
                        notice: null,
                        link: this.linkView(request, userAndInviteLink.link, username),
                    };
                },
            )),
        );
        router.get(
            "/service-accounts/new",
            this.createRequestHandler((_request, response) => this.newServiceAccountForm(response)),
        );
        router.post(
            "/service-accounts",
            this.createRequestHandler((request, response) => this.createServiceAccount(request, response)),
        );
        router.get("/:userId", this.createRequestHandler((request, response) => this.viewUser(request, response)));
        router.get(
            "/:userId/roles",
            this.createRequestHandler((request, response) => this.viewUser(request, response)),
        );
        router.post(
            "/:userId/roles",
            this.createRequestHandler((request, response) => this.updateUserRoles(request, response)),
        );
        router.post(
            "/:userId/disable",
            this.createRequestHandler((request, response) => this.act(
                response,
                async (entityManager, userLoginSessionAndActor) => {
                    const user: UserRecord = await UserRecord.findByIdOrRefuse(
                        entityManager,
                        String(request.params.userId),
                    );

                    await user.disable(entityManager, userLoginSessionAndActor.user);

                    return {
                        notice: `Disabled account "${user.username}".`,
                        link: null,
                    };
                },
            )),
        );
        router.post(
            "/:userId/enable",
            this.createRequestHandler((request, response) => this.act(
                response,
                async (entityManager, userLoginSessionAndActor) => {
                    const user: UserRecord = await UserRecord.findByIdOrRefuse(
                        entityManager,
                        String(request.params.userId),
                    );

                    user.enable(entityManager, userLoginSessionAndActor.user);

                    return {
                        notice: `Enabled account "${user.username}".`,
                        link: null,
                    };
                },
            )),
        );
        router.post(
            "/:userId/reset",
            this.createRequestHandler((request, response) => this.act(
                response,
                async (entityManager, userLoginSessionAndActor) => {
                    const userId: string = String(request.params.userId);
                    const link: InviteLink = await this.localAuthentication.resetLink(
                        entityManager,
                        userLoginSessionAndActor.user,
                        userId,
                    );

                    return {
                        notice: null,
                        link: this.linkView(request, link, "the person"),
                    };
                },
            )),
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /invite: renders the full-width two-column Invite Local User workbench
    private async inviteForm(response: express.Response): Promise<void> {
        const userLoginSessionAndActor: UserLoginSessionAndActor<Actor> | null =
            userLoginSessionAndActorsModule.userLoginSessionAndActorOf(response);

        if (userLoginSessionAndActor !== null) {
            const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
            const model: NewAccountFormModel = await requestEntityManager.transactional(
                (entityManager: EntityManager) => this.newAccountFormModelOf(
                    entityManager,
                    userLoginSessionAndActor,
                    "",
                    "",
                    [],
                    null,
                ),
            );

            this.send(
                response,
                "user-invite",
                {
                    title: "Invite local user",
                    section: "admin-users",
                    isLive: false,
                },
                model,
                200,
            );
        }
        else {
            this.forbidden(response);
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /service-accounts/new: renders the full-width two-column New Service Account workbench
    private async newServiceAccountForm(response: express.Response): Promise<void> {
        const userLoginSessionAndActor: UserLoginSessionAndActor<Actor> | null =
            userLoginSessionAndActorsModule.userLoginSessionAndActorOf(response);

        if (userLoginSessionAndActor !== null) {
            const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
            const model: NewAccountFormModel = await requestEntityManager.transactional(
                (entityManager: EntityManager) => this.newAccountFormModelOf(
                    entityManager,
                    userLoginSessionAndActor,
                    "",
                    "",
                    [],
                    null,
                ),
            );

            this.showServiceAccountForm(response, model, 200);
        }
        else {
            this.forbidden(response);
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // POST /service-accounts: creates a service account and assigns its initial roles
    private async createServiceAccount(request: express.Request, response: express.Response): Promise<void> {
        const userLoginSessionAndActor: UserLoginSessionAndActor<Actor> | null =
            userLoginSessionAndActorsModule.userLoginSessionAndActorOf(response);

        if (userLoginSessionAndActor !== null) {
            const username: string = String(request.body?.username ?? "");
            const displayName: string = String(request.body?.displayName ?? "");
            const selectedRoles: string[] = RoleRecord.sanitizeRoleNames(this.roleNamesIn(request.body?.roleNames));
            const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);

            try {
                const model: UsersModel = await requestEntityManager.transactional(
                    async (entityManager: EntityManager): Promise<UsersModel> => {
                        const roles: RoleRecord[] = await RoleRecord.listByNamesOrRefuse(entityManager, selectedRoles);
                        const accountInput: ServiceAccountInput = {
                            username,
                            displayName,
                        };
                        const serviceAccount: UserRecord = await UserRecord.createServiceAccount(
                            entityManager,
                            accountInput,
                        );

                        await UserRoleRecord.setUserRoles(entityManager, serviceAccount, roles);

                        return this.modelOf(
                            entityManager,
                            userLoginSessionAndActor,
                            `Service account "${serviceAccount.username}" was created. Click "Issue key" to mint an API key for it.`,
                            null,
                            null,
                        );
                    },
                );

                this.show(response, model, 200);
            }
            catch (error) {
                if (error instanceof AuthError) {
                    const formModel: NewAccountFormModel = await requestEntityManager.transactional(
                        (entityManager: EntityManager) => this.newAccountFormModelOf(
                            entityManager,
                            userLoginSessionAndActor,
                            username,
                            displayName,
                            selectedRoles,
                            error.message,
                        ),
                    );

                    this.showServiceAccountForm(response, formModel, 400);
                }
                else {
                    throw error;
                }
            }
        }
        else {
            this.forbidden(response);
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // builds the grouped-checkbox form model for Invite Local User and New Service Account
    private async newAccountFormModelOf(
        entityManager: EntityManager,
        userLoginSessionAndActor: UserLoginSessionAndActor<Actor>,
        username: string,
        displayName: string,
        selectedRoleNames: string[],
        error: string | null,
    ): Promise<NewAccountFormModel> {
        const roles: RoleView[] = await this.roleService.list(entityManager);
        const selectedSet: Set<string> = new Set(selectedRoleNames);
        const toCheckbox: (role: RoleView) => RoleCheckboxView = (role: RoleView) => ({
            name: role.name,
            description: role.description,
            isChecked: selectedSet.has(role.name),
            isViaOidc: false,
        });
        const customRoles: RoleCheckboxView[] = roles.filter((role) => !role.isGenerated).map(toCheckbox);
        const generatedRoles: RoleCheckboxView[] = roles.filter((role) => role.isGenerated).map(toCheckbox);
        const result: NewAccountFormModel = {
            username,
            displayName,
            customRoles,
            generatedRoles,
            hasGeneratedRoles: generatedRoles.length > 0,
            csrfToken: userLoginSessionAndActor.loginSession.csrfToken,
            error,
        };

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // renders the New Service Account workbench
    private showServiceAccountForm(response: express.Response, model: NewAccountFormModel, status: number): void {
        this.send(
            response,
            "service-account-new",
            {
                title: "New service account",
                section: "admin-users",
                isLive: false,
            },
            model,
            status,
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /:userId and GET /:userId/roles: renders the full-width User Access & Role Assignment workbench
    private async viewUser(request: express.Request, response: express.Response): Promise<void> {
        const userLoginSessionAndActor: UserLoginSessionAndActor<Actor> | null =
            userLoginSessionAndActorsModule.userLoginSessionAndActorOf(response);

        if (userLoginSessionAndActor !== null) {
            const userId: string = String(request.params.userId);
            const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
            const model: UserDetailModel | null = await requestEntityManager.transactional(
                (entityManager: EntityManager) => this.userDetailModelOf(
                    entityManager,
                    userLoginSessionAndActor,
                    userId,
                    null,
                    null,
                ),
            );

            if (model !== null) {
                this.showUserDetail(response, model, 200);
            }
            else {
                this.notFound(response, "user");
            }
        }
        else {
            this.forbidden(response);
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // POST /:userId/roles: updates direct roles for the user and renders the user detail workbench
    private async updateUserRoles(request: express.Request, response: express.Response): Promise<void> {
        const userLoginSessionAndActor: UserLoginSessionAndActor<Actor> | null =
            userLoginSessionAndActorsModule.userLoginSessionAndActorOf(response);

        if (userLoginSessionAndActor !== null) {
            const userId: string = String(request.params.userId);
            const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);

            try {
                const model: UserDetailModel = await requestEntityManager.transactional(
                    async (entityManager: EntityManager): Promise<UserDetailModel> => {
                        const user: UserRecord = await UserRecord.findByIdOrRefuse(entityManager, userId);
                        const roleNames: string[] = RoleRecord.sanitizeRoleNames(
                            this.roleNamesIn(request.body?.roleNames),
                        );
                        const roles: RoleRecord[] = await RoleRecord.listByNamesOrRefuse(entityManager, roleNames);

                        await UserRoleRecord.setUserRoles(entityManager, user, roles);

                        const updatedModel: UserDetailModel | null = await this.userDetailModelOf(
                            entityManager,
                            userLoginSessionAndActor,
                            user.id,
                            `Updated direct role assignments for "${user.username}".`,
                            null,
                        );

                        if (updatedModel === null) {
                            throw new AuthError("not_found", "There is no such user.");
                        }

                        return updatedModel;
                    },
                );

                this.showUserDetail(response, model, 200);
            }
            catch (error) {
                if (error instanceof AuthError) {
                    const detailModel: UserDetailModel | null = await requestEntityManager.transactional(
                        (entityManager: EntityManager) => this.userDetailModelOf(
                            entityManager,
                            userLoginSessionAndActor,
                            userId,
                            null,
                            error.message,
                        ),
                    );

                    if (detailModel !== null) {
                        this.showUserDetail(response, detailModel, 400);
                    }
                    else {
                        const listModel: UsersModel = await requestEntityManager.transactional(
                            (entityManager: EntityManager) => this.modelOf(
                                entityManager,
                                userLoginSessionAndActor,
                                null,
                                error.message,
                                null,
                            ),
                        );

                        this.show(response, listModel, 400);
                    }
                }
                else {
                    throw error;
                }
            }
        }
        else {
            this.forbidden(response);
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // builds the full-width two-column User Access & Role Assignment model inside the caller's transaction
    private async userDetailModelOf(
        entityManager: EntityManager,
        userLoginSessionAndActor: UserLoginSessionAndActor<Actor>,
        userId: string,
        notice: string | null,
        error: string | null,
    ): Promise<UserDetailModel | null> {
        let result: UserDetailModel | null = null;
        const user: UserRecord | null = await UserRecord.findById(entityManager, userId);

        if (user !== null) {
            const roles: RoleView[] = await this.roleService.list(entityManager);
            const rulesView: RulesView = await this.ruleService().view(entityManager);
            const directRoleNames: string[] = await UserRoleRecord.roleNamesByUser(entityManager, user.id);
            const directSet: Set<string> = new Set(directRoleNames);
            const providers: OidcProviderRecord[] = await OidcProviderRecord.listAll(entityManager);
            const providerById: Map<string, OidcProviderRecord> = new Map(
                providers.map((provider) => [provider.id, provider]),
            );
            const providerByIssuer: Map<string, OidcProviderRecord> = new Map(
                providers.map((provider) => [provider.toSettings().issuer, provider]),
            );
            const matchedProvider: OidcProviderRecord | null = (user.providerId !== null
                ? providerById.get(user.providerId)
                : undefined)
                ?? providerByIssuer.get(user.issuer)
                ?? null;
            const mappings: RoleMappingRecord[] = await RoleMappingRecord.listAll(entityManager);
            const roleNameById: Map<string, string> = new Map();
            const roleRecords: RoleRecord[] = await RoleRecord.listAll(entityManager);

            for (const roleRecord of roleRecords) {
                roleNameById.set(roleRecord.id, roleRecord.name);
            }

            const oidcRoleSet: Set<string> = new Set();
            const oidcGroups: OidcGroupTraceView[] = (user.providerGroupNames ?? []).map((groupName) => {
                const mappedRoles: string[] = matchedProvider === null
                    ? []
                    : mappings
                        .filter(
                            (mapping) => mapping.providerId === matchedProvider.id
                                && mapping.providerGroup === groupName,
                        )
                        .map((mapping) => roleNameById.get(mapping.roleId) ?? "")
                        .filter((name) => name !== "")
                        .sort();

                for (const roleName of mappedRoles) {
                    oidcRoleSet.add(roleName);
                }

                return {
                    groupName,
                    mappedRoles,
                    isMapped: mappedRoles.length > 0,
                };
            });

            const toCheckbox: (role: RoleView) => RoleCheckboxView = (role: RoleView) => ({
                name: role.name,
                description: role.description,
                isChecked: directSet.has(role.name),
                isViaOidc: oidcRoleSet.has(role.name),
            });
            const customRoles: RoleCheckboxView[] = roles.filter((role) => !role.isGenerated).map(toCheckbox);
            const generatedRoles: RoleCheckboxView[] = roles.filter((role) => role.isGenerated).map(toCheckbox);

            const allEffectiveNames: string[] = [...new Set([...oidcRoleSet, ...directSet])].sort();
            const roleByName: Map<string, RoleView> = new Map(roles.map((role) => [role.name, role]));
            const effectiveRoles: EffectiveRoleTraceView[] = allEffectiveNames.map((roleName) => {
                const isDirect: boolean = directSet.has(roleName);
                const isOidc: boolean = oidcRoleSet.has(roleName);
                let sourceLabel: string = "direct";

                if (isDirect && isOidc) {
                    sourceLabel = "OIDC + direct";
                }
                else if (isOidc) {
                    sourceLabel = "via OIDC";
                }

                let grantsSummary: string = "no permission rules";
                const roleInfo: RoleView | undefined = roleByName.get(roleName);

                if (roleName === RoleRecord.ADMINISTRATORS) {
                    grantsSummary = "admin (full server administration)";
                }
                else if (roleInfo?.isGenerated === true) {
                    grantsSummary = roleInfo.description;
                }
                else {
                    const matchingGrants: string[] = rulesView.rules
                        .filter((rule) => rule.roleName === roleName)
                        .flatMap((rule) => rule.grants);

                    if (matchingGrants.length > 0) {
                        grantsSummary = matchingGrants.join("; ");
                    }
                }

                return {
                    roleName,
                    sourceLabel,
                    grantsSummary,
                };
            });

            const userKeys: ApiKeyRecord[] = await ApiKeyRecord.listByUser(entityManager, user.id);
            const isLocal: boolean = user.issuer === AuthService.LOCAL;
            const isServiceAccount: boolean = user.issuer === AuthService.SERVICE;
            const isOidc: boolean = !isLocal && !isServiceAccount;
            const canIssueKeyForUser: boolean = isServiceAccount || user.id === userLoginSessionAndActor.user.id;

            result = {
                id: user.id,
                username: user.username,
                displayName: user.displayName,
                email: user.email ?? "—",
                issuer: user.issuer,
                providerName: matchedProvider?.name ?? null,
                isLocal,
                isServiceAccount,
                isOidc,
                isDisabled: user.isDisabled,
                customRoles,
                generatedRoles,
                hasGeneratedRoles: generatedRoles.length > 0,
                oidcGroups,
                hasOidcGroups: oidcGroups.length > 0,
                effectiveRoles,
                hasEffectiveRoles: effectiveRoles.length > 0,
                keys: userKeys.map((key) => ({
                    name: key.name,
                    prefix: key.prefix,
                    isReadOnly: key.isReadOnly,
                    lastUsed: pageFormatModule.formatTime(key.lastUsedAt),
                })),
                hasKeys: userKeys.length > 0,
                canIssueKeyForUser,
                csrfToken: userLoginSessionAndActor.loginSession.csrfToken,
                notice,
                error,
            };
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // renders the User Access & Role Assignment workbench
    private showUserDetail(response: express.Response, model: UserDetailModel, status: number): void {
        this.send(
            response,
            "user-detail",
            {
                title: `User — ${model.displayName}`,
                section: "admin-users",
                isLive: false,
            },
            model,
            status,
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // runs an action on the directory page and renders /admin/users
    private async act(
        response: express.Response,
        action: (
            entityManager: EntityManager,
            userLoginSessionAndActor: UserLoginSessionAndActor<Actor>,
        ) => Promise<{ notice: string | null; link: LinkView | null } | null>,
    ): Promise<void> {
        const userLoginSessionAndActor: UserLoginSessionAndActor<Actor> | null =
            userLoginSessionAndActorsModule.userLoginSessionAndActorOf(response);

        // only administrators get this far, since the server lets only them through to this page
        if (userLoginSessionAndActor !== null) {
            const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);

            try {
                const model: UsersModel = await requestEntityManager.transactional(
                    async (entityManager: EntityManager): Promise<UsersModel> => {
                        const outcome: { notice: string | null; link: LinkView | null } | null = await action(
                            entityManager,
                            userLoginSessionAndActor,
                        );

                        return this.modelOf(
                            entityManager,
                            userLoginSessionAndActor,
                            outcome?.notice ?? null,
                            null,
                            outcome?.link ?? null,
                        );
                    },
                );

                this.show(response, model, 200);
            }
            catch (error) {
                if (error instanceof AuthError) {
                    const model: UsersModel = await requestEntityManager.transactional(
                        (entityManager: EntityManager) => this.modelOf(
                            entityManager,
                            userLoginSessionAndActor,
                            null,
                            error.message,
                            null,
                        ),
                    );

                    this.show(response, model, 400);
                }
                else {
                    throw error;
                }
            }
        }
        else {
            this.forbidden(response);
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // builds the /admin/users directory model inside the caller's transaction without N+1 queries
    private async modelOf(
        entityManager: EntityManager,
        userLoginSessionAndActor: UserLoginSessionAndActor<Actor>,
        notice: string | null,
        error: string | null,
        link: LinkView | null,
    ): Promise<UsersModel> {
        const csrfToken: string = userLoginSessionAndActor.loginSession.csrfToken;
        const users: UserRecord[] = await UserRecord.listAll(entityManager);
        const directRolesByUser: Map<string, string[]> = await UserRoleRecord.roleNamesByUsers(
            entityManager,
            users.map((user) => user.id),
        );
        const withPasswords: Set<string> = await this.localAuthentication.withPasswords(
            entityManager,
            users.map((user) => user.id),
        );
        const providers: OidcProviderRecord[] = await OidcProviderRecord.listAll(entityManager);
        const providerById: Map<string, OidcProviderRecord> = new Map(
            providers.map((provider) => [provider.id, provider]),
        );
        const providerByIssuer: Map<string, OidcProviderRecord> = new Map(
            providers.map((provider) => [provider.toSettings().issuer, provider]),
        );
        const mappings: RoleMappingRecord[] = await RoleMappingRecord.listAll(entityManager);
        const roleRecords: RoleRecord[] = await RoleRecord.listAll(entityManager);
        const roleNameById: Map<string, string> = new Map(roleRecords.map((role) => [role.id, role.name]));
        const allKeys: ApiKeyRecord[] = await ApiKeyRecord.listAll(entityManager);
        const keyCountByUser: Map<string, number> = new Map();

        for (const key of allKeys) {
            keyCountByUser.set(key.userId, (keyCountByUser.get(key.userId) ?? 0) + 1);
        }

        const result: UsersModel = {
            users: users.map((user) => {
                const isLocal: boolean = user.issuer === AuthService.LOCAL;
                const isServiceAccount: boolean = user.issuer === AuthService.SERVICE;
                const matchedProvider: OidcProviderRecord | null = (user.providerId !== null
                    ? providerById.get(user.providerId)
                    : undefined)
                    ?? providerByIssuer.get(user.issuer)
                    ?? null;
                const directRoleNames: string[] = directRolesByUser.get(user.id) ?? [];
                const oidcRoleSet: Set<string> = new Set();
                let unmappedGroupCount: number = 0;

                for (const groupName of user.providerGroupNames ?? []) {
                    const mappedForGroup: RoleMappingRecord[] = matchedProvider === null
                        ? []
                        : mappings.filter(
                            (mapping) => mapping.providerId === matchedProvider.id
                                && mapping.providerGroup === groupName,
                        );

                    if (mappedForGroup.length === 0) {
                        unmappedGroupCount += 1;
                    }
                    else {
                        for (const mapping of mappedForGroup) {
                            const mappedRoleName: string | undefined = roleNameById.get(mapping.roleId);

                            if (mappedRoleName !== undefined) {
                                oidcRoleSet.add(mappedRoleName);
                            }
                        }
                    }
                }

                const oidcRoleNames: string[] = [...oidcRoleSet].sort();
                let kindAttr: string = "oidc";

                if (isServiceAccount) {
                    kindAttr = "service";
                }
                else if (isLocal) {
                    kindAttr = "local";
                }

                return {
                    id: user.id,
                    username: user.username,
                    displayName: user.displayName,
                    issuer: user.issuer,
                    providerName: matchedProvider?.name ?? null,
                    kindAttr,
                    statusAttr: user.isDisabled ? "disabled" : "active",
                    isLocal,
                    isServiceAccount,
                    isDisabled: user.isDisabled,
                    hasPassword: withPasswords.has(user.id),
                    oidcRoleNames,
                    directRoleNames,
                    hasAnyRoles: oidcRoleNames.length > 0 || directRoleNames.length > 0,
                    unmappedGroupCount,
                    hasUnmappedGroups: unmappedGroupCount > 0,
                    keyCount: keyCountByUser.get(user.id) ?? 0,
                    lastLogin: pageFormatModule.formatTime(user.lastLoginAt),
                    csrfToken,
                };
            }),
            csrfToken,
            notice,
            error,
            link,
        };

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the rules service, which an authenticated server always has
    private ruleService(): RuleService {
        const result: RuleService | null = this.deployServer.ruleService;

        if (result === null) {
            throw new Error("The server has authentication but no rules.");
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // renders the /admin/users directory page
    private show(response: express.Response, model: UsersModel, status: number): void {
        this.send(
            response,
            "users",
            {
                title: "Users",
                section: "admin-users",
                isLive: false,
            },
            model,
            status,
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // extracts role names from a comma/space-separated string or a multi-checkbox array
    private roleNamesIn(value: unknown): string[] {
        let rawEntries: string[];

        if (Array.isArray(value)) {
            rawEntries = value.map((item) => String(item));
        }
        else {
            rawEntries = [String(value ?? "")];
        }

        const result: string[] = rawEntries
            .flatMap((entry) => entry.split(/[\s,]+/))
            .filter((name) => name !== "");

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the link as the page shows it, at the address that the administrator reached the server at
    private linkView(request: express.Request, link: InviteLink, linkFor: string): LinkView {
        return {
            url: `${requestOriginModule.originOf(request)}${link.path}`,
            expiresAt: link.expiresAt.toISOString(),
            linkFor,
        };
    }
}
